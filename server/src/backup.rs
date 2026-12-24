//! Portable workspace backup & restore validation (compatible with both Time Viewer and Dayweave v1 backups, including v0.2.16..v0.2.19 schemas).

use std::collections::{BTreeMap, HashMap};
use std::sync::Mutex;

use rusqlite::{params_from_iter, types::Value, Connection};
use uuid::Uuid;

use crate::domain::{validate_date, Priority, RecurrenceFrequency, ScheduleMode, TagColor};
use crate::error::{AppError, AppResult};
use crate::models::{
    BackupCell, BackupPreviewDto, RecurringOccurrenceRecord, RecurringSubtaskTemplateDto,
    WorkspaceBackup,
};

pub const FORMAT_TIME_VIEWER: &str = "time-viewer-workspace";
pub const FORMAT_DAYWEAVE_LEGACY: &str = "dayweave-workspace";
pub const BACKUP_VERSION: u32 = 1;
pub const MAX_BACKUP_BYTES: usize = 64 * 1024 * 1024;

// Parent tables come before children for inserts; reverse order for deletes.
// Column order matches Dayweave v1 backup format for seamless bidirectional compatibility.
pub const BACKUP_TABLES: &[(&str, &str)] = &[
    ("tags", "id,name,color,sort_order,created_at,parent_id"),
    (
        "tasks",
        "id,title,note,mode,tag_id,priority,done,date,start_min,duration,date_start,date_end,deleted_at,created_at,updated_at,cancelled_at",
    ),
    (
        "task_subtasks",
        "id,task_id,text,done,sort_order,completed_at,scheduled_date,scheduled_start_min,scheduled_duration,auto_completed_by_parent",
    ),
    (
        "drafts",
        "id,title,note,mode,tag_id,priority,duration,start_min,date_start,date_end,updated_at",
    ),
    ("note_groups", "id,name,sort_order,created_at,updated_at"),
    (
        "notes",
        "id,title,content,tag_id,pinned,linked_date,deleted_at,created_at,updated_at,group_id",
    ),
    (
        "recurring_rules",
        "id,title,note,tag_id,priority,frequency,weekdays_json,month_day,mode,start_min,duration,starts_on,ends_on,active,archived,created_at,updated_at,interval_count,subtasks_json",
    ),
    (
        "recurring_occurrences",
        "id,rule_id,occurrence_date,record_json",
    ),
    (
        "pomodoro_sessions",
        "id,date,phase,task_id,subtask_id,task_title_snapshot,planned_minutes,actual_seconds,started_at,ended_at,completed",
    ),
];

const VALIDATION_SCHEMA_SQL: &str = r#"
    PRAGMA foreign_keys = ON;
    CREATE TABLE tags (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        color TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        parent_id TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE tasks (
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
        updated_at TEXT NOT NULL,
        cancelled_at TEXT NULL
    );
    CREATE TABLE task_subtasks (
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
        ),
        auto_completed_by_parent INTEGER NOT NULL DEFAULT 0
            CHECK (auto_completed_by_parent IN (0, 1) AND (auto_completed_by_parent = 0 OR done != 0))
    );
    CREATE TABLE drafts (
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
    CREATE TABLE note_groups (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE TABLE notes (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT '',
        tag_id TEXT NOT NULL DEFAULT '',
        group_id TEXT NOT NULL DEFAULT '',
        pinned INTEGER NOT NULL DEFAULT 0,
        linked_date TEXT NOT NULL DEFAULT '',
        deleted_at TEXT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE TABLE recurring_rules (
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
    CREATE TABLE recurring_occurrences (
        id TEXT PRIMARY KEY,
        rule_id TEXT NOT NULL REFERENCES recurring_rules(id) ON DELETE RESTRICT,
        occurrence_date TEXT NOT NULL,
        record_json TEXT NOT NULL,
        UNIQUE(rule_id, occurrence_date)
    );
    CREATE TABLE pomodoro_sessions (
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
"#;

#[derive(Default)]
pub struct PendingBackupStore {
    entries: Mutex<HashMap<Uuid, (Uuid, WorkspaceBackup)>>,
}

impl PendingBackupStore {
    pub fn store(&self, user_id: Uuid, token: Uuid, backup: WorkspaceBackup) -> AppResult<()> {
        let mut guard = self
            .entries
            .lock()
            .map_err(|_| AppError::Internal("备份缓存锁不可用".into()))?;
        guard.insert(user_id, (token, backup));
        Ok(())
    }

    pub fn take(&self, user_id: Uuid, token: Uuid) -> AppResult<WorkspaceBackup> {
        let mut guard = self
            .entries
            .lock()
            .map_err(|_| AppError::Internal("备份缓存锁不可用".into()))?;
        let matches = guard.get(&user_id).is_some_and(|(t, _)| *t == token);
        if !matches {
            return Err(AppError::Domain("恢复会话已过期，请重新选择备份文件".into()));
        }
        Ok(guard.remove(&user_id).expect("verified").1)
    }

    pub fn cancel(&self, user_id: Uuid, token: Uuid) -> AppResult<()> {
        let mut guard = self
            .entries
            .lock()
            .map_err(|_| AppError::Internal("备份缓存锁不可用".into()))?;
        if guard.get(&user_id).is_some_and(|(t, _)| *t == token) {
            guard.remove(&user_id);
        }
        Ok(())
    }
}

fn invalid(msg: impl Into<String>) -> AppError {
    AppError::Domain(msg.into())
}

fn validate_field(column: &str, value: &BackupCell) -> AppResult<()> {
    match (column, value) {
        ("id" | "task_id" | "subtask_id" | "rule_id", BackupCell::Text(s))
            if s.trim().is_empty() =>
        {
            return Err(invalid("备份含有空的记录编号"));
        }
        (
            "date" | "date_start" | "date_end" | "starts_on" | "ends_on" | "occurrence_date"
            | "scheduled_date",
            BackupCell::Text(s),
        ) => {
            validate_date(s, "备份中的日期")?;
        }
        ("linked_date", BackupCell::Text(s)) if !s.is_empty() => {
            validate_date(s, "备份中的便签日期")?;
        }
        ("started_at" | "ended_at", BackupCell::Text(s)) => {
            chrono::DateTime::parse_from_rfc3339(s)
                .map_err(|_| invalid("备份含有无效的专注时间"))?;
        }
        ("cancelled_at", BackupCell::Text(s)) => {
            chrono::DateTime::parse_from_rfc3339(s)
                .map_err(|_| invalid("备份含有无效的取消时间"))?;
        }
        ("mode", BackupCell::Text(s)) => {
            ScheduleMode::parse(s)?;
        }
        ("priority", BackupCell::Text(s)) => {
            Priority::parse(s)?;
        }
        ("color", BackupCell::Text(s)) => {
            TagColor::parse(s)?;
        }
        ("frequency", BackupCell::Text(s)) => {
            RecurrenceFrequency::parse(s)?;
        }
        ("weekdays_json", BackupCell::Text(s)) => {
            let days: Vec<u32> = serde_json::from_str(s)?;
            if days.iter().any(|day| !(1..=7).contains(day)) {
                return Err(invalid("备份含有无效的重复星期"));
            }
        }
        ("start_min", BackupCell::Integer(n)) if !(0..=1425).contains(n) => {
            return Err(invalid("备份含有无效的开始时间"));
        }
        ("duration", BackupCell::Integer(n)) if !(15..=1440).contains(n) => {
            return Err(invalid("备份含有无效的任务时长"));
        }
        ("month_day", BackupCell::Integer(n)) if !(1..=31).contains(n) => {
            return Err(invalid("备份含有无效的每月重复日期"));
        }
        ("interval_count", BackupCell::Integer(n)) if !(1..=99).contains(n) => {
            return Err(invalid("备份含有无效的重复间隔"));
        }
        ("subtasks_json", BackupCell::Text(s)) => {
            let subs: Vec<RecurringSubtaskTemplateDto> = serde_json::from_str(s)?;
            if subs
                .iter()
                .any(|sub| sub.id.trim().is_empty() || sub.text.trim().is_empty())
            {
                return Err(invalid("备份含有无效的重复子任务清单"));
            }
        }
        (
            "done" | "active" | "archived" | "pinned" | "auto_completed_by_parent",
            BackupCell::Integer(n),
        ) if !(0..=1).contains(n) => {
            return Err(invalid("备份含有无效的任务状态"));
        }
        _ => {}
    }
    Ok(())
}

pub fn normalize_backup_row(
    table: &str,
    expected_len: usize,
    raw_row: &[BackupCell],
) -> AppResult<Vec<BackupCell>> {
    if table == "recurring_rules" && raw_row.len() == expected_len - 2 {
        let mut normalized = raw_row.to_vec();
        normalized.push(BackupCell::Integer(1));
        normalized.push(BackupCell::Text("[]".into()));
        return Ok(normalized);
    }
    if table == "tasks" && raw_row.len() == expected_len - 1 {
        let mut normalized = raw_row.to_vec();
        normalized.push(BackupCell::Null);
        return Ok(normalized);
    }
    if table == "task_subtasks" && raw_row.len() == expected_len - 1 {
        let mut normalized = raw_row.to_vec();
        normalized.push(BackupCell::Integer(0));
        return Ok(normalized);
    }
    if table == "tags" && raw_row.len() == expected_len - 1 {
        let mut normalized = raw_row.to_vec();
        normalized.push(BackupCell::Text(String::new()));
        return Ok(normalized);
    }
    if table == "notes" && raw_row.len() == expected_len - 1 {
        let mut normalized = raw_row.to_vec();
        normalized.push(BackupCell::Text(String::new()));
        return Ok(normalized);
    }
    if raw_row.len() != expected_len {
        return Err(invalid(format!("备份中的 {table} 字段不完整")));
    }
    Ok(raw_row.to_vec())
}

pub fn insert_rows_sqlite(
    connection: &Connection,
    backup: &WorkspaceBackup,
    validate: bool,
) -> AppResult<()> {
    for &(table, columns) in BACKUP_TABLES {
        let rows = match backup.data.get(table) {
            Some(rows) => rows,
            None if matches!(table, "pomodoro_sessions" | "notes" | "note_groups") => continue,
            None => return Err(invalid("备份缺少必需的数据表")),
        };
        let names: Vec<_> = columns.split(',').collect();
        let placeholders = vec!["?"; names.len()].join(",");
        let mut stmt =
            connection.prepare(&format!("INSERT INTO {table} ({columns}) VALUES ({placeholders})"))?;
        let schema = if validate {
            let mut pragma = connection
                .prepare("SELECT name, type, \"notnull\" OR pk FROM pragma_table_info(?1)")?;
            let cols = pragma
                .query_map([table], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        (row.get::<_, String>(1)?, row.get::<_, bool>(2)?),
                    ))
                })?
                .collect::<rusqlite::Result<HashMap<_, _>>>()?;
            Some(cols)
        } else {
            None
        };
        if table == "tags" && rows.is_empty() {
            return Err(invalid("备份至少需要保留一个任务标签"));
        }
        for raw_row in rows {
            let row = normalize_backup_row(table, names.len(), raw_row)?;
            if let Some(schema) = &schema {
                for (name, cell) in names.iter().zip(&row) {
                    let (kind, required) = &schema[*name];
                    let valid_type = match cell {
                        BackupCell::Null => !required,
                        BackupCell::Integer(_) => kind == "INTEGER",
                        BackupCell::Text(_) => kind == "TEXT",
                    };
                    if !valid_type {
                        return Err(invalid(format!("备份中的 {table}.{name} 字段类型无效")));
                    }
                    validate_field(name, cell)?;
                }
                if table == "recurring_occurrences" {
                    let [BackupCell::Text(id), BackupCell::Text(rule), BackupCell::Text(date), BackupCell::Text(json)] =
                        row.as_slice()
                    else {
                        return Err(invalid("备份中的重复历史字段无效"));
                    };
                    let record: RecurringOccurrenceRecord = serde_json::from_str(json)?;
                    let occurrence = record.resolve();
                    if (&occurrence.id, &occurrence.rule_id, &occurrence.occurrence_date)
                        != (id, rule, date)
                    {
                        return Err(invalid("备份中的重复历史与所属事项不一致"));
                    }
                    ScheduleMode::parse(&occurrence.mode)?;
                    Priority::parse(&occurrence.priority)?;
                }
            }
            stmt.execute(params_from_iter(row.iter().map(
                |cell| -> &dyn rusqlite::ToSql {
                    match cell {
                        BackupCell::Null => &rusqlite::types::Null,
                        BackupCell::Integer(n) => n,
                        BackupCell::Text(s) => s,
                    }
                },
            )))?;
        }
    }
    Ok(())
}

pub fn capture_sqlite(connection: &Connection, exported_at: String) -> AppResult<WorkspaceBackup> {
    let mut data = BTreeMap::new();
    for &(table, columns) in BACKUP_TABLES {
        let mut stmt = connection.prepare(&format!("SELECT {columns} FROM {table} ORDER BY rowid"))?;
        let count = stmt.column_count();
        let mut rows = stmt.query([])?;
        let mut records = Vec::new();
        while let Some(row) = rows.next()? {
            let mut record = Vec::with_capacity(count);
            for i in 0..count {
                record.push(match row.get::<_, Value>(i)? {
                    Value::Null => BackupCell::Null,
                    Value::Integer(value) => BackupCell::Integer(value),
                    Value::Text(value) => BackupCell::Text(value),
                    _ => return Err(invalid("当前数据包含无法备份的字段类型")),
                });
            }
            records.push(record);
        }
        data.insert(table.to_owned(), records);
    }
    Ok(WorkspaceBackup {
        format: FORMAT_TIME_VIEWER.into(),
        version: BACKUP_VERSION,
        exported_at,
        data,
    })
}

pub fn validate_and_preview_backup(
    backup: &WorkspaceBackup,
    file_name: String,
) -> AppResult<BackupPreviewDto> {
    if backup.format != FORMAT_TIME_VIEWER && backup.format != FORMAT_DAYWEAVE_LEGACY {
        return Err(invalid("所选文件不是有效的 Time Viewer / Dayweave 备份文件"));
    }
    if backup.version != BACKUP_VERSION {
        return Err(invalid(
            "当前版本不支持该备份格式版本，请使用兼容版本恢复",
        ));
    }
    if chrono::DateTime::parse_from_rfc3339(&backup.exported_at).is_err() {
        return Err(invalid("备份导出时间无效"));
    }
    if backup
        .data
        .keys()
        .any(|key| !BACKUP_TABLES.iter().any(|&(table, _)| table == key.as_str()))
    {
        return Err(invalid("备份含有未知的数据表"));
    }
    let mut conn = Connection::open_in_memory()?;
    conn.execute_batch(VALIDATION_SCHEMA_SQL)?;
    let tx = conn.transaction()?;
    insert_rows_sqlite(&tx, backup, true)?;
    let invalid_hierarchy: bool = tx.query_row(
        "SELECT EXISTS(
            SELECT 1 FROM tags c
            WHERE c.parent_id != '' AND (
                c.parent_id = c.id
                OR NOT EXISTS(
                    SELECT 1 FROM tags p
                    WHERE p.id = c.parent_id AND p.parent_id = '' AND p.color = c.color
                )
            )
        )",
        [],
        |r| r.get(0),
    )?;
    if invalid_hierarchy {
        return Err(invalid("备份中的二级标签层级或颜色关联无效"));
    }
    let tasks: i64 = tx.query_row(
        "SELECT count(*) FROM tasks WHERE deleted_at IS NULL",
        [],
        |r| r.get(0),
    )?;
    let trash_tasks: i64 = tx.query_row(
        "SELECT count(*) FROM tasks WHERE deleted_at IS NOT NULL",
        [],
        |r| r.get(0),
    )?;
    let trash_notes: i64 = tx.query_row(
        "SELECT count(*) FROM notes WHERE deleted_at IS NOT NULL",
        [],
        |r| r.get(0),
    )?;
    let notes: i64 = tx.query_row(
        "SELECT count(*) FROM notes WHERE deleted_at IS NULL",
        [],
        |r| r.get(0),
    )?;
    let note_groups: usize = tx.query_row(
        "SELECT count(*) FROM note_groups",
        [],
        |r| r.get::<_, i64>(0),
    )? as usize;
    Ok(BackupPreviewDto {
        token: Uuid::new_v4(),
        file_name,
        exported_at: backup.exported_at.clone(),
        tasks,
        trash: trash_tasks + trash_notes,
        drafts: backup.data.get("drafts").map_or(0, Vec::len),
        recurring_rules: backup.data.get("recurring_rules").map_or(0, Vec::len),
        notes,
        note_groups,
    })
}
