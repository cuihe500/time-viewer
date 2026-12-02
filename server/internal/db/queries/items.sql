-- name: GetDefaultPersonalProjectID :one
SELECT p.id
FROM projects p
JOIN project_members pm ON pm.project_id = p.id
WHERE pm.user_id = $1 AND p.owner_id = $1 AND p.is_default = TRUE
LIMIT 1;

-- name: GetProjectMembershipRole :one
SELECT role
FROM project_members
WHERE project_id = $1 AND user_id = $2;

-- name: CreateItem :one
INSERT INTO items (
    project_id,
    parent_id,
    capture_id,
    creator_id,
    assignee_id,
    type,
    status,
    priority,
    title,
    description,
    time_precision,
    fuzzy_time_label,
    start_at,
    due_at,
    completed_at,
    progress,
    is_starred,
    waiting_for,
    rrule,
    tags,
    ai_meta,
    sort_order
)
VALUES (
    $1, $2, $3, $4, $5,
    $6, $7, $8, $9, $10,
    $11, $12, $13, $14, $15,
    $16, $17, $18, $19, $20,
    $21, $22
)
RETURNING id;

-- name: GetItemForUser :one
SELECT
    i.id,
    i.project_id,
    i.parent_id,
    i.capture_id,
    i.creator_id,
    i.assignee_id,
    i.type,
    i.status,
    i.priority,
    i.title,
    i.description,
    i.time_precision,
    i.fuzzy_time_label,
    i.start_at,
    i.due_at,
    i.completed_at,
    i.progress,
    i.is_starred,
    i.waiting_for,
    i.rrule,
    i.tags,
    i.ai_meta,
    i.sort_order,
    i.created_at,
    i.updated_at,
    p.name AS project_name,
    p.color AS project_color,
    p.is_shared AS project_is_shared,
    cu.username AS creator_username,
    cu.display_name AS creator_display_name,
    cu.avatar_color AS creator_avatar_color,
    au.username AS assignee_username,
    au.display_name AS assignee_display_name,
    au.avatar_color AS assignee_avatar_color,
    COALESCE(sub.subtask_total, 0)::int AS subtask_total,
    COALESCE(sub.subtask_done, 0)::int AS subtask_done
FROM items i
JOIN projects p ON p.id = i.project_id
JOIN project_members pm ON pm.project_id = i.project_id AND pm.user_id = $2
JOIN users cu ON cu.id = i.creator_id
LEFT JOIN users au ON au.id = i.assignee_id
LEFT JOIN LATERAL (
    SELECT
        COUNT(*)::int AS subtask_total,
        COUNT(*) FILTER (WHERE c.status = 'done')::int AS subtask_done
    FROM items c
    WHERE c.parent_id = i.id
) sub ON TRUE
WHERE i.id = $1;

-- name: ListItemsForUser :many
SELECT
    i.id,
    i.project_id,
    i.parent_id,
    i.capture_id,
    i.creator_id,
    i.assignee_id,
    i.type,
    i.status,
    i.priority,
    i.title,
    i.description,
    i.time_precision,
    i.fuzzy_time_label,
    i.start_at,
    i.due_at,
    i.completed_at,
    i.progress,
    i.is_starred,
    i.waiting_for,
    i.rrule,
    i.tags,
    i.ai_meta,
    i.sort_order,
    i.created_at,
    i.updated_at,
    p.name AS project_name,
    p.color AS project_color,
    p.is_shared AS project_is_shared,
    cu.username AS creator_username,
    cu.display_name AS creator_display_name,
    cu.avatar_color AS creator_avatar_color,
    au.username AS assignee_username,
    au.display_name AS assignee_display_name,
    au.avatar_color AS assignee_avatar_color,
    COALESCE(sub.subtask_total, 0)::int AS subtask_total,
    COALESCE(sub.subtask_done, 0)::int AS subtask_done
FROM items i
JOIN projects p ON p.id = i.project_id
JOIN project_members pm ON pm.project_id = i.project_id AND pm.user_id = sqlc.arg('user_id')
JOIN users cu ON cu.id = i.creator_id
LEFT JOIN users au ON au.id = i.assignee_id
LEFT JOIN LATERAL (
    SELECT
        COUNT(*)::int AS subtask_total,
        COUNT(*) FILTER (WHERE c.status = 'done')::int AS subtask_done
    FROM items c
    WHERE c.parent_id = i.id
) sub ON TRUE
WHERE (sqlc.arg('include_subtasks')::boolean OR i.parent_id IS NULL)
  AND (sqlc.narg('project_id')::uuid IS NULL OR i.project_id = sqlc.narg('project_id')::uuid)
  AND (
      sqlc.arg('scope')::text = 'all'
      OR (sqlc.arg('scope')::text = 'personal' AND p.is_shared = FALSE)
      OR (sqlc.arg('scope')::text = 'shared' AND p.is_shared = TRUE)
  )
  AND (COALESCE(cardinality(sqlc.arg('types')::text[]), 0) = 0 OR i.type = ANY(sqlc.arg('types')::text[]))
  AND (COALESCE(cardinality(sqlc.arg('statuses')::text[]), 0) = 0 OR i.status = ANY(sqlc.arg('statuses')::text[]))
  AND (sqlc.narg('priority')::smallint IS NULL OR i.priority = sqlc.narg('priority')::smallint)
  AND (sqlc.arg('unassigned_only')::boolean = FALSE OR i.assignee_id IS NULL)
  AND (sqlc.narg('assignee_id')::uuid IS NULL OR i.assignee_id = sqlc.narg('assignee_id')::uuid)
  AND (sqlc.narg('time_precision')::text IS NULL OR i.time_precision = sqlc.narg('time_precision')::text)
  AND (sqlc.narg('is_starred')::boolean IS NULL OR i.is_starred = sqlc.narg('is_starred')::boolean)
  AND (sqlc.narg('tag')::text IS NULL OR i.tags ? sqlc.narg('tag')::text)
  AND (
      sqlc.narg('query')::text IS NULL
      OR i.title ILIKE '%' || sqlc.narg('query')::text || '%'
      OR i.description ILIKE '%' || sqlc.narg('query')::text || '%'
      OR i.waiting_for ILIKE '%' || sqlc.narg('query')::text || '%'
      OR i.fuzzy_time_label ILIKE '%' || sqlc.narg('query')::text || '%'
  )
ORDER BY i.updated_at DESC, i.created_at DESC;

-- name: ListSubtasksForUser :many
SELECT
    i.id,
    i.project_id,
    i.parent_id,
    i.capture_id,
    i.creator_id,
    i.assignee_id,
    i.type,
    i.status,
    i.priority,
    i.title,
    i.description,
    i.time_precision,
    i.fuzzy_time_label,
    i.start_at,
    i.due_at,
    i.completed_at,
    i.progress,
    i.is_starred,
    i.waiting_for,
    i.rrule,
    i.tags,
    i.ai_meta,
    i.sort_order,
    i.created_at,
    i.updated_at,
    p.name AS project_name,
    p.color AS project_color,
    p.is_shared AS project_is_shared,
    cu.username AS creator_username,
    cu.display_name AS creator_display_name,
    cu.avatar_color AS creator_avatar_color,
    au.username AS assignee_username,
    au.display_name AS assignee_display_name,
    au.avatar_color AS assignee_avatar_color
FROM items i
JOIN projects p ON p.id = i.project_id
JOIN project_members pm ON pm.project_id = i.project_id AND pm.user_id = $2
JOIN users cu ON cu.id = i.creator_id
LEFT JOIN users au ON au.id = i.assignee_id
WHERE i.parent_id = $1
ORDER BY i.sort_order ASC, i.created_at ASC;

-- name: UpdateItemForUser :execrows
UPDATE items i
SET project_id = $3,
    assignee_id = $4,
    type = $5,
    status = $6,
    priority = $7,
    title = $8,
    description = $9,
    time_precision = $10,
    fuzzy_time_label = $11,
    start_at = $12,
    due_at = $13,
    completed_at = $14,
    progress = $15,
    is_starred = $16,
    waiting_for = $17,
    rrule = $18,
    tags = $19,
    ai_meta = $20,
    sort_order = $21,
    updated_at = NOW()
WHERE i.id = $1
  AND EXISTS (
      SELECT 1 FROM project_members pm
      WHERE pm.project_id = i.project_id AND pm.user_id = $2
  );

-- name: MoveSubtasksProject :exec
UPDATE items
SET project_id = $2,
    assignee_id = CASE
        WHEN assignee_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM project_members pm
            WHERE pm.project_id = $2 AND pm.user_id = items.assignee_id
        ) THEN NULL
        ELSE assignee_id
    END,
    updated_at = NOW()
WHERE parent_id = $1;

-- name: DeleteItemForUser :execrows
DELETE FROM items i
WHERE i.id = $1
  AND EXISTS (
      SELECT 1 FROM project_members pm
      WHERE pm.project_id = i.project_id AND pm.user_id = $2
  );

-- name: ListItemCommentsForUser :many
SELECT
    c.id,
    c.item_id,
    c.author_id,
    u.username AS author_username,
    u.display_name AS author_display_name,
    u.avatar_color AS author_avatar_color,
    c.content,
    c.created_at,
    c.updated_at
FROM item_comments c
JOIN items i ON i.id = c.item_id
JOIN project_members pm ON pm.project_id = i.project_id AND pm.user_id = $2
JOIN users u ON u.id = c.author_id
WHERE c.item_id = $1
ORDER BY c.created_at ASC;

-- name: CreateItemComment :one
INSERT INTO item_comments (item_id, author_id, content)
VALUES ($1, $2, $3)
RETURNING id, item_id, author_id, content, created_at, updated_at;

-- name: GetItemCommentForUser :one
SELECT
    c.id,
    c.item_id,
    c.author_id,
    pm.role AS viewer_project_role
FROM item_comments c
JOIN items i ON i.id = c.item_id
JOIN project_members pm ON pm.project_id = i.project_id AND pm.user_id = $3
WHERE c.id = $1 AND c.item_id = $2;

-- name: DeleteItemComment :execrows
DELETE FROM item_comments
WHERE id = $1 AND item_id = $2;
