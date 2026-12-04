-- name: CreateProject :one
INSERT INTO projects (name, color, icon, is_shared, is_default, owner_id, invite_code)
VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING id, name, color, icon, is_shared, is_default, owner_id, invite_code, created_at, updated_at;

-- name: AddProjectMember :exec
INSERT INTO project_members (project_id, user_id, role)
VALUES ($1, $2, $3)
ON CONFLICT (project_id, user_id) DO NOTHING;

-- name: ListUserProjects :many
SELECT
    p.id,
    p.name,
    p.color,
    p.icon,
    p.is_shared,
    p.is_default,
    p.owner_id,
    COALESCE(CASE WHEN pm.role = 'owner' THEN p.invite_code ELSE '' END, '')::text AS invite_code,
    pm.role AS my_role,
    pm.muted AS my_muted,
    p.created_at,
    p.updated_at
FROM projects p
JOIN project_members pm ON pm.project_id = p.id
WHERE pm.user_id = $1
ORDER BY p.is_default DESC, p.is_shared ASC, p.created_at ASC;

-- name: GetUserProject :one
SELECT
    p.id,
    p.name,
    p.color,
    p.icon,
    p.is_shared,
    p.is_default,
    p.owner_id,
    COALESCE(CASE WHEN pm.role = 'owner' THEN p.invite_code ELSE '' END, '')::text AS invite_code,
    pm.role AS my_role,
    pm.muted AS my_muted,
    p.created_at,
    p.updated_at
FROM projects p
JOIN project_members pm ON pm.project_id = p.id
WHERE p.id = $1 AND pm.user_id = $2;

-- name: ListMembersForUserProjects :many
SELECT
    pm.project_id,
    u.id AS user_id,
    u.username,
    u.display_name,
    u.avatar_color,
    pm.role,
    pm.joined_at
FROM project_members pm
JOIN users u ON u.id = pm.user_id
WHERE pm.project_id IN (
    SELECT viewer.project_id
    FROM project_members viewer
    WHERE viewer.user_id = $1
)
ORDER BY CASE WHEN pm.role = 'owner' THEN 0 ELSE 1 END, pm.joined_at ASC;

-- name: ListProjectMembersForUser :many
SELECT
    pm.project_id,
    u.id AS user_id,
    u.username,
    u.display_name,
    u.avatar_color,
    pm.role,
    pm.joined_at
FROM project_members pm
JOIN users u ON u.id = pm.user_id
WHERE pm.project_id = $1
  AND EXISTS (
      SELECT 1
      FROM project_members viewer
      WHERE viewer.project_id = $1 AND viewer.user_id = $2
  )
ORDER BY CASE WHEN pm.role = 'owner' THEN 0 ELSE 1 END, pm.joined_at ASC;

-- name: UpdateProjectByOwner :one
UPDATE projects
SET name = $3,
    color = $4,
    icon = $5,
    updated_at = NOW()
WHERE id = $1 AND owner_id = $2
RETURNING id, name, color, icon, is_shared, is_default, owner_id, invite_code, created_at, updated_at;

-- name: DeleteProjectByOwner :execrows
DELETE FROM projects
WHERE id = $1 AND owner_id = $2 AND is_default = FALSE;

-- name: RotateProjectInviteCode :one
UPDATE projects
SET invite_code = $3,
    updated_at = NOW()
WHERE id = $1 AND owner_id = $2 AND is_shared = TRUE
RETURNING id, invite_code, updated_at;

-- name: GetSharedProjectByInviteCode :one
SELECT id, name, color, icon, is_shared, is_default, owner_id, created_at, updated_at
FROM projects
WHERE invite_code = $1 AND is_shared = TRUE;

-- name: RemoveProjectMember :execrows
DELETE FROM project_members
WHERE project_id = $1 AND user_id = $2 AND role <> 'owner';
