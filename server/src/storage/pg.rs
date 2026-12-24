//! PostgreSQL storage backend (`sqlx::PgPool`).
//! Every workspace row is scoped by `user_id` with composite primary/foreign keys `(user_id, id)`.

use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::{DateTime, Duration, Utc};
use sqlx::postgres::PgPoolOptions;
use sqlx::{PgPool, Postgres, Row, Transaction};
use tokio::sync::Mutex;
use uuid::Uuid;

use crate::auth::{generate_invite_code, hash_password};
use crate::backup::{normalize_backup_row, FORMAT_TIME_VIEWER, BACKUP_VERSION};
use crate::domain::{
    clamp_duration, clamp_start_min, now_rfc3339, shanghai_now, shanghai_today_str, validate_date,
    validate_display_name, validate_password, validate_tag_name, validate_username, Priority,
    ScheduleMode, TagColor, TRASH_RETENTION_DAYS,
};
use crate::error::{AppError, AppResult};
use crate::holiday_calendar::{Annual, CalendarState, Snapshot as HolidaySnapshot};
use crate::models::{
    normalize_task_input, subtask_date_fits, task_cancel_block_reason, validate_subtask_schedule,
    BackupCell, DraftDto, DraftInput, InviteCodeDto, PomodoroDailyStatDto, PomodoroScope,
    PomodoroSession, PomodoroTargetStat, SubtaskDto, SubtaskInput, SubtaskSchedule, TagDto,
    TaskDto, TaskInput, TaskScheduleChange, TrashKind, UndoRestartTaskInput, UserDto, UserRecord,
    WorkspaceBackup, WorkspaceSnapshotDto, DEFAULT_TAGS, DEFAULT_UI_SETTINGS,
};

const PG_MIGRATION_0001: &str = include_str!("../../migrations/pg/0001_init.sql");
const PG_MIGRATION_0002: &str = include_str!("../../migrations/pg/0002_upstream_parity.sql");

pub struct PgStorage {
    pub(super) pool: PgPool,
    pub(super) holiday_state: Mutex<CalendarState>,
}

impl PgStorage {
    pub async fn connect(database_url: &str) -> AppResult<Self> {
        let pool = PgPoolOptions::new()
            .max_connections(12)
            .connect(database_url)
            .await?;
        Self::run_migrations(&pool).await?;
        let holiday_state = Self::load_holiday_state(&pool).await?;
        Ok(Self {
            pool,
            holiday_state: Mutex::new(holiday_state),
        })
    }

    async fn run_migrations(pool: &PgPool) -> AppResult<()> {
        let mut tx = pool.begin().await?;
        for (version, sql) in [(1_i32, PG_MIGRATION_0001), (2_i32, PG_MIGRATION_0002)] {
            for stmt in sql.split(';') {
                let trimmed = stmt.trim();
                if trimmed.is_empty()
                    || trimmed
                        .lines()
                        .all(|line| line.trim().is_empty() || line.trim().starts_with("--"))
                {
                    continue;
                }
                sqlx::query(trimmed).execute(&mut *tx).await?;
            }
            sqlx::query(
                "INSERT INTO tv_schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING",
            )
            .bind(version)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    async fn load_holiday_state(pool: &PgPool) -> AppResult<CalendarState> {
        let metadata: Option<String> = sqlx::query_scalar(
            "SELECT state_json FROM tv_holiday_calendar_metadata WHERE id = 1",
        )
        .fetch_optional(pool)
        .await?;
        let rows = sqlx::query(
            "SELECT year, package_json FROM tv_holiday_calendar_years ORDER BY year",
        )
        .fetch_all(pool)
        .await?;
        let years = rows
            .into_iter()
            .map(|r| (r.get::<i32, _>(0), r.get::<String, _>(1)))
            .collect();
        Ok(CalendarState::hydrate(metadata, years))
    }

    pub async fn ping(&self) -> AppResult<()> {
        sqlx::query_scalar::<_, i32>("SELECT 1")
            .fetch_one(&self.pool)
            .await?;
        Ok(())
    }

    // ---- Holiday Calendar ----

    pub async fn get_holiday_calendar(&self) -> HolidaySnapshot {
        self.holiday_state.lock().await.snapshot.clone()
    }

    pub async fn refresh_holiday_calendar(
        &self,
        years: Vec<i32>,
        force: bool,
    ) -> AppResult<HolidaySnapshot> {
        let job = {
            let mut state = self.holiday_state.lock().await;
            let job = state.prepare_update(years, force, Utc::now())?;
            if job.is_some() {
                let meta = state.metadata_json()?;
                sqlx::query(
                    "INSERT INTO tv_holiday_calendar_metadata (id, state_json) VALUES (1, $1)
                     ON CONFLICT (id) DO UPDATE SET state_json = EXCLUDED.state_json",
                )
                .bind(meta)
                .execute(&self.pool)
                .await?;
            } else {
                return Ok(state.snapshot.clone());
            }
            job.unwrap()
        };

        let result = job.download().await;
        let mut state = self.holiday_state.lock().await;
        let saved_years: Option<Vec<Annual>> = state.apply_download(result, Utc::now());
        let meta = state.metadata_json()?;
        let mut tx = self.pool.begin().await?;
        if let Some(annuals) = saved_years {
            for annual in annuals {
                sqlx::query(
                    "INSERT INTO tv_holiday_calendar_years (year, package_json) VALUES ($1, $2)
                     ON CONFLICT (year) DO UPDATE SET package_json = EXCLUDED.package_json",
                )
                .bind(annual.year)
                .bind(serde_json::to_string(&annual)?)
                .execute(&mut *tx)
                .await?;
            }
        }
        sqlx::query(
            "INSERT INTO tv_holiday_calendar_metadata (id, state_json) VALUES (1, $1)
             ON CONFLICT (id) DO UPDATE SET state_json = EXCLUDED.state_json",
        )
        .bind(meta)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(state.snapshot.clone())
    }

    // ---- Auth, Users & Invites ----

    async fn seed_user_defaults(tx: &mut Transaction<'_, Postgres>, user_id: Uuid) -> AppResult<()> {
        let tag_count: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM tv_tags WHERE user_id = $1")
                .bind(user_id)
                .fetch_one(&mut **tx)
                .await?;
        if tag_count == 0 {
            let now = now_rfc3339();
            for &(id, name, color, sort_order) in DEFAULT_TAGS {
                sqlx::query(
                    "INSERT INTO tv_tags (user_id, id, name, color, sort_order, created_at)
                     VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING",
                )
                .bind(user_id)
                .bind(id)
                .bind(name)
                .bind(color)
                .bind(sort_order)
                .bind(&now)
                .execute(&mut **tx)
                .await?;
            }
        }
        for &(key, value) in DEFAULT_UI_SETTINGS {
            sqlx::query(
                "INSERT INTO tv_ui_settings (user_id, key, value) VALUES ($1, $2, $3)
                 ON CONFLICT DO NOTHING",
            )
            .bind(user_id)
            .bind(key)
            .bind(value)
            .execute(&mut **tx)
            .await?;
        }
        Ok(())
    }

    pub async fn user_count(&self) -> AppResult<i64> {
        Ok(sqlx::query_scalar("SELECT COUNT(*) FROM tv_users")
            .fetch_one(&self.pool)
            .await?)
    }

    pub async fn register_user(
        &self,
        username: &str,
        display_name: Option<&str>,
        password: &str,
        invite_code: Option<&str>,
        allow_open_register: bool,
    ) -> AppResult<UserDto> {
        let username = validate_username(username)?;
        let display_name = validate_display_name(display_name.unwrap_or(""), &username)?;
        validate_password(password)?;
        let password_hash = hash_password(password)?;

        let mut tx = self.pool.begin().await?;
        // Serialize first-user admin election cleanly via advisory lock scoped to this transaction.
        sqlx::query("SELECT pg_advisory_xact_lock(741852963)")
            .execute(&mut *tx)
            .await?;

        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tv_users")
            .fetch_one(&mut *tx)
            .await?;
        let exists: bool =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM tv_users WHERE username = $1)")
                .bind(&username)
                .fetch_one(&mut *tx)
                .await?;
        if exists {
            return Err(AppError::Conflict("该用户名已被注册".into()));
        }

        let role = if count == 0 { "admin" } else { "member" };
        let now = Utc::now();
        let user_id = Uuid::new_v4();
        let normalized_code = invite_code
            .map(|c| c.trim().to_ascii_uppercase())
            .filter(|c| !c.is_empty());

        if count > 0 && !allow_open_register {
            let Some(code) = normalized_code.as_deref() else {
                return Err(AppError::Forbidden("当前站点仅支持凭邀请码注册".into()));
            };
            let row = sqlx::query(
                "SELECT used_by, expires_at, revoked FROM tv_invite_codes WHERE code = $1 FOR UPDATE",
            )
            .bind(code)
            .fetch_optional(&mut *tx)
            .await?;
            let Some(row) = row else {
                return Err(AppError::Forbidden("邀请码无效或不存在".into()));
            };
            let used_by: Option<Uuid> = row.get(0);
            let expires_at: Option<DateTime<Utc>> = row.get(1);
            let revoked: bool = row.get(2);
            if revoked || used_by.is_some() {
                return Err(AppError::Forbidden("该邀请码已被使用或已作废".into()));
            }
            if expires_at.is_some_and(|exp| exp < now) {
                return Err(AppError::Forbidden("该邀请码已过期".into()));
            }
        }

        sqlx::query(
            "INSERT INTO tv_users (id, username, display_name, password_hash, role, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $6)",
        )
        .bind(user_id)
        .bind(&username)
        .bind(&display_name)
        .bind(&password_hash)
        .bind(role)
        .bind(now)
        .execute(&mut *tx)
        .await?;

        if count > 0 {
            if let Some(code) = normalized_code.as_deref() {
                sqlx::query(
                    "UPDATE tv_invite_codes SET used_by = $1, used_at = $2
                     WHERE code = $3 AND used_by IS NULL AND revoked = FALSE",
                )
                .bind(user_id)
                .bind(now)
                .bind(code)
                .execute(&mut *tx)
                .await?;
            }
        }

        Self::seed_user_defaults(&mut tx, user_id).await?;
        tx.commit().await?;

        Ok(UserDto {
            id: user_id,
            username,
            display_name,
            role: role.to_string(),
            created_at: now.to_rfc3339(),
        })
    }

    pub async fn find_user_by_username(&self, username: &str) -> AppResult<Option<UserRecord>> {
        let username = username.trim().to_ascii_lowercase();
        let row = sqlx::query(
            "SELECT id, username, display_name, password_hash, role, created_at
             FROM tv_users WHERE username = $1",
        )
        .bind(username)
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(|r| UserRecord {
            id: r.get(0),
            username: r.get(1),
            display_name: r.get(2),
            password_hash: r.get(3),
            role: r.get(4),
            created_at: r.get::<DateTime<Utc>, _>(5).to_rfc3339(),
        }))
    }

    pub async fn find_user_by_id(&self, user_id: Uuid) -> AppResult<Option<UserRecord>> {
        let row = sqlx::query(
            "SELECT id, username, display_name, password_hash, role, created_at
             FROM tv_users WHERE id = $1",
        )
        .bind(user_id)
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(|r| UserRecord {
            id: r.get(0),
            username: r.get(1),
            display_name: r.get(2),
            password_hash: r.get(3),
            role: r.get(4),
            created_at: r.get::<DateTime<Utc>, _>(5).to_rfc3339(),
        }))
    }

    pub async fn create_session(
        &self,
        user_id: Uuid,
        token_hash: &str,
        ttl_days: i64,
    ) -> AppResult<()> {
        let now = Utc::now();
        let expires = now + Duration::days(ttl_days);
        sqlx::query(
            "INSERT INTO tv_sessions (id, user_id, token_hash, expires_at, created_at, last_seen_at)
             VALUES ($1, $2, $3, $4, $5, $5)",
        )
        .bind(Uuid::new_v4())
        .bind(user_id)
        .bind(token_hash)
        .bind(expires)
        .bind(now)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn get_user_by_session_hash(&self, token_hash: &str) -> AppResult<Option<UserDto>> {
        let row = sqlx::query(
            "SELECT u.id, u.username, u.display_name, u.role, u.created_at, s.expires_at
             FROM tv_sessions s JOIN tv_users u ON u.id = s.user_id
             WHERE s.token_hash = $1",
        )
        .bind(token_hash)
        .fetch_optional(&self.pool)
        .await?;
        let Some(r) = row else {
            return Ok(None);
        };
        let expires_at: DateTime<Utc> = r.get(5);
        if expires_at < Utc::now() {
            let _ = sqlx::query("DELETE FROM tv_sessions WHERE token_hash = $1")
                .bind(token_hash)
                .execute(&self.pool)
                .await;
            return Ok(None);
        }
        Ok(Some(UserDto {
            id: r.get(0),
            username: r.get(1),
            display_name: r.get(2),
            role: r.get(3),
            created_at: r.get::<DateTime<Utc>, _>(4).to_rfc3339(),
        }))
    }

    pub async fn delete_session_by_hash(&self, token_hash: &str) -> AppResult<()> {
        sqlx::query("DELETE FROM tv_sessions WHERE token_hash = $1")
            .bind(token_hash)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    pub async fn update_display_name(
        &self,
        user_id: Uuid,
        display_name: &str,
    ) -> AppResult<UserDto> {
        let user = self
            .find_user_by_id(user_id)
            .await?
            .ok_or_else(|| AppError::NotFound("找不到该用户".into()))?;
        let cleaned = validate_display_name(display_name, &user.username)?;
        sqlx::query("UPDATE tv_users SET display_name = $1, updated_at = $2 WHERE id = $3")
            .bind(&cleaned)
            .bind(Utc::now())
            .bind(user_id)
            .execute(&self.pool)
            .await?;
        Ok(UserDto {
            id: user.id,
            username: user.username,
            display_name: cleaned,
            role: user.role,
            created_at: user.created_at,
        })
    }

    pub async fn update_password_hash(&self, user_id: Uuid, password_hash: &str) -> AppResult<()> {
        sqlx::query("UPDATE tv_users SET password_hash = $1, updated_at = $2 WHERE id = $3")
            .bind(password_hash)
            .bind(Utc::now())
            .bind(user_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    pub async fn list_users(&self) -> AppResult<Vec<UserDto>> {
        let rows = sqlx::query(
            "SELECT id, username, display_name, role, created_at FROM tv_users ORDER BY created_at ASC",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| UserDto {
                id: r.get(0),
                username: r.get(1),
                display_name: r.get(2),
                role: r.get(3),
                created_at: r.get::<DateTime<Utc>, _>(4).to_rfc3339(),
            })
            .collect())
    }

    pub async fn create_invite_code(
        &self,
        created_by: Uuid,
        note: &str,
        expires_in_days: Option<i64>,
    ) -> AppResult<InviteCodeDto> {
        let code = generate_invite_code();
        let now = Utc::now();
        let expires_at = expires_in_days
            .filter(|&d| d > 0)
            .map(|d| now + Duration::days(d.clamp(1, 365)));
        let note = note.trim().chars().take(100).collect::<String>();
        sqlx::query(
            "INSERT INTO tv_invite_codes (code, created_by, note, expires_at, revoked, created_at)
             VALUES ($1, $2, $3, $4, FALSE, $5)",
        )
        .bind(&code)
        .bind(created_by)
        .bind(&note)
        .bind(expires_at)
        .bind(now)
        .execute(&self.pool)
        .await?;
        Ok(InviteCodeDto {
            code,
            note,
            created_by,
            used_by: None,
            used_by_username: None,
            used_at: None,
            expires_at: expires_at.map(|t| t.to_rfc3339()),
            revoked: false,
            created_at: now.to_rfc3339(),
        })
    }

    pub async fn list_invite_codes(&self) -> AppResult<Vec<InviteCodeDto>> {
        let rows = sqlx::query(
            "SELECT i.code, i.note, i.created_by, i.used_by, u.username, i.used_at, i.expires_at, i.revoked, i.created_at
             FROM tv_invite_codes i
             LEFT JOIN tv_users u ON u.id = i.used_by
             ORDER BY i.created_at DESC",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| InviteCodeDto {
                code: r.get(0),
                note: r.get(1),
                created_by: r.get(2),
                used_by: r.get(3),
                used_by_username: r.get(4),
                used_at: r.get::<Option<DateTime<Utc>>, _>(5).map(|t| t.to_rfc3339()),
                expires_at: r.get::<Option<DateTime<Utc>>, _>(6).map(|t| t.to_rfc3339()),
                revoked: r.get(7),
                created_at: r.get::<DateTime<Utc>, _>(8).to_rfc3339(),
            })
            .collect())
    }

    pub async fn revoke_invite_code(&self, code: &str) -> AppResult<()> {
        let normalized = code.trim().to_ascii_uppercase();
        let res = sqlx::query("UPDATE tv_invite_codes SET revoked = TRUE WHERE code = $1")
            .bind(normalized)
            .execute(&self.pool)
            .await?;
        if res.rows_affected() == 0 {
            return Err(AppError::NotFound("找不到指定的邀请码".into()));
        }
        Ok(())
    }

    // ---- UI Settings ----

    pub async fn set_ui_setting(&self, user_id: Uuid, key: &str, value: &str) -> AppResult<()> {
        if key.trim().is_empty() {
            return Err(AppError::Schema("设置键不能为空".into()));
        }
        sqlx::query(
            "INSERT INTO tv_ui_settings (user_id, key, value) VALUES ($1, $2, $3)
             ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value",
        )
        .bind(user_id)
        .bind(key)
        .bind(value)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn list_ui_settings(&self, user_id: Uuid) -> AppResult<HashMap<String, String>> {
        let rows = sqlx::query("SELECT key, value FROM tv_ui_settings WHERE user_id = $1")
            .bind(user_id)
            .fetch_all(&self.pool)
            .await?;
        Ok(rows
            .into_iter()
            .map(|r| (r.get::<String, _>(0), r.get::<String, _>(1)))
            .collect())
    }

    pub async fn save_pomodoro_settings(
        &self,
        user_id: Uuid,
        settings: &[(&str, String)],
    ) -> AppResult<()> {
        let mut tx = self.pool.begin().await?;
        for (key, value) in settings {
            if !key
                .strip_prefix("pomodoro.")
                .is_some_and(|name| !name.trim().is_empty())
            {
                return Err(AppError::Schema("番茄设置键无效".into()));
            }
            sqlx::query(
                "INSERT INTO tv_ui_settings (user_id, key, value) VALUES ($1, $2, $3)
                 ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value",
            )
            .bind(user_id)
            .bind(*key)
            .bind(value)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    // ---- Workspace Snapshot ----

    pub async fn get_workspace_snapshot(&self, user_id: Uuid) -> AppResult<WorkspaceSnapshotDto> {
        let _ = self.purge_expired_trash(user_id).await?;
        Ok(WorkspaceSnapshotDto {
            tags: self.list_tags(user_id).await?,
            tasks: self.list_tasks(user_id, false).await?,
            trash: self.list_tasks(user_id, true).await?,
            drafts: self.list_drafts(user_id).await?,
            note_groups: self.list_note_groups(user_id).await?,
            notes: self.list_notes(user_id, false).await?,
            trashed_notes: self.list_notes(user_id, true).await?,
            recurring_rules: self.list_recurring_rules(user_id).await?,
            archived_recurring_rules: self.list_archived_recurring_rules(user_id).await?,
            settings: self.list_ui_settings(user_id).await?,
        })
    }

    // ---- Tags ----

    pub async fn list_tags(&self, user_id: Uuid) -> AppResult<Vec<TagDto>> {
        let rows = sqlx::query(
            "SELECT id, name, color, parent_id FROM tv_tags WHERE user_id = $1 ORDER BY sort_order ASC, created_at ASC",
        )
        .bind(user_id)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| TagDto {
                id: r.get(0),
                name: r.get(1),
                color: r.get(2),
                parent_id: r.get(3),
            })
            .collect())
    }

    pub async fn create_tag(
        &self,
        user_id: Uuid,
        name: &str,
        color: &str,
        parent_id: Option<&str>,
    ) -> AppResult<TagDto> {
        let clean_name = validate_tag_name(name)?;
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM tv_tags WHERE user_id = $1 AND LOWER(name) = LOWER($2))",
        )
        .bind(user_id)
        .bind(&clean_name)
        .fetch_one(&self.pool)
        .await?;
        if exists {
            return Err(AppError::Domain(format!("标签「{clean_name}」已存在")));
        }

        let clean_parent = parent_id.map(str::trim).unwrap_or("");
        let resolved_color = if !clean_parent.is_empty() {
            let parent_row = sqlx::query(
                "SELECT parent_id, color FROM tv_tags WHERE user_id = $1 AND id = $2",
            )
            .bind(user_id)
            .bind(clean_parent)
            .fetch_optional(&self.pool)
            .await?;
            let Some(parent_row) = parent_row else {
                return Err(AppError::NotFound("找不到指定的父标签".into()));
            };
            let parent_parent_id: String = parent_row.get(0);
            let parent_color: String = parent_row.get(1);
            if !parent_parent_id.is_empty() {
                return Err(AppError::Domain("二级标签下不能再创建子标签".into()));
            }
            parent_color
        } else {
            TagColor::parse(color)?.as_str().to_string()
        };

        let next_order: i64 = sqlx::query_scalar(
            "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM tv_tags WHERE user_id = $1",
        )
        .bind(user_id)
        .fetch_one(&self.pool)
        .await?;
        let id = format!("tg-{}", Uuid::new_v4());
        sqlx::query(
            "INSERT INTO tv_tags (user_id, id, name, color, sort_order, created_at, parent_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7)",
        )
        .bind(user_id)
        .bind(&id)
        .bind(&clean_name)
        .bind(&resolved_color)
        .bind(next_order)
        .bind(now_rfc3339())
        .bind(clean_parent)
        .execute(&self.pool)
        .await?;
        Ok(TagDto {
            id,
            name: clean_name,
            color: resolved_color,
            parent_id: clean_parent.to_string(),
        })
    }

    pub async fn update_tag(
        &self,
        user_id: Uuid,
        tag_id: &str,
        name: &str,
        color: &str,
        parent_id: Option<&str>,
    ) -> AppResult<TagDto> {
        let clean_name = validate_tag_name(name)?;
        let existing_parent: Option<String> = sqlx::query_scalar(
            "SELECT parent_id FROM tv_tags WHERE user_id = $1 AND id = $2",
        )
        .bind(user_id)
        .bind(tag_id)
        .fetch_optional(&self.pool)
        .await?;
        let Some(existing_parent_id) = existing_parent else {
            return Err(AppError::NotFound("找不到指定标签".into()));
        };
        let conflict: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM tv_tags WHERE user_id = $1 AND LOWER(name) = LOWER($2) AND id != $3)",
        )
        .bind(user_id)
        .bind(&clean_name)
        .bind(tag_id)
        .fetch_one(&self.pool)
        .await?;
        if conflict {
            return Err(AppError::Domain(format!("标签「{clean_name}」已存在")));
        }

        let final_parent_id = match parent_id {
            Some(raw) => raw.trim().to_string(),
            None => existing_parent_id,
        };
        if final_parent_id == tag_id {
            return Err(AppError::Domain("标签不能将自身设为父标签".into()));
        }

        let resolved_color = if !final_parent_id.is_empty() {
            let has_children: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM tv_tags WHERE user_id = $1 AND parent_id = $2)",
            )
            .bind(user_id)
            .bind(tag_id)
            .fetch_one(&self.pool)
            .await?;
            if has_children {
                return Err(AppError::Domain(
                    "该标签下已有二级标签，无法转为二级标签".into(),
                ));
            }
            let parent_row = sqlx::query(
                "SELECT parent_id, color FROM tv_tags WHERE user_id = $1 AND id = $2",
            )
            .bind(user_id)
            .bind(&final_parent_id)
            .fetch_optional(&self.pool)
            .await?;
            let Some(parent_row) = parent_row else {
                return Err(AppError::NotFound("找不到指定的父标签".into()));
            };
            let parent_parent_id: String = parent_row.get(0);
            let parent_color: String = parent_row.get(1);
            if !parent_parent_id.is_empty() {
                return Err(AppError::Domain("不能将标签移动到二级标签下".into()));
            }
            parent_color
        } else {
            TagColor::parse(color)?.as_str().to_string()
        };

        let mut tx = self.pool.begin().await?;
        sqlx::query(
            "UPDATE tv_tags SET name = $1, color = $2, parent_id = $3 WHERE user_id = $4 AND id = $5",
        )
        .bind(&clean_name)
        .bind(&resolved_color)
        .bind(&final_parent_id)
        .bind(user_id)
        .bind(tag_id)
        .execute(&mut *tx)
        .await?;
        if final_parent_id.is_empty() {
            sqlx::query(
                "UPDATE tv_tags SET color = $1 WHERE user_id = $2 AND parent_id = $3",
            )
            .bind(&resolved_color)
            .bind(user_id)
            .bind(tag_id)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(TagDto {
            id: tag_id.to_string(),
            name: clean_name,
            color: resolved_color,
            parent_id: final_parent_id,
        })
    }

    pub async fn delete_tag(&self, user_id: Uuid, tag_id: &str) -> AppResult<()> {
        let mut tx = self.pool.begin().await?;
        let parent_id: Option<String> = sqlx::query_scalar(
            "SELECT parent_id FROM tv_tags WHERE user_id = $1 AND id = $2",
        )
        .bind(user_id)
        .bind(tag_id)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(parent_id) = parent_id else {
            return Err(AppError::NotFound("找不到指定标签".into()));
        };

        let total_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tv_tags WHERE user_id = $1")
            .bind(user_id)
            .fetch_one(&mut *tx)
            .await?;

        if !parent_id.is_empty() {
            if total_count <= 1 {
                return Err(AppError::Domain("至少保留 1 个任务标签".into()));
            }
            let parent_exists: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM tv_tags WHERE user_id = $1 AND id = $2)",
            )
            .bind(user_id)
            .bind(&parent_id)
            .fetch_one(&mut *tx)
            .await?;
            let fallback_tag_id = if parent_exists {
                parent_id.as_str()
            } else {
                ""
            };
            sqlx::query("DELETE FROM tv_tags WHERE user_id = $1 AND id = $2")
                .bind(user_id)
                .bind(tag_id)
                .execute(&mut *tx)
                .await?;
            for table in ["tv_tasks", "tv_drafts", "tv_notes", "tv_recurring_rules"] {
                sqlx::query(&format!(
                    "UPDATE {table} SET tag_id = $1 WHERE user_id = $2 AND tag_id = $3"
                ))
                .bind(fallback_tag_id)
                .bind(user_id)
                .bind(tag_id)
                .execute(&mut *tx)
                .await?;
            }
        } else {
            let child_ids: Vec<String> = sqlx::query_scalar(
                "SELECT id FROM tv_tags WHERE user_id = $1 AND parent_id = $2",
            )
            .bind(user_id)
            .bind(tag_id)
            .fetch_all(&mut *tx)
            .await?;
            let remove_count = 1 + child_ids.len() as i64;
            if total_count <= remove_count {
                return Err(AppError::Domain("至少保留 1 个任务标签".into()));
            }
            sqlx::query("DELETE FROM tv_tags WHERE user_id = $1 AND parent_id = $2")
                .bind(user_id)
                .bind(tag_id)
                .execute(&mut *tx)
                .await?;
            sqlx::query("DELETE FROM tv_tags WHERE user_id = $1 AND id = $2")
                .bind(user_id)
                .bind(tag_id)
                .execute(&mut *tx)
                .await?;
            for removed_id in std::iter::once(tag_id).chain(child_ids.iter().map(String::as_str)) {
                for table in ["tv_tasks", "tv_drafts", "tv_notes", "tv_recurring_rules"] {
                    sqlx::query(&format!(
                        "UPDATE {table} SET tag_id = '' WHERE user_id = $1 AND tag_id = $2"
                    ))
                    .bind(user_id)
                    .bind(removed_id)
                    .execute(&mut *tx)
                    .await?;
                }
            }
        }
        tx.commit().await?;
        Ok(())
    }

    // ---- Tasks & Subtasks ----

    async fn load_subtasks_map(&self, user_id: Uuid) -> AppResult<HashMap<String, Vec<SubtaskDto>>> {
        let rows = sqlx::query(
            "SELECT id, text, done, completed_at, scheduled_date, scheduled_start_min, scheduled_duration, auto_completed_by_parent, task_id
             FROM tv_task_subtasks WHERE user_id = $1 ORDER BY sort_order ASC, id ASC",
        )
        .bind(user_id)
        .fetch_all(&self.pool)
        .await?;
        let mut map: HashMap<String, Vec<SubtaskDto>> = HashMap::new();
        for r in rows {
            let task_id: String = r.get(8);
            let schedule = r.get::<Option<String>, _>(4).map(|date| SubtaskSchedule {
                date,
                start_min: r.get(5),
                duration: r.get(6),
            });
            map.entry(task_id).or_default().push(SubtaskDto {
                id: r.get(0),
                text: r.get(1),
                done: r.get(2),
                completed_at: r.get(3),
                schedule,
                auto_completed_by_parent: r.get(7),
            });
        }
        Ok(map)
    }

    async fn load_task_subtasks_tx(
        tx: &mut Transaction<'_, Postgres>,
        user_id: Uuid,
        task_id: &str,
    ) -> AppResult<Vec<SubtaskDto>> {
        let rows = sqlx::query(
            "SELECT id, text, done, completed_at, scheduled_date, scheduled_start_min, scheduled_duration, auto_completed_by_parent
             FROM tv_task_subtasks WHERE user_id = $1 AND task_id = $2 ORDER BY sort_order ASC, id ASC",
        )
        .bind(user_id)
        .bind(task_id)
        .fetch_all(&mut **tx)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| SubtaskDto {
                id: r.get(0),
                text: r.get(1),
                done: r.get(2),
                completed_at: r.get(3),
                schedule: r.get::<Option<String>, _>(4).map(|date| SubtaskSchedule {
                    date,
                    start_min: r.get(5),
                    duration: r.get(6),
                }),
                auto_completed_by_parent: r.get(7),
            })
            .collect())
    }

    pub(super) async fn read_task_tx(
        tx: &mut Transaction<'_, Postgres>,
        user_id: Uuid,
        task_id: &str,
    ) -> AppResult<TaskDto> {
        let subtasks = Self::load_task_subtasks_tx(tx, user_id, task_id).await?;
        let row = sqlx::query(
            "SELECT id, title, note, mode, tag_id, priority, done, date, start_min, duration, date_start, date_end, cancelled_at, deleted_at, created_at, updated_at
             FROM tv_tasks WHERE user_id = $1 AND id = $2",
        )
        .bind(user_id)
        .bind(task_id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| AppError::NotFound("找不到指定任务".into()))?;
        Ok(TaskDto {
            id: row.get(0),
            title: row.get(1),
            note: row.get(2),
            mode: row.get(3),
            tag_id: row.get(4),
            priority: row.get(5),
            done: row.get(6),
            date: row.get(7),
            start_min: row.get(8),
            duration: row.get(9),
            date_start: row.get(10),
            date_end: row.get(11),
            subtasks,
            cancelled_at: row.get(12),
            deleted_at: row.get(13),
            created_at: row.get(14),
            updated_at: row.get(15),
        })
    }

    pub async fn list_tasks(&self, user_id: Uuid, deleted_only: bool) -> AppResult<Vec<TaskDto>> {
        let mut subtasks_map = self.load_subtasks_map(user_id).await?;
        let sql = if deleted_only {
            "SELECT id, title, note, mode, tag_id, priority, done, date, start_min, duration, date_start, date_end, cancelled_at, deleted_at, created_at, updated_at
             FROM tv_tasks WHERE user_id = $1 AND deleted_at IS NOT NULL ORDER BY deleted_at DESC"
        } else {
            "SELECT id, title, note, mode, tag_id, priority, done, date, start_min, duration, date_start, date_end, cancelled_at, deleted_at, created_at, updated_at
             FROM tv_tasks WHERE user_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC"
        };
        let rows = sqlx::query(sql).bind(user_id).fetch_all(&self.pool).await?;
        Ok(rows
            .into_iter()
            .map(|r| {
                let id: String = r.get(0);
                TaskDto {
                    subtasks: subtasks_map.remove(&id).unwrap_or_default(),
                    id,
                    title: r.get(1),
                    note: r.get(2),
                    mode: r.get(3),
                    tag_id: r.get(4),
                    priority: r.get(5),
                    done: r.get(6),
                    date: r.get(7),
                    start_min: r.get(8),
                    duration: r.get(9),
                    date_start: r.get(10),
                    date_end: r.get(11),
                    cancelled_at: r.get(12),
                    deleted_at: r.get(13),
                    created_at: r.get(14),
                    updated_at: r.get(15),
                }
            })
            .collect())
    }

    pub async fn get_task(&self, user_id: Uuid, task_id: &str) -> AppResult<TaskDto> {
        let mut tx = self.pool.begin().await?;
        let task = Self::read_task_tx(&mut tx, user_id, task_id).await?;
        tx.commit().await?;
        Ok(task)
    }

    async fn write_subtask_done_tx(
        tx: &mut Transaction<'_, Postgres>,
        user_id: Uuid,
        task_id: &str,
        subtask_id: &str,
        done: bool,
        now: &str,
    ) -> AppResult<()> {
        sqlx::query(
            "UPDATE tv_task_subtasks
             SET done = $1,
                 completed_at = CASE WHEN done != $1 THEN $2 ELSE completed_at END,
                 auto_completed_by_parent = FALSE
             WHERE user_id = $3 AND task_id = $4 AND id = $5",
        )
        .bind(done)
        .bind(done.then_some(now))
        .bind(user_id)
        .bind(task_id)
        .bind(subtask_id)
        .execute(&mut **tx)
        .await?;
        Ok(())
    }

    async fn cascade_parent_done_to_subtasks_tx(
        tx: &mut Transaction<'_, Postgres>,
        user_id: Uuid,
        task_id: &str,
        parent_done: bool,
        skip_ids: &HashSet<String>,
        now: &str,
    ) -> AppResult<()> {
        let ids: Vec<String> = sqlx::query_scalar(
            "SELECT id FROM tv_task_subtasks WHERE user_id = $1 AND task_id = $2",
        )
        .bind(user_id)
        .bind(task_id)
        .fetch_all(&mut **tx)
        .await?;
        for id in ids {
            if skip_ids.contains(&id) {
                continue;
            }
            if parent_done {
                sqlx::query(
                    "UPDATE tv_task_subtasks
                     SET done = TRUE, completed_at = $1, auto_completed_by_parent = TRUE
                     WHERE user_id = $2 AND task_id = $3 AND id = $4 AND done = FALSE",
                )
                .bind(now)
                .bind(user_id)
                .bind(task_id)
                .bind(&id)
                .execute(&mut **tx)
                .await?;
            } else {
                sqlx::query(
                    "UPDATE tv_task_subtasks
                     SET done = FALSE, completed_at = NULL, auto_completed_by_parent = FALSE
                     WHERE user_id = $1 AND task_id = $2 AND id = $3 AND auto_completed_by_parent = TRUE",
                )
                .bind(user_id)
                .bind(task_id)
                .bind(&id)
                .execute(&mut **tx)
                .await?;
            }
        }
        Ok(())
    }

    async fn sync_subtasks_tx(
        tx: &mut Transaction<'_, Postgres>,
        user_id: Uuid,
        task_id: &str,
        input: Vec<SubtaskInput>,
        changed_done: Option<&[String]>,
        clear_conflicts: bool,
        parent_done_transition: Option<bool>,
        now: &str,
    ) -> AppResult<()> {
        let task = Self::read_task_tx(tx, user_id, task_id).await?;
        let mut kept = HashSet::new();
        let mut explicit_ids = HashSet::new();
        let existing_map: HashMap<&str, &SubtaskDto> =
            task.subtasks.iter().map(|s| (s.id.as_str(), s)).collect();
        let changed_done = changed_done.map(|ids| ids.iter().collect::<HashSet<_>>());
        for (order, sub) in input.into_iter().enumerate() {
            let text = sub.text.trim();
            if text.is_empty() {
                continue;
            }
            let id = sub
                .id
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| format!("st-{}", Uuid::new_v4()));
            if !kept.insert(id.clone()) {
                return Err(AppError::Schema(format!("重复的子任务 ID：{id}")));
            }
            if let Some(old) = existing_map.get(id.as_str()) {
                sqlx::query(
                    "UPDATE tv_task_subtasks SET text = $1, sort_order = $2
                     WHERE user_id = $3 AND task_id = $4 AND id = $5",
                )
                .bind(text)
                .bind(order as i64)
                .bind(user_id)
                .bind(task_id)
                .bind(&id)
                .execute(&mut **tx)
                .await?;
                let explicit_done = match &changed_done {
                    Some(ids) => ids.contains(&id),
                    None => sub.done != old.done,
                };
                if explicit_done {
                    Self::write_subtask_done_tx(tx, user_id, task_id, &id, sub.done, now).await?;
                    explicit_ids.insert(id.clone());
                }
            } else {
                let auto_by_parent = sub.done && task.done && sub.auto_completed_by_parent;
                sqlx::query(
                    "INSERT INTO tv_task_subtasks (user_id, id, task_id, text, done, sort_order, completed_at, auto_completed_by_parent)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
                )
                .bind(user_id)
                .bind(&id)
                .bind(task_id)
                .bind(text)
                .bind(sub.done)
                .bind(order as i64)
                .bind(sub.done.then_some(now))
                .bind(auto_by_parent)
                .execute(&mut **tx)
                .await?;
                explicit_ids.insert(id.clone());
            }
        }
        let mut conflicts = Vec::new();
        for sub in &task.subtasks {
            let removed = !kept.contains(&sub.id);
            if let Some(schedule) = &sub.schedule {
                let out_of_range = !subtask_date_fits(&task, &schedule.date)?;
                if removed || out_of_range {
                    if !clear_conflicts {
                        conflicts.push(format!(
                            "{}（{} {:02}:{:02}）",
                            sub.text,
                            schedule.date,
                            schedule.start_min / 60,
                            schedule.start_min % 60
                        ));
                        continue;
                    }
                    if !removed && out_of_range {
                        sqlx::query(
                            "UPDATE tv_task_subtasks SET scheduled_date = NULL, scheduled_start_min = NULL, scheduled_duration = NULL
                             WHERE user_id = $1 AND task_id = $2 AND id = $3",
                        )
                        .bind(user_id)
                        .bind(task_id)
                        .bind(&sub.id)
                        .execute(&mut **tx)
                        .await?;
                    }
                }
            }
            if removed {
                sqlx::query(
                    "DELETE FROM tv_task_subtasks WHERE user_id = $1 AND task_id = $2 AND id = $3",
                )
                .bind(user_id)
                .bind(task_id)
                .bind(&sub.id)
                .execute(&mut **tx)
                .await?;
            }
        }
        if !conflicts.is_empty() {
            return Err(AppError::Domain(format!(
                "请先调整或取消以下子任务的时间安排：{}",
                conflicts.join("、")
            )));
        }
        if let Some(parent_done) = parent_done_transition {
            Self::cascade_parent_done_to_subtasks_tx(
                tx,
                user_id,
                task_id,
                parent_done,
                &explicit_ids,
                now,
            )
            .await?;
        }
        Ok(())
    }

    pub(super) async fn insert_task_tx(
        tx: &mut Transaction<'_, Postgres>,
        user_id: Uuid,
        input: TaskInput,
        from_draft_id: Option<&str>,
        now: &str,
    ) -> AppResult<TaskDto> {
        let norm = normalize_task_input(input)?;
        let id = format!("t-{}", Uuid::new_v4());
        sqlx::query(
            "INSERT INTO tv_tasks (user_id, id, title, note, mode, tag_id, priority, done, date, start_min, duration, date_start, date_end, cancelled_at, deleted_at, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NULL, NULL, $14, $15)",
        )
        .bind(user_id)
        .bind(&id)
        .bind(&norm.title)
        .bind(&norm.note)
        .bind(norm.mode.as_str())
        .bind(&norm.tag_id)
        .bind(norm.priority.as_str())
        .bind(norm.done)
        .bind(&norm.date)
        .bind(norm.start_min)
        .bind(norm.duration)
        .bind(&norm.date_start)
        .bind(&norm.date_end)
        .bind(now)
        .bind(now)
        .execute(&mut **tx)
        .await?;
        Self::sync_subtasks_tx(tx, user_id, &id, norm.subtasks, None, false, None, now).await?;
        if let Some(draft_id) = from_draft_id {
            let res = sqlx::query("DELETE FROM tv_drafts WHERE user_id = $1 AND id = $2")
                .bind(user_id)
                .bind(draft_id)
                .execute(&mut **tx)
                .await?;
            if res.rows_affected() == 0 {
                return Err(AppError::NotFound("找不到待转换的草稿".into()));
            }
        }
        Self::read_task_tx(tx, user_id, &id).await
    }

    async fn update_task_tx(
        tx: &mut Transaction<'_, Postgres>,
        user_id: Uuid,
        task_id: &str,
        mut input: TaskInput,
        now: &str,
    ) -> AppResult<TaskDto> {
        let changed_done = input.changed_subtask_done_ids.take();
        let clear_conflicts = input.clear_conflicting_subtask_schedules;
        let norm = normalize_task_input(input)?;
        let existing = Self::read_task_tx(tx, user_id, task_id).await?;
        if existing.deleted_at.is_some() {
            return Err(AppError::NotFound("找不到可编辑的任务".into()));
        }
        if existing.cancelled_at.is_some() {
            return Err(AppError::Domain("已取消的任务不可编辑，请先重启任务".into()));
        }
        let parent_done_transition = (existing.done != norm.done).then_some(norm.done);
        let res = sqlx::query(
            "UPDATE tv_tasks
             SET title = $3, note = $4, mode = $5, tag_id = $6, priority = $7, done = $8,
                 date = $9, start_min = $10, duration = $11, date_start = $12, date_end = $13, updated_at = $14
             WHERE user_id = $1 AND id = $2 AND deleted_at IS NULL AND cancelled_at IS NULL",
        )
        .bind(user_id)
        .bind(task_id)
        .bind(&norm.title)
        .bind(&norm.note)
        .bind(norm.mode.as_str())
        .bind(&norm.tag_id)
        .bind(norm.priority.as_str())
        .bind(norm.done)
        .bind(&norm.date)
        .bind(norm.start_min)
        .bind(norm.duration)
        .bind(&norm.date_start)
        .bind(&norm.date_end)
        .bind(now)
        .execute(&mut **tx)
        .await?;
        if res.rows_affected() == 0 {
            return Err(AppError::NotFound("找不到可编辑的任务".into()));
        }
        Self::sync_subtasks_tx(
            tx,
            user_id,
            task_id,
            norm.subtasks,
            changed_done.as_deref(),
            clear_conflicts,
            parent_done_transition,
            now,
        )
        .await?;
        Self::read_task_tx(tx, user_id, task_id).await
    }

    pub async fn cancel_task(&self, user_id: Uuid, task_id: &str) -> AppResult<TaskDto> {
        let now = now_rfc3339();
        let mut tx = self.pool.begin().await?;
        let task = Self::read_task_tx(&mut tx, user_id, task_id).await?;
        if task.deleted_at.is_some() {
            return Err(AppError::NotFound("找不到指定任务".into()));
        }
        if let Some(reason) = task_cancel_block_reason(&task) {
            return Err(AppError::Domain(reason.into()));
        }
        sqlx::query(
            "UPDATE tv_tasks SET cancelled_at = $3, updated_at = $3
             WHERE user_id = $1 AND id = $2 AND deleted_at IS NULL AND cancelled_at IS NULL",
        )
        .bind(user_id)
        .bind(task_id)
        .bind(&now)
        .execute(&mut *tx)
        .await?;
        let saved = Self::read_task_tx(&mut tx, user_id, task_id).await?;
        tx.commit().await?;
        Ok(saved)
    }

    pub async fn undo_cancel_task(
        &self,
        user_id: Uuid,
        task_id: &str,
        expected_updated_at: Option<&str>,
    ) -> AppResult<TaskDto> {
        let now = now_rfc3339();
        let mut tx = self.pool.begin().await?;
        let task = Self::read_task_tx(&mut tx, user_id, task_id).await?;
        if task.deleted_at.is_some() {
            return Err(AppError::NotFound("找不到指定任务".into()));
        }
        if task.cancelled_at.is_none() {
            return Err(AppError::Domain("该任务未处于已取消状态".into()));
        }
        if let Some(expected) = expected_updated_at {
            if task.updated_at != expected {
                return Err(AppError::Domain("任务已变更，无法撤销取消".into()));
            }
        }
        sqlx::query(
            "UPDATE tv_tasks SET cancelled_at = NULL, updated_at = $3
             WHERE user_id = $1 AND id = $2 AND deleted_at IS NULL AND cancelled_at IS NOT NULL",
        )
        .bind(user_id)
        .bind(task_id)
        .bind(&now)
        .execute(&mut *tx)
        .await?;
        let saved = Self::read_task_tx(&mut tx, user_id, task_id).await?;
        tx.commit().await?;
        Ok(saved)
    }

    pub async fn restart_task(&self, user_id: Uuid, task_id: &str) -> AppResult<TaskDto> {
        let today = shanghai_today_str();
        let _ = validate_date(&today, "当前日期")?;
        let now = now_rfc3339();
        let mut tx = self.pool.begin().await?;
        let task = Self::read_task_tx(&mut tx, user_id, task_id).await?;
        if task.deleted_at.is_some() {
            return Err(AppError::NotFound("找不到指定任务".into()));
        }
        if task.cancelled_at.is_none() {
            return Err(AppError::Domain("该任务未处于已取消状态".into()));
        }
        let expired = (task.mode == "timeline" && task.date.as_str() < today.as_str())
            || (task.mode == "flex" && task.date_end.as_str() < today.as_str());
        let (next_mode, next_date, next_date_start, next_date_end) = if expired {
            (
                "pool".to_string(),
                task.date.clone(),
                task.date.clone(),
                task.date.clone(),
            )
        } else {
            (
                task.mode.clone(),
                task.date.clone(),
                task.date_start.clone(),
                task.date_end.clone(),
            )
        };
        sqlx::query(
            "UPDATE tv_tasks
             SET cancelled_at = NULL, done = FALSE, mode = $3, date = $4, date_start = $5, date_end = $6, updated_at = $7
             WHERE user_id = $1 AND id = $2 AND deleted_at IS NULL AND cancelled_at IS NOT NULL",
        )
        .bind(user_id)
        .bind(task_id)
        .bind(&next_mode)
        .bind(&next_date)
        .bind(&next_date_start)
        .bind(&next_date_end)
        .bind(&now)
        .execute(&mut *tx)
        .await?;
        let saved = Self::read_task_tx(&mut tx, user_id, task_id).await?;
        tx.commit().await?;
        Ok(saved)
    }

    pub async fn undo_restart_task(
        &self,
        user_id: Uuid,
        input: UndoRestartTaskInput,
    ) -> AppResult<TaskDto> {
        let mode = ScheduleMode::parse(&input.mode)?;
        let _ = validate_date(&input.date, "任务日期")?;
        let _ = validate_date(&input.date_start, "开始日期")?;
        let _ = validate_date(&input.date_end, "结束日期")?;
        if chrono::DateTime::parse_from_rfc3339(&input.cancelled_at).is_err() {
            return Err(AppError::Schema("取消时间格式无效".into()));
        }
        let now = now_rfc3339();
        let mut tx = self.pool.begin().await?;
        let task = Self::read_task_tx(&mut tx, user_id, &input.task_id).await?;
        if task.deleted_at.is_some() {
            return Err(AppError::NotFound("找不到指定任务".into()));
        }
        if task.cancelled_at.is_some() || task.updated_at != input.expected_updated_at {
            return Err(AppError::Domain("任务已变更，无法撤销重启".into()));
        }
        if let Some(reason) = task_cancel_block_reason(&task) {
            return Err(AppError::Domain(reason.into()));
        }
        sqlx::query(
            "UPDATE tv_tasks
             SET cancelled_at = $3, mode = $4, date = $5, date_start = $6, date_end = $7, updated_at = $8
             WHERE user_id = $1 AND id = $2 AND deleted_at IS NULL AND cancelled_at IS NULL",
        )
        .bind(user_id)
        .bind(&input.task_id)
        .bind(&input.cancelled_at)
        .bind(mode.as_str())
        .bind(&input.date)
        .bind(&input.date_start)
        .bind(&input.date_end)
        .bind(&now)
        .execute(&mut *tx)
        .await?;
        let saved = Self::read_task_tx(&mut tx, user_id, &input.task_id).await?;
        tx.commit().await?;
        Ok(saved)
    }

    pub async fn create_task(
        &self,
        user_id: Uuid,
        input: TaskInput,
        from_draft_id: Option<&str>,
    ) -> AppResult<TaskDto> {
        let now = now_rfc3339();
        let mut tx = self.pool.begin().await?;
        let saved = Self::insert_task_tx(&mut tx, user_id, input, from_draft_id, &now).await?;
        tx.commit().await?;
        Ok(saved)
    }

    pub async fn update_task(
        &self,
        user_id: Uuid,
        task_id: &str,
        input: TaskInput,
    ) -> AppResult<TaskDto> {
        let now = now_rfc3339();
        let mut tx = self.pool.begin().await?;
        let saved = Self::update_task_tx(&mut tx, user_id, task_id, input, &now).await?;
        tx.commit().await?;
        Ok(saved)
    }

    pub async fn update_task_schedules(
        &self,
        user_id: Uuid,
        changes: Vec<TaskScheduleChange>,
    ) -> AppResult<Vec<TaskDto>> {
        let now = now_rfc3339();
        let mut tx = self.pool.begin().await?;
        let mut saved = Vec::with_capacity(changes.len());
        for change in changes {
            let current = Self::read_task_tx(&mut tx, user_id, &change.task_id).await?;
            if current.deleted_at.is_some() {
                return Err(AppError::NotFound(format!(
                    "找不到可编辑的任务：{}",
                    change.task_id
                )));
            }
            if current.cancelled_at.is_some() {
                return Err(AppError::Domain("已取消的任务不可编辑，请先重启任务".into()));
            }
            if current.updated_at != change.expected_updated_at {
                return Err(AppError::Domain(format!(
                    "「{}」已变更，请刷新后重试",
                    current.title
                )));
            }
            let next = &change.schedule;
            let input = TaskInput {
                title: current.title.clone(),
                note: current.note.clone(),
                mode: next.mode.clone(),
                tag_id: current.tag_id.clone(),
                priority: current.priority.clone(),
                done: next.done,
                date: next.date.clone(),
                start_min: next.start_min,
                duration: current.duration,
                date_start: next.date_start.clone(),
                date_end: next.date_end.clone(),
                subtasks: current
                    .subtasks
                    .iter()
                    .map(|subtask| SubtaskInput {
                        id: Some(subtask.id.clone()),
                        text: subtask.text.clone(),
                        done: subtask.done,
                        auto_completed_by_parent: subtask.auto_completed_by_parent,
                    })
                    .collect(),
                changed_subtask_done_ids: Some(Vec::new()),
                clear_conflicting_subtask_schedules: false,
            };
            saved.push(Self::update_task_tx(&mut tx, user_id, &change.task_id, input, &now).await?);
        }
        tx.commit().await?;
        Ok(saved)
    }

    pub async fn set_subtask_done(
        &self,
        user_id: Uuid,
        task_id: &str,
        subtask_id: &str,
        done: bool,
    ) -> AppResult<TaskDto> {
        let mut tx = self.pool.begin().await?;
        let task = Self::read_task_tx(&mut tx, user_id, task_id).await?;
        if task.deleted_at.is_some() {
            return Err(AppError::NotFound("找不到可编辑的任务".into()));
        }
        if task.cancelled_at.is_some() {
            return Err(AppError::Domain("已取消的任务不可编辑，请先重启任务".into()));
        }
        let sub = task
            .subtasks
            .iter()
            .find(|s| s.id == subtask_id)
            .ok_or_else(|| AppError::NotFound("该任务中找不到指定子任务".into()))?;
        if sub.done == done {
            tx.commit().await?;
            return Ok(task);
        }
        let now = now_rfc3339();
        Self::write_subtask_done_tx(&mut tx, user_id, task_id, subtask_id, done, &now).await?;
        sqlx::query("UPDATE tv_tasks SET updated_at = $1 WHERE user_id = $2 AND id = $3")
            .bind(&now)
            .bind(user_id)
            .bind(task_id)
            .execute(&mut *tx)
            .await?;
        let saved = Self::read_task_tx(&mut tx, user_id, task_id).await?;
        tx.commit().await?;
        Ok(saved)
    }

    pub async fn set_subtask_schedule(
        &self,
        user_id: Uuid,
        task_id: &str,
        subtask_id: &str,
        schedule: Option<SubtaskSchedule>,
    ) -> AppResult<TaskDto> {
        let mut tx = self.pool.begin().await?;
        let task = Self::read_task_tx(&mut tx, user_id, task_id).await?;
        if task.deleted_at.is_some() {
            return Err(AppError::NotFound("找不到可编辑的任务".into()));
        }
        if task.cancelled_at.is_some() {
            return Err(AppError::Domain("已取消的任务不可编辑，请先重启任务".into()));
        }
        let sub = task
            .subtasks
            .iter()
            .find(|s| s.id == subtask_id)
            .ok_or_else(|| AppError::NotFound("该任务中找不到指定子任务".into()))?;
        if sub.done {
            return Err(AppError::Domain("请先取消子任务完成状态，再修改时间安排".into()));
        }
        if task.mode != "flex" {
            return Err(AppError::Domain("仅全天／多日任务的子任务可以排期".into()));
        }
        if let Some(s) = &schedule {
            validate_subtask_schedule(&task, s)?;
        }
        if sub.schedule == schedule {
            tx.commit().await?;
            return Ok(task);
        }
        let s = schedule.as_ref();
        sqlx::query(
            "UPDATE tv_task_subtasks SET scheduled_date = $1, scheduled_start_min = $2, scheduled_duration = $3
             WHERE user_id = $4 AND task_id = $5 AND id = $6",
        )
        .bind(s.map(|x| x.date.as_str()))
        .bind(s.map(|x| x.start_min))
        .bind(s.map(|x| x.duration))
        .bind(user_id)
        .bind(task_id)
        .bind(subtask_id)
        .execute(&mut *tx)
        .await?;
        let now = now_rfc3339();
        sqlx::query("UPDATE tv_tasks SET updated_at = $1 WHERE user_id = $2 AND id = $3")
            .bind(&now)
            .bind(user_id)
            .bind(task_id)
            .execute(&mut *tx)
            .await?;
        let saved = Self::read_task_tx(&mut tx, user_id, task_id).await?;
        tx.commit().await?;
        Ok(saved)
    }

    pub async fn soft_delete_task(&self, user_id: Uuid, task_id: &str) -> AppResult<TaskDto> {
        let now = now_rfc3339();
        let res = sqlx::query(
            "UPDATE tv_tasks SET deleted_at = $3, updated_at = $3
             WHERE user_id = $1 AND id = $2 AND deleted_at IS NULL",
        )
        .bind(user_id)
        .bind(task_id)
        .bind(&now)
        .execute(&self.pool)
        .await?;
        if res.rows_affected() == 0 {
            return Err(AppError::NotFound("找不到指定任务".into()));
        }
        self.get_task(user_id, task_id).await
    }

    pub async fn restore_task(&self, user_id: Uuid, task_id: &str) -> AppResult<TaskDto> {
        let now = now_rfc3339();
        let res = sqlx::query(
            "UPDATE tv_tasks SET deleted_at = NULL, updated_at = $3
             WHERE user_id = $1 AND id = $2 AND deleted_at IS NOT NULL",
        )
        .bind(user_id)
        .bind(task_id)
        .bind(&now)
        .execute(&self.pool)
        .await?;
        if res.rows_affected() == 0 {
            return Err(AppError::NotFound("回收站中找不到该任务".into()));
        }
        self.get_task(user_id, task_id).await
    }

    pub async fn purge_task(&self, user_id: Uuid, task_id: &str) -> AppResult<()> {
        let res = sqlx::query(
            "DELETE FROM tv_tasks WHERE user_id = $1 AND id = $2 AND deleted_at IS NOT NULL",
        )
        .bind(user_id)
        .bind(task_id)
        .execute(&self.pool)
        .await?;
        if res.rows_affected() == 0 {
            return Err(AppError::NotFound("回收站中找不到该任务".into()));
        }
        Ok(())
    }

    pub async fn empty_trash(&self, user_id: Uuid, kind: TrashKind) -> AppResult<usize> {
        let sql = match kind {
            TrashKind::Task => "DELETE FROM tv_tasks WHERE user_id = $1 AND deleted_at IS NOT NULL",
            TrashKind::Note => "DELETE FROM tv_notes WHERE user_id = $1 AND deleted_at IS NOT NULL",
        };
        let res = sqlx::query(sql).bind(user_id).execute(&self.pool).await?;
        Ok(res.rows_affected() as usize)
    }

    pub async fn purge_expired_trash(&self, user_id: Uuid) -> AppResult<usize> {
        let cutoff = (shanghai_now() - Duration::days(TRASH_RETENTION_DAYS)).to_rfc3339();
        let mut tx = self.pool.begin().await?;
        let res_tasks = sqlx::query(
            "DELETE FROM tv_tasks
             WHERE user_id = $1 AND deleted_at IS NOT NULL AND deleted_at::timestamptz <= $2::timestamptz",
        )
        .bind(user_id)
        .bind(&cutoff)
        .execute(&mut *tx)
        .await?;
        let res_notes = sqlx::query(
            "DELETE FROM tv_notes
             WHERE user_id = $1 AND deleted_at IS NOT NULL AND deleted_at::timestamptz <= $2::timestamptz",
        )
        .bind(user_id)
        .bind(&cutoff)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok((res_tasks.rows_affected() + res_notes.rows_affected()) as usize)
    }

    // ---- Drafts ----

    pub async fn list_drafts(&self, user_id: Uuid) -> AppResult<Vec<DraftDto>> {
        let rows = sqlx::query(
            "SELECT id, title, note, mode, tag_id, priority, duration, start_min, date_start, date_end, updated_at
             FROM tv_drafts WHERE user_id = $1 ORDER BY updated_at DESC",
        )
        .bind(user_id)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| DraftDto {
                id: r.get(0),
                title: r.get(1),
                note: r.get(2),
                mode: r.get(3),
                tag_id: r.get(4),
                priority: r.get(5),
                duration: r.get(6),
                start_min: r.get(7),
                date_start: r.get(8),
                date_end: r.get(9),
                updated_at: r.get(10),
            })
            .collect())
    }

    pub async fn upsert_draft(&self, user_id: Uuid, input: DraftInput) -> AppResult<DraftDto> {
        let mode = ScheduleMode::parse(&input.mode)?;
        let priority = Priority::parse(&input.priority)?;
        let today = shanghai_today_str();
        let date_start = if input.date_start.trim().is_empty() {
            today
        } else {
            validate_date(&input.date_start, "草稿开始日期")?;
            input.date_start
        };
        let date_end = if mode != ScheduleMode::Flex || input.date_end.trim().is_empty() {
            date_start.clone()
        } else {
            let d_start = validate_date(&date_start, "草稿开始日期")?;
            let d_end = validate_date(&input.date_end, "草稿结束日期")?;
            if d_end < d_start {
                date_start.clone()
            } else {
                input.date_end
            }
        };
        let id = input
            .id
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| format!("d-{}", Uuid::new_v4()));
        let title = if input.title.trim().is_empty() {
            "（未命名草稿）".to_string()
        } else {
            input.title.trim().to_string()
        };
        let duration = clamp_duration(input.duration);
        let start_min = clamp_start_min(input.start_min);
        let updated_at = now_rfc3339();
        sqlx::query(
            "INSERT INTO tv_drafts (user_id, id, title, note, mode, tag_id, priority, duration, start_min, date_start, date_end, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
             ON CONFLICT (user_id, id) DO UPDATE SET
               title = EXCLUDED.title, note = EXCLUDED.note, mode = EXCLUDED.mode, tag_id = EXCLUDED.tag_id,
               priority = EXCLUDED.priority, duration = EXCLUDED.duration, start_min = EXCLUDED.start_min,
               date_start = EXCLUDED.date_start, date_end = EXCLUDED.date_end, updated_at = EXCLUDED.updated_at",
        )
        .bind(user_id)
        .bind(&id)
        .bind(&title)
        .bind(&input.note)
        .bind(mode.as_str())
        .bind(&input.tag_id)
        .bind(priority.as_str())
        .bind(duration)
        .bind(start_min)
        .bind(&date_start)
        .bind(&date_end)
        .bind(&updated_at)
        .execute(&self.pool)
        .await?;
        Ok(DraftDto {
            id,
            title,
            note: input.note,
            mode: mode.as_str().to_string(),
            tag_id: input.tag_id,
            priority: priority.as_str().to_string(),
            duration,
            start_min,
            date_start,
            date_end,
            updated_at,
        })
    }

    pub async fn delete_draft(&self, user_id: Uuid, draft_id: &str) -> AppResult<()> {
        sqlx::query("DELETE FROM tv_drafts WHERE user_id = $1 AND id = $2")
            .bind(user_id)
            .bind(draft_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    // ---- Pomodoro Sessions & Stats ----

    pub async fn pomodoro_target_done(
        &self,
        user_id: Uuid,
        id: &str,
        subtask_id: Option<&str>,
    ) -> bool {
        if let Ok(task) = self.get_task(user_id, id).await {
            return task.deleted_at.is_some()
                || task.cancelled_at.is_some()
                || match subtask_id {
                    Some(sub) => task
                        .subtasks
                        .iter()
                        .find(|item| item.id == sub)
                        .is_none_or(|item| item.done),
                    None => task.done,
                };
        }
        sqlx::query_scalar::<_, String>(
            "SELECT record_json FROM tv_recurring_occurrences WHERE user_id = $1 AND id = $2",
        )
        .bind(user_id)
        .bind(id)
        .fetch_optional(&self.pool)
        .await
        .ok()
        .flatten()
        .and_then(|json| {
            serde_json::from_str::<crate::models::RecurringOccurrenceRecord>(&json).ok()
        })
        .is_some_and(|record| record.occurrence.done || record.occurrence.skipped)
    }

    pub async fn insert_pomodoro_session(
        &self,
        user_id: Uuid,
        session: &PomodoroSession,
    ) -> AppResult<String> {
        let date = validate_date(&session.date, "专注日期")?;
        if session.actual_seconds == 0 || session.planned_minutes == 0 {
            return Err(AppError::Schema("专注时长必须大于零".into()));
        }
        for id in [&session.task_id, &session.subtask_id].into_iter().flatten() {
            if id.trim().is_empty() {
                return Err(AppError::Schema("专注绑定的任务编号不能为空".into()));
            }
        }
        for timestamp in [&session.started_at, &session.ended_at] {
            chrono::DateTime::parse_from_rfc3339(timestamp)
                .map_err(|_| AppError::Schema("专注时间必须为 RFC3339 格式".into()))?;
        }
        let id = Uuid::new_v4().to_string();
        sqlx::query(
            "INSERT INTO tv_pomodoro_sessions
                (user_id, id, date, phase, task_id, subtask_id, task_title_snapshot, planned_minutes,
                 actual_seconds, started_at, ended_at, completed)
             VALUES ($1, $2, $3, 'focus', $4, $5, $6, $7, $8, $9, $10, TRUE)",
        )
        .bind(user_id)
        .bind(&id)
        .bind(date.to_string())
        .bind(&session.task_id)
        .bind(&session.subtask_id)
        .bind(&session.task_title_snapshot)
        .bind(i64::from(session.planned_minutes))
        .bind(i64::from(session.actual_seconds))
        .bind(&session.started_at)
        .bind(&session.ended_at)
        .execute(&self.pool)
        .await?;
        Ok(id)
    }

    pub async fn update_pomodoro_session_duration(
        &self,
        user_id: Uuid,
        id: &str,
        actual_seconds: u32,
        ended_at: &str,
    ) -> AppResult<()> {
        if id.trim().is_empty() || actual_seconds == 0 {
            return Err(AppError::Schema("专注会话更新参数无效".into()));
        }
        chrono::DateTime::parse_from_rfc3339(ended_at)
            .map_err(|_| AppError::Schema("专注时间必须为 RFC3339 格式".into()))?;
        sqlx::query(
            "UPDATE tv_pomodoro_sessions SET actual_seconds = $1, ended_at = $2
             WHERE user_id = $3 AND id = $4",
        )
        .bind(i64::from(actual_seconds))
        .bind(ended_at)
        .bind(user_id)
        .bind(id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn list_pomodoro_daily_stats(
        &self,
        user_id: Uuid,
        from_date: &str,
        to_date: &str,
    ) -> AppResult<Vec<PomodoroDailyStatDto>> {
        let start = validate_date(from_date, "起始日期")?;
        let end = validate_date(to_date, "结束日期")?;
        if end < start {
            return Err(AppError::Schema("结束日期不能早于起始日期".into()));
        }
        let rows = sqlx::query(
            "SELECT date, COUNT(*)::BIGINT, (COALESCE(SUM(actual_seconds), 0) / 60)::BIGINT
             FROM tv_pomodoro_sessions
             WHERE user_id = $1 AND date BETWEEN $2 AND $3 AND phase = 'focus' AND completed = TRUE
             GROUP BY date ORDER BY date",
        )
        .bind(user_id)
        .bind(start.to_string())
        .bind(end.to_string())
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| PomodoroDailyStatDto {
                date: r.get(0),
                completed_count: r.get::<i64, _>(1).max(0) as u32,
                focus_minutes: r.get::<i64, _>(2).max(0) as u32,
            })
            .collect())
    }

    pub async fn pomodoro_target_stats(
        &self,
        user_id: Uuid,
        today: &str,
    ) -> AppResult<Vec<PomodoroTargetStat>> {
        let date = validate_date(today, "专注日期")?;
        let rows = sqlx::query(
            "SELECT task_id, subtask_id,
                    COUNT(*)::BIGINT,
                    COALESCE(SUM(actual_seconds), 0)::BIGINT,
                    SUM(CASE WHEN date = $2 THEN 1 ELSE 0 END)::BIGINT,
                    COALESCE(SUM(CASE WHEN date = $2 THEN actual_seconds ELSE 0 END), 0)::BIGINT
             FROM tv_pomodoro_sessions
             WHERE user_id = $1 AND phase = 'focus' AND completed = TRUE AND task_id IS NOT NULL
             GROUP BY task_id, subtask_id",
        )
        .bind(user_id)
        .bind(date.to_string())
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| PomodoroTargetStat {
                task_id: r.get(0),
                subtask_id: r.get(1),
                count: r.get::<i64, _>(2).max(0) as u64,
                seconds: r.get::<i64, _>(3).max(0) as u64,
                today_count: r.get::<i64, _>(4).max(0) as u64,
                today_seconds: r.get::<i64, _>(5).max(0) as u64,
            })
            .collect())
    }

    pub async fn pomodoro_history(
        &self,
        user_id: Uuid,
        scope: PomodoroScope,
    ) -> AppResult<Vec<PomodoroSession>> {
        let rows = match scope {
            PomodoroScope::Task { task_id } => {
                sqlx::query(
                    "SELECT date, task_id, subtask_id, task_title_snapshot, planned_minutes, actual_seconds, started_at, ended_at
                     FROM tv_pomodoro_sessions
                     WHERE user_id = $1 AND phase = 'focus' AND completed = TRUE AND task_id = $2
                     ORDER BY date DESC, ended_at DESC, id",
                )
                .bind(user_id)
                .bind(task_id)
                .fetch_all(&self.pool)
                .await?
            }
            PomodoroScope::Period { from, to } => {
                let start = validate_date(&from, "起始日期")?;
                let end = validate_date(&to, "结束日期")?;
                if end < start {
                    return Err(AppError::Schema("结束日期不能早于起始日期".into()));
                }
                sqlx::query(
                    "SELECT date, task_id, subtask_id, task_title_snapshot, planned_minutes, actual_seconds, started_at, ended_at
                     FROM tv_pomodoro_sessions
                     WHERE user_id = $1 AND phase = 'focus' AND completed = TRUE AND date BETWEEN $2 AND $3
                     ORDER BY date DESC, ended_at DESC, id",
                )
                .bind(user_id)
                .bind(start.to_string())
                .bind(end.to_string())
                .fetch_all(&self.pool)
                .await?
            }
        };
        Ok(rows
            .into_iter()
            .map(|r| PomodoroSession {
                date: r.get(0),
                task_id: r.get(1),
                subtask_id: r.get(2),
                task_title_snapshot: r.get(3),
                planned_minutes: r.get::<i64, _>(4).max(0) as u32,
                actual_seconds: r.get::<i64, _>(5).max(0) as u32,
                started_at: r.get(6),
                ended_at: r.get(7),
            })
            .collect())
    }

    // ---- Backup Export & Restore (Portable Format, Strictly User-Scoped) ----

    pub async fn export_backup(&self, user_id: Uuid) -> AppResult<WorkspaceBackup> {
        let mut tx = self.pool.begin().await?;
        let mut data: BTreeMap<String, Vec<Vec<BackupCell>>> = BTreeMap::new();

        let tags = sqlx::query(
            "SELECT id, name, color, sort_order, created_at, parent_id FROM tv_tags WHERE user_id = $1 ORDER BY sort_order, created_at",
        )
        .bind(user_id)
        .fetch_all(&mut *tx)
        .await?;
        data.insert(
            "tags".into(),
            tags.into_iter()
                .map(|r| {
                    vec![
                        BackupCell::Text(r.get(0)),
                        BackupCell::Text(r.get(1)),
                        BackupCell::Text(r.get(2)),
                        BackupCell::Integer(r.get(3)),
                        BackupCell::Text(r.get(4)),
                        BackupCell::Text(r.get(5)),
                    ]
                })
                .collect(),
        );

        let tasks = sqlx::query(
            "SELECT id, title, note, mode, tag_id, priority, done, date, start_min, duration, date_start, date_end, deleted_at, created_at, updated_at, cancelled_at
             FROM tv_tasks WHERE user_id = $1 ORDER BY created_at, id",
        )
        .bind(user_id)
        .fetch_all(&mut *tx)
        .await?;
        data.insert(
            "tasks".into(),
            tasks
                .into_iter()
                .map(|r| {
                    vec![
                        BackupCell::Text(r.get(0)),
                        BackupCell::Text(r.get(1)),
                        BackupCell::Text(r.get(2)),
                        BackupCell::Text(r.get(3)),
                        BackupCell::Text(r.get(4)),
                        BackupCell::Text(r.get(5)),
                        BackupCell::Integer(i64::from(r.get::<bool, _>(6))),
                        BackupCell::Text(r.get(7)),
                        BackupCell::Integer(r.get(8)),
                        BackupCell::Integer(r.get(9)),
                        BackupCell::Text(r.get(10)),
                        BackupCell::Text(r.get(11)),
                        r.get::<Option<String>, _>(12)
                            .map_or(BackupCell::Null, BackupCell::Text),
                        BackupCell::Text(r.get(13)),
                        BackupCell::Text(r.get(14)),
                        r.get::<Option<String>, _>(15)
                            .map_or(BackupCell::Null, BackupCell::Text),
                    ]
                })
                .collect(),
        );

        let subtasks = sqlx::query(
            "SELECT id, task_id, text, done, sort_order, completed_at, scheduled_date, scheduled_start_min, scheduled_duration, auto_completed_by_parent
             FROM tv_task_subtasks WHERE user_id = $1 ORDER BY task_id, sort_order, id",
        )
        .bind(user_id)
        .fetch_all(&mut *tx)
        .await?;
        data.insert(
            "task_subtasks".into(),
            subtasks
                .into_iter()
                .map(|r| {
                    vec![
                        BackupCell::Text(r.get(0)),
                        BackupCell::Text(r.get(1)),
                        BackupCell::Text(r.get(2)),
                        BackupCell::Integer(i64::from(r.get::<bool, _>(3))),
                        BackupCell::Integer(r.get(4)),
                        r.get::<Option<String>, _>(5)
                            .map_or(BackupCell::Null, BackupCell::Text),
                        r.get::<Option<String>, _>(6)
                            .map_or(BackupCell::Null, BackupCell::Text),
                        r.get::<Option<i64>, _>(7)
                            .map_or(BackupCell::Null, BackupCell::Integer),
                        r.get::<Option<i64>, _>(8)
                            .map_or(BackupCell::Null, BackupCell::Integer),
                        BackupCell::Integer(i64::from(r.get::<bool, _>(9))),
                    ]
                })
                .collect(),
        );

        let drafts = sqlx::query(
            "SELECT id, title, note, mode, tag_id, priority, duration, start_min, date_start, date_end, updated_at
             FROM tv_drafts WHERE user_id = $1 ORDER BY updated_at, id",
        )
        .bind(user_id)
        .fetch_all(&mut *tx)
        .await?;
        data.insert(
            "drafts".into(),
            drafts
                .into_iter()
                .map(|r| {
                    vec![
                        BackupCell::Text(r.get(0)),
                        BackupCell::Text(r.get(1)),
                        BackupCell::Text(r.get(2)),
                        BackupCell::Text(r.get(3)),
                        BackupCell::Text(r.get(4)),
                        BackupCell::Text(r.get(5)),
                        BackupCell::Integer(r.get(6)),
                        BackupCell::Integer(r.get(7)),
                        BackupCell::Text(r.get(8)),
                        BackupCell::Text(r.get(9)),
                        BackupCell::Text(r.get(10)),
                    ]
                })
                .collect(),
        );

        let note_groups = sqlx::query(
            "SELECT id, name, sort_order, created_at, updated_at
             FROM tv_note_groups WHERE user_id = $1 ORDER BY sort_order, created_at, id",
        )
        .bind(user_id)
        .fetch_all(&mut *tx)
        .await?;
        data.insert(
            "note_groups".into(),
            note_groups
                .into_iter()
                .map(|r| {
                    vec![
                        BackupCell::Text(r.get(0)),
                        BackupCell::Text(r.get(1)),
                        BackupCell::Integer(r.get(2)),
                        BackupCell::Text(r.get(3)),
                        BackupCell::Text(r.get(4)),
                    ]
                })
                .collect(),
        );

        let notes = sqlx::query(
            "SELECT id, title, content, tag_id, pinned, linked_date, deleted_at, created_at, updated_at, group_id
             FROM tv_notes WHERE user_id = $1 ORDER BY created_at, id",
        )
        .bind(user_id)
        .fetch_all(&mut *tx)
        .await?;
        data.insert(
            "notes".into(),
            notes
                .into_iter()
                .map(|r| {
                    vec![
                        BackupCell::Text(r.get(0)),
                        BackupCell::Text(r.get(1)),
                        BackupCell::Text(r.get(2)),
                        BackupCell::Text(r.get(3)),
                        BackupCell::Integer(i64::from(r.get::<bool, _>(4))),
                        BackupCell::Text(r.get(5)),
                        r.get::<Option<String>, _>(6)
                            .map_or(BackupCell::Null, BackupCell::Text),
                        BackupCell::Text(r.get(7)),
                        BackupCell::Text(r.get(8)),
                        BackupCell::Text(r.get(9)),
                    ]
                })
                .collect(),
        );

        let rules = sqlx::query(
            "SELECT id, title, note, tag_id, priority, frequency, weekdays_json, month_day, mode, start_min, duration, starts_on, ends_on, active, archived, created_at, updated_at, interval_count, subtasks_json
             FROM tv_recurring_rules WHERE user_id = $1 ORDER BY created_at, id",
        )
        .bind(user_id)
        .fetch_all(&mut *tx)
        .await?;
        data.insert(
            "recurring_rules".into(),
            rules
                .into_iter()
                .map(|r| {
                    vec![
                        BackupCell::Text(r.get(0)),
                        BackupCell::Text(r.get(1)),
                        BackupCell::Text(r.get(2)),
                        BackupCell::Text(r.get(3)),
                        BackupCell::Text(r.get(4)),
                        BackupCell::Text(r.get(5)),
                        BackupCell::Text(r.get(6)),
                        r.get::<Option<i64>, _>(7)
                            .map_or(BackupCell::Null, BackupCell::Integer),
                        BackupCell::Text(r.get(8)),
                        r.get::<Option<i64>, _>(9)
                            .map_or(BackupCell::Null, BackupCell::Integer),
                        BackupCell::Integer(r.get(10)),
                        BackupCell::Text(r.get(11)),
                        r.get::<Option<String>, _>(12)
                            .map_or(BackupCell::Null, BackupCell::Text),
                        BackupCell::Integer(i64::from(r.get::<bool, _>(13))),
                        BackupCell::Integer(i64::from(r.get::<bool, _>(14))),
                        BackupCell::Text(r.get(15)),
                        BackupCell::Text(r.get(16)),
                        BackupCell::Integer(r.get(17)),
                        BackupCell::Text(r.get(18)),
                    ]
                })
                .collect(),
        );

        let occs = sqlx::query(
            "SELECT id, rule_id, occurrence_date, record_json
             FROM tv_recurring_occurrences WHERE user_id = $1 ORDER BY occurrence_date, id",
        )
        .bind(user_id)
        .fetch_all(&mut *tx)
        .await?;
        data.insert(
            "recurring_occurrences".into(),
            occs.into_iter()
                .map(|r| {
                    vec![
                        BackupCell::Text(r.get(0)),
                        BackupCell::Text(r.get(1)),
                        BackupCell::Text(r.get(2)),
                        BackupCell::Text(r.get(3)),
                    ]
                })
                .collect(),
        );

        let sessions = sqlx::query(
            "SELECT id, date, phase, task_id, subtask_id, task_title_snapshot, planned_minutes, actual_seconds, started_at, ended_at, completed
             FROM tv_pomodoro_sessions WHERE user_id = $1 ORDER BY started_at, id",
        )
        .bind(user_id)
        .fetch_all(&mut *tx)
        .await?;
        data.insert(
            "pomodoro_sessions".into(),
            sessions
                .into_iter()
                .map(|r| {
                    vec![
                        BackupCell::Text(r.get(0)),
                        BackupCell::Text(r.get(1)),
                        BackupCell::Text(r.get(2)),
                        r.get::<Option<String>, _>(3)
                            .map_or(BackupCell::Null, BackupCell::Text),
                        r.get::<Option<String>, _>(4)
                            .map_or(BackupCell::Null, BackupCell::Text),
                        r.get::<Option<String>, _>(5)
                            .map_or(BackupCell::Null, BackupCell::Text),
                        BackupCell::Integer(r.get(6)),
                        BackupCell::Integer(r.get(7)),
                        BackupCell::Text(r.get(8)),
                        BackupCell::Text(r.get(9)),
                        BackupCell::Integer(i64::from(r.get::<bool, _>(10))),
                    ]
                })
                .collect(),
        );

        tx.commit().await?;
        Ok(WorkspaceBackup {
            format: FORMAT_TIME_VIEWER.into(),
            version: BACKUP_VERSION,
            exported_at: now_rfc3339(),
            data,
        })
    }

    pub async fn restore_backup(&self, user_id: Uuid, backup: &WorkspaceBackup) -> AppResult<()> {
        let mut tx = self.pool.begin().await?;
        for table in [
            "tv_pomodoro_sessions",
            "tv_recurring_occurrences",
            "tv_recurring_rules",
            "tv_notes",
            "tv_note_groups",
            "tv_drafts",
            "tv_task_subtasks",
            "tv_tasks",
            "tv_tags",
        ] {
            sqlx::query(&format!("DELETE FROM {table} WHERE user_id = $1"))
                .bind(user_id)
                .execute(&mut *tx)
                .await?;
        }

        fn str_cell(c: &BackupCell) -> AppResult<&str> {
            match c {
                BackupCell::Text(s) => Ok(s.as_str()),
                _ => Err(AppError::Domain("备份文本字段类型不匹配".into())),
            }
        }
        fn opt_str(c: &BackupCell) -> AppResult<Option<&str>> {
            match c {
                BackupCell::Null => Ok(None),
                BackupCell::Text(s) => Ok(Some(s.as_str())),
                _ => Err(AppError::Domain("备份可空文本字段类型不匹配".into())),
            }
        }
        fn int_cell(c: &BackupCell) -> AppResult<i64> {
            match c {
                BackupCell::Integer(n) => Ok(*n),
                _ => Err(AppError::Domain("备份整数字段类型不匹配".into())),
            }
        }
        fn opt_int(c: &BackupCell) -> AppResult<Option<i64>> {
            match c {
                BackupCell::Null => Ok(None),
                BackupCell::Integer(n) => Ok(Some(*n)),
                _ => Err(AppError::Domain("备份可空整数字段类型不匹配".into())),
            }
        }

        for raw in backup.data.get("tags").map(Vec::as_slice).unwrap_or(&[]) {
            let r = normalize_backup_row("tags", 6, raw)?;
            sqlx::query("INSERT INTO tv_tags (user_id, id, name, color, sort_order, created_at, parent_id) VALUES ($1,$2,$3,$4,$5,$6,$7)")
                .bind(user_id)
                .bind(str_cell(&r[0])?)
                .bind(str_cell(&r[1])?)
                .bind(str_cell(&r[2])?)
                .bind(int_cell(&r[3])?)
                .bind(str_cell(&r[4])?)
                .bind(str_cell(&r[5])?)
                .execute(&mut *tx)
                .await?;
        }

        for raw in backup.data.get("tasks").map(Vec::as_slice).unwrap_or(&[]) {
            let r = normalize_backup_row("tasks", 16, raw)?;
            sqlx::query(
                "INSERT INTO tv_tasks (user_id, id, title, note, mode, tag_id, priority, done, date, start_min, duration, date_start, date_end, deleted_at, created_at, updated_at, cancelled_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)",
            )
            .bind(user_id)
            .bind(str_cell(&r[0])?)
            .bind(str_cell(&r[1])?)
            .bind(str_cell(&r[2])?)
            .bind(str_cell(&r[3])?)
            .bind(str_cell(&r[4])?)
            .bind(str_cell(&r[5])?)
            .bind(int_cell(&r[6])? != 0)
            .bind(str_cell(&r[7])?)
            .bind(int_cell(&r[8])?)
            .bind(int_cell(&r[9])?)
            .bind(str_cell(&r[10])?)
            .bind(str_cell(&r[11])?)
            .bind(opt_str(&r[12])?)
            .bind(str_cell(&r[13])?)
            .bind(str_cell(&r[14])?)
            .bind(opt_str(&r[15])?)
            .execute(&mut *tx)
            .await?;
        }

        for raw in backup
            .data
            .get("task_subtasks")
            .map(Vec::as_slice)
            .unwrap_or(&[])
        {
            let r = normalize_backup_row("task_subtasks", 10, raw)?;
            sqlx::query(
                "INSERT INTO tv_task_subtasks (user_id, id, task_id, text, done, sort_order, completed_at, scheduled_date, scheduled_start_min, scheduled_duration, auto_completed_by_parent)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
            )
            .bind(user_id)
            .bind(str_cell(&r[0])?)
            .bind(str_cell(&r[1])?)
            .bind(str_cell(&r[2])?)
            .bind(int_cell(&r[3])? != 0)
            .bind(int_cell(&r[4])?)
            .bind(opt_str(&r[5])?)
            .bind(opt_str(&r[6])?)
            .bind(opt_int(&r[7])?)
            .bind(opt_int(&r[8])?)
            .bind(int_cell(&r[9])? != 0)
            .execute(&mut *tx)
            .await?;
        }

        for raw in backup.data.get("drafts").map(Vec::as_slice).unwrap_or(&[]) {
            let r = normalize_backup_row("drafts", 11, raw)?;
            sqlx::query(
                "INSERT INTO tv_drafts (user_id, id, title, note, mode, tag_id, priority, duration, start_min, date_start, date_end, updated_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
            )
            .bind(user_id)
            .bind(str_cell(&r[0])?)
            .bind(str_cell(&r[1])?)
            .bind(str_cell(&r[2])?)
            .bind(str_cell(&r[3])?)
            .bind(str_cell(&r[4])?)
            .bind(str_cell(&r[5])?)
            .bind(int_cell(&r[6])?)
            .bind(int_cell(&r[7])?)
            .bind(str_cell(&r[8])?)
            .bind(str_cell(&r[9])?)
            .bind(str_cell(&r[10])?)
            .execute(&mut *tx)
            .await?;
        }

        for raw in backup
            .data
            .get("note_groups")
            .map(Vec::as_slice)
            .unwrap_or(&[])
        {
            let r = normalize_backup_row("note_groups", 5, raw)?;
            sqlx::query(
                "INSERT INTO tv_note_groups (user_id, id, name, sort_order, created_at, updated_at)
                 VALUES ($1,$2,$3,$4,$5,$6)",
            )
            .bind(user_id)
            .bind(str_cell(&r[0])?)
            .bind(str_cell(&r[1])?)
            .bind(int_cell(&r[2])?)
            .bind(str_cell(&r[3])?)
            .bind(str_cell(&r[4])?)
            .execute(&mut *tx)
            .await?;
        }

        for raw in backup.data.get("notes").map(Vec::as_slice).unwrap_or(&[]) {
            let r = normalize_backup_row("notes", 10, raw)?;
            sqlx::query(
                "INSERT INTO tv_notes (user_id, id, title, content, tag_id, pinned, linked_date, deleted_at, created_at, updated_at, group_id)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
            )
            .bind(user_id)
            .bind(str_cell(&r[0])?)
            .bind(str_cell(&r[1])?)
            .bind(str_cell(&r[2])?)
            .bind(str_cell(&r[3])?)
            .bind(int_cell(&r[4])? != 0)
            .bind(str_cell(&r[5])?)
            .bind(opt_str(&r[6])?)
            .bind(str_cell(&r[7])?)
            .bind(str_cell(&r[8])?)
            .bind(str_cell(&r[9])?)
            .execute(&mut *tx)
            .await?;
        }

        for raw in backup
            .data
            .get("recurring_rules")
            .map(Vec::as_slice)
            .unwrap_or(&[])
        {
            let r = normalize_backup_row("recurring_rules", 19, raw)?;
            sqlx::query(
                "INSERT INTO tv_recurring_rules (user_id, id, title, note, tag_id, priority, frequency, weekdays_json, month_day, mode, start_min, duration, starts_on, ends_on, active, archived, created_at, updated_at, interval_count, subtasks_json)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)",
            )
            .bind(user_id)
            .bind(str_cell(&r[0])?)
            .bind(str_cell(&r[1])?)
            .bind(str_cell(&r[2])?)
            .bind(str_cell(&r[3])?)
            .bind(str_cell(&r[4])?)
            .bind(str_cell(&r[5])?)
            .bind(str_cell(&r[6])?)
            .bind(opt_int(&r[7])?)
            .bind(str_cell(&r[8])?)
            .bind(opt_int(&r[9])?)
            .bind(int_cell(&r[10])?)
            .bind(str_cell(&r[11])?)
            .bind(opt_str(&r[12])?)
            .bind(int_cell(&r[13])? != 0)
            .bind(int_cell(&r[14])? != 0)
            .bind(str_cell(&r[15])?)
            .bind(str_cell(&r[16])?)
            .bind(int_cell(&r[17])?)
            .bind(str_cell(&r[18])?)
            .execute(&mut *tx)
            .await?;
        }

        for raw in backup
            .data
            .get("recurring_occurrences")
            .map(Vec::as_slice)
            .unwrap_or(&[])
        {
            let r = normalize_backup_row("recurring_occurrences", 4, raw)?;
            sqlx::query(
                "INSERT INTO tv_recurring_occurrences (user_id, id, rule_id, occurrence_date, record_json)
                 VALUES ($1,$2,$3,$4,$5)",
            )
            .bind(user_id)
            .bind(str_cell(&r[0])?)
            .bind(str_cell(&r[1])?)
            .bind(str_cell(&r[2])?)
            .bind(str_cell(&r[3])?)
            .execute(&mut *tx)
            .await?;
        }

        for raw in backup
            .data
            .get("pomodoro_sessions")
            .map(Vec::as_slice)
            .unwrap_or(&[])
        {
            let r = normalize_backup_row("pomodoro_sessions", 11, raw)?;
            sqlx::query(
                "INSERT INTO tv_pomodoro_sessions (user_id, id, date, phase, task_id, subtask_id, task_title_snapshot, planned_minutes, actual_seconds, started_at, ended_at, completed)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
            )
            .bind(user_id)
            .bind(str_cell(&r[0])?)
            .bind(str_cell(&r[1])?)
            .bind(str_cell(&r[2])?)
            .bind(opt_str(&r[3])?)
            .bind(opt_str(&r[4])?)
            .bind(opt_str(&r[5])?)
            .bind(int_cell(&r[6])?)
            .bind(int_cell(&r[7])?)
            .bind(str_cell(&r[8])?)
            .bind(str_cell(&r[9])?)
            .bind(int_cell(&r[10])? != 0)
            .execute(&mut *tx)
            .await?;
        }

        tx.commit().await?;
        Ok(())
    }
}
