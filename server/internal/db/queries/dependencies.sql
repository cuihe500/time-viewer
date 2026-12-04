-- name: CreateItemDependency :one
INSERT INTO item_dependencies (from_item_id, to_item_id, relation, created_by)
VALUES ($1, $2, $3, $4)
RETURNING id, from_item_id, to_item_id, relation, created_by, created_at;

-- name: GetItemDependencyForUser :one
SELECT
    d.id,
    d.from_item_id,
    d.to_item_id,
    d.relation,
    d.created_by,
    d.created_at,
    fi.title AS from_item_title,
    fi.type AS from_item_type,
    fi.status AS from_item_status,
    ti.title AS to_item_title,
    ti.type AS to_item_type,
    ti.status AS to_item_status
FROM item_dependencies d
JOIN items fi ON fi.id = d.from_item_id
JOIN items ti ON ti.id = d.to_item_id
JOIN project_members pmf ON pmf.project_id = fi.project_id AND pmf.user_id = $2
JOIN project_members pmt ON pmt.project_id = ti.project_id AND pmt.user_id = $2
WHERE d.id = $1;

-- name: ListDependenciesForUser :many
SELECT
    d.id,
    d.from_item_id,
    d.to_item_id,
    d.relation,
    d.created_by,
    d.created_at,
    fi.title AS from_item_title,
    fi.type AS from_item_type,
    fi.status AS from_item_status,
    ti.title AS to_item_title,
    ti.type AS to_item_type,
    ti.status AS to_item_status
FROM item_dependencies d
JOIN items fi ON fi.id = d.from_item_id
JOIN projects fp ON fp.id = fi.project_id
JOIN project_members pmf ON pmf.project_id = fi.project_id AND pmf.user_id = sqlc.arg('user_id')
JOIN items ti ON ti.id = d.to_item_id
JOIN projects tp ON tp.id = ti.project_id
JOIN project_members pmt ON pmt.project_id = ti.project_id AND pmt.user_id = sqlc.arg('user_id')
WHERE (
        sqlc.narg('project_id')::uuid IS NULL
        OR fi.project_id = sqlc.narg('project_id')::uuid
        OR ti.project_id = sqlc.narg('project_id')::uuid
    )
  AND (
        sqlc.arg('scope')::text = 'all'
        OR (sqlc.arg('scope')::text = 'personal' AND fp.is_shared = FALSE AND tp.is_shared = FALSE)
        OR (sqlc.arg('scope')::text = 'shared' AND (fp.is_shared = TRUE OR tp.is_shared = TRUE))
    )
ORDER BY d.created_at ASC;

-- name: ListItemDependenciesByItemForUser :many
SELECT
    d.id,
    d.from_item_id,
    d.to_item_id,
    d.relation,
    d.created_by,
    d.created_at,
    fi.title AS from_item_title,
    fi.type AS from_item_type,
    fi.status AS from_item_status,
    ti.title AS to_item_title,
    ti.type AS to_item_type,
    ti.status AS to_item_status
FROM item_dependencies d
JOIN items fi ON fi.id = d.from_item_id
JOIN items ti ON ti.id = d.to_item_id
JOIN project_members pmf ON pmf.project_id = fi.project_id AND pmf.user_id = $2
JOIN project_members pmt ON pmt.project_id = ti.project_id AND pmt.user_id = $2
WHERE d.from_item_id = $1 OR d.to_item_id = $1
ORDER BY d.created_at ASC;

-- name: ListAllDependencyEdgesForUser :many
SELECT
    d.from_item_id,
    d.to_item_id,
    d.relation
FROM item_dependencies d
JOIN items fi ON fi.id = d.from_item_id
JOIN items ti ON ti.id = d.to_item_id
JOIN project_members pmf ON pmf.project_id = fi.project_id AND pmf.user_id = $1
JOIN project_members pmt ON pmt.project_id = ti.project_id AND pmt.user_id = $1;

-- name: DeleteItemDependencyForUser :execrows
DELETE FROM item_dependencies d
USING items fi, items ti
WHERE d.id = $1
  AND fi.id = d.from_item_id
  AND ti.id = d.to_item_id
  AND EXISTS (
      SELECT 1 FROM project_members pmf
      WHERE pmf.project_id = fi.project_id AND pmf.user_id = $2
  )
  AND EXISTS (
      SELECT 1 FROM project_members pmt
      WHERE pmt.project_id = ti.project_id AND pmt.user_id = $2
  );

-- name: UpdateItemScheduleForUser :execrows
UPDATE items i
SET start_at = $3,
    due_at = $4,
    time_precision = $5,
    status = $6,
    updated_at = NOW()
WHERE i.id = $1
  AND EXISTS (
      SELECT 1 FROM project_members pm
      WHERE pm.project_id = i.project_id AND pm.user_id = $2
  );
