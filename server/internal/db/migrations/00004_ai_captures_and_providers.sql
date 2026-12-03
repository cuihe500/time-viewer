-- +goose Up
CREATE TABLE ai_provider_configs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    capability TEXT NOT NULL CHECK (capability IN ('llm', 'stt')),
    provider_type TEXT NOT NULL,
    base_url TEXT NOT NULL,
    model TEXT NOT NULL,
    api_key_encrypted TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT '',
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, capability)
);

CREATE INDEX idx_ai_provider_configs_user_id ON ai_provider_configs(user_id);

CREATE TABLE captures (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    input_type TEXT NOT NULL CHECK (input_type IN ('text', 'voice')),
    raw_text TEXT NOT NULL DEFAULT '',
    transcript_text TEXT NOT NULL DEFAULT '',
    audio_path TEXT NOT NULL DEFAULT '',
    audio_mime TEXT NOT NULL DEFAULT '',
    ai_preview_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(ai_preview_json) = 'object'),
    status TEXT NOT NULL DEFAULT 'preview' CHECK (status IN ('preview', 'confirmed', 'discarded', 'failed')),
    error_message TEXT NOT NULL DEFAULT '',
    model_used TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    confirmed_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_captures_user_created ON captures(user_id, created_at DESC);

ALTER TABLE items
    ADD CONSTRAINT fk_items_capture_id
    FOREIGN KEY (capture_id) REFERENCES captures(id) ON DELETE SET NULL;

CREATE INDEX idx_items_capture_id ON items(capture_id) WHERE capture_id IS NOT NULL;

-- +goose Down
DROP INDEX IF EXISTS idx_items_capture_id;
ALTER TABLE items DROP CONSTRAINT IF EXISTS fk_items_capture_id;
DROP TABLE IF EXISTS captures;
DROP TABLE IF EXISTS ai_provider_configs;
