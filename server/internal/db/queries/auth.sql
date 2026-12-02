-- name: AcquireRegistrationLock :exec
SELECT pg_advisory_xact_lock(741852963);

-- name: CountUsers :one
SELECT COUNT(*) FROM users;

-- name: CreateUser :one
INSERT INTO users (username, display_name, avatar_color, role, password_hash)
VALUES ($1, $2, $3, $4, $5)
RETURNING id, username, display_name, avatar_color, role, preferences, created_at, updated_at;

-- name: GetUserByUsername :one
SELECT id, username, display_name, avatar_color, role, password_hash, preferences, created_at, updated_at
FROM users
WHERE username = $1;

-- name: GetUserByID :one
SELECT id, username, display_name, avatar_color, role, preferences, created_at, updated_at
FROM users
WHERE id = $1;

-- name: CreateSession :one
INSERT INTO user_sessions (user_id, token_hash, expires_at)
VALUES ($1, $2, $3)
RETURNING id, user_id, token_hash, expires_at, created_at, last_seen_at;

-- name: GetSessionWithUser :one
SELECT
    s.id AS session_id,
    s.expires_at AS session_expires_at,
    u.id,
    u.username,
    u.display_name,
    u.avatar_color,
    u.role,
    u.preferences,
    u.created_at,
    u.updated_at
FROM user_sessions s
JOIN users u ON u.id = s.user_id
WHERE s.token_hash = $1 AND s.expires_at > NOW();

-- name: TouchSession :exec
UPDATE user_sessions
SET last_seen_at = NOW()
WHERE id = $1;

-- name: DeleteSessionByTokenHash :exec
DELETE FROM user_sessions
WHERE token_hash = $1;

-- name: DeleteExpiredSessions :exec
DELETE FROM user_sessions
WHERE expires_at <= NOW();

-- name: CreateSystemInvite :one
INSERT INTO system_invites (code, note, created_by, expires_at)
VALUES ($1, $2, $3, $4)
RETURNING id, code, note, created_by, used_by, expires_at, used_at, created_at;

-- name: ListSystemInvites :many
SELECT
    i.id,
    i.code,
    i.note,
    i.created_by,
    i.used_by,
    u.username AS used_by_username,
    u.display_name AS used_by_display_name,
    i.expires_at,
    i.used_at,
    i.created_at
FROM system_invites i
LEFT JOIN users u ON u.id = i.used_by
ORDER BY i.created_at DESC
LIMIT 50;

-- name: ConsumeSystemInvite :one
UPDATE system_invites
SET used_by = $1, used_at = NOW()
WHERE code = $2 AND used_by IS NULL AND expires_at > NOW()
RETURNING id;
