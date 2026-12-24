-- Time Viewer 1.0 PostgreSQL Schema
-- Multi-tenant isolation: every workspace table uses composite primary key (user_id, id)
-- and composite foreign keys referencing (user_id, parent_id) so users are isolated at DB level.

CREATE TABLE IF NOT EXISTS tv_schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tv_users (
    id UUID PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS tv_sessions (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES tv_users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    last_seen_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tv_sessions_user ON tv_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_tv_sessions_expires ON tv_sessions(expires_at);

CREATE TABLE IF NOT EXISTS tv_invite_codes (
    code TEXT PRIMARY KEY,
    created_by UUID NOT NULL REFERENCES tv_users(id) ON DELETE CASCADE,
    note TEXT NOT NULL DEFAULT '',
    used_by UUID NULL REFERENCES tv_users(id) ON DELETE SET NULL,
    used_at TIMESTAMPTZ NULL,
    expires_at TIMESTAMPTZ NULL,
    revoked BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tv_invite_codes_created ON tv_invite_codes(created_at DESC);

CREATE TABLE IF NOT EXISTS tv_tags (
    user_id UUID NOT NULL REFERENCES tv_users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    sort_order BIGINT NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, id),
    UNIQUE (user_id, name)
);

CREATE INDEX IF NOT EXISTS idx_tv_tags_user_order ON tv_tags(user_id, sort_order, created_at);

CREATE TABLE IF NOT EXISTS tv_tasks (
    user_id UUID NOT NULL REFERENCES tv_users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    title TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    mode TEXT NOT NULL,
    tag_id TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT '',
    done BOOLEAN NOT NULL DEFAULT FALSE,
    date TEXT NOT NULL,
    start_min BIGINT NOT NULL DEFAULT 1020,
    duration BIGINT NOT NULL DEFAULT 60,
    date_start TEXT NOT NULL,
    date_end TEXT NOT NULL,
    deleted_at TEXT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_tv_tasks_user_mode_date
    ON tv_tasks(user_id, mode, date) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_tv_tasks_user_deleted
    ON tv_tasks(user_id, deleted_at) WHERE deleted_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS tv_task_subtasks (
    user_id UUID NOT NULL,
    id TEXT NOT NULL,
    task_id TEXT NOT NULL,
    text TEXT NOT NULL,
    done BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order BIGINT NOT NULL DEFAULT 0,
    completed_at TEXT NULL CHECK (completed_at IS NULL OR done),
    scheduled_date TEXT NULL,
    scheduled_start_min BIGINT NULL,
    scheduled_duration BIGINT NULL CHECK (
        (scheduled_date IS NULL AND scheduled_start_min IS NULL AND scheduled_duration IS NULL) OR
        (scheduled_date IS NOT NULL AND scheduled_start_min IS NOT NULL AND scheduled_duration IS NOT NULL
         AND scheduled_start_min BETWEEN 0 AND 1425 AND scheduled_start_min % 5 = 0
         AND scheduled_duration BETWEEN 15 AND 1440 - scheduled_start_min AND scheduled_duration % 5 = 0)
    ),
    PRIMARY KEY (user_id, id),
    FOREIGN KEY (user_id, task_id) REFERENCES tv_tasks(user_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_tv_subtasks_user_task
    ON tv_task_subtasks(user_id, task_id, sort_order);

CREATE TABLE IF NOT EXISTS tv_drafts (
    user_id UUID NOT NULL REFERENCES tv_users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    title TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    mode TEXT NOT NULL DEFAULT 'pool',
    tag_id TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'P2',
    duration BIGINT NOT NULL DEFAULT 60,
    start_min BIGINT NOT NULL DEFAULT 1020,
    date_start TEXT NOT NULL,
    date_end TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, id)
);

CREATE TABLE IF NOT EXISTS tv_recurring_rules (
    user_id UUID NOT NULL REFERENCES tv_users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    title TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    tag_id TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT '',
    frequency TEXT NOT NULL,
    interval_count BIGINT NOT NULL DEFAULT 1,
    weekdays_json TEXT NOT NULL DEFAULT '[]',
    month_day BIGINT NULL,
    mode TEXT NOT NULL DEFAULT 'timeline',
    start_min BIGINT NULL,
    duration BIGINT NOT NULL DEFAULT 60,
    starts_on TEXT NOT NULL,
    ends_on TEXT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    archived BOOLEAN NOT NULL DEFAULT FALSE,
    subtasks_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, id)
);

CREATE TABLE IF NOT EXISTS tv_recurring_occurrences (
    user_id UUID NOT NULL,
    id TEXT NOT NULL,
    rule_id TEXT NOT NULL,
    occurrence_date TEXT NOT NULL,
    record_json TEXT NOT NULL,
    PRIMARY KEY (user_id, id),
    UNIQUE (user_id, rule_id, occurrence_date),
    FOREIGN KEY (user_id, rule_id) REFERENCES tv_recurring_rules(user_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_tv_recurring_occ_user_date
    ON tv_recurring_occurrences(user_id, occurrence_date);

CREATE TABLE IF NOT EXISTS tv_pomodoro_sessions (
    user_id UUID NOT NULL REFERENCES tv_users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    date TEXT NOT NULL,
    phase TEXT NOT NULL CHECK (phase IN ('focus', 'short', 'long')),
    task_id TEXT NULL,
    subtask_id TEXT NULL,
    task_title_snapshot TEXT NULL,
    planned_minutes BIGINT NOT NULL CHECK (planned_minutes > 0),
    actual_seconds BIGINT NOT NULL CHECK (actual_seconds >= 0),
    started_at TEXT NOT NULL,
    ended_at TEXT NOT NULL,
    completed BOOLEAN NOT NULL DEFAULT TRUE,
    PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_tv_pomodoro_user_date
    ON tv_pomodoro_sessions(user_id, date);
CREATE INDEX IF NOT EXISTS idx_tv_pomodoro_user_task
    ON tv_pomodoro_sessions(user_id, task_id);

CREATE TABLE IF NOT EXISTS tv_ui_settings (
    user_id UUID NOT NULL REFERENCES tv_users(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (user_id, key)
);

CREATE TABLE IF NOT EXISTS tv_holiday_calendar_years (
    year INTEGER PRIMARY KEY,
    package_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tv_holiday_calendar_metadata (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    state_json TEXT NOT NULL
);
