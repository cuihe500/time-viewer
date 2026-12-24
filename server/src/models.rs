use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::{Datelike, Duration, NaiveDate};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::domain::{
    clamp_duration, clamp_start_min, last_day_of_month, validate_date, validate_title, Priority,
    RecurrenceFrequency, ScheduleMode,
};
use crate::error::{AppError, AppResult};
use crate::holiday_calendar::Snapshot as HolidaySnapshot;

// ---- Auth & Multi-User Models ----

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UserDto {
    pub id: Uuid,
    pub username: String,
    pub display_name: String,
    pub role: String,
    pub created_at: String,
}

#[derive(Debug, Clone)]
pub struct UserRecord {
    pub id: Uuid,
    pub username: String,
    pub display_name: String,
    pub password_hash: String,
    pub role: String,
    pub created_at: String,
}

impl From<UserRecord> for UserDto {
    fn from(r: UserRecord) -> Self {
        Self {
            id: r.id,
            username: r.username,
            display_name: r.display_name,
            role: r.role,
            created_at: r.created_at,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InviteCodeDto {
    pub code: String,
    pub note: String,
    pub created_by: Uuid,
    pub used_by: Option<Uuid>,
    pub used_by_username: Option<String>,
    pub used_at: Option<String>,
    pub expires_at: Option<String>,
    pub revoked: bool,
    pub created_at: String,
}

// ---- Workspace Domain DTOs ----

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TrashKind {
    Task,
    Note,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TagDto {
    pub id: String,
    pub name: String,
    pub color: String,
    #[serde(default)]
    pub parent_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SubtaskSchedule {
    pub date: String,
    pub start_min: i64,
    pub duration: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SubtaskDto {
    pub id: String,
    pub text: String,
    pub done: bool,
    pub completed_at: Option<String>,
    pub schedule: Option<SubtaskSchedule>,
    #[serde(default)]
    pub auto_completed_by_parent: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TaskDto {
    pub id: String,
    pub title: String,
    pub note: String,
    pub mode: String,
    pub tag_id: String,
    pub priority: String,
    pub done: bool,
    pub date: String,
    pub start_min: i64,
    pub duration: i64,
    pub date_start: String,
    pub date_end: String,
    pub subtasks: Vec<SubtaskDto>,
    pub cancelled_at: Option<String>,
    pub deleted_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UndoRestartTaskInput {
    pub task_id: String,
    pub expected_updated_at: String,
    pub mode: String,
    pub date: String,
    pub date_start: String,
    pub date_end: String,
    pub cancelled_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskInput {
    pub title: String,
    #[serde(default)]
    pub note: String,
    pub mode: String,
    #[serde(default)]
    pub tag_id: String,
    #[serde(default)]
    pub priority: String,
    #[serde(default)]
    pub done: bool,
    pub date: String,
    pub start_min: i64,
    pub duration: i64,
    pub date_start: String,
    pub date_end: String,
    #[serde(default)]
    pub subtasks: Vec<SubtaskInput>,
    pub changed_subtask_done_ids: Option<Vec<String>>,
    #[serde(default)]
    pub clear_conflicting_subtask_schedules: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskScheduleChange {
    pub task_id: String,
    pub expected_updated_at: String,
    pub schedule: TaskScheduleState,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskScheduleState {
    pub mode: String,
    pub done: bool,
    pub date: String,
    pub start_min: i64,
    pub date_start: String,
    pub date_end: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtaskInput {
    #[serde(default)]
    pub id: Option<String>,
    pub text: String,
    #[serde(default)]
    pub done: bool,
    #[serde(default)]
    pub auto_completed_by_parent: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NoteGroupDto {
    pub id: String,
    pub name: String,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NoteDto {
    pub id: String,
    pub title: String,
    pub content: String,
    pub tag_id: String,
    pub group_id: String,
    pub pinned: bool,
    pub linked_date: String,
    pub deleted_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteInput {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub tag_id: String,
    #[serde(default)]
    pub group_id: String,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub linked_date: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DraftDto {
    pub id: String,
    pub title: String,
    pub note: String,
    pub mode: String,
    pub tag_id: String,
    pub priority: String,
    pub duration: i64,
    pub start_min: i64,
    pub date_start: String,
    pub date_end: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftInput {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub note: String,
    #[serde(default = "default_mode")]
    pub mode: String,
    #[serde(default)]
    pub tag_id: String,
    #[serde(default)]
    pub priority: String,
    #[serde(default = "default_duration")]
    pub duration: i64,
    #[serde(default = "default_start_min")]
    pub start_min: i64,
    #[serde(default)]
    pub date_start: String,
    #[serde(default)]
    pub date_end: String,
}

fn default_mode() -> String {
    "pool".into()
}
fn default_duration() -> i64 {
    60
}
fn default_start_min() -> i64 {
    17 * 60
}
fn default_recurring_mode() -> String {
    "timeline".into()
}
fn default_interval() -> u32 {
    1
}
fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecurringSubtaskTemplateDto {
    pub id: String,
    pub text: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurringSubtaskInput {
    #[serde(default)]
    pub id: Option<String>,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecurringOccurrenceSubtaskDto {
    pub id: String,
    pub text: String,
    pub done: bool,
    #[serde(default)]
    pub completed_at: Option<String>,
    #[serde(default)]
    pub auto_completed_by_parent: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecurringRuleDto {
    pub id: String,
    pub title: String,
    pub note: String,
    pub tag_id: String,
    pub priority: String,
    pub frequency: String,
    #[serde(default = "default_interval")]
    pub interval: u32,
    pub weekdays: Vec<u32>,
    pub month_day: Option<u32>,
    pub mode: String,
    pub start_min: Option<i64>,
    pub duration: i64,
    pub starts_on: String,
    pub ends_on: Option<String>,
    pub active: bool,
    #[serde(default)]
    pub subtasks: Vec<RecurringSubtaskTemplateDto>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurringRuleInput {
    pub title: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub tag_id: String,
    #[serde(default)]
    pub priority: String,
    pub frequency: String,
    #[serde(default = "default_interval")]
    pub interval: u32,
    #[serde(default)]
    pub weekdays: Vec<u32>,
    #[serde(default)]
    pub month_day: Option<u32>,
    #[serde(default = "default_recurring_mode")]
    pub mode: String,
    #[serde(default)]
    pub start_min: Option<i64>,
    #[serde(default = "default_duration")]
    pub duration: i64,
    pub starts_on: String,
    #[serde(default)]
    pub ends_on: Option<String>,
    #[serde(default = "default_true")]
    pub active: bool,
    #[serde(default)]
    pub subtasks: Vec<RecurringSubtaskInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecurringOccurrenceDto {
    pub id: String,
    pub rule_id: String,
    pub occurrence_date: String,
    pub title: String,
    pub note: String,
    pub tag_id: String,
    pub priority: String,
    pub mode: String,
    pub start_min: Option<i64>,
    pub duration: i64,
    pub done: bool,
    pub skipped: bool,
    #[serde(default)]
    pub subtasks: Vec<RecurringOccurrenceSubtaskDto>,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct RecurringOccurrenceRecord {
    pub occurrence: RecurringOccurrenceDto,
    pub override_start_min: Option<i64>,
    pub override_duration: Option<i64>,
}

impl RecurringOccurrenceRecord {
    pub fn resolve(mut self) -> RecurringOccurrenceDto {
        self.occurrence.start_min = self.override_start_min.or(self.occurrence.start_min);
        self.occurrence.duration = self.override_duration.unwrap_or(self.occurrence.duration);
        self.occurrence
    }
}

impl RecurringOccurrenceDto {
    pub fn from_rule(rule: &RecurringRuleDto, date: &str) -> Self {
        Self {
            id: format!("ro:{}:{date}", rule.id),
            rule_id: rule.id.clone(),
            occurrence_date: date.into(),
            title: rule.title.clone(),
            note: rule.note.clone(),
            tag_id: rule.tag_id.clone(),
            priority: rule.priority.clone(),
            mode: rule.mode.clone(),
            start_min: rule.start_min,
            duration: rule.duration,
            done: false,
            skipped: false,
            subtasks: rule
                .subtasks
                .iter()
                .map(|sub| RecurringOccurrenceSubtaskDto {
                    id: sub.id.clone(),
                    text: sub.text.clone(),
                    done: false,
                    completed_at: None,
                    auto_completed_by_parent: false,
                })
                .collect(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurringOccurrenceStateInput {
    pub rule_id: String,
    pub occurrence_date: String,
    #[serde(default)]
    pub done: Option<bool>,
    #[serde(default)]
    pub skipped: Option<bool>,
    #[serde(default)]
    pub override_start_min: Option<Option<i64>>,
    #[serde(default)]
    pub override_duration: Option<Option<i64>>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RescheduleRecurringOccurrenceInput {
    pub rule_id: String,
    pub occurrence_date: String,
    pub start_min: i64,
    pub duration: i64,
    pub scope: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RescheduleRecurringResultDto {
    pub scope: String,
    pub recurring_rules: Vec<RecurringRuleDto>,
    pub occurrence: RecurringOccurrenceDto,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PostponeRecurringOccurrenceInput {
    pub rule_id: String,
    pub occurrence_date: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UndoPostponeRecurringOccurrenceInput {
    pub rule_id: String,
    pub occurrence_date: String,
    pub task_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PostponeRecurringResultDto {
    pub status: String,
    pub target_date: String,
    pub message: Option<String>,
    pub occurrence: Option<RecurringOccurrenceDto>,
    pub created_task: Option<TaskDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSnapshotDto {
    pub tags: Vec<TagDto>,
    pub tasks: Vec<TaskDto>,
    pub trash: Vec<TaskDto>,
    pub drafts: Vec<DraftDto>,
    pub note_groups: Vec<NoteGroupDto>,
    pub notes: Vec<NoteDto>,
    pub trashed_notes: Vec<NoteDto>,
    pub recurring_rules: Vec<RecurringRuleDto>,
    pub archived_recurring_rules: Vec<RecurringRuleDto>,
    pub settings: HashMap<String, String>,
}

// ---- Pomodoro Persistence DTOs ----

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PomodoroSession {
    pub date: String,
    pub task_id: Option<String>,
    pub subtask_id: Option<String>,
    pub task_title_snapshot: Option<String>,
    pub planned_minutes: u32,
    pub actual_seconds: u32,
    pub started_at: String,
    pub ended_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum PomodoroScope {
    Task { task_id: String },
    Period { from: String, to: String },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PomodoroTargetStat {
    pub task_id: String,
    pub subtask_id: Option<String>,
    pub count: u64,
    pub seconds: u64,
    pub today_count: u64,
    pub today_seconds: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PomodoroDailyStatDto {
    pub date: String,
    pub completed_count: u32,
    pub focus_minutes: u32,
}

// ---- Backup Models ----

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum BackupCell {
    Null,
    Integer(i64),
    Text(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkspaceBackup {
    pub format: String,
    pub version: u32,
    pub exported_at: String,
    pub data: BTreeMap<String, Vec<Vec<BackupCell>>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupPreviewDto {
    pub token: Uuid,
    pub file_name: String,
    pub exported_at: String,
    pub tasks: i64,
    pub trash: i64,
    pub drafts: usize,
    pub recurring_rules: usize,
    pub notes: i64,
    pub note_groups: usize,
}

pub fn validate_note_group_name(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::Domain("分组名称不能为空".into()));
    }
    if trimmed.chars().count() > 32 {
        return Err(AppError::Domain("分组名称最多 32 个字符".into()));
    }
    Ok(trimmed.to_string())
}

pub fn validate_note_linked_date(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    validate_date(trimmed, "关联日期")?;
    Ok(trimmed.to_string())
}

pub fn task_cancel_block_reason(task: &TaskDto) -> Option<&'static str> {
    if task.deleted_at.is_some() {
        return Some("找不到指定任务");
    }
    if task.cancelled_at.is_some() {
        return Some("该任务已取消");
    }
    if task.done {
        return Some("已完成任务不可取消，请先取消勾选完成");
    }
    let has_done_sub = task.subtasks.iter().any(|s| s.done);
    let has_scheduled_sub = task.subtasks.iter().any(|s| s.schedule.is_some());
    match (has_done_sub, has_scheduled_sub) {
        (true, true) => Some("请先取消子任务的完成状态与时间安排"),
        (true, false) => Some("请先取消子任务的完成状态"),
        (false, true) => Some("请先取消子任务的时间安排"),
        (false, false) => None,
    }
}

// ---- Shared Normalization & Rule Evaluation Helpers (Engine-Agnostic!) ----

pub struct NormalizedTask {
    pub title: String,
    pub note: String,
    pub mode: ScheduleMode,
    pub tag_id: String,
    pub priority: Priority,
    pub done: bool,
    pub date: String,
    pub start_min: i64,
    pub duration: i64,
    pub date_start: String,
    pub date_end: String,
    pub subtasks: Vec<SubtaskInput>,
}

pub fn normalize_task_input(input: TaskInput) -> AppResult<NormalizedTask> {
    let title = validate_title(&input.title)?;
    let mode = ScheduleMode::parse(&input.mode)?;
    let priority = Priority::parse(&input.priority)?;
    let _ = validate_date(&input.date, "任务日期")?;
    let (date_start, date_end) = if mode == ScheduleMode::Flex {
        let d_start = validate_date(&input.date_start, "开始日期")?;
        let d_end = validate_date(&input.date_end, "结束日期")?;
        if d_end < d_start {
            (input.date_start.clone(), input.date_start)
        } else {
            (input.date_start, input.date_end)
        }
    } else {
        (input.date.clone(), input.date.clone())
    };
    let start_min = clamp_start_min(input.start_min);
    let duration = clamp_duration(input.duration);
    Ok(NormalizedTask {
        title,
        note: input.note,
        mode,
        tag_id: input.tag_id,
        priority,
        done: input.done,
        date: input.date,
        start_min,
        duration,
        date_start,
        date_end,
        subtasks: input.subtasks,
    })
}

pub fn subtask_date_fits(task: &TaskDto, date: &str) -> AppResult<bool> {
    let day = validate_date(date, "子任务排期日期")?;
    Ok(task.mode == "flex"
        && validate_date(&task.date_start, "开始日期")? <= day
        && day <= validate_date(&task.date_end, "结束日期")?)
}

pub fn validate_subtask_schedule(task: &TaskDto, schedule: &SubtaskSchedule) -> AppResult<()> {
    if schedule.date.len() != 10 || !subtask_date_fits(task, &schedule.date)? {
        return Err(AppError::Schema(
            "排期日期必须在母任务日期范围内，格式为 YYYY-MM-DD".into(),
        ));
    }
    if !(0..1440).contains(&schedule.start_min)
        || !(15..=1440 - schedule.start_min).contains(&schedule.duration)
        || schedule.start_min % 5 != 0
        || schedule.duration % 5 != 0
    {
        return Err(AppError::Schema(
            "子任务排期须对齐 5 分钟刻度，且不能跨午夜".into(),
        ));
    }
    Ok(())
}

pub struct NormalizedRecurringRule {
    pub title: String,
    pub note: String,
    pub tag_id: String,
    pub priority: Priority,
    pub frequency: RecurrenceFrequency,
    pub interval: u32,
    pub weekdays: Vec<u32>,
    pub month_day: Option<u32>,
    pub mode: ScheduleMode,
    pub start_min: Option<i64>,
    pub duration: i64,
    pub starts_on: String,
    pub ends_on: Option<String>,
    pub active: bool,
    pub subtasks: Vec<RecurringSubtaskTemplateDto>,
}

pub fn normalize_recurring_subtasks(
    input: Vec<RecurringSubtaskInput>,
) -> AppResult<Vec<RecurringSubtaskTemplateDto>> {
    let mut seen = HashSet::new();
    let mut subtasks = Vec::with_capacity(input.len());
    for sub in input {
        let text = sub.text.trim();
        if text.is_empty() {
            continue;
        }
        if text.chars().count() > 200 {
            return Err(AppError::Schema("子任务内容不能超过 200 个字符".into()));
        }
        let id = sub
            .id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("rs-{}", Uuid::new_v4()));
        if !seen.insert(id.clone()) {
            return Err(AppError::Schema(format!("重复的子任务 ID：{id}")));
        }
        subtasks.push(RecurringSubtaskTemplateDto {
            id,
            text: text.to_string(),
        });
    }
    Ok(subtasks)
}

pub fn normalize_recurring_input(input: RecurringRuleInput) -> AppResult<NormalizedRecurringRule> {
    let title = validate_title(&input.title)?;
    let priority = Priority::parse(&input.priority)?;
    let frequency = RecurrenceFrequency::parse(&input.frequency)?;
    let interval = if frequency == RecurrenceFrequency::Weekdays {
        1
    } else {
        input.interval.clamp(1, 99)
    };
    let mode = match ScheduleMode::parse(&input.mode)? {
        ScheduleMode::Timeline => ScheduleMode::Timeline,
        _ => ScheduleMode::Flex,
    };
    let start_d = validate_date(&input.starts_on, "重复开始日期")?;
    let ends_on = match input.ends_on.filter(|s| !s.trim().is_empty()) {
        Some(end_s) => {
            let end_d = validate_date(&end_s, "重复结束日期")?;
            if end_d < start_d {
                return Err(AppError::Domain("结束日期不能早于开始日期".into()));
            }
            Some(end_s)
        }
        None => None,
    };
    let mut weekdays: Vec<u32> = input
        .weekdays
        .into_iter()
        .filter(|w| (1..=7).contains(w))
        .collect();
    weekdays.sort_unstable();
    weekdays.dedup();
    if frequency == RecurrenceFrequency::Weekly && weekdays.is_empty() {
        weekdays.push(start_d.weekday().number_from_monday());
    }
    let month_day = if frequency == RecurrenceFrequency::Monthly {
        Some(input.month_day.unwrap_or(start_d.day()).clamp(1, 31))
    } else {
        None
    };
    let start_min = if mode == ScheduleMode::Timeline {
        Some(clamp_start_min(input.start_min.unwrap_or(9 * 60 + 30)))
    } else {
        None
    };
    let duration = clamp_duration(input.duration);
    let subtasks = normalize_recurring_subtasks(input.subtasks)?;
    Ok(NormalizedRecurringRule {
        title,
        note: input.note,
        tag_id: input.tag_id,
        priority,
        frequency,
        interval,
        weekdays,
        month_day,
        mode,
        start_min,
        duration,
        starts_on: input.starts_on,
        ends_on,
        active: input.active,
        subtasks,
    })
}

pub fn rule_occurs_on(
    rule: &RecurringRuleDto,
    date: NaiveDate,
    holidays: &HolidaySnapshot,
) -> bool {
    if !rule.active {
        return false;
    }
    let Ok(starts) = NaiveDate::parse_from_str(&rule.starts_on, "%Y-%m-%d") else {
        return false;
    };
    if date < starts {
        return false;
    }
    if let Some(ref end_s) = rule.ends_on {
        if let Ok(ends) = NaiveDate::parse_from_str(end_s, "%Y-%m-%d") {
            if date > ends {
                return false;
            }
        }
    }
    let interval = rule.interval.clamp(1, 99) as i64;
    match rule.frequency.as_str() {
        "daily" => (date - starts).num_days() % interval == 0,
        "weekdays" => match holidays.workday_on(date) {
            Some(is_workday) => is_workday,
            None => date.weekday().number_from_monday() <= 5,
        },
        "weekly" => {
            if !rule.weekdays.contains(&date.weekday().number_from_monday()) {
                return false;
            }
            let start_mon =
                starts - Duration::days((starts.weekday().number_from_monday() - 1) as i64);
            let date_mon = date - Duration::days((date.weekday().number_from_monday() - 1) as i64);
            let weeks_diff = (date_mon - start_mon).num_days() / 7;
            weeks_diff >= 0 && weeks_diff % interval == 0
        }
        "monthly" => {
            let months_diff =
                (date.year() - starts.year()) * 12 + (date.month() as i32 - starts.month() as i32);
            if months_diff < 0 || i64::from(months_diff) % interval != 0 {
                return false;
            }
            let target_day = rule.month_day.unwrap_or(starts.day());
            let last_day = last_day_of_month(date.year(), date.month());
            date.day() == target_day.min(last_day)
        }
        "yearly" => {
            let years_diff = date.year() - starts.year();
            if years_diff < 0 || i64::from(years_diff) % interval != 0 {
                return false;
            }
            let last_day = last_day_of_month(date.year(), starts.month());
            date.month() == starts.month() && date.day() == starts.day().min(last_day)
        }
        _ => false,
    }
}

pub const DEFAULT_TAGS: &[(&str, &str, &str, i64)] = &[
    ("work", "工作", "blue", 0),
    ("focus", "专注项目", "indigo", 1),
    ("study", "学习", "emerald", 2),
    ("life", "生活健康", "amber", 3),
    ("urgent", "重要跟进", "rose", 4),
];

pub const DEFAULT_UI_SETTINGS: &[(&str, &str)] = &[
    ("ui.theme_mode", "light"),
    ("ui.theme_style", "skylight"),
    ("ui.show_lunar", "true"),
    ("ui.snap_step", "15"),
    ("ui.default_duration", "0"),
    ("ui.enable_drag_create", "true"),
    ("ui.auto_draft", "true"),
    ("pomodoro.focus_minutes", "25"),
    ("pomodoro.short_break_minutes", "5"),
    ("pomodoro.long_break_minutes", "15"),
    ("pomodoro.rounds_per_cycle", "4"),
    ("pomodoro.auto_start_break", "false"),
    ("pomodoro.after_focus", "flow"),
    ("pomodoro.keep_docked_visible", "false"),
    ("pomodoro.sound_enabled", "true"),
    ("pomodoro.mute_schedule_reminder", "true"),
    ("pomodoro.theme", "follow_main"),
];
