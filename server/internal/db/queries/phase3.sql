-- name: CreateItemRecurrenceLog :one
INSERT INTO item_recurrence_logs (item_id, completed_by, scheduled_for)
VALUES ($1, $2, $3)
RETURNING id, item_id, completed_by, scheduled_for, completed_at;

-- name: ListRecurrenceLogsByItem :many
SELECT id, item_id, completed_by, scheduled_for, completed_at
FROM item_recurrence_logs
WHERE item_id = $1
ORDER BY completed_at DESC
LIMIT $2;

-- name: ListRecurrenceLogsByUserSince :many
SELECT id, item_id, completed_by, scheduled_for, completed_at
FROM item_recurrence_logs
WHERE completed_by = $1
  AND completed_at >= $2
ORDER BY completed_at DESC;

-- name: CreateICalToken :one
INSERT INTO ical_tokens (user_id, name, scope, project_id, token_hash, token_encrypted, token_prefix)
VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING id, user_id, name, scope, project_id, token_hash, token_encrypted, token_prefix, last_used_at, revoked_at, created_at;

-- name: ListActiveICalTokensByUser :many
SELECT id, user_id, name, scope, project_id, token_hash, token_encrypted, token_prefix, last_used_at, revoked_at, created_at
FROM ical_tokens
WHERE user_id = $1
  AND revoked_at IS NULL
ORDER BY created_at DESC;

-- name: GetActiveICalTokenByHash :one
SELECT id, user_id, name, scope, project_id, token_hash, token_encrypted, token_prefix, last_used_at, revoked_at, created_at
FROM ical_tokens
WHERE token_hash = $1
  AND revoked_at IS NULL;

-- name: TouchICalTokenLastUsed :exec
UPDATE ical_tokens
SET last_used_at = NOW()
WHERE id = $1;

-- name: RevokeICalTokenForUser :execrows
UPDATE ical_tokens
SET revoked_at = NOW()
WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL;

-- name: GetDailyBriefSettings :one
SELECT user_id, morning_enabled, morning_time, evening_enabled, evening_time, timezone, use_ai_summary, last_morning_sent_date, last_evening_sent_date, updated_at
FROM daily_brief_settings
WHERE user_id = $1;

-- name: UpsertDailyBriefSettings :one
INSERT INTO daily_brief_settings (
    user_id,
    morning_enabled,
    morning_time,
    evening_enabled,
    evening_time,
    timezone,
    use_ai_summary,
    updated_at
)
VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
ON CONFLICT (user_id)
DO UPDATE SET
    morning_enabled = EXCLUDED.morning_enabled,
    morning_time = EXCLUDED.morning_time,
    evening_enabled = EXCLUDED.evening_enabled,
    evening_time = EXCLUDED.evening_time,
    timezone = EXCLUDED.timezone,
    use_ai_summary = EXCLUDED.use_ai_summary,
    updated_at = NOW()
RETURNING user_id, morning_enabled, morning_time, evening_enabled, evening_time, timezone, use_ai_summary, last_morning_sent_date, last_evening_sent_date, updated_at;

-- name: ListEnabledDailyBriefSettings :many
SELECT user_id, morning_enabled, morning_time, evening_enabled, evening_time, timezone, use_ai_summary, last_morning_sent_date, last_evening_sent_date, updated_at
FROM daily_brief_settings
WHERE morning_enabled = TRUE OR evening_enabled = TRUE;

-- name: MarkDailyBriefSent :exec
UPDATE daily_brief_settings
SET last_morning_sent_date = CASE WHEN $2 = 'morning' THEN $3 ELSE last_morning_sent_date END,
    last_evening_sent_date = CASE WHEN $2 = 'evening' THEN $3 ELSE last_evening_sent_date END,
    updated_at = NOW()
WHERE user_id = $1;
