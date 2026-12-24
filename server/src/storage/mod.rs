//! Unified dual-engine storage facade supporting PostgreSQL (`PgStorage`) and Per-User SQLite (`SqliteStorage`).

pub mod pg;
mod pg_notes;
mod pg_recurring;
pub mod sqlite_auth;
pub mod sqlite_workspace;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use chrono::Utc;
use uuid::Uuid;

use crate::config::StorageConfig;
use crate::error::{AppError, AppResult};
use crate::holiday_calendar::Snapshot as HolidaySnapshot;
use crate::models::{
    DraftDto, DraftInput, InviteCodeDto, NoteDto, NoteGroupDto, NoteInput, PomodoroDailyStatDto,
    PomodoroScope, PomodoroSession, PomodoroTargetStat, PostponeRecurringOccurrenceInput,
    PostponeRecurringResultDto, RecurringOccurrenceDto, RecurringOccurrenceStateInput,
    RecurringRuleDto, RecurringRuleInput, RescheduleRecurringOccurrenceInput,
    RescheduleRecurringResultDto, SubtaskSchedule, TagDto, TaskDto, TaskInput, TaskScheduleChange,
    TrashKind, UndoPostponeRecurringOccurrenceInput, UndoRestartTaskInput, UserDto, UserRecord,
    WorkspaceBackup, WorkspaceSnapshotDto,
};
use pg::PgStorage;
use sqlite_auth::SqliteAuthDb;
use sqlite_workspace::SqliteWorkspace;

pub struct SqliteStorage {
    data_dir: PathBuf,
    auth: Mutex<SqliteAuthDb>,
    workspaces: Mutex<HashMap<Uuid, Arc<Mutex<SqliteWorkspace>>>>,
}

impl SqliteStorage {
    pub fn open(data_dir: PathBuf) -> AppResult<Self> {
        let auth_path = data_dir.join("auth.sqlite3");
        let auth = SqliteAuthDb::open(&auth_path)?;
        Ok(Self {
            data_dir,
            auth: Mutex::new(auth),
            workspaces: Mutex::new(HashMap::new()),
        })
    }

    fn user_workspace(&self, user_id: Uuid) -> AppResult<Arc<Mutex<SqliteWorkspace>>> {
        {
            let guard = self
                .workspaces
                .lock()
                .map_err(|_| AppError::Internal("工作区缓存锁不可用".into()))?;
            if let Some(ws) = guard.get(&user_id) {
                return Ok(Arc::clone(ws));
            }
        }
        let path = self.data_dir.join("users").join(format!("{user_id}.sqlite3"));
        let opened = Arc::new(Mutex::new(SqliteWorkspace::open(&path)?));
        let mut guard = self
            .workspaces
            .lock()
            .map_err(|_| AppError::Internal("工作区缓存锁不可用".into()))?;
        Ok(Arc::clone(
            guard.entry(user_id).or_insert_with(|| Arc::clone(&opened)),
        ))
    }

    fn with_workspace<T>(
        &self,
        user_id: Uuid,
        f: impl FnOnce(&mut SqliteWorkspace) -> AppResult<T>,
    ) -> AppResult<T> {
        let ws_arc = self.user_workspace(user_id)?;
        let mut ws = ws_arc
            .lock()
            .map_err(|_| AppError::Internal("用户工作区数据库锁不可用".into()))?;
        f(&mut ws)
    }

    fn with_auth<T>(&self, f: impl FnOnce(&mut SqliteAuthDb) -> AppResult<T>) -> AppResult<T> {
        let mut auth = self
            .auth
            .lock()
            .map_err(|_| AppError::Internal("认证数据库锁不可用".into()))?;
        f(&mut auth)
    }

    fn holiday_snapshot(&self) -> AppResult<HolidaySnapshot> {
        self.with_auth(|auth| Ok(auth.holiday_state.snapshot.clone()))
    }

    async fn refresh_holiday_calendar(
        &self,
        years: Vec<i32>,
        force: bool,
    ) -> AppResult<HolidaySnapshot> {
        let job = self.with_auth(|auth| {
            let job = auth.holiday_state.prepare_update(years, force, Utc::now())?;
            if job.is_some() {
                auth.persist_holiday_metadata()?;
            }
            Ok(job)
        })?;
        let Some(job) = job else {
            return self.holiday_snapshot();
        };
        let result = job.download().await;
        self.with_auth(|auth| {
            let years_to_save = auth.holiday_state.apply_download(result, Utc::now());
            if let Some(annuals) = years_to_save {
                auth.persist_holiday_years(&annuals)
            } else {
                auth.persist_holiday_metadata()?;
                Ok(auth.holiday_state.snapshot.clone())
            }
        })
    }
}

#[derive(Clone)]
pub enum Storage {
    Sqlite(Arc<SqliteStorage>),
    Postgres(Arc<PgStorage>),
}

impl Storage {
    pub async fn init(config: &StorageConfig) -> AppResult<Self> {
        match config {
            StorageConfig::Sqlite { data_dir } => {
                Ok(Self::Sqlite(Arc::new(SqliteStorage::open(data_dir.clone())?)))
            }
            StorageConfig::Postgres { database_url } => {
                Ok(Self::Postgres(Arc::new(PgStorage::connect(database_url).await?)))
            }
        }
    }

    pub fn driver_name(&self) -> &'static str {
        match self {
            Self::Sqlite(_) => "sqlite",
            Self::Postgres(_) => "postgres",
        }
    }

    pub async fn ping(&self) -> AppResult<()> {
        match self {
            Self::Sqlite(s) => s.with_auth(|a| {
                let _ = a.user_count()?;
                Ok(())
            }),
            Self::Postgres(p) => p.ping().await,
        }
    }

    // ---- Auth ----

    pub async fn user_count(&self) -> AppResult<i64> {
        match self {
            Self::Sqlite(s) => s.with_auth(|a| a.user_count()),
            Self::Postgres(p) => p.user_count().await,
        }
    }

    pub async fn register_user(
        &self,
        username: &str,
        display_name: Option<&str>,
        password: &str,
        invite_code: Option<&str>,
        allow_open_register: bool,
    ) -> AppResult<UserDto> {
        match self {
            Self::Sqlite(s) => {
                let user = s.with_auth(|a| {
                    a.register_user(
                        username,
                        display_name,
                        password,
                        invite_code,
                        allow_open_register,
                    )
                })?;
                // Eagerly initialize the user's isolated SQLite workspace file.
                let _ = s.user_workspace(user.id)?;
                Ok(user)
            }
            Self::Postgres(p) => {
                p.register_user(
                    username,
                    display_name,
                    password,
                    invite_code,
                    allow_open_register,
                )
                .await
            }
        }
    }

    pub async fn find_user_by_username(&self, username: &str) -> AppResult<Option<UserRecord>> {
        match self {
            Self::Sqlite(s) => s.with_auth(|a| a.find_user_by_username(username)),
            Self::Postgres(p) => p.find_user_by_username(username).await,
        }
    }

    pub async fn find_user_by_id(&self, user_id: Uuid) -> AppResult<Option<UserRecord>> {
        match self {
            Self::Sqlite(s) => s.with_auth(|a| a.find_user_by_id(user_id)),
            Self::Postgres(p) => p.find_user_by_id(user_id).await,
        }
    }

    pub async fn create_session(
        &self,
        user_id: Uuid,
        token_hash: &str,
        ttl_days: i64,
    ) -> AppResult<()> {
        match self {
            Self::Sqlite(s) => s.with_auth(|a| a.create_session(user_id, token_hash, ttl_days)),
            Self::Postgres(p) => p.create_session(user_id, token_hash, ttl_days).await,
        }
    }

    pub async fn get_user_by_session_hash(&self, token_hash: &str) -> AppResult<Option<UserDto>> {
        match self {
            Self::Sqlite(s) => s.with_auth(|a| a.get_user_by_session_hash(token_hash)),
            Self::Postgres(p) => p.get_user_by_session_hash(token_hash).await,
        }
    }

    pub async fn delete_session_by_hash(&self, token_hash: &str) -> AppResult<()> {
        match self {
            Self::Sqlite(s) => s.with_auth(|a| a.delete_session_by_hash(token_hash)),
            Self::Postgres(p) => p.delete_session_by_hash(token_hash).await,
        }
    }

    pub async fn update_display_name(
        &self,
        user_id: Uuid,
        display_name: &str,
    ) -> AppResult<UserDto> {
        match self {
            Self::Sqlite(s) => s.with_auth(|a| a.update_display_name(user_id, display_name)),
            Self::Postgres(p) => p.update_display_name(user_id, display_name).await,
        }
    }

    pub async fn update_password_hash(&self, user_id: Uuid, password_hash: &str) -> AppResult<()> {
        match self {
            Self::Sqlite(s) => s.with_auth(|a| a.update_password_hash(user_id, password_hash)),
            Self::Postgres(p) => p.update_password_hash(user_id, password_hash).await,
        }
    }

    pub async fn list_users(&self) -> AppResult<Vec<UserDto>> {
        match self {
            Self::Sqlite(s) => s.with_auth(|a| a.list_users()),
            Self::Postgres(p) => p.list_users().await,
        }
    }

    pub async fn create_invite_code(
        &self,
        created_by: Uuid,
        note: &str,
        expires_in_days: Option<i64>,
    ) -> AppResult<InviteCodeDto> {
        match self {
            Self::Sqlite(s) => {
                s.with_auth(|a| a.create_invite_code(created_by, note, expires_in_days))
            }
            Self::Postgres(p) => {
                p.create_invite_code(created_by, note, expires_in_days)
                    .await
            }
        }
    }

    pub async fn list_invite_codes(&self) -> AppResult<Vec<InviteCodeDto>> {
        match self {
            Self::Sqlite(s) => s.with_auth(|a| a.list_invite_codes()),
            Self::Postgres(p) => p.list_invite_codes().await,
        }
    }

    pub async fn revoke_invite_code(&self, code: &str) -> AppResult<()> {
        match self {
            Self::Sqlite(s) => s.with_auth(|a| a.revoke_invite_code(code)),
            Self::Postgres(p) => p.revoke_invite_code(code).await,
        }
    }

    // ---- Holidays ----

    pub async fn get_holiday_calendar(&self) -> AppResult<HolidaySnapshot> {
        match self {
            Self::Sqlite(s) => s.holiday_snapshot(),
            Self::Postgres(p) => Ok(p.get_holiday_calendar().await),
        }
    }

    pub async fn refresh_holiday_calendar(
        &self,
        years: Vec<i32>,
        force: bool,
    ) -> AppResult<HolidaySnapshot> {
        match self {
            Self::Sqlite(s) => s.refresh_holiday_calendar(years, force).await,
            Self::Postgres(p) => p.refresh_holiday_calendar(years, force).await,
        }
    }

    // ---- Settings & Workspace Snapshot ----

    pub async fn get_workspace_snapshot(&self, user_id: Uuid) -> AppResult<WorkspaceSnapshotDto> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.get_workspace_snapshot()),
            Self::Postgres(p) => p.get_workspace_snapshot(user_id).await,
        }
    }

    pub async fn list_ui_settings(&self, user_id: Uuid) -> AppResult<HashMap<String, String>> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.list_ui_settings()),
            Self::Postgres(p) => p.list_ui_settings(user_id).await,
        }
    }

    pub async fn set_ui_setting(&self, user_id: Uuid, key: &str, value: &str) -> AppResult<()> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.set_ui_setting(key, value)),
            Self::Postgres(p) => p.set_ui_setting(user_id, key, value).await,
        }
    }

    pub async fn save_pomodoro_settings(
        &self,
        user_id: Uuid,
        settings: &[(&str, String)],
    ) -> AppResult<()> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.save_pomodoro_settings(settings)),
            Self::Postgres(p) => p.save_pomodoro_settings(user_id, settings).await,
        }
    }

    // ---- Tags ----

    pub async fn create_tag(
        &self,
        user_id: Uuid,
        name: &str,
        color: &str,
        parent_id: Option<&str>,
    ) -> AppResult<TagDto> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.create_tag(name, color, parent_id)),
            Self::Postgres(p) => p.create_tag(user_id, name, color, parent_id).await,
        }
    }

    pub async fn update_tag(
        &self,
        user_id: Uuid,
        tag_id: &str,
        name: &str,
        color: &str,
        parent_id: Option<&str>,
    ) -> AppResult<TagDto> {
        match self {
            Self::Sqlite(s) => {
                s.with_workspace(user_id, |ws| ws.update_tag(tag_id, name, color, parent_id))
            }
            Self::Postgres(p) => p.update_tag(user_id, tag_id, name, color, parent_id).await,
        }
    }

    pub async fn delete_tag(&self, user_id: Uuid, tag_id: &str) -> AppResult<()> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.delete_tag(tag_id)),
            Self::Postgres(p) => p.delete_tag(user_id, tag_id).await,
        }
    }

    // ---- Tasks & Subtasks & Trash ----

    pub async fn create_task(
        &self,
        user_id: Uuid,
        input: TaskInput,
        from_draft_id: Option<&str>,
    ) -> AppResult<TaskDto> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.create_task(input, from_draft_id)),
            Self::Postgres(p) => p.create_task(user_id, input, from_draft_id).await,
        }
    }

    pub async fn update_task(
        &self,
        user_id: Uuid,
        task_id: &str,
        input: TaskInput,
    ) -> AppResult<TaskDto> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.update_task(task_id, input)),
            Self::Postgres(p) => p.update_task(user_id, task_id, input).await,
        }
    }

    pub async fn update_task_schedules(
        &self,
        user_id: Uuid,
        changes: Vec<TaskScheduleChange>,
    ) -> AppResult<Vec<TaskDto>> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.update_task_schedules(changes)),
            Self::Postgres(p) => p.update_task_schedules(user_id, changes).await,
        }
    }

    pub async fn set_subtask_done(
        &self,
        user_id: Uuid,
        task_id: &str,
        subtask_id: &str,
        done: bool,
    ) -> AppResult<TaskDto> {
        match self {
            Self::Sqlite(s) => {
                s.with_workspace(user_id, |ws| ws.set_subtask_done(task_id, subtask_id, done))
            }
            Self::Postgres(p) => p.set_subtask_done(user_id, task_id, subtask_id, done).await,
        }
    }

    pub async fn set_subtask_schedule(
        &self,
        user_id: Uuid,
        task_id: &str,
        subtask_id: &str,
        schedule: Option<SubtaskSchedule>,
    ) -> AppResult<TaskDto> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| {
                ws.set_subtask_schedule(task_id, subtask_id, schedule)
            }),
            Self::Postgres(p) => {
                p.set_subtask_schedule(user_id, task_id, subtask_id, schedule)
                    .await
            }
        }
    }

    pub async fn cancel_task(&self, user_id: Uuid, task_id: &str) -> AppResult<TaskDto> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.cancel_task(task_id)),
            Self::Postgres(p) => p.cancel_task(user_id, task_id).await,
        }
    }

    pub async fn undo_cancel_task(
        &self,
        user_id: Uuid,
        task_id: &str,
        expected_updated_at: Option<&str>,
    ) -> AppResult<TaskDto> {
        match self {
            Self::Sqlite(s) => {
                s.with_workspace(user_id, |ws| ws.undo_cancel_task(task_id, expected_updated_at))
            }
            Self::Postgres(p) => {
                p.undo_cancel_task(user_id, task_id, expected_updated_at)
                    .await
            }
        }
    }

    pub async fn restart_task(&self, user_id: Uuid, task_id: &str) -> AppResult<TaskDto> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.restart_task(task_id)),
            Self::Postgres(p) => p.restart_task(user_id, task_id).await,
        }
    }

    pub async fn undo_restart_task(
        &self,
        user_id: Uuid,
        input: UndoRestartTaskInput,
    ) -> AppResult<TaskDto> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.undo_restart_task(input)),
            Self::Postgres(p) => p.undo_restart_task(user_id, input).await,
        }
    }

    pub async fn soft_delete_task(&self, user_id: Uuid, task_id: &str) -> AppResult<TaskDto> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.soft_delete_task(task_id)),
            Self::Postgres(p) => p.soft_delete_task(user_id, task_id).await,
        }
    }

    pub async fn restore_task(&self, user_id: Uuid, task_id: &str) -> AppResult<TaskDto> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.restore_task(task_id)),
            Self::Postgres(p) => p.restore_task(user_id, task_id).await,
        }
    }

    pub async fn purge_task(&self, user_id: Uuid, task_id: &str) -> AppResult<()> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.purge_task(task_id)),
            Self::Postgres(p) => p.purge_task(user_id, task_id).await,
        }
    }

    pub async fn empty_trash(&self, user_id: Uuid, kind: TrashKind) -> AppResult<usize> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.empty_trash(kind)),
            Self::Postgres(p) => p.empty_trash(user_id, kind).await,
        }
    }

    // ---- Note Groups & Notes ----

    pub async fn create_note_group(&self, user_id: Uuid, name: &str) -> AppResult<NoteGroupDto> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.create_note_group(name)),
            Self::Postgres(p) => p.create_note_group(user_id, name).await,
        }
    }

    pub async fn update_note_group(
        &self,
        user_id: Uuid,
        group_id: &str,
        name: &str,
    ) -> AppResult<NoteGroupDto> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.update_note_group(group_id, name)),
            Self::Postgres(p) => p.update_note_group(user_id, group_id, name).await,
        }
    }

    pub async fn delete_note_group(&self, user_id: Uuid, group_id: &str) -> AppResult<()> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.delete_note_group(group_id)),
            Self::Postgres(p) => p.delete_note_group(user_id, group_id).await,
        }
    }

    pub async fn reorder_note_groups(
        &self,
        user_id: Uuid,
        group_ids: &[String],
    ) -> AppResult<Vec<NoteGroupDto>> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.reorder_note_groups(group_ids)),
            Self::Postgres(p) => p.reorder_note_groups(user_id, group_ids).await,
        }
    }

    pub async fn create_note(&self, user_id: Uuid, input: NoteInput) -> AppResult<NoteDto> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.create_note(input)),
            Self::Postgres(p) => p.create_note(user_id, input).await,
        }
    }

    pub async fn update_note(
        &self,
        user_id: Uuid,
        note_id: &str,
        input: NoteInput,
    ) -> AppResult<NoteDto> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.update_note(note_id, input)),
            Self::Postgres(p) => p.update_note(user_id, note_id, input).await,
        }
    }

    pub async fn append_note(
        &self,
        user_id: Uuid,
        note_id: &str,
        content: &str,
    ) -> AppResult<NoteDto> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.append_note(note_id, content)),
            Self::Postgres(p) => p.append_note(user_id, note_id, content).await,
        }
    }

    pub async fn move_note_to_group(
        &self,
        user_id: Uuid,
        note_id: &str,
        group_id: &str,
    ) -> AppResult<NoteDto> {
        match self {
            Self::Sqlite(s) => {
                s.with_workspace(user_id, |ws| ws.move_note_to_group(note_id, group_id))
            }
            Self::Postgres(p) => p.move_note_to_group(user_id, note_id, group_id).await,
        }
    }

    pub async fn soft_delete_note(&self, user_id: Uuid, note_id: &str) -> AppResult<NoteDto> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.soft_delete_note(note_id)),
            Self::Postgres(p) => p.soft_delete_note(user_id, note_id).await,
        }
    }

    pub async fn restore_note(&self, user_id: Uuid, note_id: &str) -> AppResult<NoteDto> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.restore_note(note_id)),
            Self::Postgres(p) => p.restore_note(user_id, note_id).await,
        }
    }

    pub async fn purge_note(&self, user_id: Uuid, note_id: &str) -> AppResult<()> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.purge_note(note_id)),
            Self::Postgres(p) => p.purge_note(user_id, note_id).await,
        }
    }

    // ---- Drafts ----

    pub async fn upsert_draft(&self, user_id: Uuid, input: DraftInput) -> AppResult<DraftDto> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.upsert_draft(input)),
            Self::Postgres(p) => p.upsert_draft(user_id, input).await,
        }
    }

    pub async fn delete_draft(&self, user_id: Uuid, draft_id: &str) -> AppResult<()> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.delete_draft(draft_id)),
            Self::Postgres(p) => p.delete_draft(user_id, draft_id).await,
        }
    }

    // ---- Recurring ----

    pub async fn create_recurring_rule(
        &self,
        user_id: Uuid,
        input: RecurringRuleInput,
    ) -> AppResult<RecurringRuleDto> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.create_recurring_rule(input)),
            Self::Postgres(p) => p.create_recurring_rule(user_id, input).await,
        }
    }

    pub async fn update_recurring_rule(
        &self,
        user_id: Uuid,
        rule_id: &str,
        input: RecurringRuleInput,
    ) -> AppResult<RecurringRuleDto> {
        match self {
            Self::Sqlite(s) => {
                s.with_workspace(user_id, |ws| ws.update_recurring_rule(rule_id, input))
            }
            Self::Postgres(p) => p.update_recurring_rule(user_id, rule_id, input).await,
        }
    }

    pub async fn toggle_recurring_rule(
        &self,
        user_id: Uuid,
        rule_id: &str,
        active: bool,
    ) -> AppResult<RecurringRuleDto> {
        match self {
            Self::Sqlite(s) => {
                s.with_workspace(user_id, |ws| ws.toggle_recurring_rule(rule_id, active))
            }
            Self::Postgres(p) => p.toggle_recurring_rule(user_id, rule_id, active).await,
        }
    }

    pub async fn archive_recurring_rule(
        &self,
        user_id: Uuid,
        rule_id: &str,
    ) -> AppResult<RecurringRuleDto> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.archive_recurring_rule(rule_id)),
            Self::Postgres(p) => p.archive_recurring_rule(user_id, rule_id).await,
        }
    }

    pub async fn restore_recurring_rule(
        &self,
        user_id: Uuid,
        rule_id: &str,
    ) -> AppResult<RecurringRuleDto> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.restore_recurring_rule(rule_id)),
            Self::Postgres(p) => p.restore_recurring_rule(user_id, rule_id).await,
        }
    }

    pub async fn list_recurring_occurrences_range(
        &self,
        user_id: Uuid,
        from_date: &str,
        to_date: &str,
    ) -> AppResult<Vec<RecurringOccurrenceDto>> {
        match self {
            Self::Sqlite(s) => {
                let holidays = s.holiday_snapshot()?;
                s.with_workspace(user_id, |ws| {
                    ws.list_recurring_occurrences_range(from_date, to_date, &holidays)
                })
            }
            Self::Postgres(p) => {
                p.list_recurring_occurrences_range(user_id, from_date, to_date)
                    .await
            }
        }
    }

    pub async fn set_recurring_occurrence_state(
        &self,
        user_id: Uuid,
        input: RecurringOccurrenceStateInput,
    ) -> AppResult<RecurringOccurrenceDto> {
        match self {
            Self::Sqlite(s) => {
                let holidays = s.holiday_snapshot()?;
                s.with_workspace(user_id, |ws| {
                    ws.set_recurring_occurrence_state(input, &holidays)
                })
            }
            Self::Postgres(p) => p.set_recurring_occurrence_state(user_id, input).await,
        }
    }

    pub async fn set_recurring_occurrence_subtask_done(
        &self,
        user_id: Uuid,
        rule_id: &str,
        occurrence_date: &str,
        subtask_id: &str,
        done: bool,
    ) -> AppResult<RecurringOccurrenceDto> {
        match self {
            Self::Sqlite(s) => {
                let holidays = s.holiday_snapshot()?;
                s.with_workspace(user_id, |ws| {
                    ws.set_recurring_occurrence_subtask_done(
                        rule_id,
                        occurrence_date,
                        subtask_id,
                        done,
                        &holidays,
                    )
                })
            }
            Self::Postgres(p) => {
                p.set_recurring_occurrence_subtask_done(
                    user_id,
                    rule_id,
                    occurrence_date,
                    subtask_id,
                    done,
                )
                .await
            }
        }
    }

    pub async fn reschedule_recurring_occurrence(
        &self,
        user_id: Uuid,
        input: RescheduleRecurringOccurrenceInput,
    ) -> AppResult<RescheduleRecurringResultDto> {
        match self {
            Self::Sqlite(s) => {
                let holidays = s.holiday_snapshot()?;
                s.with_workspace(user_id, |ws| {
                    ws.reschedule_recurring_occurrence(input, &holidays)
                })
            }
            Self::Postgres(p) => p.reschedule_recurring_occurrence(user_id, input).await,
        }
    }

    pub async fn postpone_recurring_occurrence(
        &self,
        user_id: Uuid,
        input: PostponeRecurringOccurrenceInput,
    ) -> AppResult<PostponeRecurringResultDto> {
        match self {
            Self::Sqlite(s) => {
                let holidays = s.holiday_snapshot()?;
                s.with_workspace(user_id, |ws| {
                    ws.postpone_recurring_occurrence(input, &holidays)
                })
            }
            Self::Postgres(p) => p.postpone_recurring_occurrence(user_id, input).await,
        }
    }

    pub async fn undo_postpone_recurring_occurrence(
        &self,
        user_id: Uuid,
        input: UndoPostponeRecurringOccurrenceInput,
    ) -> AppResult<RecurringOccurrenceDto> {
        match self {
            Self::Sqlite(s) => {
                s.with_workspace(user_id, |ws| ws.undo_postpone_recurring_occurrence(input))
            }
            Self::Postgres(p) => p.undo_postpone_recurring_occurrence(user_id, input).await,
        }
    }

    // ---- Pomodoro ----

    pub async fn pomodoro_target_done(
        &self,
        user_id: Uuid,
        id: &str,
        subtask_id: Option<&str>,
    ) -> bool {
        match self {
            Self::Sqlite(s) => s
                .with_workspace(user_id, |ws| Ok(ws.pomodoro_target_done(id, subtask_id)))
                .unwrap_or(false),
            Self::Postgres(p) => p.pomodoro_target_done(user_id, id, subtask_id).await,
        }
    }

    pub async fn insert_pomodoro_session(
        &self,
        user_id: Uuid,
        session: &PomodoroSession,
    ) -> AppResult<String> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.insert_pomodoro_session(session)),
            Self::Postgres(p) => p.insert_pomodoro_session(user_id, session).await,
        }
    }

    pub async fn update_pomodoro_session_duration(
        &self,
        user_id: Uuid,
        id: &str,
        actual_seconds: u32,
        ended_at: &str,
    ) -> AppResult<()> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| {
                ws.update_pomodoro_session_duration(id, actual_seconds, ended_at)
            }),
            Self::Postgres(p) => {
                p.update_pomodoro_session_duration(user_id, id, actual_seconds, ended_at)
                    .await
            }
        }
    }

    pub async fn list_pomodoro_daily_stats(
        &self,
        user_id: Uuid,
        from_date: &str,
        to_date: &str,
    ) -> AppResult<Vec<PomodoroDailyStatDto>> {
        match self {
            Self::Sqlite(s) => {
                s.with_workspace(user_id, |ws| ws.list_pomodoro_daily_stats(from_date, to_date))
            }
            Self::Postgres(p) => p.list_pomodoro_daily_stats(user_id, from_date, to_date).await,
        }
    }

    pub async fn pomodoro_target_stats(
        &self,
        user_id: Uuid,
        today: &str,
    ) -> AppResult<Vec<PomodoroTargetStat>> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.pomodoro_target_stats(today)),
            Self::Postgres(p) => p.pomodoro_target_stats(user_id, today).await,
        }
    }

    pub async fn pomodoro_history(
        &self,
        user_id: Uuid,
        scope: PomodoroScope,
    ) -> AppResult<Vec<PomodoroSession>> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.pomodoro_history(scope)),
            Self::Postgres(p) => p.pomodoro_history(user_id, scope).await,
        }
    }

    // ---- Backup ----

    pub async fn export_backup(&self, user_id: Uuid) -> AppResult<WorkspaceBackup> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.export_backup()),
            Self::Postgres(p) => p.export_backup(user_id).await,
        }
    }

    pub async fn restore_backup(&self, user_id: Uuid, backup: &WorkspaceBackup) -> AppResult<()> {
        match self {
            Self::Sqlite(s) => s.with_workspace(user_id, |ws| ws.restore_backup(backup)),
            Self::Postgres(p) => p.restore_backup(user_id, backup).await,
        }
    }
}
