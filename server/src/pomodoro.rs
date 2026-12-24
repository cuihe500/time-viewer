//! Multi-user isolated Pomodoro timer state machine (ported from Dayweave, decoupled from Tauri/Win32).

use std::collections::HashMap;
use std::sync::Arc;

use chrono::{DateTime, TimeDelta, Utc};
use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;
use uuid::Uuid;

use crate::domain::shanghai_offset;
use crate::error::{AppError, AppResult};
use crate::models::PomodoroSession;
use crate::storage::Storage;

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Focus,
    Short,
    Long,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Idle,
    Running,
    Paused,
    Grace,
    Flow,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum AfterFocusMode {
    Flow,
    Break,
    Manual,
}

const FLOW_GRACE_SECONDS: i64 = 3;
const MAX_UNATTENDED_FLOW_MINUTES: i64 = 10;

fn default_true() -> bool {
    true
}
fn default_theme() -> String {
    "follow_main".to_string()
}
fn default_after_focus() -> AfterFocusMode {
    AfterFocusMode::Flow
}

fn normalize_after_focus(raw: &str) -> Option<AfterFocusMode> {
    match raw {
        "flow" => Some(AfterFocusMode::Flow),
        "break" => Some(AfterFocusMode::Break),
        "manual" => Some(AfterFocusMode::Manual),
        _ => None,
    }
}

fn after_focus_str(mode: AfterFocusMode) -> &'static str {
    match mode {
        AfterFocusMode::Flow => "flow",
        AfterFocusMode::Break => "break",
        AfterFocusMode::Manual => "manual",
    }
}

fn normalize_pomodoro_theme(raw: &str) -> Option<&'static str> {
    match raw {
        "follow_main" => Some("follow_main"),
        "light" => Some("light"),
        "dark" => Some("dark"),
        _ => None,
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PomodoroSettingsDto {
    pub focus_minutes: u32,
    pub short_break_minutes: u32,
    pub long_break_minutes: u32,
    pub rounds_per_cycle: u32,
    pub auto_start_break: bool,
    #[serde(default = "default_after_focus")]
    pub after_focus: AfterFocusMode,
    #[serde(default)]
    pub keep_docked_visible: bool,
    #[serde(default = "default_true")]
    pub always_on_top: bool,
    #[serde(default = "default_true")]
    pub avoid_sidebar: bool,
    pub sound_enabled: bool,
    pub mute_schedule_reminder: bool,
    #[serde(default = "default_theme")]
    pub theme: String,
}

impl PomodoroSettingsDto {
    async fn load(storage: &Storage, user_id: Uuid) -> AppResult<Self> {
        let map = storage.list_ui_settings(user_id).await?;
        let read = |key: &str, default: u32| -> u32 {
            map.get(key)
                .and_then(|v| v.parse().ok())
                .unwrap_or(default)
        };
        let read_bool = |key: &str, default: bool| -> bool {
            map.get(key)
                .and_then(|v| v.parse().ok())
                .unwrap_or(default)
        };
        let after_focus = map
            .get("pomodoro.after_focus")
            .and_then(|v| normalize_after_focus(v))
            .unwrap_or_else(default_after_focus);
        let auto_start_break = after_focus == AfterFocusMode::Break;
        Ok(Self {
            focus_minutes: read("pomodoro.focus_minutes", 25).clamp(1, 90),
            short_break_minutes: read("pomodoro.short_break_minutes", 5).clamp(1, 30),
            long_break_minutes: read("pomodoro.long_break_minutes", 15).clamp(1, 60),
            rounds_per_cycle: read("pomodoro.rounds_per_cycle", 4).clamp(1, 12),
            auto_start_break,
            after_focus,
            keep_docked_visible: read_bool("pomodoro.keep_docked_visible", false),
            always_on_top: read_bool("pomodoro.always_on_top", true),
            avoid_sidebar: read_bool("pomodoro.avoid_sidebar", true),
            sound_enabled: read_bool("pomodoro.sound_enabled", true),
            mute_schedule_reminder: read_bool("pomodoro.mute_schedule_reminder", true),
            theme: map
                .get("pomodoro.theme")
                .and_then(|v| normalize_pomodoro_theme(v).map(str::to_string))
                .unwrap_or_else(default_theme),
        })
    }

    async fn save(&self, storage: &Storage, user_id: Uuid) -> AppResult<()> {
        if !(1..=90).contains(&self.focus_minutes)
            || !(1..=30).contains(&self.short_break_minutes)
            || !(1..=60).contains(&self.long_break_minutes)
            || !(1..=12).contains(&self.rounds_per_cycle)
        {
            return Err(AppError::Domain("番茄时长或轮数超出范围".into()));
        }
        let theme = normalize_pomodoro_theme(&self.theme)
            .ok_or_else(|| AppError::Domain("番茄主题模式无效".into()))?;
        let auto_start_break = self.after_focus == AfterFocusMode::Break;
        storage
            .save_pomodoro_settings(
                user_id,
                &[
                    ("pomodoro.focus_minutes", self.focus_minutes.to_string()),
                    (
                        "pomodoro.short_break_minutes",
                        self.short_break_minutes.to_string(),
                    ),
                    (
                        "pomodoro.long_break_minutes",
                        self.long_break_minutes.to_string(),
                    ),
                    (
                        "pomodoro.rounds_per_cycle",
                        self.rounds_per_cycle.to_string(),
                    ),
                    ("pomodoro.auto_start_break", auto_start_break.to_string()),
                    (
                        "pomodoro.after_focus",
                        after_focus_str(self.after_focus).to_string(),
                    ),
                    (
                        "pomodoro.keep_docked_visible",
                        self.keep_docked_visible.to_string(),
                    ),
                    ("pomodoro.always_on_top", self.always_on_top.to_string()),
                    ("pomodoro.avoid_sidebar", self.avoid_sidebar.to_string()),
                    ("pomodoro.sound_enabled", self.sound_enabled.to_string()),
                    (
                        "pomodoro.mute_schedule_reminder",
                        self.mute_schedule_reminder.to_string(),
                    ),
                    ("pomodoro.theme", theme.to_string()),
                ],
            )
            .await
    }

    fn seconds(&self, phase: Phase) -> u32 {
        60 * match phase {
            Phase::Focus => self.focus_minutes,
            Phase::Short => self.short_break_minutes,
            Phase::Long => self.long_break_minutes,
        }
    }
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PomodoroInput {
    pub task_id: Option<String>,
    pub subtask_id: Option<String>,
    pub title: Option<String>,
    pub meta: Option<String>,
    pub phase: Option<Phase>,
    #[serde(default)]
    pub replace: bool,
    #[serde(default)]
    pub expected_generation: Option<u64>,
    pub expected_phase_id: Option<u64>,
}

#[derive(Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PomodoroStateDto {
    pub revision: u64,
    pub history_revision: u64,
    pub generation: u64,
    pub phase_id: u64,
    pub ready: bool,
    pub phase: Phase,
    pub status: Status,
    pub total_seconds: u32,
    pub remaining_seconds: u32,
    pub grace_remaining_seconds: u32,
    pub flow_seconds: u32,
    pub bound_task_id: Option<String>,
    pub bound_subtask_id: Option<String>,
    pub bound_title: Option<String>,
    pub bound_meta: Option<String>,
    pub today_completed_count: u32,
    pub today_focus_minutes: u32,
    pub settings: PomodoroSettingsDto,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PomodoroCompletedDto {
    pub completed_phase: Phase,
    pub next_phase: Phase,
    pub next_phase_id: u64,
    pub bound_task_id: Option<String>,
    pub bound_title: Option<String>,
    pub sound_enabled: bool,
    pub minutes: u32,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PomodoroDispatchResponse {
    pub state: PomodoroStateDto,
    pub completed: Option<PomodoroCompletedDto>,
}

pub enum PomodoroAction {
    Tick,
    Start(Option<PomodoroInput>),
    Toggle(Option<PomodoroInput>),
    Bind(PomodoroInput),
    Pause {
        expected_generation: Option<u64>,
    },
    Resume {
        expected_generation: Option<u64>,
    },
    Reset {
        phase: Option<Phase>,
        expected_generation: Option<u64>,
    },
    Skip {
        expected_generation: Option<u64>,
    },
    Add {
        minutes: u32,
        expected_generation: Option<u64>,
    },
    EnterFlow {
        expected_generation: Option<u64>,
    },
    FinishFlow {
        start_break: bool,
        expected_generation: Option<u64>,
    },
    HoldGrace {
        hold: bool,
    },
    Settings(PomodoroSettingsDto),
}

fn date_at(at: DateTime<Utc>) -> String {
    at.with_timezone(&shanghai_offset())
        .date_naive()
        .to_string()
}

struct UserTimer {
    state: PomodoroStateDto,
    date: String,
    started: DateTime<Utc>,
    deadline: DateTime<Utc>,
    remaining: TimeDelta,
    active_flow_session_id: Option<String>,
    flow_started_at: Option<DateTime<Utc>>,
    grace_deadline: Option<DateTime<Utc>>,
    grace_hold: bool,
}

impl UserTimer {
    async fn new(storage: &Storage, user_id: Uuid, now: DateTime<Utc>) -> AppResult<Self> {
        let settings = PomodoroSettingsDto::load(storage, user_id).await?;
        let total = settings.seconds(Phase::Focus);
        let mut timer = Self {
            state: PomodoroStateDto {
                revision: 0,
                history_revision: 0,
                generation: 0,
                phase_id: 0,
                ready: false,
                phase: Phase::Focus,
                status: Status::Idle,
                total_seconds: total,
                remaining_seconds: total,
                grace_remaining_seconds: 0,
                flow_seconds: 0,
                bound_task_id: None,
                bound_subtask_id: None,
                bound_title: None,
                bound_meta: None,
                today_completed_count: 0,
                today_focus_minutes: 0,
                settings,
            },
            date: String::new(),
            started: now,
            deadline: now,
            remaining: TimeDelta::seconds(total.into()),
            active_flow_session_id: None,
            flow_started_at: None,
            grace_deadline: None,
            grace_hold: false,
        };
        timer.refresh(storage, user_id, date_at(now)).await?;
        Ok(timer)
    }

    async fn refresh(&mut self, storage: &Storage, user_id: Uuid, date: String) -> AppResult<()> {
        let stats = storage
            .list_pomodoro_daily_stats(user_id, &date, &date)
            .await?
            .pop();
        self.state.today_completed_count = stats.as_ref().map_or(0, |s| s.completed_count);
        self.state.today_focus_minutes = stats.map_or(0, |s| s.focus_minutes);
        self.date = date;
        Ok(())
    }

    fn bind(&mut self, input: PomodoroInput) {
        self.state.bound_task_id = input.task_id;
        self.state.bound_subtask_id = input.subtask_id;
        self.state.bound_title = input.title;
        self.state.bound_meta = input.meta;
    }

    fn target_changed(&self, input: &PomodoroInput) -> bool {
        (input.task_id.is_some() || input.title.is_some())
            && (self.state.bound_task_id != input.task_id
                || self.state.bound_subtask_id != input.subtask_id)
    }

    fn clear_flow_runtime(&mut self) {
        self.active_flow_session_id = None;
        self.flow_started_at = None;
        self.grace_deadline = None;
        self.grace_hold = false;
        self.state.grace_remaining_seconds = 0;
        self.state.flow_seconds = 0;
    }

    fn reset(&mut self, phase: Phase) {
        self.clear_flow_runtime();
        self.state.phase_id += 1;
        self.state.phase = phase;
        self.state.status = Status::Idle;
        self.state.total_seconds = self.state.settings.seconds(phase);
        self.state.remaining_seconds = self.state.total_seconds;
        self.remaining = TimeDelta::seconds(self.state.total_seconds.into());
    }

    fn start(&mut self, now: DateTime<Utc>) {
        if self.state.status == Status::Running {
            return;
        }
        if self.state.status == Status::Idle {
            self.started = now;
        }
        self.state.ready = false;
        self.state.status = Status::Running;
        self.deadline = now + self.remaining;
    }

    async fn clear_completed_binding(&mut self, storage: &Storage, user_id: Uuid) {
        if let Some(id) = self.state.bound_task_id.as_deref() {
            if storage
                .pomodoro_target_done(user_id, id, self.state.bound_subtask_id.as_deref())
                .await
            {
                self.bind(PomodoroInput::default());
            }
        }
    }

    async fn commit_flow_overtime(
        &mut self,
        storage: &Storage,
        user_id: Uuid,
        now: DateTime<Utc>,
    ) -> AppResult<()> {
        if let Some(session_id) = &self.active_flow_session_id {
            let overtime = self
                .flow_started_at
                .map_or(self.state.flow_seconds, |st| {
                    (now - st).num_seconds().max(0) as u32
                });
            if overtime > 0 {
                let actual = self.state.total_seconds.saturating_add(overtime);
                storage
                    .update_pomodoro_session_duration(user_id, session_id, actual, &now.to_rfc3339())
                    .await?;
                self.state.history_revision += 1;
            }
            self.refresh(storage, user_id, date_at(now)).await?;
        }
        Ok(())
    }

    async fn finish_flow(
        &mut self,
        storage: &Storage,
        user_id: Uuid,
        now: DateTime<Utc>,
        start_break: bool,
        target_phase: Option<Phase>,
    ) -> AppResult<()> {
        self.commit_flow_overtime(storage, user_id, now).await?;
        let next = target_phase.unwrap_or_else(|| {
            if start_break {
                if self.state.today_completed_count % self.state.settings.rounds_per_cycle == 0 {
                    Phase::Long
                } else {
                    Phase::Short
                }
            } else {
                Phase::Focus
            }
        });
        self.reset(next);
        self.state.ready = false;
        if start_break && next != Phase::Focus {
            self.start(now);
        } else if next == Phase::Focus {
            self.clear_completed_binding(storage, user_id).await;
        }
        Ok(())
    }

    async fn advance(
        &mut self,
        storage: &Storage,
        user_id: Uuid,
        now: DateTime<Utc>,
    ) -> AppResult<Option<PomodoroCompletedDto>> {
        let today = date_at(now);
        if self.date != today {
            let restored = self.date.is_empty();
            self.refresh(storage, user_id, today).await?;
            if restored {
                self.state.history_revision += 1;
            }
        }
        match self.state.status {
            Status::Grace => {
                if self.grace_hold {
                    self.grace_deadline = Some(now + TimeDelta::seconds(FLOW_GRACE_SECONDS));
                    self.state.grace_remaining_seconds = FLOW_GRACE_SECONDS as u32;
                    return Ok(None);
                }
                if let Some(gd) = self.grace_deadline {
                    if now < gd {
                        self.state.grace_remaining_seconds =
                            ((gd - now).num_milliseconds().max(1) as u64).div_ceil(1000) as u32;
                        return Ok(None);
                    }
                    let elapsed = self
                        .flow_started_at
                        .map_or(FLOW_GRACE_SECONDS, |st| (now - st).num_seconds().max(1))
                        as u32;
                    self.state.status = Status::Flow;
                    self.state.ready = false;
                    self.state.grace_remaining_seconds = 0;
                    self.state.flow_seconds = elapsed;
                    self.grace_deadline = None;
                    self.state.generation += 1;
                }
                return Ok(None);
            }
            Status::Flow => {
                let elapsed = self
                    .flow_started_at
                    .map_or(self.state.flow_seconds.saturating_add(1), |st| {
                        (now - st).num_seconds().max(1) as u32
                    });
                self.state.flow_seconds = elapsed;
                return Ok(None);
            }
            Status::Running => {}
            Status::Idle | Status::Paused => return Ok(None),
        }
        if now < self.deadline {
            self.remaining = self.deadline - now;
            self.state.remaining_seconds =
                (self.remaining.num_milliseconds().max(1) as u64).div_ceil(1000) as u32;
            return Ok(None);
        }

        let ended = self.deadline;
        let minutes = self.state.total_seconds / 60;
        let mut inserted_session_id: Option<String> = None;
        let next = if self.state.phase == Phase::Focus {
            let date = date_at(ended);
            let count = if date == self.date {
                self.state.today_completed_count
            } else {
                storage
                    .list_pomodoro_daily_stats(user_id, &date, &date)
                    .await?
                    .first()
                    .map_or(0, |stat| stat.completed_count)
            };
            inserted_session_id = Some(
                storage
                    .insert_pomodoro_session(
                        user_id,
                        &PomodoroSession {
                            date: date.clone(),
                            task_id: self.state.bound_task_id.clone(),
                            subtask_id: self.state.bound_subtask_id.clone(),
                            task_title_snapshot: self.state.bound_title.clone(),
                            planned_minutes: minutes,
                            actual_seconds: self.state.total_seconds,
                            started_at: self.started.to_rfc3339(),
                            ended_at: ended.to_rfc3339(),
                        },
                    )
                    .await?,
            );
            self.state.history_revision += 1;
            if date == self.date {
                self.state.today_completed_count += 1;
                self.state.today_focus_minutes += minutes;
            }
            if (count + 1) % self.state.settings.rounds_per_cycle == 0 {
                Phase::Long
            } else {
                Phase::Short
            }
        } else {
            Phase::Focus
        };

        let completed_phase = self.state.phase;
        let after_focus = self.state.settings.after_focus;
        let slept_past_flow = now - ended > TimeDelta::minutes(MAX_UNATTENDED_FLOW_MINUTES);

        if completed_phase == Phase::Focus
            && after_focus == AfterFocusMode::Flow
            && !slept_past_flow
        {
            self.state.phase_id += 1;
            self.state.status = Status::Grace;
            self.state.remaining_seconds = 0;
            self.state.ready = true;
            self.state.grace_remaining_seconds = FLOW_GRACE_SECONDS as u32;
            self.state.flow_seconds = 0;
            self.active_flow_session_id = inserted_session_id;
            self.flow_started_at = Some(ended);
            self.grace_deadline = Some(now + TimeDelta::seconds(FLOW_GRACE_SECONDS));
            self.grace_hold = false;
            self.state.generation += 1;
            return Ok(Some(PomodoroCompletedDto {
                completed_phase,
                next_phase: next,
                next_phase_id: self.state.phase_id,
                bound_task_id: self.state.bound_task_id.clone(),
                bound_title: self.state.bound_title.clone(),
                sound_enabled: self.state.settings.sound_enabled,
                minutes,
            }));
        }

        self.reset(next);
        if next != Phase::Focus && after_focus == AfterFocusMode::Break {
            self.start(ended);
            if now >= self.deadline {
                self.reset(Phase::Focus);
            } else {
                self.remaining = self.deadline - now;
                self.state.remaining_seconds =
                    (self.remaining.num_milliseconds().max(1) as u64).div_ceil(1000) as u32;
            }
        }
        self.state.ready = self.state.status == Status::Idle;
        let completed = PomodoroCompletedDto {
            completed_phase,
            next_phase: self.state.phase,
            next_phase_id: self.state.phase_id,
            bound_task_id: self.state.bound_task_id.clone(),
            bound_title: self.state.bound_title.clone(),
            sound_enabled: self.state.settings.sound_enabled,
            minutes,
        };
        if self.state.phase == Phase::Focus {
            self.clear_completed_binding(storage, user_id).await;
        }
        self.state.generation += 1;
        Ok(Some(completed))
    }

    async fn apply(
        &mut self,
        action: PomodoroAction,
        storage: &Storage,
        user_id: Uuid,
        now: DateTime<Utc>,
    ) -> AppResult<()> {
        if let PomodoroAction::Toggle(Some(input)) = &action {
            if input
                .expected_phase_id
                .is_some_and(|id| id != self.state.phase_id)
            {
                return Err(AppError::Domain("计时阶段已改变".into()));
            }
        }
        let expected_gen = match &action {
            PomodoroAction::Start(Some(i)) | PomodoroAction::Toggle(Some(i)) => {
                i.expected_generation
            }
            PomodoroAction::Bind(i) => i.expected_generation,
            PomodoroAction::Pause {
                expected_generation,
            }
            | PomodoroAction::Resume {
                expected_generation,
            }
            | PomodoroAction::Reset {
                expected_generation,
                ..
            }
            | PomodoroAction::Skip {
                expected_generation,
            }
            | PomodoroAction::Add {
                expected_generation,
                ..
            }
            | PomodoroAction::EnterFlow {
                expected_generation,
            }
            | PomodoroAction::FinishFlow {
                expected_generation,
                ..
            } => *expected_generation,
            _ => None,
        };
        if let Some(expected) = expected_gen {
            if expected != self.state.generation {
                return Err(AppError::Domain("计时状态已变化，请重新确认".into()));
            }
        }
        if let PomodoroAction::Start(Some(input))
        | PomodoroAction::Bind(input)
        | PomodoroAction::Toggle(Some(input)) = &action
        {
            if input.task_id.as_ref().is_some_and(|id| id.trim().is_empty())
                || input
                    .subtask_id
                    .as_ref()
                    .is_some_and(|id| id.trim().is_empty() || input.task_id.is_none())
            {
                return Err(AppError::Domain("无效的专注任务编号".into()));
            }
        }
        let busy = self.state.status != Status::Idle;
        match &action {
            PomodoroAction::Start(Some(input))
                if !input.replace
                    && busy
                    && (input.phase.is_some_and(|phase| phase != self.state.phase)
                        || self.target_changed(input)) =>
            {
                return Err(AppError::Domain("计时进行中，切换前需要确认".into()));
            }
            PomodoroAction::Bind(input)
                if !input.replace
                    && busy
                    && self.state.phase == Phase::Focus
                    && self.target_changed(input) =>
            {
                return Err(AppError::Domain("专注进行中，切换任务前需要确认".into()));
            }
            _ => {}
        }
        match action {
            PomodoroAction::Tick => (),
            PomodoroAction::Toggle(_) if self.state.status == Status::Running => {
                self.state.status = Status::Paused
            }
            PomodoroAction::Toggle(_) if self.state.status == Status::Paused => self.start(now),
            PomodoroAction::Start(input) | PomodoroAction::Toggle(input) => {
                if matches!(self.state.status, Status::Flow | Status::Grace) {
                    self.finish_flow(storage, user_id, now, false, None).await?;
                }
                if let Some(input) = input {
                    let restart = input.replace || self.state.status == Status::Idle;
                    if let Some(phase) = input.phase {
                        if restart || phase != self.state.phase {
                            self.reset(phase);
                        }
                    }
                    if input.task_id.is_some() || input.title.is_some() {
                        self.bind(input);
                    }
                }
                self.start(now);
            }
            PomodoroAction::Bind(input) => self.bind(input),
            PomodoroAction::Pause { .. } if self.state.status == Status::Running => {
                self.state.status = Status::Paused
            }
            PomodoroAction::Resume { .. } if self.state.status == Status::Paused => self.start(now),
            PomodoroAction::Pause { .. } | PomodoroAction::Resume { .. } => (),
            PomodoroAction::Reset { phase, .. } => {
                if matches!(self.state.status, Status::Grace | Status::Flow) {
                    self.finish_flow(storage, user_id, now, false, phase).await?;
                } else {
                    self.reset(phase.unwrap_or(self.state.phase));
                    self.state.ready = false;
                }
            }
            PomodoroAction::Skip { .. } => {
                if matches!(self.state.status, Status::Grace | Status::Flow) {
                    self.finish_flow(storage, user_id, now, false, None).await?;
                    return Ok(());
                }
                let next = match self.state.phase {
                    Phase::Focus
                        if (self.state.today_completed_count + 1)
                            % self.state.settings.rounds_per_cycle
                            == 0 =>
                    {
                        Phase::Long
                    }
                    Phase::Focus => Phase::Short,
                    _ => Phase::Focus,
                };
                self.reset(next);
                if next == Phase::Focus {
                    self.clear_completed_binding(storage, user_id).await;
                }
                self.state.ready = true;
            }
            PomodoroAction::EnterFlow { .. } => {
                if self.state.status == Status::Grace {
                    let elapsed = self
                        .flow_started_at
                        .map_or(1, |st| (now - st).num_seconds().max(1))
                        as u32;
                    self.state.status = Status::Flow;
                    self.state.ready = false;
                    self.state.grace_remaining_seconds = 0;
                    self.state.flow_seconds = elapsed;
                    self.grace_deadline = None;
                    self.grace_hold = false;
                }
            }
            PomodoroAction::FinishFlow { start_break, .. } => {
                if matches!(self.state.status, Status::Grace | Status::Flow) {
                    self.finish_flow(storage, user_id, now, start_break, None)
                        .await?;
                }
            }
            PomodoroAction::HoldGrace { hold } => {
                if self.state.status == Status::Grace {
                    self.grace_hold = hold;
                    if !hold {
                        self.grace_deadline = Some(now + TimeDelta::seconds(FLOW_GRACE_SECONDS));
                        self.state.grace_remaining_seconds = FLOW_GRACE_SECONDS as u32;
                    }
                }
            }
            PomodoroAction::Add { minutes, .. } => {
                if minutes == 0 || minutes > 999 - self.state.total_seconds / 60 {
                    return Err(AppError::Domain("无法再延长当前阶段".into()));
                }
                let delta = TimeDelta::minutes(minutes.into());
                self.remaining += delta;
                self.deadline += delta;
                self.state.remaining_seconds += minutes * 60;
                self.state.total_seconds += minutes * 60;
            }
            PomodoroAction::Settings(mut settings) => {
                if settings.after_focus == self.state.settings.after_focus
                    && settings.auto_start_break != self.state.settings.auto_start_break
                {
                    settings.after_focus = if settings.auto_start_break {
                        AfterFocusMode::Break
                    } else {
                        AfterFocusMode::Manual
                    };
                } else {
                    settings.auto_start_break = settings.after_focus == AfterFocusMode::Break;
                }
                settings.save(storage, user_id).await?;
                let phase = self.state.phase;
                let changed = self.state.settings.seconds(phase) != settings.seconds(phase);
                self.state.settings = settings;
                if changed && self.state.status == Status::Idle {
                    self.reset(phase);
                }
            }
        }
        Ok(())
    }
}

#[derive(Default)]
pub struct UserPomodoroRegistry {
    timers: Mutex<HashMap<Uuid, Arc<Mutex<UserTimer>>>>,
}

impl UserPomodoroRegistry {
    async fn get_or_init(
        &self,
        storage: &Storage,
        user_id: Uuid,
    ) -> AppResult<Arc<Mutex<UserTimer>>> {
        {
            let guard = self.timers.lock().await;
            if let Some(timer) = guard.get(&user_id) {
                return Ok(Arc::clone(timer));
            }
        }
        let created = Arc::new(Mutex::new(
            UserTimer::new(storage, user_id, Utc::now()).await?,
        ));
        let mut guard = self.timers.lock().await;
        Ok(Arc::clone(
            guard.entry(user_id).or_insert_with(|| Arc::clone(&created)),
        ))
    }

    pub async fn dispatch(
        &self,
        storage: &Storage,
        user_id: Uuid,
        action: PomodoroAction,
    ) -> AppResult<PomodoroDispatchResponse> {
        let timer_arc = self.get_or_init(storage, user_id).await?;
        let mut timer = timer_arc.lock().await;
        let is_tick = matches!(action, PomodoroAction::Tick);
        let is_hold = matches!(action, PomodoroAction::HoldGrace { .. });
        let now = Utc::now();
        if is_tick
            && !matches!(
                timer.state.status,
                Status::Running | Status::Grace | Status::Flow
            )
            && timer.date == date_at(now)
        {
            return Ok(PomodoroDispatchResponse {
                state: timer.state.clone(),
                completed: None,
            });
        }
        let before = timer.state.clone();
        let completed = timer.advance(storage, user_id, now).await?;
        let result = timer.apply(action, storage, user_id, now).await;
        if timer.state != before {
            timer.state.revision += 1;
            if !is_tick && !is_hold && completed.is_none() {
                timer.state.generation += 1;
            }
        }
        let state = timer.state.clone();
        result?;
        Ok(PomodoroDispatchResponse { state, completed })
    }

    pub async fn invalidate_user(&self, user_id: Uuid) {
        let mut guard = self.timers.lock().await;
        guard.remove(&user_id);
    }

    pub async fn is_task_actively_bound(&self, user_id: Uuid, task_id: &str) -> bool {
        let timer_arc = {
            let guard = self.timers.lock().await;
            guard.get(&user_id).cloned()
        };
        let Some(timer_arc) = timer_arc else {
            return false;
        };
        let timer = timer_arc.lock().await;
        timer.state.status != Status::Idle
            && timer.state.bound_task_id.as_deref() == Some(task_id)
    }
}
