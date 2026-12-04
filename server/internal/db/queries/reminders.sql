-- name: ListNotificationChannelsByUser :many
SELECT id, user_id, name, channel_type, config_encrypted, enabled, created_at, updated_at
FROM notification_channels
WHERE user_id = $1
ORDER BY created_at ASC;

-- name: ListEnabledNotificationChannelsByUser :many
SELECT id, user_id, name, channel_type, config_encrypted, enabled, created_at, updated_at
FROM notification_channels
WHERE user_id = $1 AND enabled = TRUE
ORDER BY created_at ASC;

-- name: GetNotificationChannelForUser :one
SELECT id, user_id, name, channel_type, config_encrypted, enabled, created_at, updated_at
FROM notification_channels
WHERE id = $1 AND user_id = $2;

-- name: CreateNotificationChannel :one
INSERT INTO notification_channels (user_id, name, channel_type, config_encrypted, enabled)
VALUES ($1, $2, $3, $4, $5)
RETURNING id, user_id, name, channel_type, config_encrypted, enabled, created_at, updated_at;

-- name: UpdateNotificationChannelForUser :one
UPDATE notification_channels
SET name = $3,
    config_encrypted = $4,
    enabled = $5,
    updated_at = NOW()
WHERE id = $1 AND user_id = $2
RETURNING id, user_id, name, channel_type, config_encrypted, enabled, created_at, updated_at;

-- name: DeleteNotificationChannelForUser :execrows
DELETE FROM notification_channels
WHERE id = $1 AND user_id = $2;

-- name: CreateReminder :one
INSERT INTO reminders (item_id, user_id, remind_at, trigger_type, message, status, max_attempts, next_attempt_at)
VALUES ($1, $2, $3, $4, $5, 'pending', $6, $3)
RETURNING id, item_id, user_id, remind_at, trigger_type, message, status, attempts, max_attempts, next_attempt_at, last_error, sent_at, created_at, updated_at;

-- name: ListRemindersForUser :many
SELECT
    r.id,
    r.item_id,
    r.user_id,
    r.remind_at,
    r.trigger_type,
    r.message,
    r.status,
    r.attempts,
    r.max_attempts,
    r.next_attempt_at,
    r.last_error,
    r.sent_at,
    r.created_at,
    r.updated_at,
    i.title AS item_title,
    i.type AS item_type,
    i.status AS item_status,
    p.id AS project_id,
    p.name AS project_name,
    p.color AS project_color
FROM reminders r
JOIN items i ON i.id = r.item_id
JOIN projects p ON p.id = i.project_id
JOIN project_members pm ON pm.project_id = i.project_id AND pm.user_id = $1
WHERE r.user_id = $1
  AND (sqlc.narg('status')::text IS NULL OR r.status = sqlc.narg('status')::text)
ORDER BY
    CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END ASC,
    r.remind_at ASC
LIMIT $2;

-- name: ListItemRemindersForUser :many
SELECT
    r.id,
    r.item_id,
    r.user_id,
    r.remind_at,
    r.trigger_type,
    r.message,
    r.status,
    r.attempts,
    r.max_attempts,
    r.next_attempt_at,
    r.last_error,
    r.sent_at,
    r.created_at,
    r.updated_at,
    i.title AS item_title,
    i.type AS item_type,
    i.status AS item_status,
    p.id AS project_id,
    p.name AS project_name,
    p.color AS project_color
FROM reminders r
JOIN items i ON i.id = r.item_id
JOIN projects p ON p.id = i.project_id
JOIN project_members pm ON pm.project_id = i.project_id AND pm.user_id = $2
WHERE r.item_id = $1 AND r.user_id = $2
ORDER BY r.remind_at ASC;

-- name: DeleteReminderForUser :execrows
DELETE FROM reminders
WHERE id = $1 AND user_id = $2;

-- name: ClaimDueReminders :many
WITH due AS (
    SELECT r.id
    FROM reminders r
    WHERE r.status = 'pending'
      AND r.remind_at <= $1
      AND r.next_attempt_at <= $1
    ORDER BY r.remind_at ASC
    FOR UPDATE SKIP LOCKED
    LIMIT $2
)
UPDATE reminders r
SET status = 'sending',
    attempts = r.attempts + 1,
    updated_at = NOW()
FROM due, items i, projects p
WHERE r.id = due.id
  AND i.id = r.item_id
  AND p.id = i.project_id
RETURNING
    r.id,
    r.item_id,
    r.user_id,
    r.remind_at,
    r.trigger_type,
    r.message,
    r.status,
    r.attempts,
    r.max_attempts,
    r.next_attempt_at,
    r.last_error,
    r.sent_at,
    r.created_at,
    r.updated_at,
    i.title AS item_title,
    i.type AS item_type,
    i.status AS item_status,
    i.waiting_for AS item_waiting_for,
    p.name AS project_name;

-- name: MarkReminderSent :exec
UPDATE reminders
SET status = 'sent',
    sent_at = NOW(),
    last_error = $2,
    updated_at = NOW()
WHERE id = $1;

-- name: MarkReminderRetry :exec
UPDATE reminders
SET status = 'pending',
    next_attempt_at = $2,
    last_error = $3,
    updated_at = NOW()
WHERE id = $1;

-- name: MarkReminderFailed :exec
UPDATE reminders
SET status = 'failed',
    last_error = $2,
    updated_at = NOW()
WHERE id = $1;

-- name: CreateReminderDeliveryLog :one
INSERT INTO reminder_delivery_logs (reminder_id, channel_id, user_id, channel_type, channel_name, status, http_status, error_message)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
RETURNING id, reminder_id, channel_id, user_id, channel_type, channel_name, status, http_status, error_message, delivered_at;

-- name: ListDeliveryLogsByUser :many
SELECT id, reminder_id, channel_id, user_id, channel_type, channel_name, status, http_status, error_message, delivered_at
FROM reminder_delivery_logs
WHERE user_id = $1
ORDER BY delivered_at DESC
LIMIT $2;

-- name: UpdateProjectMemberMute :execrows
UPDATE project_members
SET muted = $3
WHERE project_id = $1 AND user_id = $2;

-- name: ListUnmutedProjectCollaborators :many
SELECT pm.user_id
FROM project_members pm
JOIN projects p ON p.id = pm.project_id
WHERE pm.project_id = $1
  AND p.is_shared = TRUE
  AND pm.user_id <> $2
  AND pm.muted = FALSE;
