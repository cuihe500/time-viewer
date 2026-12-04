-- +goose Up
CREATE TABLE item_dependencies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    from_item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    to_item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    relation TEXT NOT NULL DEFAULT 'finish_to_start' CHECK (relation IN ('finish_to_start', 'start_to_start', 'finish_to_finish')),
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (from_item_id <> to_item_id),
    UNIQUE (from_item_id, to_item_id)
);

CREATE INDEX idx_item_dependencies_from ON item_dependencies(from_item_id);
CREATE INDEX idx_item_dependencies_to ON item_dependencies(to_item_id);

-- +goose Down
DROP INDEX IF EXISTS idx_item_dependencies_to;
DROP INDEX IF EXISTS idx_item_dependencies_from;
DROP TABLE IF EXISTS item_dependencies;
