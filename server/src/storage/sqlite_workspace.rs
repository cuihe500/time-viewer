//! Per-User SQLite workspace database (<DATA_DIR>/users/<user_id>.sqlite3).
//! Preserves Dayweave's transactional SQLite schema & semantics with physical per-user file isolation.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;

use chrono::{Datelike, Duration};
use rusqlite::{params, Connection, OptionalExtension, Row, Transaction, TransactionBehavior};
use uuid::Uuid;

use crate::backup::{capture_sqlite, insert_rows_sqlite, BACKUP_TABLES};
use crate::domain::{
    clamp_duration, clamp_start_min, now_rfc3339, shanghai_now, shanghai_today_str, validate_date,
    validate_tag_name, Priority, ScheduleMode, TagColor, TRASH_RETENTION_DAYS,
};
use crate::error::{AppError, AppResult};
use crate::holiday_calendar::Snapshot as HolidaySnapshot;
use crate::models::{
    normalize_recurring_input, normalize_task_input, rule_occurs_on, subtask_date_fits,
    validate_subtask_schedule, DraftDto, DraftInput, PomodoroDailyStatDto, PomodoroScope,
    PomodoroSession, PomodoroTargetStat, PostponeRecurringOccurrenceInput,
    PostponeRecurringResultDto, RecurringOccurrenceDto, RecurringOccurrenceRecord,
    RecurringOccurrenceStateInput, RecurringRuleDto, RecurringRuleInput,
    RecurringSubtaskTemplateDto, RescheduleRecurringOccurrenceInput, RescheduleRecurringResultDto,
    SubtaskDto, SubtaskInput, SubtaskSchedule, TagDto, TaskDto, TaskInput, TaskScheduleChange,
    UndoPostponeRecurringOccurrenceInput, WorkspaceBackup, WorkspaceSnapshotDto, DEFAULT_TAGS,
    DEFAULT_UI_SETTINGS,
};

const WORKSPACE_SCHEMA_SQL: &str = r#"
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS tags (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        color TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        mode TEXT NOT NULL,
        tag_id TEXT NOT NULL DEFAULT '',
        priority TEXT NOT NULL DEFAULT '',
        done INTEGER NOT NULL DEFAULT 0,
        date TEXT NOT NULL,
        start_min INTEGER NOT NULL DEFAULT 1020,
        duration INTEGER NOT NULL DEFAULT 60,
        date_start TEXT NOT NULL,
        date_end TEXT NOT NULL,
        deleted_at TEXT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_mode_date ON tasks(mode, date) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_tasks_deleted ON tasks(deleted_at) WHERE deleted_at IS NOT NULL;

    CREATE TABLE IF NOT EXISTS task_subtasks (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        text TEXT NOT NULL,
        done INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        completed_at TEXT CHECK(completed_at IS NULL OR done != 0),
        scheduled_date TEXT,
        scheduled_start_min INTEGER,
        scheduled_duration INTEGER CHECK (
            (scheduled_date IS NULL AND scheduled_start_min IS NULL AND scheduled_duration IS NULL) OR
            (scheduled_date IS NOT NULL AND scheduled_start_min IS NOT NULL AND scheduled_duration IS NOT NULL
             AND scheduled_start_min BETWEEN 0 AND 1425 AND scheduled_start_min % 5 = 0
             AND scheduled_duration BETWEEN 15 AND 1440 - scheduled_start_min AND scheduled_duration % 5 = 0)
        )
    );

    CREATE INDEX IF NOT EXISTS idx_subtasks_task ON task_subtasks(task_id, sort_order);

    CREATE TABLE IF NOT EXISTS drafts (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        mode TEXT NOT NULL DEFAULT 'pool',
        tag_id TEXT NOT NULL DEFAULT '',
        priority TEXT NOT NULL DEFAULT 'P2',
        duration INTEGER NOT NULL DEFAULT 60,
        start_min INTEGER NOT NULL DEFAULT 1020,
        date_start TEXT NOT NULL,
        date_end TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS recurring_rules (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        tag_id TEXT NOT NULL DEFAULT '',
        priority TEXT NOT NULL DEFAULT '',
        frequency TEXT NOT NULL,
        weekdays_json TEXT NOT NULL DEFAULT '[]',
        month_day INTEGER NULL,
        mode TEXT NOT NULL DEFAULT 'timeline',
        start_min INTEGER NULL,
        duration INTEGER NOT NULL DEFAULT 60,
        starts_on TEXT NOT NULL,
        ends_on TEXT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        archived INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        interval_count INTEGER NOT NULL DEFAULT 1,
        subtasks_json TEXT NOT NULL DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS recurring_occurrences (
        id TEXT PRIMARY KEY,
        rule_id TEXT NOT NULL REFERENCES recurring_rules(id) ON DELETE RESTRICT,
        occurrence_date TEXT NOT NULL,
        record_json TEXT NOT NULL,
        UNIQUE(rule_id, occurrence_date)
    );

    CREATE INDEX IF NOT EXISTS idx_recurring_occ_date ON recurring_occurrences(occurrence_date);

    CREATE TABLE IF NOT EXISTS pomodoro_sessions (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        phase TEXT NOT NULL CHECK (phase IN ('focus', 'short', 'long')),
        task_id TEXT,
        subtask_id TEXT,
        task_title_snapshot TEXT,
        planned_minutes INTEGER NOT NULL CHECK (planned_minutes > 0),
        actual_seconds INTEGER NOT NULL CHECK (actual_seconds >= 0),
        started_at TEXT NOT NULL,
        ended_at TEXT NOT NULL,
        completed INTEGER NOT NULL DEFAULT 1 CHECK (completed IN (0, 1))
    );

    CREATE INDEX IF NOT EXISTS idx_pomodoro_sessions_date ON pomodoro_sessions(date);
    CREATE INDEX IF NOT EXISTS idx_pomodoro_sessions_task ON pomodoro_sessions(task_id);

    CREATE TABLE IF NOT EXISTS ui_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
"#;

const SELECT_SUBTASKS: &str = "SELECT id, text, done, completed_at, scheduled_date,
    scheduled_start_min, scheduled_duration, task_id FROM task_subtasks";

fn decode_subtask(row: &Row<'_>) -> rusqlite::Result<SubtaskDto> {
    Ok(SubtaskDto {
        id: row.get(0)?,
        text: row.get(1)?,
        done: row.get::<_, i64>(2)? != 0,
        completed_at: row.get(3)?,
        schedule: match row.get::<_, Option<String>>(4)? {
            Some(date) => Some(SubtaskSchedule {
                date,
                start_min: row.get(5)?,
                duration: row.get(6)?,
            }),
            None => None,
        },
    })
}

pub struct SqliteWorkspace {
    connection: Connection,
}

impl SqliteWorkspace {
    pub fn open(path: &Path) -> AppResult<Self> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| AppError::Internal(format!("无法创建用户工作区目录：{e}")))?;
        }
        let mut connection = Connection::open(path)?;
        connection.execute_batch(WORKSPACE_SCHEMA_SQL)?;
        let tx = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        Self::seed_defaults(&tx)?;
        tx.commit()?;
        Ok(Self { connection })
    }

    fn seed_defaults(tx: &Transaction<'_>) -> AppResult<()> {
        let tag_count: i64 = tx.query_row("SELECT COUNT(*) FROM tags", [], |r| r.get(0))?;
        if tag_count == 0 {
            let now = now_rfc3339();
            for &(id, name, color, sort_order) in DEFAULT_TAGS {
                tx.execute(
                    "INSERT INTO tags (id, name, color, sort_order, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![id, name, color, sort_order, now],
                )?;
            }
        }
        for &(key, value) in DEFAULT_UI_SETTINGS {
            tx.execute(
                "INSERT OR IGNORE INTO ui_settings (key, value) VALUES (?1, ?2)",
                params![key, value],
            )?;
        }
        Ok(())
    }

    // ---- UI Settings ----

    pub fn set_ui_setting(&mut self, key: &str, value: &str) -> AppResult<()> {
        if key.trim().is_empty() {
            return Err(AppError::Schema("设置键不能为空".into()));
        }
        self.connection.execute(
            "INSERT INTO ui_settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn list_ui_settings(&self) -> AppResult<HashMap<String, String>> {
        let mut stmt = self.connection.prepare("SELECT key, value FROM ui_settings")?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
            .collect::<Result<HashMap<_, _>, _>>()?;
        Ok(rows)
    }

    pub fn save_pomodoro_settings(&mut self, settings: &[(&str, String)]) -> AppResult<()> {
        let tx = self.connection.transaction()?;
        for (key, value) in settings {
            if !key
                .strip_prefix("pomodoro.")
                .is_some_and(|name| !name.trim().is_empty())
            {
                return Err(AppError::Schema("番茄设置键无效".into()));
            }
            tx.execute(
                "INSERT INTO ui_settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![key, value],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    // ---- Workspace Snapshot ----

    pub fn get_workspace_snapshot(&mut self) -> AppResult<WorkspaceSnapshotDto> {
        let _ = self.purge_expired_trash()?;
        Ok(WorkspaceSnapshotDto {
            tags: self.list_tags()?,
            tasks: self.list_tasks(false)?,
            trash: self.list_tasks(true)?,
            drafts: self.list_drafts()?,
            recurring_rules: self.list_recurring_rules()?,
            archived_recurring_rules: self.list_archived_recurring_rules()?,
            settings: self.list_ui_settings()?,
        })
    }

    // ---- Tags ----

    pub fn list_tags(&self) -> AppResult<Vec<TagDto>> {
        let mut stmt = self
            .connection
            .prepare("SELECT id, name, color FROM tags ORDER BY sort_order ASC, created_at ASC")?;
        let rows = stmt
            .query_map([], |r| {
                Ok(TagDto {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    color: r.get(2)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn create_tag(&mut self, name: &str, color: &str) -> AppResult<TagDto> {
        let clean_name = validate_tag_name(name)?;
        let parsed_color = TagColor::parse(color)?;
        let exists: bool = self
            .connection
            .query_row(
                "SELECT 1 FROM tags WHERE LOWER(name) = LOWER(?1)",
                [&clean_name],
                |_| Ok(true),
            )
            .optional()?
            .unwrap_or(false);
        if exists {
            return Err(AppError::Domain(format!("标签「{clean_name}」已存在")));
        }
        let next_order: i64 = self.connection.query_row(
            "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM tags",
            [],
            |r| r.get(0),
        )?;
        let id = format!("tg-{}", Uuid::new_v4());
        self.connection.execute(
            "INSERT INTO tags (id, name, color, sort_order, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, clean_name, parsed_color.as_str(), next_order, now_rfc3339()],
        )?;
        Ok(TagDto {
            id,
            name: clean_name,
            color: parsed_color.as_str().to_string(),
        })
    }

    pub fn update_tag(&mut self, tag_id: &str, name: &str, color: &str) -> AppResult<TagDto> {
        let clean_name = validate_tag_name(name)?;
        let parsed_color = TagColor::parse(color)?;
        let found: bool = self
            .connection
            .query_row("SELECT 1 FROM tags WHERE id = ?1", [tag_id], |_| Ok(true))
            .optional()?
            .unwrap_or(false);
        if !found {
            return Err(AppError::NotFound("找不到指定标签".into()));
        }
        let conflict: bool = self
            .connection
            .query_row(
                "SELECT 1 FROM tags WHERE LOWER(name) = LOWER(?1) AND id != ?2",
                params![clean_name, tag_id],
                |_| Ok(true),
            )
            .optional()?
            .unwrap_or(false);
        if conflict {
            return Err(AppError::Domain(format!("标签「{clean_name}」已存在")));
        }
        self.connection.execute(
            "UPDATE tags SET name = ?1, color = ?2 WHERE id = ?3",
            params![clean_name, parsed_color.as_str(), tag_id],
        )?;
        Ok(TagDto {
            id: tag_id.to_string(),
            name: clean_name,
            color: parsed_color.as_str().to_string(),
        })
    }

    pub fn delete_tag(&mut self, tag_id: &str) -> AppResult<()> {
        let count: i64 = self
            .connection
            .query_row("SELECT COUNT(*) FROM tags", [], |r| r.get(0))?;
        if count <= 1 {
            return Err(AppError::Domain("至少保留 1 个任务标签".into()));
        }
        let tx = self.connection.transaction()?;
        let deleted = tx.execute("DELETE FROM tags WHERE id = ?1", [tag_id])?;
        if deleted == 0 {
            return Err(AppError::NotFound("找不到指定标签".into()));
        }
        tx.execute("UPDATE tasks SET tag_id = '' WHERE tag_id = ?1", [tag_id])?;
        tx.execute("UPDATE drafts SET tag_id = '' WHERE tag_id = ?1", [tag_id])?;
        tx.execute(
            "UPDATE recurring_rules SET tag_id = '' WHERE tag_id = ?1",
            [tag_id],
        )?;
        tx.commit()?;
        Ok(())
    }

    // ---- Tasks & Subtasks ----

    fn load_subtasks_map(&self) -> AppResult<HashMap<String, Vec<SubtaskDto>>> {
        let mut stmt = self
            .connection
            .prepare(&format!("{SELECT_SUBTASKS} ORDER BY sort_order, rowid"))?;
        let mut map: HashMap<String, Vec<SubtaskDto>> = HashMap::new();
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(7)?, decode_subtask(r)?)))?;
        for row in rows {
            let (task_id, sub) = row?;
            map.entry(task_id).or_default().push(sub);
        }
        Ok(map)
    }

    fn load_task_subtasks(connection: &Connection, task_id: &str) -> AppResult<Vec<SubtaskDto>> {
        let mut stmt = connection.prepare(&format!(
            "{SELECT_SUBTASKS} WHERE task_id = ?1 ORDER BY sort_order, rowid"
        ))?;
        let rows = stmt
            .query_map([task_id], decode_subtask)?
            .collect::<rusqlite::Result<_>>()?;
        Ok(rows)
    }

    fn write_subtask_done(
        tx: &Transaction<'_>,
        task_id: &str,
        id: &str,
        done: bool,
        now: &str,
    ) -> AppResult<()> {
        tx.execute(
            "UPDATE task_subtasks SET done = ?3, completed_at = ?4
             WHERE task_id = ?1 AND id = ?2 AND done != ?3",
            params![task_id, id, i64::from(done), done.then_some(now)],
        )?;
        Ok(())
    }

    fn sync_subtasks(
        tx: &Transaction<'_>,
        task_id: &str,
        input: Vec<SubtaskInput>,
        changed_done: Option<&[String]>,
        clear_conflicts: bool,
        now: &str,
    ) -> AppResult<()> {
        let task = Self::read_task(tx, task_id)?;
        let mut kept = HashSet::new();
        let existing: HashSet<_> = task.subtasks.iter().map(|s| s.id.as_str()).collect();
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
            if existing.contains(id.as_str()) {
                tx.execute(
                    "UPDATE task_subtasks SET text = ?3, sort_order = ?4 WHERE task_id = ?1 AND id = ?2",
                    params![task_id, id, text, order as i64],
                )?;
                if changed_done.as_ref().map_or(true, |ids| ids.contains(&id)) {
                    Self::write_subtask_done(tx, task_id, &id, sub.done, now)?;
                }
            } else {
                tx.execute(
                    "INSERT INTO task_subtasks (id, task_id, text, done, sort_order, completed_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![
                        id,
                        task_id,
                        text,
                        i64::from(sub.done),
                        order as i64,
                        sub.done.then_some(now)
                    ],
                )?;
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
                        tx.execute(
                            "UPDATE task_subtasks SET scheduled_date = NULL, scheduled_start_min = NULL, scheduled_duration = NULL
                             WHERE task_id = ?1 AND id = ?2",
                            params![task_id, sub.id],
                        )?;
                    }
                }
            }
            if removed {
                tx.execute(
                    "DELETE FROM task_subtasks WHERE task_id = ?1 AND id = ?2",
                    params![task_id, sub.id],
                )?;
            }
        }
        if !conflicts.is_empty() {
            return Err(AppError::Domain(format!(
                "请先调整或取消以下子任务的时间安排：{}",
                conflicts.join("、")
            )));
        }
        Ok(())
    }

    pub fn list_tasks(&self, deleted_only: bool) -> AppResult<Vec<TaskDto>> {
        let mut subtasks_map = self.load_subtasks_map()?;
        let sql = if deleted_only {
            "SELECT id, title, note, mode, tag_id, priority, done, date, start_min, duration, date_start, date_end, deleted_at, created_at, updated_at
             FROM tasks WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC"
        } else {
            "SELECT id, title, note, mode, tag_id, priority, done, date, start_min, duration, date_start, date_end, deleted_at, created_at, updated_at
             FROM tasks WHERE deleted_at IS NULL ORDER BY created_at DESC"
        };
        let mut stmt = self.connection.prepare(sql)?;
        let rows = stmt
            .query_map([], |r| {
                let id: String = r.get(0)?;
                Ok(TaskDto {
                    subtasks: subtasks_map.remove(&id).unwrap_or_default(),
                    id,
                    title: r.get(1)?,
                    note: r.get(2)?,
                    mode: r.get(3)?,
                    tag_id: r.get(4)?,
                    priority: r.get(5)?,
                    done: r.get::<_, i64>(6)? != 0,
                    date: r.get(7)?,
                    start_min: r.get(8)?,
                    duration: r.get(9)?,
                    date_start: r.get(10)?,
                    date_end: r.get(11)?,
                    deleted_at: r.get(12)?,
                    created_at: r.get(13)?,
                    updated_at: r.get(14)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn get_task(&self, task_id: &str) -> AppResult<TaskDto> {
        Self::read_task(&self.connection, task_id)
    }

    fn read_task(connection: &Connection, task_id: &str) -> AppResult<TaskDto> {
        let subtasks = Self::load_task_subtasks(connection, task_id)?;
        connection
            .query_row(
                "SELECT id, title, note, mode, tag_id, priority, done, date, start_min, duration, date_start, date_end, deleted_at, created_at, updated_at
                 FROM tasks WHERE id = ?1",
                [task_id],
                |r| {
                    Ok(TaskDto {
                        id: r.get(0)?,
                        title: r.get(1)?,
                        note: r.get(2)?,
                        mode: r.get(3)?,
                        tag_id: r.get(4)?,
                        priority: r.get(5)?,
                        done: r.get::<_, i64>(6)? != 0,
                        date: r.get(7)?,
                        start_min: r.get(8)?,
                        duration: r.get(9)?,
                        date_start: r.get(10)?,
                        date_end: r.get(11)?,
                        subtasks: subtasks.clone(),
                        deleted_at: r.get(12)?,
                        created_at: r.get(13)?,
                        updated_at: r.get(14)?,
                    })
                },
            )
            .optional()?
            .ok_or_else(|| AppError::NotFound("找不到指定任务".into()))
    }

    fn insert_task_in_tx(
        tx: &Transaction<'_>,
        input: TaskInput,
        from_draft_id: Option<&str>,
        now: &str,
    ) -> AppResult<TaskDto> {
        let norm = normalize_task_input(input)?;
        let id = format!("t-{}", Uuid::new_v4());
        tx.execute(
            "INSERT INTO tasks (id, title, note, mode, tag_id, priority, done, date, start_min, duration, date_start, date_end, deleted_at, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, NULL, ?13, ?14)",
            params![
                id,
                norm.title,
                norm.note,
                norm.mode.as_str(),
                norm.tag_id,
                norm.priority.as_str(),
                i64::from(norm.done),
                norm.date,
                norm.start_min,
                norm.duration,
                norm.date_start,
                norm.date_end,
                now,
                now,
            ],
        )?;
        Self::sync_subtasks(tx, &id, norm.subtasks, None, false, now)?;
        if let Some(draft_id) = from_draft_id {
            if tx.execute("DELETE FROM drafts WHERE id = ?1", [draft_id])? == 0 {
                return Err(AppError::NotFound("找不到待转换的草稿".into()));
            }
        }
        Self::read_task(tx, &id)
    }

    fn update_task_in_tx(
        tx: &Transaction<'_>,
        task_id: &str,
        mut input: TaskInput,
        now: &str,
    ) -> AppResult<TaskDto> {
        let changed_done = input.changed_subtask_done_ids.take();
        let clear_conflicts = input.clear_conflicting_subtask_schedules;
        let norm = normalize_task_input(input)?;
        let changed = tx.execute(
            "UPDATE tasks
             SET title = ?2, note = ?3, mode = ?4, tag_id = ?5, priority = ?6, done = ?7,
                 date = ?8, start_min = ?9, duration = ?10, date_start = ?11, date_end = ?12, updated_at = ?13
             WHERE id = ?1 AND deleted_at IS NULL",
            params![
                task_id,
                norm.title,
                norm.note,
                norm.mode.as_str(),
                norm.tag_id,
                norm.priority.as_str(),
                i64::from(norm.done),
                norm.date,
                norm.start_min,
                norm.duration,
                norm.date_start,
                norm.date_end,
                now,
            ],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound("找不到可编辑的任务".into()));
        }
        Self::sync_subtasks(
            tx,
            task_id,
            norm.subtasks,
            changed_done.as_deref(),
            clear_conflicts,
            now,
        )?;
        Self::read_task(tx, task_id)
    }

    pub fn create_task(
        &mut self,
        input: TaskInput,
        from_draft_id: Option<&str>,
    ) -> AppResult<TaskDto> {
        let now = now_rfc3339();
        let tx = self.connection.transaction()?;
        let saved = Self::insert_task_in_tx(&tx, input, from_draft_id, &now)?;
        tx.commit()?;
        Ok(saved)
    }

    pub fn update_task(&mut self, task_id: &str, input: TaskInput) -> AppResult<TaskDto> {
        let now = now_rfc3339();
        let tx = self.connection.transaction()?;
        let saved = Self::update_task_in_tx(&tx, task_id, input, &now)?;
        tx.commit()?;
        Ok(saved)
    }

    pub fn update_task_schedules(
        &mut self,
        changes: Vec<TaskScheduleChange>,
    ) -> AppResult<Vec<TaskDto>> {
        let now = now_rfc3339();
        let tx = self.connection.transaction()?;
        let mut saved = Vec::with_capacity(changes.len());
        for change in changes {
            let current = Self::read_task(&tx, &change.task_id)?;
            if current.deleted_at.is_some() {
                return Err(AppError::NotFound(format!(
                    "找不到可编辑的任务：{}",
                    change.task_id
                )));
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
                    })
                    .collect(),
                changed_subtask_done_ids: Some(Vec::new()),
                clear_conflicting_subtask_schedules: false,
            };
            saved.push(Self::update_task_in_tx(&tx, &change.task_id, input, &now)?);
        }
        tx.commit()?;
        Ok(saved)
    }

    pub fn set_subtask_done(
        &mut self,
        task_id: &str,
        subtask_id: &str,
        done: bool,
    ) -> AppResult<TaskDto> {
        let tx = self.connection.transaction()?;
        let task = Self::read_task(&tx, task_id)?;
        if task.deleted_at.is_some() {
            return Err(AppError::NotFound("找不到可编辑的任务".into()));
        }
        let sub = task
            .subtasks
            .iter()
            .find(|s| s.id == subtask_id)
            .ok_or_else(|| AppError::NotFound("该任务中找不到指定子任务".into()))?;
        if sub.done == done {
            return Ok(task);
        }
        let now = now_rfc3339();
        Self::write_subtask_done(&tx, task_id, subtask_id, done, &now)?;
        tx.execute(
            "UPDATE tasks SET updated_at = ?2 WHERE id = ?1",
            params![task_id, now],
        )?;
        let saved = Self::read_task(&tx, task_id)?;
        tx.commit()?;
        Ok(saved)
    }

    pub fn set_subtask_schedule(
        &mut self,
        task_id: &str,
        subtask_id: &str,
        schedule: Option<SubtaskSchedule>,
    ) -> AppResult<TaskDto> {
        let tx = self.connection.transaction()?;
        let task = Self::read_task(&tx, task_id)?;
        if task.deleted_at.is_some() {
            return Err(AppError::NotFound("找不到可编辑的任务".into()));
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
            return Ok(task);
        }
        let s = schedule.as_ref();
        tx.execute(
            "UPDATE task_subtasks SET scheduled_date = ?3, scheduled_start_min = ?4, scheduled_duration = ?5
             WHERE task_id = ?1 AND id = ?2",
            params![
                task_id,
                subtask_id,
                s.map(|s| &s.date),
                s.map(|s| s.start_min),
                s.map(|s| s.duration)
            ],
        )?;
        let now = now_rfc3339();
        tx.execute(
            "UPDATE tasks SET updated_at = ?2 WHERE id = ?1",
            params![task_id, now],
        )?;
        let saved = Self::read_task(&tx, task_id)?;
        tx.commit()?;
        Ok(saved)
    }

    pub fn soft_delete_task(&mut self, task_id: &str) -> AppResult<TaskDto> {
        let now = now_rfc3339();
        let changed = self.connection.execute(
            "UPDATE tasks SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1 AND deleted_at IS NULL",
            params![task_id, now],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound("找不到指定任务".into()));
        }
        self.get_task(task_id)
    }

    pub fn restore_task(&mut self, task_id: &str) -> AppResult<TaskDto> {
        let now = now_rfc3339();
        let changed = self.connection.execute(
            "UPDATE tasks SET deleted_at = NULL, updated_at = ?2 WHERE id = ?1 AND deleted_at IS NOT NULL",
            params![task_id, now],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound("回收站中找不到该任务".into()));
        }
        self.get_task(task_id)
    }

    pub fn purge_task(&mut self, task_id: &str) -> AppResult<()> {
        let changed = self.connection.execute(
            "DELETE FROM tasks WHERE id = ?1 AND deleted_at IS NOT NULL",
            [task_id],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound("回收站中找不到该任务".into()));
        }
        Ok(())
    }

    pub fn empty_trash(&mut self) -> AppResult<usize> {
        Ok(self
            .connection
            .execute("DELETE FROM tasks WHERE deleted_at IS NOT NULL", [])?)
    }

    pub fn purge_expired_trash(&mut self) -> AppResult<usize> {
        let cutoff = (shanghai_now() - Duration::days(TRASH_RETENTION_DAYS)).to_rfc3339();
        Ok(self.connection.execute(
            "DELETE FROM tasks WHERE deleted_at IS NOT NULL AND julianday(deleted_at) <= julianday(?1)",
            [cutoff],
        )?)
    }

    // ---- Drafts ----

    pub fn list_drafts(&self) -> AppResult<Vec<DraftDto>> {
        let mut stmt = self.connection.prepare(
            "SELECT id, title, note, mode, tag_id, priority, duration, start_min, date_start, date_end, updated_at
             FROM drafts ORDER BY updated_at DESC",
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok(DraftDto {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    note: r.get(2)?,
                    mode: r.get(3)?,
                    tag_id: r.get(4)?,
                    priority: r.get(5)?,
                    duration: r.get(6)?,
                    start_min: r.get(7)?,
                    date_start: r.get(8)?,
                    date_end: r.get(9)?,
                    updated_at: r.get(10)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn upsert_draft(&mut self, input: DraftInput) -> AppResult<DraftDto> {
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
        self.connection.execute(
            "INSERT INTO drafts (id, title, note, mode, tag_id, priority, duration, start_min, date_start, date_end, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
             ON CONFLICT(id) DO UPDATE SET
               title = excluded.title, note = excluded.note, mode = excluded.mode, tag_id = excluded.tag_id,
               priority = excluded.priority, duration = excluded.duration, start_min = excluded.start_min,
               date_start = excluded.date_start, date_end = excluded.date_end, updated_at = excluded.updated_at",
            params![
                id,
                title,
                input.note,
                mode.as_str(),
                input.tag_id,
                priority.as_str(),
                duration,
                start_min,
                date_start,
                date_end,
                updated_at,
            ],
        )?;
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

    pub fn delete_draft(&mut self, draft_id: &str) -> AppResult<()> {
        self.connection
            .execute("DELETE FROM drafts WHERE id = ?1", [draft_id])?;
        Ok(())
    }

    // ---- Recurring Rules & Occurrences ----

    fn list_recurring_rules_by_archived(&self, archived: bool) -> AppResult<Vec<RecurringRuleDto>> {
        let sql = if archived {
            "SELECT id, title, note, tag_id, priority, frequency, interval_count, weekdays_json, month_day, mode, start_min, duration, starts_on, ends_on, active, subtasks_json, created_at, updated_at
             FROM recurring_rules WHERE archived = 1 ORDER BY updated_at DESC"
        } else {
            "SELECT id, title, note, tag_id, priority, frequency, interval_count, weekdays_json, month_day, mode, start_min, duration, starts_on, ends_on, active, subtasks_json, created_at, updated_at
             FROM recurring_rules WHERE archived = 0 ORDER BY created_at DESC"
        };
        let mut stmt = self.connection.prepare(sql)?;
        let rows = stmt
            .query_map([], |r| {
                let interval = r.get::<_, i64>(6)?.clamp(1, 99) as u32;
                let weekdays_json: String = r.get(7)?;
                let weekdays: Vec<u32> = serde_json::from_str(&weekdays_json).unwrap_or_default();
                let subtasks_json: String = r.get(15)?;
                let subtasks: Vec<RecurringSubtaskTemplateDto> =
                    serde_json::from_str(&subtasks_json).unwrap_or_default();
                Ok(RecurringRuleDto {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    note: r.get(2)?,
                    tag_id: r.get(3)?,
                    priority: r.get(4)?,
                    frequency: r.get(5)?,
                    interval,
                    weekdays,
                    month_day: r.get::<_, Option<i64>>(8)?.map(|v| v as u32),
                    mode: r.get(9)?,
                    start_min: r.get(10)?,
                    duration: r.get(11)?,
                    starts_on: r.get(12)?,
                    ends_on: r.get(13)?,
                    active: r.get::<_, i64>(14)? != 0,
                    subtasks,
                    created_at: r.get(16)?,
                    updated_at: r.get(17)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn list_recurring_rules(&self) -> AppResult<Vec<RecurringRuleDto>> {
        self.list_recurring_rules_by_archived(false)
    }

    pub fn list_archived_recurring_rules(&self) -> AppResult<Vec<RecurringRuleDto>> {
        self.list_recurring_rules_by_archived(true)
    }

    pub fn create_recurring_rule(&mut self, input: RecurringRuleInput) -> AppResult<RecurringRuleDto> {
        let norm = normalize_recurring_input(input)?;
        let id = format!("r-{}", Uuid::new_v4());
        let now = now_rfc3339();
        let weekdays_json = serde_json::to_string(&norm.weekdays)?;
        let subtasks_json = serde_json::to_string(&norm.subtasks)?;
        self.connection.execute(
            "INSERT INTO recurring_rules (id, title, note, tag_id, priority, frequency, interval_count, weekdays_json, month_day, mode, start_min, duration, starts_on, ends_on, active, subtasks_json, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)",
            params![
                id,
                norm.title,
                norm.note,
                norm.tag_id,
                norm.priority.as_str(),
                norm.frequency.as_str(),
                i64::from(norm.interval),
                weekdays_json,
                norm.month_day.map(i64::from),
                norm.mode.as_str(),
                norm.start_min,
                norm.duration,
                norm.starts_on,
                norm.ends_on,
                i64::from(norm.active),
                subtasks_json,
                now,
                now,
            ],
        )?;
        Ok(RecurringRuleDto {
            id,
            title: norm.title,
            note: norm.note,
            tag_id: norm.tag_id,
            priority: norm.priority.as_str().to_string(),
            frequency: norm.frequency.as_str().to_string(),
            interval: norm.interval,
            weekdays: norm.weekdays,
            month_day: norm.month_day,
            mode: norm.mode.as_str().to_string(),
            start_min: norm.start_min,
            duration: norm.duration,
            starts_on: norm.starts_on,
            ends_on: norm.ends_on,
            active: norm.active,
            subtasks: norm.subtasks,
            created_at: now.clone(),
            updated_at: now,
        })
    }

    pub fn update_recurring_rule(
        &mut self,
        rule_id: &str,
        input: RecurringRuleInput,
    ) -> AppResult<RecurringRuleDto> {
        let norm = normalize_recurring_input(input)?;
        let now = now_rfc3339();
        let weekdays_json = serde_json::to_string(&norm.weekdays)?;
        let subtasks_json = serde_json::to_string(&norm.subtasks)?;
        let changed = self.connection.execute(
            "UPDATE recurring_rules
             SET title = ?2, note = ?3, tag_id = ?4, priority = ?5, frequency = ?6,
                 interval_count = ?7, weekdays_json = ?8, month_day = ?9, mode = ?10,
                 start_min = ?11, duration = ?12, starts_on = ?13, ends_on = ?14,
                 active = ?15, subtasks_json = ?16, updated_at = ?17
             WHERE id = ?1 AND archived = 0",
            params![
                rule_id,
                norm.title,
                norm.note,
                norm.tag_id,
                norm.priority.as_str(),
                norm.frequency.as_str(),
                i64::from(norm.interval),
                weekdays_json,
                norm.month_day.map(i64::from),
                norm.mode.as_str(),
                norm.start_min,
                norm.duration,
                norm.starts_on,
                norm.ends_on,
                i64::from(norm.active),
                subtasks_json,
                now,
            ],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound("找不到指定重复规则".into()));
        }
        self.list_recurring_rules()?
            .into_iter()
            .find(|r| r.id == rule_id)
            .ok_or_else(|| AppError::NotFound("找不到指定重复规则".into()))
    }

    fn delete_uncompleted_occurrences(&self, rule_id: &str) -> AppResult<()> {
        let mut stmt = self
            .connection
            .prepare("SELECT id, record_json FROM recurring_occurrences WHERE rule_id = ?1")?;
        let rows = stmt
            .query_map([rule_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        drop(stmt);
        for (id, json) in rows {
            if let Ok(record) = serde_json::from_str::<RecurringOccurrenceRecord>(&json) {
                if !record.occurrence.done && !record.occurrence.skipped {
                    self.connection
                        .execute("DELETE FROM recurring_occurrences WHERE id = ?1", [id])?;
                }
            }
        }
        Ok(())
    }

    pub fn toggle_recurring_rule(&mut self, rule_id: &str, active: bool) -> AppResult<RecurringRuleDto> {
        let changed = self.connection.execute(
            "UPDATE recurring_rules SET active = ?2, updated_at = ?3 WHERE id = ?1 AND archived = 0",
            params![rule_id, i64::from(active), now_rfc3339()],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound("找不到指定重复规则".into()));
        }
        if !active {
            self.delete_uncompleted_occurrences(rule_id)?;
        }
        self.list_recurring_rules()?
            .into_iter()
            .find(|r| r.id == rule_id)
            .ok_or_else(|| AppError::NotFound("找不到指定重复规则".into()))
    }

    pub fn archive_recurring_rule(&mut self, rule_id: &str) -> AppResult<RecurringRuleDto> {
        let changed = self.connection.execute(
            "UPDATE recurring_rules SET archived = 1, active = 0, updated_at = ?2 WHERE id = ?1 AND archived = 0",
            params![rule_id, now_rfc3339()],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound("找不到指定重复规则".into()));
        }
        self.delete_uncompleted_occurrences(rule_id)?;
        self.list_archived_recurring_rules()?
            .into_iter()
            .find(|r| r.id == rule_id)
            .ok_or_else(|| AppError::NotFound("找不到指定重复规则".into()))
    }

    pub fn restore_recurring_rule(&mut self, rule_id: &str) -> AppResult<RecurringRuleDto> {
        let changed = self.connection.execute(
            "UPDATE recurring_rules SET archived = 0, active = 1, updated_at = ?2 WHERE id = ?1 AND archived = 1",
            params![rule_id, now_rfc3339()],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound("找不到指定已归档规则".into()));
        }
        self.list_recurring_rules()?
            .into_iter()
            .find(|r| r.id == rule_id)
            .ok_or_else(|| AppError::NotFound("找不到指定重复规则".into()))
    }

    pub fn list_recurring_occurrences_range(
        &self,
        from_date: &str,
        to_date: &str,
        holidays: &HolidaySnapshot,
    ) -> AppResult<Vec<RecurringOccurrenceDto>> {
        let start = validate_date(from_date, "起始日期")?;
        let end = validate_date(to_date, "结束日期")?;
        if end < start || (end - start).num_days() > 400 {
            return Err(AppError::Schema("查询日期跨度无效（最多 400 天）".into()));
        }
        let rules = self.list_recurring_rules()?;
        let active_rule_ids: HashSet<&str> = rules
            .iter()
            .filter(|r| r.active)
            .map(|r| r.id.as_str())
            .collect();
        let mut stmt = self.connection.prepare(
            "SELECT record_json FROM recurring_occurrences
             WHERE occurrence_date BETWEEN ?1 AND ?2 ORDER BY occurrence_date, id",
        )?;
        let rows = stmt.query_map(params![from_date, to_date], |r| r.get::<_, String>(0))?;
        let mut recorded_ids = HashSet::new();
        let mut results = Vec::new();
        for row in rows {
            let record: RecurringOccurrenceRecord = serde_json::from_str(&row?)?;
            let occurrence = record.resolve();
            recorded_ids.insert(format!("ro:{}:{}", occurrence.rule_id, occurrence.occurrence_date));
            if !occurrence.skipped
                && (occurrence.done || active_rule_ids.contains(occurrence.rule_id.as_str()))
            {
                results.push(occurrence);
            }
        }
        let mut cur = start;
        while cur <= end {
            let cur_str = cur.format("%Y-%m-%d").to_string();
            for rule in &rules {
                if rule_occurs_on(rule, cur, holidays) {
                    let occurrence = RecurringOccurrenceDto::from_rule(rule, &cur_str);
                    if !recorded_ids.contains(&occurrence.id) {
                        results.push(occurrence);
                    }
                }
            }
            cur += Duration::days(1);
        }
        results.sort_by(|a, b| a.occurrence_date.cmp(&b.occurrence_date));
        Ok(results)
    }

    pub fn set_recurring_occurrence_state(
        &mut self,
        input: RecurringOccurrenceStateInput,
        holidays: &HolidaySnapshot,
    ) -> AppResult<RecurringOccurrenceDto> {
        let date = validate_date(&input.occurrence_date, "发生日期")?;
        let existing: Option<String> = self
            .connection
            .query_row(
                "SELECT record_json FROM recurring_occurrences WHERE rule_id = ?1 AND occurrence_date = ?2",
                params![input.rule_id, input.occurrence_date],
                |r| r.get(0),
            )
            .optional()?;
        let mut record = if let Some(json) = existing {
            serde_json::from_str::<RecurringOccurrenceRecord>(&json)?
        } else {
            let rule = self
                .list_recurring_rules()?
                .into_iter()
                .find(|r| r.id == input.rule_id && rule_occurs_on(r, date, holidays))
                .ok_or_else(|| AppError::NotFound("指定日期没有可记录的重复事项".into()))?;
            RecurringOccurrenceRecord {
                occurrence: RecurringOccurrenceDto::from_rule(&rule, &input.occurrence_date),
                override_start_min: None,
                override_duration: None,
            }
        };
        if let Some(done) = input.done {
            record.occurrence.done = done;
        }
        if let Some(skipped) = input.skipped {
            record.occurrence.skipped = skipped;
        }
        if let Some(start) = input.override_start_min {
            record.override_start_min = start.map(clamp_start_min);
        }
        if let Some(duration) = input.override_duration {
            record.override_duration = duration.map(clamp_duration);
        }
        let has_overrides =
            record.override_start_min.is_some() || record.override_duration.is_some();
        let has_subtask_progress = record.occurrence.subtasks.iter().any(|s| s.done);
        let rule_is_active = self
            .list_recurring_rules()?
            .into_iter()
            .any(|r| r.id == input.rule_id && r.active);
        if !record.occurrence.done
            && !record.occurrence.skipped
            && (!has_overrides || !rule_is_active)
            && (!has_subtask_progress || !rule_is_active)
        {
            self.connection.execute(
                "DELETE FROM recurring_occurrences WHERE rule_id = ?1 AND occurrence_date = ?2",
                params![input.rule_id, input.occurrence_date],
            )?;
            return Ok(record.resolve());
        }
        self.connection.execute(
            "INSERT INTO recurring_occurrences (id, rule_id, occurrence_date, record_json)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(rule_id, occurrence_date) DO UPDATE SET record_json = excluded.record_json",
            params![
                record.occurrence.id,
                input.rule_id,
                input.occurrence_date,
                serde_json::to_string(&record)?
            ],
        )?;
        Ok(record.resolve())
    }

    pub fn set_recurring_occurrence_subtask_done(
        &mut self,
        rule_id: &str,
        occurrence_date: &str,
        subtask_id: &str,
        done: bool,
        holidays: &HolidaySnapshot,
    ) -> AppResult<RecurringOccurrenceDto> {
        let date = validate_date(occurrence_date, "发生日期")?;
        let existing: Option<String> = self
            .connection
            .query_row(
                "SELECT record_json FROM recurring_occurrences WHERE rule_id = ?1 AND occurrence_date = ?2",
                params![rule_id, occurrence_date],
                |r| r.get(0),
            )
            .optional()?;
        let mut record = if let Some(json) = existing {
            serde_json::from_str::<RecurringOccurrenceRecord>(&json)?
        } else {
            let rule = self
                .list_recurring_rules()?
                .into_iter()
                .find(|r| r.id == rule_id && rule_occurs_on(r, date, holidays))
                .ok_or_else(|| AppError::NotFound("指定日期没有可记录的重复事项".into()))?;
            RecurringOccurrenceRecord {
                occurrence: RecurringOccurrenceDto::from_rule(&rule, occurrence_date),
                override_start_min: None,
                override_duration: None,
            }
        };
        let Some(sub) = record
            .occurrence
            .subtasks
            .iter_mut()
            .find(|s| s.id == subtask_id)
        else {
            return Err(AppError::NotFound("该重复事项中找不到指定子任务".into()));
        };
        if sub.done == done {
            return Ok(record.resolve());
        }
        sub.done = done;
        sub.completed_at = done.then(now_rfc3339);

        let has_overrides =
            record.override_start_min.is_some() || record.override_duration.is_some();
        let has_subtask_progress = record.occurrence.subtasks.iter().any(|s| s.done);
        let rule_is_active = self
            .list_recurring_rules()?
            .into_iter()
            .any(|r| r.id == rule_id && r.active);
        if !record.occurrence.done
            && !record.occurrence.skipped
            && (!has_overrides || !rule_is_active)
            && (!has_subtask_progress || !rule_is_active)
        {
            self.connection.execute(
                "DELETE FROM recurring_occurrences WHERE rule_id = ?1 AND occurrence_date = ?2",
                params![rule_id, occurrence_date],
            )?;
            return Ok(record.resolve());
        }
        self.connection.execute(
            "INSERT INTO recurring_occurrences (id, rule_id, occurrence_date, record_json)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(rule_id, occurrence_date) DO UPDATE SET record_json = excluded.record_json",
            params![
                record.occurrence.id,
                rule_id,
                occurrence_date,
                serde_json::to_string(&record)?
            ],
        )?;
        Ok(record.resolve())
    }

    pub fn reschedule_recurring_occurrence(
        &mut self,
        input: RescheduleRecurringOccurrenceInput,
        holidays: &HolidaySnapshot,
    ) -> AppResult<RescheduleRecurringResultDto> {
        let target_date = validate_date(&input.occurrence_date, "发生日期")?;
        let next_start_min = clamp_start_min(input.start_min);
        let next_duration = clamp_duration(input.duration);
        match input.scope.as_str() {
            "single" => {
                let occurrence = self.set_recurring_occurrence_state(
                    RecurringOccurrenceStateInput {
                        rule_id: input.rule_id,
                        occurrence_date: input.occurrence_date,
                        done: None,
                        skipped: None,
                        override_start_min: Some(Some(next_start_min)),
                        override_duration: Some(Some(next_duration)),
                    },
                    holidays,
                )?;
                let recurring_rules = self.list_recurring_rules()?;
                Ok(RescheduleRecurringResultDto {
                    scope: "single".into(),
                    recurring_rules,
                    occurrence,
                })
            }
            "this_and_future" => {
                let rule = self
                    .list_recurring_rules()?
                    .into_iter()
                    .find(|r| r.id == input.rule_id)
                    .ok_or_else(|| {
                        AppError::NotFound("原重复规则已归档或不存在，仅支持调整本次安排".into())
                    })?;
                let rule_starts = validate_date(&rule.starts_on, "重复开始日期")?;
                let now = now_rfc3339();
                let time_changed = rule.mode != "timeline"
                    || rule.start_min != Some(next_start_min)
                    || rule.duration != next_duration;
                let mut past_dates_to_snapshot = Vec::new();
                if time_changed && target_date > rule_starts {
                    let window_start = rule_starts.max(target_date - Duration::days(366));
                    let mut cur = window_start;
                    while cur < target_date {
                        if rule_occurs_on(&rule, cur, holidays) {
                            past_dates_to_snapshot.push(cur.format("%Y-%m-%d").to_string());
                        }
                        cur += Duration::days(1);
                    }
                }
                let tx = self.connection.transaction()?;
                if !past_dates_to_snapshot.is_empty() {
                    let existing_past: HashSet<String> = {
                        let mut stmt = tx.prepare(
                            "SELECT occurrence_date FROM recurring_occurrences
                             WHERE rule_id = ?1 AND occurrence_date < ?2",
                        )?;
                        let mapped = stmt
                            .query_map(params![rule.id, input.occurrence_date], |r| r.get(0))?;
                        mapped.collect::<Result<HashSet<_>, _>>()?
                    };
                    for past_date in past_dates_to_snapshot {
                        if existing_past.contains(&past_date) {
                            continue;
                        }
                        let occ = RecurringOccurrenceDto::from_rule(&rule, &past_date);
                        let record = RecurringOccurrenceRecord {
                            override_start_min: rule.start_min,
                            override_duration: Some(rule.duration),
                            occurrence: occ,
                        };
                        tx.execute(
                            "INSERT INTO recurring_occurrences (id, rule_id, occurrence_date, record_json)
                             VALUES (?1, ?2, ?3, ?4)",
                            params![
                                record.occurrence.id,
                                rule.id,
                                past_date,
                                serde_json::to_string(&record)?
                            ],
                        )?;
                    }
                }
                tx.execute(
                    "UPDATE recurring_rules
                     SET mode = 'timeline', start_min = ?2, duration = ?3, updated_at = ?4
                     WHERE id = ?1 AND archived = 0",
                    params![rule.id, next_start_min, next_duration, now],
                )?;
                let future_rows: Vec<(String, String, String)> = {
                    let mut stmt = tx.prepare(
                        "SELECT id, occurrence_date, record_json
                         FROM recurring_occurrences
                         WHERE rule_id = ?1 AND occurrence_date >= ?2",
                    )?;
                    let mapped = stmt.query_map(params![rule.id, input.occurrence_date], |r| {
                        Ok((r.get(0)?, r.get(1)?, r.get(2)?))
                    })?;
                    mapped.collect::<Result<Vec<_>, _>>()?
                };
                for (row_id, occ_date, json) in future_rows {
                    let Ok(mut record) = serde_json::from_str::<RecurringOccurrenceRecord>(&json)
                    else {
                        continue;
                    };
                    let has_subtask_progress = record.occurrence.subtasks.iter().any(|s| s.done);
                    if !record.occurrence.done && !record.occurrence.skipped && !has_subtask_progress
                    {
                        tx.execute("DELETE FROM recurring_occurrences WHERE id = ?1", [row_id])?;
                    } else if record.occurrence.done
                        || (!record.occurrence.skipped && has_subtask_progress)
                    {
                        record.override_start_min = None;
                        record.override_duration = None;
                        if occ_date == input.occurrence_date || !record.occurrence.done {
                            record.occurrence.mode = "timeline".into();
                            record.occurrence.start_min = Some(next_start_min);
                            record.occurrence.duration = next_duration;
                        }
                        tx.execute(
                            "UPDATE recurring_occurrences SET record_json = ?2 WHERE id = ?1",
                            params![row_id, serde_json::to_string(&record)?],
                        )?;
                    }
                }
                tx.commit()?;

                let mut updated_rule = rule;
                updated_rule.mode = "timeline".into();
                updated_rule.start_min = Some(next_start_min);
                updated_rule.duration = next_duration;
                updated_rule.updated_at = now;
                let saved_occ: Option<String> = self
                    .connection
                    .query_row(
                        "SELECT record_json FROM recurring_occurrences WHERE rule_id = ?1 AND occurrence_date = ?2",
                        params![updated_rule.id, input.occurrence_date],
                        |r| r.get(0),
                    )
                    .optional()?;
                let occurrence = if let Some(json) = saved_occ {
                    serde_json::from_str::<RecurringOccurrenceRecord>(&json)?.resolve()
                } else {
                    RecurringOccurrenceDto::from_rule(&updated_rule, &input.occurrence_date)
                };
                let recurring_rules = self.list_recurring_rules()?;
                Ok(RescheduleRecurringResultDto {
                    scope: "this_and_future".into(),
                    recurring_rules,
                    occurrence,
                })
            }
            _ => Err(AppError::Schema(
                "调整范围仅支持 single 或 this_and_future".into(),
            )),
        }
    }

    pub fn postpone_recurring_occurrence(
        &mut self,
        input: PostponeRecurringOccurrenceInput,
        holidays: &HolidaySnapshot,
    ) -> AppResult<PostponeRecurringResultDto> {
        let source_date = validate_date(&input.occurrence_date, "发生日期")?;
        let target_date_naive = source_date
            .succ_opt()
            .ok_or_else(|| AppError::Schema("目标日期溢出".into()))?;
        let target_date = target_date_naive.format("%Y-%m-%d").to_string();
        let rule = self
            .list_recurring_rules()?
            .into_iter()
            .find(|r| r.id == input.rule_id && r.active)
            .ok_or_else(|| AppError::NotFound("原重复规则已暂停或归档，无法推迟".into()))?;
        let existing: Option<String> = self
            .connection
            .query_row(
                "SELECT record_json FROM recurring_occurrences WHERE rule_id = ?1 AND occurrence_date = ?2",
                params![input.rule_id, input.occurrence_date],
                |r| r.get(0),
            )
            .optional()?;
        let mut record = if let Some(json) = existing {
            serde_json::from_str::<RecurringOccurrenceRecord>(&json)?
        } else {
            if !rule_occurs_on(&rule, source_date, holidays) {
                return Err(AppError::NotFound("指定日期没有可推迟的重复事项".into()));
            }
            RecurringOccurrenceRecord {
                occurrence: RecurringOccurrenceDto::from_rule(&rule, &input.occurrence_date),
                override_start_min: None,
                override_duration: None,
            }
        };
        if record.occurrence.done {
            return Err(AppError::Domain("已完成的重复事项无需推迟".into()));
        }
        if record.occurrence.skipped {
            return Err(AppError::Domain("该重复事项已从当日移除".into()));
        }
        let target_existing: Option<String> = self
            .connection
            .query_row(
                "SELECT record_json FROM recurring_occurrences WHERE rule_id = ?1 AND occurrence_date = ?2",
                params![input.rule_id, &target_date],
                |r| r.get(0),
            )
            .optional()?;
        let has_target_occurrence = if let Some(json) = target_existing {
            !serde_json::from_str::<RecurringOccurrenceRecord>(&json)?
                .occurrence
                .skipped
        } else {
            rule_occurs_on(&rule, target_date_naive, holidays)
        };
        if has_target_occurrence {
            return Ok(PostponeRecurringResultDto {
                status: "blocked_duplicate".into(),
                target_date,
                message: Some(format!(
                    "{}月{}日已有同一重复事项，无需推迟",
                    target_date_naive.month(),
                    target_date_naive.day()
                )),
                occurrence: None,
                created_task: None,
            });
        }
        let resolved = record.clone().resolve();
        record.occurrence.skipped = true;
        let is_timeline = resolved.mode == "timeline";
        let task_input = TaskInput {
            title: resolved.title.clone(),
            note: resolved.note.clone(),
            mode: if is_timeline {
                "timeline".into()
            } else {
                "flex".into()
            },
            tag_id: resolved.tag_id.clone(),
            priority: resolved.priority.clone(),
            done: false,
            date: target_date.clone(),
            start_min: resolved.start_min.unwrap_or(9 * 60 + 30),
            duration: resolved.duration,
            date_start: target_date.clone(),
            date_end: target_date.clone(),
            subtasks: resolved
                .subtasks
                .iter()
                .map(|sub| SubtaskInput {
                    id: None,
                    text: sub.text.clone(),
                    done: sub.done,
                })
                .collect(),
            changed_subtask_done_ids: None,
            clear_conflicting_subtask_schedules: false,
        };
        let now = now_rfc3339();
        let record_json = serde_json::to_string(&record)?;
        let tx = self.connection.transaction()?;
        tx.execute(
            "INSERT INTO recurring_occurrences (id, rule_id, occurrence_date, record_json)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(rule_id, occurrence_date) DO UPDATE SET record_json = excluded.record_json",
            params![
                record.occurrence.id,
                input.rule_id,
                input.occurrence_date,
                record_json
            ],
        )?;
        let created_task = Self::insert_task_in_tx(&tx, task_input, None, &now)?;
        tx.commit()?;
        Ok(PostponeRecurringResultDto {
            status: "postponed".into(),
            target_date,
            message: None,
            occurrence: Some(record.resolve()),
            created_task: Some(created_task),
        })
    }

    pub fn undo_postpone_recurring_occurrence(
        &mut self,
        input: UndoPostponeRecurringOccurrenceInput,
    ) -> AppResult<RecurringOccurrenceDto> {
        let _ = validate_date(&input.occurrence_date, "发生日期")?;
        let rule_is_active = self
            .list_recurring_rules()?
            .into_iter()
            .any(|r| r.id == input.rule_id && r.active);
        let tx = self.connection.transaction()?;
        let existing: Option<String> = tx
            .query_row(
                "SELECT record_json FROM recurring_occurrences WHERE rule_id = ?1 AND occurrence_date = ?2",
                params![input.rule_id, input.occurrence_date],
                |r| r.get(0),
            )
            .optional()?;
        let json = existing.ok_or_else(|| AppError::NotFound("找不到可撤销的重复事项记录".into()))?;
        let mut record = serde_json::from_str::<RecurringOccurrenceRecord>(&json)?;
        record.occurrence.skipped = false;
        let has_overrides =
            record.override_start_min.is_some() || record.override_duration.is_some();
        let has_subtask_progress = record.occurrence.subtasks.iter().any(|s| s.done);
        if !record.occurrence.done
            && !record.occurrence.skipped
            && (!has_overrides || !rule_is_active)
            && (!has_subtask_progress || !rule_is_active)
        {
            tx.execute(
                "DELETE FROM recurring_occurrences WHERE rule_id = ?1 AND occurrence_date = ?2",
                params![input.rule_id, input.occurrence_date],
            )?;
        } else {
            tx.execute(
                "UPDATE recurring_occurrences SET record_json = ?3 WHERE rule_id = ?1 AND occurrence_date = ?2",
                params![
                    input.rule_id,
                    input.occurrence_date,
                    serde_json::to_string(&record)?
                ],
            )?;
        }
        tx.execute("DELETE FROM tasks WHERE id = ?1", [&input.task_id])?;
        tx.commit()?;
        Ok(record.resolve())
    }

    // ---- Pomodoro Sessions & Stats ----

    pub fn pomodoro_target_done(&self, id: &str, subtask_id: Option<&str>) -> bool {
        if let Ok(task) = self.get_task(id) {
            return task.deleted_at.is_some()
                || match subtask_id {
                    Some(sub) => task
                        .subtasks
                        .iter()
                        .find(|item| item.id == sub)
                        .is_none_or(|item| item.done),
                    None => task.done,
                };
        }
        self.connection
            .query_row(
                "SELECT record_json FROM recurring_occurrences WHERE id = ?1",
                [id],
                |row| row.get::<_, String>(0),
            )
            .ok()
            .and_then(|json| serde_json::from_str::<RecurringOccurrenceRecord>(&json).ok())
            .is_some_and(|record| record.occurrence.done || record.occurrence.skipped)
    }

    pub fn insert_pomodoro_session(&self, session: &PomodoroSession) -> AppResult<String> {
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
        self.connection.execute(
            "INSERT INTO pomodoro_sessions
                (id, date, phase, task_id, subtask_id, task_title_snapshot, planned_minutes,
                 actual_seconds, started_at, ended_at, completed)
             VALUES (?1, ?2, 'focus', ?3, ?4, ?5, ?6, ?7, ?8, ?9, 1)",
            params![
                id,
                date.to_string(),
                session.task_id,
                session.subtask_id,
                session.task_title_snapshot,
                session.planned_minutes,
                session.actual_seconds,
                session.started_at,
                session.ended_at,
            ],
        )?;
        Ok(id)
    }

    pub fn update_pomodoro_session_duration(
        &self,
        id: &str,
        actual_seconds: u32,
        ended_at: &str,
    ) -> AppResult<()> {
        if id.trim().is_empty() || actual_seconds == 0 {
            return Err(AppError::Schema("专注会话更新参数无效".into()));
        }
        chrono::DateTime::parse_from_rfc3339(ended_at)
            .map_err(|_| AppError::Schema("专注时间必须为 RFC3339 格式".into()))?;
        self.connection.execute(
            "UPDATE pomodoro_sessions SET actual_seconds = ?1, ended_at = ?2 WHERE id = ?3",
            params![actual_seconds, ended_at, id],
        )?;
        Ok(())
    }

    pub fn list_pomodoro_daily_stats(
        &self,
        from_date: &str,
        to_date: &str,
    ) -> AppResult<Vec<PomodoroDailyStatDto>> {
        let start = validate_date(from_date, "起始日期")?;
        let end = validate_date(to_date, "结束日期")?;
        if end < start {
            return Err(AppError::Schema("结束日期不能早于起始日期".into()));
        }
        let mut stmt = self.connection.prepare(
            "SELECT date, COUNT(*), SUM(actual_seconds) / 60 FROM pomodoro_sessions
             WHERE date BETWEEN ?1 AND ?2 AND phase = 'focus' AND completed = 1
             GROUP BY date ORDER BY date",
        )?;
        let rows = stmt.query_map(params![start.to_string(), end.to_string()], |row| {
            Ok(PomodoroDailyStatDto {
                date: row.get(0)?,
                completed_count: row.get(1)?,
                focus_minutes: row.get(2)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    pub fn pomodoro_target_stats(&self, today: &str) -> AppResult<Vec<PomodoroTargetStat>> {
        let date = validate_date(today, "专注日期")?;
        let mut stmt = self.connection.prepare(
            "SELECT task_id, subtask_id, COUNT(*), SUM(actual_seconds),
                    SUM(date = ?1), SUM(CASE WHEN date = ?1 THEN actual_seconds ELSE 0 END)
             FROM pomodoro_sessions
             WHERE phase = 'focus' AND completed = 1 AND task_id IS NOT NULL
             GROUP BY task_id, subtask_id",
        )?;
        let rows = stmt.query_map([date.to_string()], |row| {
            Ok(PomodoroTargetStat {
                task_id: row.get(0)?,
                subtask_id: row.get(1)?,
                count: row.get(2)?,
                seconds: row.get(3)?,
                today_count: row.get(4)?,
                today_seconds: row.get(5)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    pub fn pomodoro_history(&self, scope: PomodoroScope) -> AppResult<Vec<PomodoroSession>> {
        let (condition, values) = match scope {
            PomodoroScope::Task { task_id } => ("task_id = ?1", vec![task_id]),
            PomodoroScope::Period { from, to } => {
                let start = validate_date(&from, "起始日期")?;
                let end = validate_date(&to, "结束日期")?;
                if end < start {
                    return Err(AppError::Schema("结束日期不能早于起始日期".into()));
                }
                (
                    "date BETWEEN ?1 AND ?2",
                    vec![start.to_string(), end.to_string()],
                )
            }
        };
        let mut stmt = self.connection.prepare(&format!(
            "SELECT date, task_id, subtask_id, task_title_snapshot, planned_minutes,
                    actual_seconds, started_at, ended_at
             FROM pomodoro_sessions WHERE phase = 'focus' AND completed = 1 AND {condition}
             ORDER BY date DESC, ended_at DESC, id"
        ))?;
        let rows = stmt.query_map(rusqlite::params_from_iter(values), |row| {
            Ok(PomodoroSession {
                date: row.get(0)?,
                task_id: row.get(1)?,
                subtask_id: row.get(2)?,
                task_title_snapshot: row.get(3)?,
                planned_minutes: row.get(4)?,
                actual_seconds: row.get(5)?,
                started_at: row.get(6)?,
                ended_at: row.get(7)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    // ---- Backup & Restore ----

    pub fn export_backup(&mut self) -> AppResult<WorkspaceBackup> {
        let tx = self.connection.transaction()?;
        let backup = capture_sqlite(&tx, now_rfc3339())?;
        tx.commit()?;
        Ok(backup)
    }

    pub fn restore_backup(&mut self, backup: &WorkspaceBackup) -> AppResult<()> {
        let tx = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        for &(table, _) in BACKUP_TABLES.iter().rev() {
            tx.execute(&format!("DELETE FROM {table}"), [])?;
        }
        insert_rows_sqlite(&tx, backup, false)?;
        tx.commit()?;
        Ok(())
    }
}
