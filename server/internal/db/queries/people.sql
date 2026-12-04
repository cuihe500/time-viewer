-- name: CreatePerson :one
INSERT INTO people (owner_id, linked_user_id, name, aliases, relation, avatar_color, notes)
VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING id, owner_id, linked_user_id, name, aliases, relation, avatar_color, notes, created_at, updated_at;

-- name: GetPersonForOwner :one
SELECT
    p.id,
    p.owner_id,
    p.linked_user_id,
    p.name,
    p.aliases,
    p.relation,
    p.avatar_color,
    p.notes,
    p.created_at,
    p.updated_at,
    u.username AS linked_username,
    u.display_name AS linked_display_name
FROM people p
LEFT JOIN users u ON u.id = p.linked_user_id
WHERE p.id = $1 AND p.owner_id = $2;

-- name: ListPeopleForOwner :many
SELECT
    p.id,
    p.owner_id,
    p.linked_user_id,
    p.name,
    p.aliases,
    p.relation,
    p.avatar_color,
    p.notes,
    p.created_at,
    p.updated_at,
    u.username AS linked_username,
    u.display_name AS linked_display_name,
    COALESCE((
        SELECT COUNT(DISTINCT ip.item_id)::int
        FROM item_people ip
        JOIN items i ON i.id = ip.item_id
        JOIN project_members pm ON pm.project_id = i.project_id AND pm.user_id = $1
        WHERE ip.person_id = p.id
          AND ip.role = 'waiting_for'
          AND i.status NOT IN ('done', 'cancelled')
    ), 0)::int AS waiting_count,
    COALESCE((
        SELECT COUNT(DISTINCT ip.item_id)::int
        FROM item_people ip
        JOIN items i ON i.id = ip.item_id
        JOIN project_members pm ON pm.project_id = i.project_id AND pm.user_id = $1
        WHERE ip.person_id = p.id
          AND ip.role = 'promised_to'
          AND i.status NOT IN ('done', 'cancelled')
    ), 0)::int AS promised_count,
    COALESCE((
        SELECT COUNT(DISTINCT ip.item_id)::int
        FROM item_people ip
        JOIN items i ON i.id = ip.item_id
        JOIN project_members pm ON pm.project_id = i.project_id AND pm.user_id = $1
        WHERE ip.person_id = p.id
    ), 0)::int AS total_linked_count
FROM people p
LEFT JOIN users u ON u.id = p.linked_user_id
WHERE p.owner_id = $1
ORDER BY waiting_count DESC, total_linked_count DESC, p.created_at ASC;

-- name: UpdatePersonForOwner :one
UPDATE people
SET linked_user_id = $3,
    name = $4,
    aliases = $5,
    relation = $6,
    avatar_color = $7,
    notes = $8,
    updated_at = NOW()
WHERE id = $1 AND owner_id = $2
RETURNING id, owner_id, linked_user_id, name, aliases, relation, avatar_color, notes, created_at, updated_at;

-- name: DeletePersonForOwner :execrows
DELETE FROM people
WHERE id = $1 AND owner_id = $2;

-- name: ReassignItemPeopleForMerge :exec
INSERT INTO item_people (item_id, person_id, role, created_at)
SELECT ip.item_id, $2, ip.role, ip.created_at
FROM item_people ip
WHERE ip.person_id = $1
ON CONFLICT (item_id, person_id, role) DO NOTHING;

-- name: DeleteItemPeopleForOwnerAndItem :exec
DELETE FROM item_people ip
USING people p
WHERE ip.item_id = $1
  AND ip.person_id = p.id
  AND p.owner_id = $2;

-- name: UpsertItemPerson :exec
INSERT INTO item_people (item_id, person_id, role)
VALUES ($1, $2, $3)
ON CONFLICT (item_id, person_id, role) DO NOTHING;

-- name: ListItemPeopleForOwner :many
SELECT
    ip.item_id,
    ip.person_id,
    ip.role,
    p.name,
    p.relation,
    p.avatar_color
FROM item_people ip
JOIN people p ON p.id = ip.person_id
WHERE ip.item_id = $1 AND p.owner_id = $2
ORDER BY ip.created_at ASC;

-- name: ListItemPeopleLinksByPerson :many
SELECT
    ip.item_id,
    ip.role
FROM item_people ip
JOIN people p ON p.id = ip.person_id
WHERE ip.person_id = $1 AND p.owner_id = $2;
