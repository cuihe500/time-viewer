-- +goose Up
CREATE TABLE items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    parent_id UUID REFERENCES items(id) ON DELETE CASCADE,
    capture_id UUID,
    creator_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    assignee_id UUID REFERENCES users(id) ON DELETE SET NULL,
    type TEXT NOT NULL DEFAULT 'task' CHECK (type IN ('task', 'event', 'followup', 'memo', 'recurring', 'milestone')),
    status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('unscheduled', 'todo', 'in_progress', 'waiting', 'done', 'cancelled')),
    priority SMALLINT NOT NULL DEFAULT 2 CHECK (priority BETWEEN 0 AND 3),
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    time_precision TEXT NOT NULL DEFAULT 'none' CHECK (time_precision IN ('exact', 'date_only', 'fuzzy', 'none')),
    fuzzy_time_label TEXT NOT NULL DEFAULT '',
    start_at TIMESTAMPTZ,
    due_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    progress SMALLINT NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
    is_starred BOOLEAN NOT NULL DEFAULT FALSE,
    waiting_for TEXT NOT NULL DEFAULT '',
    rrule TEXT NOT NULL DEFAULT '',
    tags JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(tags) = 'array'),
    ai_meta JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(ai_meta) = 'object'),
    sort_order DOUBLE PRECISION NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (parent_id IS NULL OR parent_id <> id),
    CHECK (start_at IS NULL OR due_at IS NULL OR start_at <= due_at)
);

CREATE INDEX idx_items_project_id ON items(project_id);
CREATE INDEX idx_items_parent_id ON items(parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX idx_items_assignee_id ON items(assignee_id) WHERE assignee_id IS NOT NULL;
CREATE INDEX idx_items_project_status ON items(project_id, status);
CREATE INDEX idx_items_due_at ON items(due_at) WHERE due_at IS NOT NULL;
CREATE INDEX idx_items_start_at ON items(start_at) WHERE start_at IS NOT NULL;

CREATE TABLE item_comments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    author_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_item_comments_item_id ON item_comments(item_id, created_at ASC);

-- +goose Down
DROP TABLE IF EXISTS item_comments;
DROP TABLE IF EXISTS items;
