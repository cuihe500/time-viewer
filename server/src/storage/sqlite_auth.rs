//! SQLite authentication, session, invite code, and shared holiday cache store (<DATA_DIR>/auth.sqlite3).

use std::fs;
use std::path::Path;

use chrono::{Duration, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

use crate::auth::{generate_invite_code, hash_password};
use crate::domain::{validate_display_name, validate_password, validate_username};
use crate::error::{AppError, AppResult};
use crate::holiday_calendar::{Annual, CalendarState, Snapshot as HolidaySnapshot};
use crate::models::{InviteCodeDto, UserDto, UserRecord};

const AUTH_SCHEMA_SQL: &str = r#"
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

    CREATE TABLE IF NOT EXISTS invite_codes (
        code TEXT PRIMARY KEY,
        created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        note TEXT NOT NULL DEFAULT '',
        used_by TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
        used_at TEXT NULL,
        expires_at TEXT NULL,
        revoked INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS holiday_calendar_years (
        year INTEGER PRIMARY KEY,
        package_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS holiday_calendar_metadata (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        state_json TEXT NOT NULL
    );
"#;

pub struct SqliteAuthDb {
    conn: Connection,
    pub holiday_state: CalendarState,
}

impl SqliteAuthDb {
    pub fn open(path: &Path) -> AppResult<Self> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| AppError::Internal(format!("无法创建数据目录：{e}")))?;
        }
        let conn = Connection::open(path)?;
        conn.execute_batch(AUTH_SCHEMA_SQL)?;
        let holiday_state = Self::load_holiday_state(&conn)?;
        Ok(Self {
            conn,
            holiday_state,
        })
    }

    fn load_holiday_state(conn: &Connection) -> AppResult<CalendarState> {
        let metadata: Option<String> = conn
            .query_row(
                "SELECT state_json FROM holiday_calendar_metadata WHERE id = 1",
                [],
                |r| r.get(0),
            )
            .optional()?;
        let mut stmt =
            conn.prepare("SELECT year, package_json FROM holiday_calendar_years ORDER BY year")?;
        let years = stmt
            .query_map([], |r| Ok((r.get::<_, i32>(0)?, r.get::<_, String>(1)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(CalendarState::hydrate(metadata, years))
    }

    pub fn persist_holiday_metadata(&self) -> AppResult<()> {
        let json = self.holiday_state.metadata_json()?;
        self.conn.execute(
            "INSERT INTO holiday_calendar_metadata (id, state_json) VALUES (1, ?1)
             ON CONFLICT(id) DO UPDATE SET state_json = excluded.state_json",
            [json],
        )?;
        Ok(())
    }

    pub fn persist_holiday_years(&mut self, years: &[Annual]) -> AppResult<HolidaySnapshot> {
        let tx = self.conn.transaction()?;
        for annual in years {
            tx.execute(
                "INSERT INTO holiday_calendar_years (year, package_json) VALUES (?1, ?2)
                 ON CONFLICT(year) DO UPDATE SET package_json = excluded.package_json",
                params![annual.year, serde_json::to_string(annual)?],
            )?;
        }
        let meta = self.holiday_state.metadata_json()?;
        tx.execute(
            "INSERT INTO holiday_calendar_metadata (id, state_json) VALUES (1, ?1)
             ON CONFLICT(id) DO UPDATE SET state_json = excluded.state_json",
            [meta],
        )?;
        tx.commit()?;
        Ok(self.holiday_state.snapshot.clone())
    }

    pub fn user_count(&self) -> AppResult<i64> {
        Ok(self
            .conn
            .query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))?)
    }

    pub fn register_user(
        &mut self,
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

        let tx = self
            .conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let count: i64 = tx.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))?;
        let exists: bool = tx
            .query_row("SELECT 1 FROM users WHERE username = ?1", [&username], |_| {
                Ok(true)
            })
            .optional()?
            .unwrap_or(false);
        if exists {
            return Err(AppError::Conflict("该用户名已被注册".into()));
        }

        let role = if count == 0 { "admin" } else { "member" };
        let now = Utc::now().to_rfc3339();
        let user_id = Uuid::new_v4();

        let normalized_code = invite_code
            .map(|c| c.trim().to_ascii_uppercase())
            .filter(|c| !c.is_empty());

        if count > 0 && !allow_open_register {
            let Some(code) = normalized_code.as_deref() else {
                return Err(AppError::Forbidden("当前站点仅支持凭邀请码注册".into()));
            };
            let row: Option<(Option<String>, Option<String>, i64)> = tx
                .query_row(
                    "SELECT used_by, expires_at, revoked FROM invite_codes WHERE code = ?1",
                    [code],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()?;
            let Some((used_by, expires_at, revoked)) = row else {
                return Err(AppError::Forbidden("邀请码无效或不存在".into()));
            };
            if revoked != 0 || used_by.is_some() {
                return Err(AppError::Forbidden("该邀请码已被使用或已作废".into()));
            }
            if let Some(exp) = expires_at {
                if chrono::DateTime::parse_from_rfc3339(&exp)
                    .map(|dt| dt.with_timezone(&Utc) < Utc::now())
                    .unwrap_or(true)
                {
                    return Err(AppError::Forbidden("该邀请码已过期".into()));
                }
            }
        }

        tx.execute(
            "INSERT INTO users (id, username, display_name, password_hash, role, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
            params![
                user_id.to_string(),
                username,
                display_name,
                password_hash,
                role,
                now
            ],
        )?;

        if count > 0 {
            if let Some(code) = normalized_code.as_deref() {
                tx.execute(
                    "UPDATE invite_codes SET used_by = ?1, used_at = ?2 WHERE code = ?3 AND used_by IS NULL AND revoked = 0",
                    params![user_id.to_string(), now, code],
                )?;
            }
        }
        tx.commit()?;

        Ok(UserDto {
            id: user_id,
            username,
            display_name,
            role: role.to_string(),
            created_at: now,
        })
    }

    pub fn find_user_by_username(&self, username: &str) -> AppResult<Option<UserRecord>> {
        let username = username.trim().to_ascii_lowercase();
        let row = self
            .conn
            .query_row(
                "SELECT id, username, display_name, password_hash, role, created_at FROM users WHERE username = ?1",
                [username],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, String>(5)?,
                    ))
                },
            )
            .optional()?;
        match row {
            Some((id, username, display_name, password_hash, role, created_at)) => Ok(Some(
                UserRecord {
                    id: Uuid::parse_str(&id)
                        .map_err(|_| AppError::Internal("无效的用户 UUID".into()))?,
                    username,
                    display_name,
                    password_hash,
                    role,
                    created_at,
                },
            )),
            None => Ok(None),
        }
    }

    pub fn find_user_by_id(&self, user_id: Uuid) -> AppResult<Option<UserRecord>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, username, display_name, password_hash, role, created_at FROM users WHERE id = ?1",
                [user_id.to_string()],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, String>(5)?,
                    ))
                },
            )
            .optional()?;
        match row {
            Some((id, username, display_name, password_hash, role, created_at)) => Ok(Some(
                UserRecord {
                    id: Uuid::parse_str(&id)
                        .map_err(|_| AppError::Internal("无效的用户 UUID".into()))?,
                    username,
                    display_name,
                    password_hash,
                    role,
                    created_at,
                },
            )),
            None => Ok(None),
        }
    }

    pub fn create_session(
        &self,
        user_id: Uuid,
        token_hash: &str,
        ttl_days: i64,
    ) -> AppResult<()> {
        let now = Utc::now();
        let expires = now + Duration::days(ttl_days);
        self.conn.execute(
            "INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at, last_seen_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
            params![
                Uuid::new_v4().to_string(),
                user_id.to_string(),
                token_hash,
                expires.to_rfc3339(),
                now.to_rfc3339(),
            ],
        )?;
        Ok(())
    }

    pub fn get_user_by_session_hash(&self, token_hash: &str) -> AppResult<Option<UserDto>> {
        let row = self
            .conn
            .query_row(
                "SELECT u.id, u.username, u.display_name, u.role, u.created_at, s.expires_at
                 FROM sessions s JOIN users u ON u.id = s.user_id
                 WHERE s.token_hash = ?1",
                [token_hash],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, String>(5)?,
                    ))
                },
            )
            .optional()?;
        let Some((id, username, display_name, role, created_at, expires_at)) = row else {
            return Ok(None);
        };
        let expired = chrono::DateTime::parse_from_rfc3339(&expires_at)
            .map(|dt| dt.with_timezone(&Utc) < Utc::now())
            .unwrap_or(true);
        if expired {
            let _ = self
                .conn
                .execute("DELETE FROM sessions WHERE token_hash = ?1", [token_hash]);
            return Ok(None);
        }
        Ok(Some(UserDto {
            id: Uuid::parse_str(&id).map_err(|_| AppError::Internal("无效的用户 UUID".into()))?,
            username,
            display_name,
            role,
            created_at,
        }))
    }

    pub fn delete_session_by_hash(&self, token_hash: &str) -> AppResult<()> {
        self.conn
            .execute("DELETE FROM sessions WHERE token_hash = ?1", [token_hash])?;
        Ok(())
    }

    pub fn update_display_name(&self, user_id: Uuid, display_name: &str) -> AppResult<UserDto> {
        let user = self
            .find_user_by_id(user_id)?
            .ok_or_else(|| AppError::NotFound("找不到该用户".into()))?;
        let cleaned = validate_display_name(display_name, &user.username)?;
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "UPDATE users SET display_name = ?1, updated_at = ?2 WHERE id = ?3",
            params![cleaned, now, user_id.to_string()],
        )?;
        Ok(UserDto {
            id: user.id,
            username: user.username,
            display_name: cleaned,
            role: user.role,
            created_at: user.created_at,
        })
    }

    pub fn update_password_hash(&self, user_id: Uuid, password_hash: &str) -> AppResult<()> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "UPDATE users SET password_hash = ?1, updated_at = ?2 WHERE id = ?3",
            params![password_hash, now, user_id.to_string()],
        )?;
        Ok(())
    }

    pub fn list_users(&self) -> AppResult<Vec<UserDto>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, username, display_name, role, created_at FROM users ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
            ))
        })?;
        let mut users = Vec::new();
        for row in rows {
            let (id, username, display_name, role, created_at) = row?;
            users.push(UserDto {
                id: Uuid::parse_str(&id)
                    .map_err(|_| AppError::Internal("无效的用户 UUID".into()))?,
                username,
                display_name,
                role,
                created_at,
            });
        }
        Ok(users)
    }

    pub fn create_invite_code(
        &self,
        created_by: Uuid,
        note: &str,
        expires_in_days: Option<i64>,
    ) -> AppResult<InviteCodeDto> {
        let code = generate_invite_code();
        let now = Utc::now();
        let expires_at = expires_in_days
            .filter(|&d| d > 0)
            .map(|d| (now + Duration::days(d.clamp(1, 365))).to_rfc3339());
        let note = note.trim().chars().take(100).collect::<String>();
        let created_at = now.to_rfc3339();
        self.conn.execute(
            "INSERT INTO invite_codes (code, created_by, note, expires_at, revoked, created_at)
             VALUES (?1, ?2, ?3, ?4, 0, ?5)",
            params![code, created_by.to_string(), note, expires_at, created_at],
        )?;
        Ok(InviteCodeDto {
            code,
            note,
            created_by,
            used_by: None,
            used_by_username: None,
            used_at: None,
            expires_at,
            revoked: false,
            created_at,
        })
    }

    pub fn list_invite_codes(&self) -> AppResult<Vec<InviteCodeDto>> {
        let mut stmt = self.conn.prepare(
            "SELECT i.code, i.note, i.created_by, i.used_by, u.username, i.used_at, i.expires_at, i.revoked, i.created_at
             FROM invite_codes i
             LEFT JOIN users u ON u.id = i.used_by
             ORDER BY i.created_at DESC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, Option<String>>(3)?,
                r.get::<_, Option<String>>(4)?,
                r.get::<_, Option<String>>(5)?,
                r.get::<_, Option<String>>(6)?,
                r.get::<_, i64>(7)? != 0,
                r.get::<_, String>(8)?,
            ))
        })?;
        let mut list = Vec::new();
        for row in rows {
            let (
                code,
                note,
                created_by,
                used_by,
                used_by_username,
                used_at,
                expires_at,
                revoked,
                created_at,
            ) = row?;
            list.push(InviteCodeDto {
                code,
                note,
                created_by: Uuid::parse_str(&created_by)
                    .map_err(|_| AppError::Internal("无效的创建者 UUID".into()))?,
                used_by: used_by
                    .map(|s| Uuid::parse_str(&s))
                    .transpose()
                    .map_err(|_| AppError::Internal("无效的使用者 UUID".into()))?,
                used_by_username,
                used_at,
                expires_at,
                revoked,
                created_at,
            });
        }
        Ok(list)
    }

    pub fn revoke_invite_code(&self, code: &str) -> AppResult<()> {
        let normalized = code.trim().to_ascii_uppercase();
        let changed = self.conn.execute(
            "UPDATE invite_codes SET revoked = 1 WHERE code = ?1",
            [normalized],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound("找不到指定的邀请码".into()));
        }
        Ok(())
    }
}
