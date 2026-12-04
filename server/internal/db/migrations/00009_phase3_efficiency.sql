-- +goose Up
CREATE TABLE IF NOT EXISTS item_recurrence_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    completed_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scheduled_for TIMESTAMPTZ,
    completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_item_recurrence_logs_item
    ON item_recurrence_logs (item_id, completed_at DESC);

CREATE INDEX IF NOT EXISTS idx_item_recurrence_logs_user
    ON item_recurrence_logs (completed_by, completed_at DESC);

CREATE TABLE IF NOT EXISTS ical_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '我的日历订阅',
    scope TEXT NOT NULL DEFAULT 'all' CHECK (scope IN ('all', 'personal', 'shared')),
    project_id UUID REFERENCES projects(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    token_encrypted TEXT NOT NULL,
    token_prefix TEXT NOT NULL,
    last_used_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ical_tokens_user
    ON ical_tokens (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS daily_brief_settings (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    morning_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    morning_time TEXT NOT NULL DEFAULT '08:30',
    evening_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    evening_time TEXT NOT NULL DEFAULT '21:00',
    timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',
    use_ai_summary BOOLEAN NOT NULL DEFAULT TRUE,
    last_morning_sent_date TEXT NOT NULL DEFAULT '',
    last_evening_sent_date TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- +goose Down
DROP TABLE IF EXISTS daily_brief_settings;
DROP TABLE IF EXISTS ical_tokens;
DROP TABLE IF EXISTS item_recurrence_logs;
