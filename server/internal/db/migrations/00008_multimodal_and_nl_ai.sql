-- +goose Up
ALTER TABLE ai_provider_configs
    DROP CONSTRAINT IF EXISTS ai_provider_configs_capability_check;

ALTER TABLE ai_provider_configs
    ADD CONSTRAINT ai_provider_configs_capability_check
    CHECK (capability IN ('llm', 'stt', 'vlm'));

ALTER TABLE captures
    DROP CONSTRAINT IF EXISTS captures_input_type_check;

ALTER TABLE captures
    ADD CONSTRAINT captures_input_type_check
    CHECK (input_type IN ('text', 'voice', 'image'));

ALTER TABLE captures
    ADD COLUMN IF NOT EXISTS image_path TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS image_mime TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS intent TEXT NOT NULL DEFAULT 'create'
        CHECK (intent IN ('create', 'update', 'query'));

-- +goose Down
ALTER TABLE captures
    DROP COLUMN IF EXISTS intent,
    DROP COLUMN IF EXISTS image_mime,
    DROP COLUMN IF EXISTS image_path;

ALTER TABLE captures
    DROP CONSTRAINT IF EXISTS captures_input_type_check;
ALTER TABLE captures
    ADD CONSTRAINT captures_input_type_check
    CHECK (input_type IN ('text', 'voice'));

ALTER TABLE ai_provider_configs
    DROP CONSTRAINT IF EXISTS ai_provider_configs_capability_check;
ALTER TABLE ai_provider_configs
    ADD CONSTRAINT ai_provider_configs_capability_check
    CHECK (capability IN ('llm', 'stt'));
