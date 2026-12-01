-- name: GetSystemMeta :one
SELECT key, value, updated_at
FROM system_meta
WHERE key = $1;

-- name: UpsertSystemMeta :one
INSERT INTO system_meta (key, value, updated_at)
VALUES ($1, $2, NOW())
ON CONFLICT (key) DO UPDATE
SET value = EXCLUDED.value,
    updated_at = NOW()
RETURNING key, value, updated_at;
