package people

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/db/sqlcgen"
	"github.com/cuihe500/time-viewer/server/internal/item"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	RoleAssignee    = "assignee"
	RoleWaitingFor  = "waiting_for"
	RolePromisedTo  = "promised_to"
	RoleParticipant = "participant"

	DefaultAvatarColor = "#9b88cf"
)

var (
	ErrInvalidInput = errors.New("invalid input")
	ErrNotFound     = errors.New("person or item not found")
	hexColorRe      = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
)

// Person matches OpenAPI Person.
type Person struct {
	ID                uuid.UUID  `json:"id"`
	LinkedUserID      *uuid.UUID `json:"linked_user_id"`
	LinkedUsername    string     `json:"linked_username"`
	LinkedDisplayName string     `json:"linked_display_name"`
	Name              string     `json:"name"`
	Aliases           []string   `json:"aliases"`
	Relation          string     `json:"relation"`
	AvatarColor       string     `json:"avatar_color"`
	Notes             string     `json:"notes"`
	WaitingCount      int32      `json:"waiting_count"`
	PromisedCount     int32      `json:"promised_count"`
	TotalLinkedCount  int32      `json:"total_linked_count"`
	CreatedAt         time.Time  `json:"created_at"`
	UpdatedAt         time.Time  `json:"updated_at"`
}

// ItemPersonLink matches OpenAPI ItemPersonLink.
type ItemPersonLink struct {
	PersonID    uuid.UUID `json:"person_id"`
	Name        string    `json:"name"`
	Relation    string    `json:"relation"`
	AvatarColor string    `json:"avatar_color"`
	Role        string    `json:"role"`
}

// CreateInput matches OpenAPI CreatePersonRequest.
type CreateInput struct {
	Name         string     `json:"name"`
	Aliases      []string   `json:"aliases"`
	Relation     string     `json:"relation"`
	AvatarColor  string     `json:"avatar_color"`
	Notes        string     `json:"notes"`
	LinkedUserID *uuid.UUID `json:"linked_user_id"`
}

// UpdateInput matches OpenAPI UpdatePersonRequest.
type UpdateInput struct {
	Name         *string                  `json:"name"`
	Aliases      *[]string                `json:"aliases"`
	Relation     *string                  `json:"relation"`
	AvatarColor  *string                  `json:"avatar_color"`
	Notes        *string                  `json:"notes"`
	LinkedUserID item.Nullable[uuid.UUID] `json:"linked_user_id"`
}

// SetItemPeopleInput matches OpenAPI SetItemPeopleRequest.
type SetItemPeopleInput struct {
	Links []struct {
		PersonID uuid.UUID `json:"person_id"`
		Role     string    `json:"role"`
	} `json:"links"`
}

// SummaryResponse matches OpenAPI PersonSummaryResponse.
type SummaryResponse struct {
	Person          Person      `json:"person"`
	WaitingFromThem []item.Item `json:"waiting_from_them"`
	PromisedToThem  []item.Item `json:"promised_to_them"`
	SharedItems     []item.Item `json:"shared_items"`
	RelatedMemos    []item.Item `json:"related_memos"`
}

// Service manages owner-isolated people, aliases, merges, and 4-bucket follow-up aggregation.
type Service struct {
	pool    *pgxpool.Pool
	queries *sqlcgen.Queries
	items   *item.Service
}

// NewService creates a new people Service.
func NewService(pool *pgxpool.Pool, itemSvc *item.Service) *Service {
	var q *sqlcgen.Queries
	if pool != nil {
		q = sqlcgen.New(pool)
	}
	return &Service{pool: pool, queries: q, items: itemSvc}
}

func isValidPersonRole(role string) bool {
	switch role {
	case RoleAssignee, RoleWaitingFor, RolePromisedTo, RoleParticipant:
		return true
	default:
		return false
	}
}

func normalizeAliases(primaryName string, raw []string) []string {
	primaryLower := strings.ToLower(strings.TrimSpace(primaryName))
	seen := map[string]struct{}{}
	out := make([]string, 0, len(raw))
	for _, a := range raw {
		trimmed := strings.TrimSpace(a)
		if trimmed == "" || len([]rune(trimmed)) > 40 {
			continue
		}
		key := strings.ToLower(trimmed)
		if key == primaryLower {
			continue
		}
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, trimmed)
		if len(out) >= 20 {
			break
		}
	}
	return out
}

func decodeAliases(raw []byte) []string {
	if len(raw) == 0 {
		return []string{}
	}
	var out []string
	if err := json.Unmarshal(raw, &out); err != nil || out == nil {
		return []string{}
	}
	return out
}

func safeString(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

// List returns all people owned by ownerID with active waiting/promised counts.
func (s *Service) List(ctx context.Context, ownerID uuid.UUID) ([]Person, error) {
	if s.pool == nil {
		return nil, fmt.Errorf("database not configured")
	}
	rows, err := s.queries.ListPeopleForOwner(ctx, ownerID)
	if err != nil {
		return nil, fmt.Errorf("list people: %w", err)
	}
	out := make([]Person, 0, len(rows))
	for _, r := range rows {
		out = append(out, Person{
			ID:                r.ID,
			LinkedUserID:      r.LinkedUserID,
			LinkedUsername:    safeString(r.LinkedUsername),
			LinkedDisplayName: safeString(r.LinkedDisplayName),
			Name:              r.Name,
			Aliases:           decodeAliases(r.Aliases),
			Relation:          r.Relation,
			AvatarColor:       r.AvatarColor,
			Notes:             r.Notes,
			WaitingCount:      r.WaitingCount,
			PromisedCount:     r.PromisedCount,
			TotalLinkedCount:  r.TotalLinkedCount,
			CreatedAt:         r.CreatedAt,
			UpdatedAt:         r.UpdatedAt,
		})
	}
	return out, nil
}

// Create creates a new person owned by ownerID.
func (s *Service) Create(ctx context.Context, ownerID uuid.UUID, input CreateInput) (Person, error) {
	if s.pool == nil {
		return Person{}, fmt.Errorf("database not configured")
	}
	name := strings.TrimSpace(input.Name)
	if name == "" || len([]rune(name)) > 60 {
		return Person{}, fmt.Errorf("%w: 人物姓名需为 1~60 字符", ErrInvalidInput)
	}
	relation := strings.TrimSpace(input.Relation)
	if len([]rune(relation)) > 40 {
		return Person{}, fmt.Errorf("%w: 关系标签不能超过 40 字符", ErrInvalidInput)
	}
	notes := strings.TrimSpace(input.Notes)
	if len([]rune(notes)) > 500 {
		return Person{}, fmt.Errorf("%w: 备注不能超过 500 字符", ErrInvalidInput)
	}
	color := strings.TrimSpace(input.AvatarColor)
	if color == "" {
		color = DefaultAvatarColor
	}
	if !hexColorRe.MatchString(color) {
		return Person{}, fmt.Errorf("%w: 头像颜色需为 #RRGGBB", ErrInvalidInput)
	}
	aliases := normalizeAliases(name, input.Aliases)
	aliasesJSON, _ := json.Marshal(aliases)

	row, err := s.queries.CreatePerson(ctx, sqlcgen.CreatePersonParams{
		OwnerID:      ownerID,
		LinkedUserID: input.LinkedUserID,
		Name:         name,
		Aliases:      aliasesJSON,
		Relation:     relation,
		AvatarColor:  color,
		Notes:        notes,
	})
	if err != nil {
		return Person{}, fmt.Errorf("create person: %w", err)
	}
	return s.getPersonWithCounts(ctx, ownerID, row.ID)
}

func (s *Service) getPersonWithCounts(ctx context.Context, ownerID, personID uuid.UUID) (Person, error) {
	list, err := s.List(ctx, ownerID)
	if err != nil {
		return Person{}, err
	}
	for _, p := range list {
		if p.ID == personID {
			return p, nil
		}
	}
	return Person{}, ErrNotFound
}

// Update edits a person owned by ownerID.
func (s *Service) Update(ctx context.Context, ownerID, personID uuid.UUID, input UpdateInput) (Person, error) {
	if s.pool == nil {
		return Person{}, fmt.Errorf("database not configured")
	}
	existing, err := s.queries.GetPersonForOwner(ctx, sqlcgen.GetPersonForOwnerParams{
		ID:      personID,
		OwnerID: ownerID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Person{}, ErrNotFound
		}
		return Person{}, fmt.Errorf("get person: %w", err)
	}

	name := existing.Name
	if input.Name != nil {
		trimmed := strings.TrimSpace(*input.Name)
		if trimmed == "" || len([]rune(trimmed)) > 60 {
			return Person{}, fmt.Errorf("%w: 人物姓名需为 1~60 字符", ErrInvalidInput)
		}
		name = trimmed
	}

	aliases := decodeAliases(existing.Aliases)
	if input.Aliases != nil {
		aliases = normalizeAliases(name, *input.Aliases)
	} else {
		aliases = normalizeAliases(name, aliases)
	}
	aliasesJSON, _ := json.Marshal(aliases)

	relation := existing.Relation
	if input.Relation != nil {
		trimmed := strings.TrimSpace(*input.Relation)
		if len([]rune(trimmed)) > 40 {
			return Person{}, fmt.Errorf("%w: 关系标签不能超过 40 字符", ErrInvalidInput)
		}
		relation = trimmed
	}

	color := existing.AvatarColor
	if input.AvatarColor != nil && strings.TrimSpace(*input.AvatarColor) != "" {
		c := strings.TrimSpace(*input.AvatarColor)
		if !hexColorRe.MatchString(c) {
			return Person{}, fmt.Errorf("%w: 头像颜色需为 #RRGGBB", ErrInvalidInput)
		}
		color = c
	}

	notes := existing.Notes
	if input.Notes != nil {
		trimmed := strings.TrimSpace(*input.Notes)
		if len([]rune(trimmed)) > 500 {
			return Person{}, fmt.Errorf("%w: 备注不能超过 500 字符", ErrInvalidInput)
		}
		notes = trimmed
	}

	linkedUserID := existing.LinkedUserID
	if input.LinkedUserID.Set {
		linkedUserID = input.LinkedUserID.Value
	}

	if _, err := s.queries.UpdatePersonForOwner(ctx, sqlcgen.UpdatePersonForOwnerParams{
		ID:           personID,
		OwnerID:      ownerID,
		LinkedUserID: linkedUserID,
		Name:         name,
		Aliases:      aliasesJSON,
		Relation:     relation,
		AvatarColor:  color,
		Notes:        notes,
	}); err != nil {
		return Person{}, fmt.Errorf("update person: %w", err)
	}
	return s.getPersonWithCounts(ctx, ownerID, personID)
}

// Delete removes a person owned by ownerID.
func (s *Service) Delete(ctx context.Context, ownerID, personID uuid.UUID) error {
	if s.pool == nil {
		return fmt.Errorf("database not configured")
	}
	affected, err := s.queries.DeletePersonForOwner(ctx, sqlcgen.DeletePersonForOwnerParams{
		ID:      personID,
		OwnerID: ownerID,
	})
	if err != nil {
		return fmt.Errorf("delete person: %w", err)
	}
	if affected == 0 {
		return ErrNotFound
	}
	return nil
}

// Merge merges sourceID into targetID as an alias and migrates all item_people links atomically.
func (s *Service) Merge(ctx context.Context, ownerID, targetID, sourceID uuid.UUID) (Person, error) {
	if s.pool == nil {
		return Person{}, fmt.Errorf("database not configured")
	}
	if targetID == sourceID {
		return Person{}, fmt.Errorf("%w: 不能将人物合并到自身", ErrInvalidInput)
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Person{}, fmt.Errorf("begin merge people tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	qtx := sqlcgen.New(tx)
	target, err := qtx.GetPersonForOwner(ctx, sqlcgen.GetPersonForOwnerParams{ID: targetID, OwnerID: ownerID})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Person{}, ErrNotFound
		}
		return Person{}, fmt.Errorf("load target person: %w", err)
	}
	source, err := qtx.GetPersonForOwner(ctx, sqlcgen.GetPersonForOwnerParams{ID: sourceID, OwnerID: ownerID})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Person{}, ErrNotFound
		}
		return Person{}, fmt.Errorf("load source person: %w", err)
	}

	combinedAliases := append(decodeAliases(target.Aliases), source.Name)
	combinedAliases = append(combinedAliases, decodeAliases(source.Aliases)...)
	mergedAliases := normalizeAliases(target.Name, combinedAliases)
	aliasesJSON, _ := json.Marshal(mergedAliases)

	linkedUserID := target.LinkedUserID
	if linkedUserID == nil {
		linkedUserID = source.LinkedUserID
	}
	relation := target.Relation
	if relation == "" {
		relation = source.Relation
	}
	notes := target.Notes
	if notes == "" {
		notes = source.Notes
	} else if source.Notes != "" && source.Notes != notes {
		notes = notes + "\n" + source.Notes
	}

	if _, err := qtx.UpdatePersonForOwner(ctx, sqlcgen.UpdatePersonForOwnerParams{
		ID:           targetID,
		OwnerID:      ownerID,
		LinkedUserID: linkedUserID,
		Name:         target.Name,
		Aliases:      aliasesJSON,
		Relation:     relation,
		AvatarColor:  target.AvatarColor,
		Notes:        notes,
	}); err != nil {
		return Person{}, fmt.Errorf("update merged target person: %w", err)
	}

	if err := qtx.ReassignItemPeopleForMerge(ctx, sqlcgen.ReassignItemPeopleForMergeParams{
		PersonID:   sourceID,
		PersonID_2: targetID,
	}); err != nil {
		return Person{}, fmt.Errorf("reassign item_people: %w", err)
	}

	if _, err := qtx.DeletePersonForOwner(ctx, sqlcgen.DeletePersonForOwnerParams{
		ID:      sourceID,
		OwnerID: ownerID,
	}); err != nil {
		return Person{}, fmt.Errorf("delete merged source person: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return Person{}, fmt.Errorf("commit merge people tx: %w", err)
	}

	return s.getPersonWithCounts(ctx, ownerID, targetID)
}

// SetItemPeople replaces ownerID's person links on itemID after verifying item membership and person ownership.
func (s *Service) SetItemPeople(ctx context.Context, ownerID, itemID uuid.UUID, input SetItemPeopleInput) ([]ItemPersonLink, error) {
	if s.pool == nil {
		return nil, fmt.Errorf("database not configured")
	}
	for _, l := range input.Links {
		if !isValidPersonRole(l.Role) {
			return nil, fmt.Errorf("%w: 无效的人物关联角色 %q", ErrInvalidInput, l.Role)
		}
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin set item people tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	qtx := sqlcgen.New(tx)
	if _, err := qtx.GetItemForUser(ctx, sqlcgen.GetItemForUserParams{ID: itemID, UserID: ownerID}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("verify item access: %w", err)
	}

	// Verify ownership of every referenced person
	for _, l := range input.Links {
		if _, err := qtx.GetPersonForOwner(ctx, sqlcgen.GetPersonForOwnerParams{
			ID:      l.PersonID,
			OwnerID: ownerID,
		}); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return nil, ErrNotFound
			}
			return nil, fmt.Errorf("verify person ownership: %w", err)
		}
	}

	if err := qtx.DeleteItemPeopleForOwnerAndItem(ctx, sqlcgen.DeleteItemPeopleForOwnerAndItemParams{
		ItemID:  itemID,
		OwnerID: ownerID,
	}); err != nil {
		return nil, fmt.Errorf("clear item people: %w", err)
	}

	for _, l := range input.Links {
		if err := qtx.UpsertItemPerson(ctx, sqlcgen.UpsertItemPersonParams{
			ItemID:   itemID,
			PersonID: l.PersonID,
			Role:     l.Role,
		}); err != nil {
			return nil, fmt.Errorf("upsert item person: %w", err)
		}
	}

	rows, err := qtx.ListItemPeopleForOwner(ctx, sqlcgen.ListItemPeopleForOwnerParams{
		ItemID:  itemID,
		OwnerID: ownerID,
	})
	if err != nil {
		return nil, fmt.Errorf("reload item people: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit set item people tx: %w", err)
	}

	out := make([]ItemPersonLink, 0, len(rows))
	for _, r := range rows {
		out = append(out, ItemPersonLink{
			PersonID:    r.PersonID,
			Name:        r.Name,
			Relation:    r.Relation,
			AvatarColor: r.AvatarColor,
			Role:        r.Role,
		})
	}
	return out, nil
}

// GetSummary builds the 4-bucket follow-up aggregation for personID strictly within ownerID's visible items.
func (s *Service) GetSummary(ctx context.Context, ownerID, personID uuid.UUID) (SummaryResponse, error) {
	if s.pool == nil {
		return SummaryResponse{}, fmt.Errorf("database not configured")
	}
	person, err := s.getPersonWithCounts(ctx, ownerID, personID)
	if err != nil {
		return SummaryResponse{}, err
	}

	links, err := s.queries.ListItemPeopleLinksByPerson(ctx, sqlcgen.ListItemPeopleLinksByPersonParams{
		PersonID: personID,
		OwnerID:  ownerID,
	})
	if err != nil {
		return SummaryResponse{}, fmt.Errorf("list person item links: %w", err)
	}

	rolesByItem := make(map[uuid.UUID]map[string]bool)
	for _, l := range links {
		if rolesByItem[l.ItemID] == nil {
			rolesByItem[l.ItemID] = map[string]bool{}
		}
		rolesByItem[l.ItemID][l.Role] = true
	}

	allItems, err := s.items.List(ctx, ownerID, item.ListFilter{
		Scope:           item.ScopeAll,
		IncludeSubtasks: false,
		SortBy:          "due_at",
		SortOrder:       "asc",
	})
	if err != nil {
		return SummaryResponse{}, fmt.Errorf("list visible items for person summary: %w", err)
	}

	// Build normalized name + alias set for fallback matching against item.WaitingFor
	nameSet := map[string]bool{strings.ToLower(strings.TrimSpace(person.Name)): true}
	for _, a := range person.Aliases {
		if t := strings.ToLower(strings.TrimSpace(a)); t != "" {
			nameSet[t] = true
		}
	}

	waiting := make([]item.Item, 0)
	promised := make([]item.Item, 0)
	shared := make([]item.Item, 0)
	memos := make([]item.Item, 0)

	for _, it := range allItems {
		roles := rolesByItem[it.ID]
		wfMatch := it.WaitingFor != "" && nameSet[strings.ToLower(strings.TrimSpace(it.WaitingFor))]
		linkedUserMatch := person.LinkedUserID != nil &&
			((it.AssigneeID != nil && *it.AssigneeID == *person.LinkedUserID) ||
				(it.CreatorID == *person.LinkedUserID))

		isExplicitWaiting := roles[RoleWaitingFor] || (it.Type == item.TypeFollowup && wfMatch)
		isExplicitPromised := roles[RolePromisedTo]
		isRelated := len(roles) > 0 || wfMatch || linkedUserMatch

		if !isRelated {
			continue
		}

		if isExplicitWaiting {
			waiting = append(waiting, it)
		}
		if isExplicitPromised {
			promised = append(promised, it)
		}
		if it.Type == item.TypeMemo {
			memos = append(memos, it)
		}
		if it.Project.IsShared || roles[RoleParticipant] || roles[RoleAssignee] || linkedUserMatch {
			if !isExplicitWaiting && !isExplicitPromised && it.Type != item.TypeMemo {
				shared = append(shared, it)
			} else if it.Project.IsShared {
				shared = append(shared, it)
			}
		}
	}

	return SummaryResponse{
		Person:          person,
		WaitingFromThem: waiting,
		PromisedToThem:  promised,
		SharedItems:     shared,
		RelatedMemos:    memos,
	}, nil
}
