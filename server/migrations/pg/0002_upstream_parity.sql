-- Time Viewer v1.1 PostgreSQL Schema Migration (Upstream Dayweave v0.2.17..v0.2.19 Parity)
-- Idempotent additive DDL preserving strict (user_id, id) multi-tenant isolation.

ALTER TABLE tv_tags
    ADD COLUMN IF NOT EXISTS parent_id TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_tv_tags_user_parent
    ON tv_tags(user_id, parent_id, sort_order, created_at);

ALTER TABLE tv_tasks
    ADD COLUMN IF NOT EXISTS cancelled_at TEXT NULL;

ALTER TABLE tv_task_subtasks
    ADD COLUMN IF NOT EXISTS auto_completed_by_parent BOOLEAN NOT NULL DEFAULT FALSE
    CHECK (NOT auto_completed_by_parent OR done);

CREATE TABLE IF NOT EXISTS tv_note_groups (
    user_id UUID NOT NULL REFERENCES tv_users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    sort_order BIGINT NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_tv_note_groups_user_order
    ON tv_note_groups(user_id, sort_order, created_at);

CREATE TABLE IF NOT EXISTS tv_notes (
    user_id UUID NOT NULL REFERENCES tv_users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    tag_id TEXT NOT NULL DEFAULT '',
    group_id TEXT NOT NULL DEFAULT '',
    pinned BOOLEAN NOT NULL DEFAULT FALSE,
    linked_date TEXT NOT NULL DEFAULT '',
    deleted_at TEXT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_tv_notes_user_active
    ON tv_notes(user_id, pinned DESC, updated_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_tv_notes_user_deleted
    ON tv_notes(user_id, deleted_at DESC)
    WHERE deleted_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tv_notes_user_group
    ON tv_notes(user_id, group_id)
    WHERE deleted_at IS NULL;
