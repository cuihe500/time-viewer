-- name: ListAIProviderConfigsByUser :many
SELECT
    id,
    user_id,
    capability,
    provider_type,
    base_url,
    model,
    api_key_encrypted,
    language,
    enabled,
    created_at,
    updated_at
FROM ai_provider_configs
WHERE user_id = $1
ORDER BY capability ASC;

-- name: GetAIProviderConfigByUserAndCapability :one
SELECT
    id,
    user_id,
    capability,
    provider_type,
    base_url,
    model,
    api_key_encrypted,
    language,
    enabled,
    created_at,
    updated_at
FROM ai_provider_configs
WHERE user_id = $1 AND capability = $2;

-- name: UpsertAIProviderConfig :one
INSERT INTO ai_provider_configs (
    user_id,
    capability,
    provider_type,
    base_url,
    model,
    api_key_encrypted,
    language,
    enabled,
    updated_at
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
ON CONFLICT (user_id, capability)
DO UPDATE SET
    provider_type = EXCLUDED.provider_type,
    base_url = EXCLUDED.base_url,
    model = EXCLUDED.model,
    api_key_encrypted = EXCLUDED.api_key_encrypted,
    language = EXCLUDED.language,
    enabled = EXCLUDED.enabled,
    updated_at = NOW()
RETURNING
    id,
    user_id,
    capability,
    provider_type,
    base_url,
    model,
    api_key_encrypted,
    language,
    enabled,
    created_at,
    updated_at;

-- name: CreateCapture :one
INSERT INTO captures (
    id,
    user_id,
    input_type,
    intent,
    raw_text,
    transcript_text,
    audio_path,
    audio_mime,
    image_path,
    image_mime,
    ai_preview_json,
    status,
    error_message,
    model_used
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
RETURNING
    id,
    user_id,
    input_type,
    raw_text,
    transcript_text,
    audio_path,
    audio_mime,
    ai_preview_json,
    status,
    error_message,
    model_used,
    created_at,
    confirmed_at,
    updated_at,
    image_path,
    image_mime,
    intent;

-- name: GetCaptureByIDForUser :one
SELECT
    id,
    user_id,
    input_type,
    raw_text,
    transcript_text,
    audio_path,
    audio_mime,
    ai_preview_json,
    status,
    error_message,
    model_used,
    created_at,
    confirmed_at,
    updated_at,
    image_path,
    image_mime,
    intent
FROM captures
WHERE id = $1 AND user_id = $2;

-- name: GetCaptureByIDForUserForUpdate :one
SELECT
    id,
    user_id,
    input_type,
    raw_text,
    transcript_text,
    audio_path,
    audio_mime,
    ai_preview_json,
    status,
    error_message,
    model_used,
    created_at,
    confirmed_at,
    updated_at,
    image_path,
    image_mime,
    intent
FROM captures
WHERE id = $1 AND user_id = $2
FOR UPDATE;

-- name: ListCapturesForUser :many
SELECT
    id,
    user_id,
    input_type,
    raw_text,
    transcript_text,
    audio_path,
    audio_mime,
    ai_preview_json,
    status,
    error_message,
    model_used,
    created_at,
    confirmed_at,
    updated_at,
    image_path,
    image_mime,
    intent
FROM captures
WHERE user_id = $1
ORDER BY created_at DESC
LIMIT $2;

-- name: MarkCaptureConfirmed :one
UPDATE captures
SET
    status = 'confirmed',
    confirmed_at = NOW(),
    updated_at = NOW()
WHERE id = $1 AND user_id = $2
RETURNING
    id,
    user_id,
    input_type,
    raw_text,
    transcript_text,
    audio_path,
    audio_mime,
    ai_preview_json,
    status,
    error_message,
    model_used,
    created_at,
    confirmed_at,
    updated_at,
    image_path,
    image_mime,
    intent;

-- name: MarkCaptureDiscarded :one
UPDATE captures
SET
    status = 'discarded',
    updated_at = NOW()
WHERE id = $1 AND user_id = $2
RETURNING
    id,
    user_id,
    input_type,
    raw_text,
    transcript_text,
    audio_path,
    audio_mime,
    ai_preview_json,
    status,
    error_message,
    model_used,
    created_at,
    confirmed_at,
    updated_at,
    image_path,
    image_mime,
    intent;

-- name: ListUserProjectsForAIContext :many
SELECT
    p.id,
    p.name,
    p.is_shared,
    p.is_default
FROM projects p
JOIN project_members pm ON pm.project_id = p.id
WHERE pm.user_id = $1
ORDER BY p.is_default DESC, p.is_shared ASC, p.created_at ASC;

-- name: ListProjectMembersForAIContext :many
SELECT
    pm.project_id,
    u.id AS user_id,
    u.username,
    u.display_name
FROM project_members pm
JOIN project_members my_pm ON my_pm.project_id = pm.project_id AND my_pm.user_id = $1
JOIN users u ON u.id = pm.user_id
ORDER BY pm.joined_at ASC;

-- name: GetSourceCaptureForUser :one
SELECT
    id,
    input_type,
    raw_text,
    transcript_text,
    audio_path,
    image_path,
    created_at
FROM captures
WHERE id = $1 AND user_id = $2;
