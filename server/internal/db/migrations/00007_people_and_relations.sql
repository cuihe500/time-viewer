-- +goose Up
CREATE TABLE people (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    linked_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    aliases JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(aliases) = 'array'),
    relation TEXT NOT NULL DEFAULT '',
    avatar_color TEXT NOT NULL DEFAULT '#9b88cf',
    notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_people_owner_id ON people(owner_id);
CREATE INDEX idx_people_linked_user_id ON people(linked_user_id) WHERE linked_user_id IS NOT NULL;

CREATE TABLE item_people (
    item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    person_id UUID NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('assignee', 'waiting_for', 'promised_to', 'participant')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (item_id, person_id, role)
);

CREATE INDEX idx_item_people_person_id ON item_people(person_id);

-- +goose Down
DROP TABLE IF EXISTS item_people;
DROP TABLE IF EXISTS people;
