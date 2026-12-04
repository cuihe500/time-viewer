package item

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/db/sqlcgen"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// DomainEvent describes a workspace item mutation for real-time SSE and collaborator notifications.
type DomainEvent struct {
	Type         string
	ProjectID    uuid.UUID
	IsShared     bool
	ItemID       *uuid.UUID
	ActorID      uuid.UUID
	ActorName    string
	Summary      string
	NotifyCollab bool
}

// Service manages unified items, subtasks, batch operations, and lightweight comments.
type Service struct {
	pool      *pgxpool.Pool
	queries   *sqlcgen.Queries
	eventHook func(ctx context.Context, ev DomainEvent)
}

// NewService creates a new item Service.
func NewService(pool *pgxpool.Pool) *Service {
	var q *sqlcgen.Queries
	if pool != nil {
		q = sqlcgen.New(pool)
	}
	return &Service{
		pool:    pool,
		queries: q,
	}
}

// SetEventHook registers a listener invoked after committed item/comment/dependency mutations.
func (s *Service) SetEventHook(fn func(ctx context.Context, ev DomainEvent)) {
	s.eventHook = fn
}

func (s *Service) emitEvent(ctx context.Context, ev DomainEvent) {
	if s.eventHook == nil || ev.ProjectID == uuid.Nil {
		return
	}
	if strings.TrimSpace(ev.ActorName) == "" && s.pool != nil && ev.ActorID != uuid.Nil {
		var name string
		if err := s.pool.QueryRow(ctx, `SELECT COALESCE(NULLIF(display_name, ''), username) FROM users WHERE id = $1`, ev.ActorID).Scan(&name); err == nil {
			ev.ActorName = name
		}
	}
	s.eventHook(ctx, ev)
}

// List returns visible items for userID matching filter criteria.
func (s *Service) List(ctx context.Context, userID uuid.UUID, filter ListFilter) ([]Item, error) {
	if s.pool == nil {
		return nil, fmt.Errorf("database not configured")
	}

	scope := filter.Scope
	if scope == "" {
		scope = ScopeAll
	}
	if !isValidScope(scope) {
		return nil, fmt.Errorf("%w: 无效的空间视角 scope", ErrInvalidInput)
	}
	for _, t := range filter.Types {
		if !isValidType(t) {
			return nil, fmt.Errorf("%w: 无效的事项类型 %q", ErrInvalidInput, t)
		}
	}
	for _, st := range filter.Statuses {
		if !isValidStatus(st) {
			return nil, fmt.Errorf("%w: 无效的事项状态 %q", ErrInvalidInput, st)
		}
	}
	if filter.Priority != nil {
		if err := validatePriority(*filter.Priority); err != nil {
			return nil, err
		}
	}
	if filter.TimePrecision != nil && !isValidTimePrecision(*filter.TimePrecision) {
		return nil, fmt.Errorf("%w: 无效的时间精度 %q", ErrInvalidInput, *filter.TimePrecision)
	}

	sortBy := filter.SortBy
	if sortBy == "" {
		sortBy = "updated_at"
	}
	switch sortBy {
	case "due_at", "start_at", "priority", "updated_at", "created_at":
	default:
		return nil, fmt.Errorf("%w: 不支持的排序字段 %q", ErrInvalidInput, sortBy)
	}

	sortOrder := filter.SortOrder
	if sortOrder == "" {
		if sortBy == "due_at" || sortBy == "start_at" || sortBy == "priority" {
			sortOrder = "asc"
		} else {
			sortOrder = "desc"
		}
	}
	if sortOrder != "asc" && sortOrder != "desc" {
		return nil, fmt.Errorf("%w: 排序方向须为 asc 或 desc", ErrInvalidInput)
	}

	typesParam := filter.Types
	if typesParam == nil {
		typesParam = []string{}
	}
	statusesParam := filter.Statuses
	if statusesParam == nil {
		statusesParam = []string{}
	}

	rows, err := s.queries.ListItemsForUser(ctx, sqlcgen.ListItemsForUserParams{
		UserID:          userID,
		IncludeSubtasks: filter.IncludeSubtasks,
		ProjectID:       filter.ProjectID,
		Scope:           scope,
		Types:           typesParam,
		Statuses:        statusesParam,
		Priority:        filter.Priority,
		UnassignedOnly:  filter.UnassignedOnly,
		AssigneeID:      filter.AssigneeID,
		TimePrecision:   filter.TimePrecision,
		IsStarred:       filter.IsStarred,
		Tag:             filter.Tag,
		Query:           filter.Query,
	})
	if err != nil {
		return nil, fmt.Errorf("list items for user: %w", err)
	}

	items := make([]Item, 0, len(rows))
	for _, r := range rows {
		items = append(items, mapListRowToItem(r))
	}
	sortItems(items, sortBy, sortOrder)
	return items, nil
}

// GetDetail returns full item detail including subtasks and comments for a project member.
func (s *Service) GetDetail(ctx context.Context, userID, itemID uuid.UUID) (Detail, error) {
	if s.pool == nil {
		return Detail{}, fmt.Errorf("database not configured")
	}

	row, err := s.queries.GetItemForUser(ctx, sqlcgen.GetItemForUserParams{
		ID:     itemID,
		UserID: userID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Detail{}, ErrNotFound
		}
		return Detail{}, fmt.Errorf("get item for user: %w", err)
	}

	subRows, err := s.queries.ListSubtasksForUser(ctx, sqlcgen.ListSubtasksForUserParams{
		ParentID: &itemID,
		UserID:   userID,
	})
	if err != nil {
		return Detail{}, fmt.Errorf("list subtasks for user: %w", err)
	}
	subtasks := make([]Item, 0, len(subRows))
	for _, sr := range subRows {
		subtasks = append(subtasks, mapSubtaskRowToItem(sr))
	}

	commentRows, err := s.queries.ListItemCommentsForUser(ctx, sqlcgen.ListItemCommentsForUserParams{
		ItemID: itemID,
		UserID: userID,
	})
	if err != nil {
		return Detail{}, fmt.Errorf("list item comments for user: %w", err)
	}
	comments := make([]Comment, 0, len(commentRows))
	for _, cr := range commentRows {
		comments = append(comments, Comment{
			ID:     cr.ID,
			ItemID: cr.ItemID,
			Author: UserSummary{
				UserID:      cr.AuthorID,
				Username:    cr.AuthorUsername,
				DisplayName: cr.AuthorDisplayName,
				AvatarColor: cr.AuthorAvatarColor,
			},
			Content:   cr.Content,
			CreatedAt: cr.CreatedAt,
			UpdatedAt: cr.UpdatedAt,
		})
	}

	var sourceCapture *SourceCapture
	if row.CaptureID != nil {
		scRow, scErr := s.queries.GetSourceCaptureForUser(ctx, sqlcgen.GetSourceCaptureForUserParams{
			ID:     *row.CaptureID,
			UserID: userID,
		})
		if scErr == nil {
			sourceCapture = &SourceCapture{
				ID:             scRow.ID,
				InputType:      scRow.InputType,
				RawText:        scRow.RawText,
				TranscriptText: scRow.TranscriptText,
				HasAudio:       strings.TrimSpace(scRow.AudioPath) != "",
				HasImage:       strings.TrimSpace(scRow.ImagePath) != "",
				CreatedAt:      scRow.CreatedAt,
			}
		} else if !errors.Is(scErr, pgx.ErrNoRows) {
			return Detail{}, fmt.Errorf("load source capture for user: %w", scErr)
		}
	}

	depRows, err := s.queries.ListItemDependenciesByItemForUser(ctx, sqlcgen.ListItemDependenciesByItemForUserParams{
		FromItemID: itemID,
		UserID:     userID,
	})
	if err != nil {
		return Detail{}, fmt.Errorf("list item dependencies for user: %w", err)
	}
	depsIn := make([]Dependency, 0)
	depsOut := make([]Dependency, 0)
	for _, dr := range depRows {
		dep := Dependency{
			ID:             dr.ID,
			FromItemID:     dr.FromItemID,
			ToItemID:       dr.ToItemID,
			Relation:       dr.Relation,
			CreatedBy:      dr.CreatedBy,
			CreatedAt:      dr.CreatedAt,
			FromItemTitle:  dr.FromItemTitle,
			FromItemType:   dr.FromItemType,
			FromItemStatus: dr.FromItemStatus,
			ToItemTitle:    dr.ToItemTitle,
			ToItemType:     dr.ToItemType,
			ToItemStatus:   dr.ToItemStatus,
		}
		if dr.ToItemID == itemID {
			depsIn = append(depsIn, dep)
		}
		if dr.FromItemID == itemID {
			depsOut = append(depsOut, dep)
		}
	}

	peopleRows, err := s.queries.ListItemPeopleForOwner(ctx, sqlcgen.ListItemPeopleForOwnerParams{
		ItemID:  itemID,
		OwnerID: userID,
	})
	if err != nil {
		return Detail{}, fmt.Errorf("list item people for user: %w", err)
	}
	peopleLinks := make([]ItemPersonLink, 0, len(peopleRows))
	for _, pr := range peopleRows {
		peopleLinks = append(peopleLinks, ItemPersonLink{
			PersonID:    pr.PersonID,
			Name:        pr.Name,
			Relation:    pr.Relation,
			AvatarColor: pr.AvatarColor,
			Role:        pr.Role,
		})
	}

	return Detail{
		Item:            mapGetRowToItem(row),
		Subtasks:        subtasks,
		Comments:        comments,
		DependenciesIn:  depsIn,
		DependenciesOut: depsOut,
		People:          peopleLinks,
		SourceCapture:   sourceCapture,
	}, nil
}

// Create inserts a new item or subtask within a project visible to userID.
func (s *Service) Create(ctx context.Context, userID uuid.UUID, input CreateInput) (Item, error) {
	if s.pool == nil {
		return Item{}, fmt.Errorf("database not configured")
	}
	created, err := s.createWithQueries(ctx, s.queries, userID, input)
	if err == nil {
		id := created.ID
		s.emitEvent(ctx, DomainEvent{
			Type:         "item.created",
			ProjectID:    created.ProjectID,
			IsShared:     created.Project.IsShared,
			ItemID:       &id,
			ActorID:      userID,
			ActorName:    created.Creator.DisplayName,
			Summary:      fmt.Sprintf("新增了「%s」", created.Title),
			NotifyCollab: true,
		})
	}
	return created, err
}

// CreateWithTx inserts a new item or subtask inside an existing transaction (used by AI capture confirmation).
func (s *Service) CreateWithTx(ctx context.Context, tx pgx.Tx, userID uuid.UUID, input CreateInput) (Item, error) {
	if tx == nil {
		return Item{}, fmt.Errorf("transaction is required")
	}
	return s.createWithQueries(ctx, sqlcgen.New(tx), userID, input)
}

func (s *Service) createWithQueries(ctx context.Context, q *sqlcgen.Queries, userID uuid.UUID, input CreateInput) (Item, error) {

	title, err := validateTitle(input.Title)
	if err != nil {
		return Item{}, err
	}
	description, err := validateDescription(input.Description)
	if err != nil {
		return Item{}, err
	}
	fuzzyLabel, err := validateShortText(input.FuzzyTimeLabel, "模糊时间描述", 80)
	if err != nil {
		return Item{}, err
	}
	waitingFor, err := validateShortText(input.WaitingFor, "等待对象", 80)
	if err != nil {
		return Item{}, err
	}
	rrule, err := validateShortText(input.Rrule, "重复规则", 200)
	if err != nil {
		return Item{}, err
	}

	itemType := input.Type
	if itemType == "" {
		itemType = TypeTask
	}
	if !isValidType(itemType) {
		return Item{}, fmt.Errorf("%w: 无效的事项类型", ErrInvalidInput)
	}

	priority := DefaultPriority
	if input.Priority != nil {
		if err := validatePriority(*input.Priority); err != nil {
			return Item{}, err
		}
		priority = *input.Priority
	}

	if err := validateDateRange(input.StartAt, input.DueAt); err != nil {
		return Item{}, err
	}

	timePrecision, err := resolveTimePrecision(input.TimePrecision, fuzzyLabel, input.StartAt, input.DueAt)
	if err != nil {
		return Item{}, err
	}
	status, err := resolveInitialStatus(input.Status, itemType, timePrecision, input.StartAt, input.DueAt)
	if err != nil {
		return Item{}, err
	}

	var explicitProgress *int16
	if input.Progress != nil {
		if err := validateProgress(*input.Progress); err != nil {
			return Item{}, err
		}
		explicitProgress = input.Progress
	}
	completedAt, progress := applyCompletionTransition("", status, nil, 0, explicitProgress, time.Now().UTC())

	tags, err := normalizeTags(input.Tags)
	if err != nil {
		return Item{}, err
	}
	tagsJSON, err := json.Marshal(tags)
	if err != nil {
		return Item{}, fmt.Errorf("marshal tags: %w", err)
	}

	_, aiMetaJSON, err := normalizeAIMeta(input.AIMeta)
	if err != nil {
		return Item{}, err
	}

	var projectID uuid.UUID
	if input.ParentID != nil {
		parent, pErr := q.GetItemForUser(ctx, sqlcgen.GetItemForUserParams{
			ID:     *input.ParentID,
			UserID: userID,
		})
		if pErr != nil {
			if errors.Is(pErr, pgx.ErrNoRows) {
				return Item{}, ErrNotFound
			}
			return Item{}, fmt.Errorf("lookup parent item: %w", pErr)
		}
		if parent.ParentID != nil {
			return Item{}, fmt.Errorf("%w: 子任务仅支持一层嵌套", ErrInvalidInput)
		}
		if input.ProjectID != nil && *input.ProjectID != parent.ProjectID {
			return Item{}, fmt.Errorf("%w: 子任务必须与父任务归属同一项目", ErrInvalidInput)
		}
		projectID = parent.ProjectID
	} else if input.ProjectID != nil {
		if _, mErr := q.GetProjectMembershipRole(ctx, sqlcgen.GetProjectMembershipRoleParams{
			ProjectID: *input.ProjectID,
			UserID:    userID,
		}); mErr != nil {
			if errors.Is(mErr, pgx.ErrNoRows) {
				return Item{}, ErrNotFound
			}
			return Item{}, fmt.Errorf("check project membership: %w", mErr)
		}
		projectID = *input.ProjectID
	} else {
		defaultID, dErr := q.GetDefaultPersonalProjectID(ctx, userID)
		if dErr != nil {
			if errors.Is(dErr, pgx.ErrNoRows) {
				return Item{}, ErrNotFound
			}
			return Item{}, fmt.Errorf("lookup default personal project: %w", dErr)
		}
		projectID = defaultID
	}

	if input.AssigneeID != nil {
		if _, aErr := q.GetProjectMembershipRole(ctx, sqlcgen.GetProjectMembershipRoleParams{
			ProjectID: projectID,
			UserID:    *input.AssigneeID,
		}); aErr != nil {
			if errors.Is(aErr, pgx.ErrNoRows) {
				return Item{}, fmt.Errorf("%w: 负责人必须是目标项目的成员", ErrInvalidInput)
			}
			return Item{}, fmt.Errorf("check assignee membership: %w", aErr)
		}
	}

	createdID, err := q.CreateItem(ctx, sqlcgen.CreateItemParams{
		ProjectID:      projectID,
		ParentID:       input.ParentID,
		CaptureID:      input.CaptureID,
		CreatorID:      userID,
		AssigneeID:     input.AssigneeID,
		Type:           itemType,
		Status:         status,
		Priority:       priority,
		Title:          title,
		Description:    description,
		TimePrecision:  timePrecision,
		FuzzyTimeLabel: fuzzyLabel,
		StartAt:        input.StartAt,
		DueAt:          input.DueAt,
		CompletedAt:    completedAt,
		Progress:       progress,
		IsStarred:      input.IsStarred,
		WaitingFor:     waitingFor,
		Rrule:          rrule,
		Tags:           tagsJSON,
		AiMeta:         aiMetaJSON,
		SortOrder:      input.SortOrder,
	})
	if err != nil {
		return Item{}, fmt.Errorf("insert item: %w", err)
	}

	row, err := q.GetItemForUser(ctx, sqlcgen.GetItemForUserParams{
		ID:     createdID,
		UserID: userID,
	})
	if err != nil {
		return Item{}, fmt.Errorf("load created item: %w", err)
	}
	return mapGetRowToItem(row), nil
}

// Update partially updates an item, propagating project moves to subtasks atomically.
func (s *Service) Update(ctx context.Context, userID, itemID uuid.UUID, input UpdateInput) (Item, error) {
	if s.pool == nil {
		return Item{}, fmt.Errorf("database not configured")
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Item{}, fmt.Errorf("begin update item tx: %w", err)
	}
	defer func() {
		_ = tx.Rollback(ctx)
	}()

	qtx := s.queries.WithTx(tx)
	updated, err := updateItemInTx(ctx, qtx, userID, itemID, input)
	if err != nil {
		return Item{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return Item{}, fmt.Errorf("commit update item tx: %w", err)
	}
	id := updated.ID
	s.emitEvent(ctx, DomainEvent{
		Type:         "item.updated",
		ProjectID:    updated.ProjectID,
		IsShared:     updated.Project.IsShared,
		ItemID:       &id,
		ActorID:      userID,
		Summary:      fmt.Sprintf("更新了「%s」", updated.Title),
		NotifyCollab: true,
	})
	return updated, nil
}

// UpdateWithTx partially updates an item inside an existing transaction (used by AI NL update confirmation).
func (s *Service) UpdateWithTx(ctx context.Context, tx pgx.Tx, userID, itemID uuid.UUID, input UpdateInput) (Item, error) {
	if tx == nil {
		return Item{}, fmt.Errorf("transaction is required")
	}
	return updateItemInTx(ctx, sqlcgen.New(tx), userID, itemID, input)
}

// Delete removes an item (and cascades to subtasks & comments) for a project member.
func (s *Service) Delete(ctx context.Context, userID, itemID uuid.UUID) error {
	if s.pool == nil {
		return fmt.Errorf("database not configured")
	}

	existing, getErr := s.queries.GetItemForUser(ctx, sqlcgen.GetItemForUserParams{
		ID:     itemID,
		UserID: userID,
	})
	if getErr != nil {
		if errors.Is(getErr, pgx.ErrNoRows) {
			return ErrNotFound
		}
		return fmt.Errorf("lookup item before delete: %w", getErr)
	}

	rows, err := s.queries.DeleteItemForUser(ctx, sqlcgen.DeleteItemForUserParams{
		ID:     itemID,
		UserID: userID,
	})
	if err != nil {
		return fmt.Errorf("delete item: %w", err)
	}
	if rows == 0 {
		return ErrNotFound
	}
	id := itemID
	s.emitEvent(ctx, DomainEvent{
		Type:      "item.deleted",
		ProjectID: existing.ProjectID,
		IsShared:  existing.ProjectIsShared,
		ItemID:    &id,
		ActorID:   userID,
		Summary:   fmt.Sprintf("删除了「%s」", existing.Title),
	})
	return nil
}

// Batch atomically updates or deletes up to 100 items belonging to the user's visible projects.
func (s *Service) Batch(ctx context.Context, userID uuid.UUID, input BatchInput) (BatchResult, error) {
	if s.pool == nil {
		return BatchResult{}, fmt.Errorf("database not configured")
	}

	if input.Action != BatchActionUpdate && input.Action != BatchActionDelete {
		return BatchResult{}, fmt.Errorf("%w: 批量操作类型须为 update 或 delete", ErrInvalidInput)
	}

	uniqueIDs := dedupeUUIDs(input.ItemIDs)
	if len(uniqueIDs) == 0 || len(uniqueIDs) > MaxBatchItems {
		return BatchResult{}, fmt.Errorf("%w: 单次批量操作须选择 1-%d 条事项", ErrInvalidInput, MaxBatchItems)
	}

	if input.Action == BatchActionUpdate && (input.Patch == nil || isEmptyBatchPatch(*input.Patch)) {
		return BatchResult{}, fmt.Errorf("%w: 批量更新至少需要指定一个修改字段", ErrInvalidInput)
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return BatchResult{}, fmt.Errorf("begin batch items tx: %w", err)
	}
	defer func() {
		_ = tx.Rollback(ctx)
	}()

	qtx := s.queries.WithTx(tx)

	if input.Action == BatchActionDelete {
		for _, id := range uniqueIDs {
			rows, delErr := qtx.DeleteItemForUser(ctx, sqlcgen.DeleteItemForUserParams{
				ID:     id,
				UserID: userID,
			})
			if delErr != nil {
				return BatchResult{}, fmt.Errorf("batch delete item %s: %w", id, delErr)
			}
			if rows == 0 {
				return BatchResult{}, ErrNotFound
			}
		}
		if err := tx.Commit(ctx); err != nil {
			return BatchResult{}, fmt.Errorf("commit batch delete tx: %w", err)
		}
		return BatchResult{AffectedCount: len(uniqueIDs), Items: []Item{}}, nil
	}

	patch := input.Patch
	updateReq := UpdateInput{
		ProjectID:      patch.ProjectID,
		AssigneeID:     patch.AssigneeID,
		Status:         patch.Status,
		Priority:       patch.Priority,
		TimePrecision:  patch.TimePrecision,
		FuzzyTimeLabel: patch.FuzzyTimeLabel,
		StartAt:        patch.StartAt,
		DueAt:          patch.DueAt,
		IsStarred:      patch.IsStarred,
	}

	updatedItems := make([]Item, 0, len(uniqueIDs))
	for _, id := range uniqueIDs {
		updated, uErr := updateItemInTx(ctx, qtx, userID, id, updateReq)
		if uErr != nil {
			return BatchResult{}, uErr
		}
		updatedItems = append(updatedItems, updated)
	}

	if err := tx.Commit(ctx); err != nil {
		return BatchResult{}, fmt.Errorf("commit batch update tx: %w", err)
	}

	return BatchResult{
		AffectedCount: len(updatedItems),
		Items:         updatedItems,
	}, nil
}

// CreateComment adds a note/comment to an item visible to userID.
func (s *Service) CreateComment(ctx context.Context, userID, itemID uuid.UUID, rawContent string) (Comment, error) {
	if s.pool == nil {
		return Comment{}, fmt.Errorf("database not configured")
	}

	content, err := validateCommentContent(rawContent)
	if err != nil {
		return Comment{}, err
	}

	// Strict space isolation check
	targetItem, err := s.queries.GetItemForUser(ctx, sqlcgen.GetItemForUserParams{
		ID:     itemID,
		UserID: userID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Comment{}, ErrNotFound
		}
		return Comment{}, fmt.Errorf("check item access for comment: %w", err)
	}

	created, err := s.queries.CreateItemComment(ctx, sqlcgen.CreateItemCommentParams{
		ItemID:   itemID,
		AuthorID: userID,
		Content:  content,
	})
	if err != nil {
		return Comment{}, fmt.Errorf("insert item comment: %w", err)
	}

	comments, err := s.queries.ListItemCommentsForUser(ctx, sqlcgen.ListItemCommentsForUserParams{
		ItemID: itemID,
		UserID: userID,
	})
	if err != nil {
		return Comment{}, fmt.Errorf("reload item comments: %w", err)
	}
	for _, c := range comments {
		if c.ID == created.ID {
			id := itemID
			s.emitEvent(ctx, DomainEvent{
				Type:         "comment.created",
				ProjectID:    targetItem.ProjectID,
				IsShared:     targetItem.ProjectIsShared,
				ItemID:       &id,
				ActorID:      userID,
				ActorName:    c.AuthorDisplayName,
				Summary:      fmt.Sprintf("评论了「%s」：%s", targetItem.Title, content),
				NotifyCollab: true,
			})
			return Comment{
				ID:     c.ID,
				ItemID: c.ItemID,
				Author: UserSummary{
					UserID:      c.AuthorID,
					Username:    c.AuthorUsername,
					DisplayName: c.AuthorDisplayName,
					AvatarColor: c.AuthorAvatarColor,
				},
				Content:   c.Content,
				CreatedAt: c.CreatedAt,
				UpdatedAt: c.UpdatedAt,
			}, nil
		}
	}

	return Comment{}, fmt.Errorf("created comment not found")
}

// DeleteComment deletes a comment if userID is the author or the project's owner.
func (s *Service) DeleteComment(ctx context.Context, userID, itemID, commentID uuid.UUID) error {
	if s.pool == nil {
		return fmt.Errorf("database not configured")
	}

	record, err := s.queries.GetItemCommentForUser(ctx, sqlcgen.GetItemCommentForUserParams{
		ID:     commentID,
		ItemID: itemID,
		UserID: userID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		return fmt.Errorf("get item comment for user: %w", err)
	}

	if record.AuthorID != userID && record.ViewerProjectRole != "owner" {
		return ErrForbidden
	}

	rows, err := s.queries.DeleteItemComment(ctx, sqlcgen.DeleteItemCommentParams{
		ID:     commentID,
		ItemID: itemID,
	})
	if err != nil {
		return fmt.Errorf("delete item comment: %w", err)
	}
	if rows == 0 {
		return ErrNotFound
	}
	return nil
}

func updateItemInTx(
	ctx context.Context,
	qtx *sqlcgen.Queries,
	userID uuid.UUID,
	itemID uuid.UUID,
	input UpdateInput,
) (Item, error) {
	existing, err := qtx.GetItemForUser(ctx, sqlcgen.GetItemForUserParams{
		ID:     itemID,
		UserID: userID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Item{}, ErrNotFound
		}
		return Item{}, fmt.Errorf("load item for update: %w", err)
	}

	projectID := existing.ProjectID
	projectChanged := false
	if input.ProjectID != nil && *input.ProjectID != existing.ProjectID {
		if existing.ParentID != nil {
			return Item{}, fmt.Errorf("%w: 子任务不可单独移动到其他项目，请移动其父任务", ErrInvalidInput)
		}
		if _, mErr := qtx.GetProjectMembershipRole(ctx, sqlcgen.GetProjectMembershipRoleParams{
			ProjectID: *input.ProjectID,
			UserID:    userID,
		}); mErr != nil {
			if errors.Is(mErr, pgx.ErrNoRows) {
				return Item{}, ErrNotFound
			}
			return Item{}, fmt.Errorf("check target project membership: %w", mErr)
		}
		projectID = *input.ProjectID
		projectChanged = true
	}

	assigneeID := existing.AssigneeID
	if input.AssigneeID.Set {
		assigneeID = input.AssigneeID.Value
	} else if projectChanged && assigneeID != nil {
		// Clear previous assignee if they do not belong to the destination project.
		if _, mErr := qtx.GetProjectMembershipRole(ctx, sqlcgen.GetProjectMembershipRoleParams{
			ProjectID: projectID,
			UserID:    *assigneeID,
		}); mErr != nil {
			if errors.Is(mErr, pgx.ErrNoRows) {
				assigneeID = nil
			} else {
				return Item{}, fmt.Errorf("check assignee membership in target project: %w", mErr)
			}
		}
	}
	if assigneeID != nil {
		if _, mErr := qtx.GetProjectMembershipRole(ctx, sqlcgen.GetProjectMembershipRoleParams{
			ProjectID: projectID,
			UserID:    *assigneeID,
		}); mErr != nil {
			if errors.Is(mErr, pgx.ErrNoRows) {
				return Item{}, fmt.Errorf("%w: 负责人必须是目标项目的成员", ErrInvalidInput)
			}
			return Item{}, fmt.Errorf("check assignee membership: %w", mErr)
		}
	}

	itemType := existing.Type
	if input.Type != nil {
		if !isValidType(*input.Type) {
			return Item{}, fmt.Errorf("%w: 无效的事项类型", ErrInvalidInput)
		}
		itemType = *input.Type
	}

	status := existing.Status
	if input.Status != nil {
		if !isValidStatus(*input.Status) {
			return Item{}, fmt.Errorf("%w: 无效的事项状态", ErrInvalidInput)
		}
		status = *input.Status
	}

	priority := existing.Priority
	if input.Priority != nil {
		if err := validatePriority(*input.Priority); err != nil {
			return Item{}, err
		}
		priority = *input.Priority
	}

	title := existing.Title
	if input.Title != nil {
		v, vErr := validateTitle(*input.Title)
		if vErr != nil {
			return Item{}, vErr
		}
		title = v
	}

	description := existing.Description
	if input.Description != nil {
		v, vErr := validateDescription(*input.Description)
		if vErr != nil {
			return Item{}, vErr
		}
		description = v
	}

	fuzzyLabel := existing.FuzzyTimeLabel
	if input.FuzzyTimeLabel != nil {
		v, vErr := validateShortText(*input.FuzzyTimeLabel, "模糊时间描述", 80)
		if vErr != nil {
			return Item{}, vErr
		}
		fuzzyLabel = v
	}

	startAt := existing.StartAt
	if input.StartAt.Set {
		startAt = input.StartAt.Value
	}
	dueAt := existing.DueAt
	if input.DueAt.Set {
		dueAt = input.DueAt.Value
	}
	if err := validateDateRange(startAt, dueAt); err != nil {
		return Item{}, err
	}

	timePrecision := existing.TimePrecision
	if input.TimePrecision != nil {
		if !isValidTimePrecision(*input.TimePrecision) {
			return Item{}, fmt.Errorf("%w: 无效的 time_precision 值", ErrInvalidInput)
		}
		timePrecision = *input.TimePrecision
	} else {
		// Smoothly keep time_precision coherent when dates are added or cleared explicitly.
		if (input.StartAt.Set || input.DueAt.Set) && (startAt != nil || dueAt != nil) && timePrecision == PrecisionNone {
			timePrecision = PrecisionExact
		} else if (input.StartAt.Set || input.DueAt.Set) && startAt == nil && dueAt == nil &&
			(timePrecision == PrecisionExact || timePrecision == PrecisionDateOnly) {
			if strings.TrimSpace(fuzzyLabel) != "" {
				timePrecision = PrecisionFuzzy
			} else {
				timePrecision = PrecisionNone
			}
		}
	}

	var explicitProgress *int16
	if input.Progress != nil {
		if err := validateProgress(*input.Progress); err != nil {
			return Item{}, err
		}
		explicitProgress = input.Progress
	}
	completedAt, progress := applyCompletionTransition(
		existing.Status,
		status,
		existing.CompletedAt,
		existing.Progress,
		explicitProgress,
		time.Now().UTC(),
	)

	isStarred := existing.IsStarred
	if input.IsStarred != nil {
		isStarred = *input.IsStarred
	}

	waitingFor := existing.WaitingFor
	if input.WaitingFor != nil {
		v, vErr := validateShortText(*input.WaitingFor, "等待对象", 80)
		if vErr != nil {
			return Item{}, vErr
		}
		waitingFor = v
	}

	rrule := existing.Rrule
	if input.Rrule != nil {
		v, vErr := validateShortText(*input.Rrule, "重复规则", 200)
		if vErr != nil {
			return Item{}, vErr
		}
		rrule = v
	}

	tagsJSON := existing.Tags
	if input.Tags != nil {
		normalized, tErr := normalizeTags(*input.Tags)
		if tErr != nil {
			return Item{}, tErr
		}
		encoded, mErr := json.Marshal(normalized)
		if mErr != nil {
			return Item{}, fmt.Errorf("marshal tags: %w", mErr)
		}
		tagsJSON = encoded
	}

	aiMetaJSON := existing.AiMeta
	if input.AIMeta != nil {
		_, encoded, mErr := normalizeAIMeta(*input.AIMeta)
		if mErr != nil {
			return Item{}, mErr
		}
		aiMetaJSON = encoded
	}

	sortOrder := existing.SortOrder
	if input.SortOrder != nil {
		sortOrder = *input.SortOrder
	}

	rows, err := qtx.UpdateItemForUser(ctx, sqlcgen.UpdateItemForUserParams{
		ID:             itemID,
		UserID:         userID,
		ProjectID:      projectID,
		AssigneeID:     assigneeID,
		Type:           itemType,
		Status:         status,
		Priority:       priority,
		Title:          title,
		Description:    description,
		TimePrecision:  timePrecision,
		FuzzyTimeLabel: fuzzyLabel,
		StartAt:        startAt,
		DueAt:          dueAt,
		CompletedAt:    completedAt,
		Progress:       progress,
		IsStarred:      isStarred,
		WaitingFor:     waitingFor,
		Rrule:          rrule,
		Tags:           tagsJSON,
		AiMeta:         aiMetaJSON,
		SortOrder:      sortOrder,
	})
	if err != nil {
		return Item{}, fmt.Errorf("update item: %w", err)
	}
	if rows == 0 {
		return Item{}, ErrNotFound
	}

	if projectChanged {
		if err := qtx.MoveSubtasksProject(ctx, sqlcgen.MoveSubtasksProjectParams{
			ParentID:  &itemID,
			ProjectID: projectID,
		}); err != nil {
			return Item{}, fmt.Errorf("move subtasks project: %w", err)
		}
	}

	reloaded, err := qtx.GetItemForUser(ctx, sqlcgen.GetItemForUserParams{
		ID:     itemID,
		UserID: userID,
	})
	if err != nil {
		return Item{}, fmt.Errorf("reload updated item: %w", err)
	}
	return mapGetRowToItem(reloaded), nil
}

func isEmptyBatchPatch(p BatchPatch) bool {
	return p.ProjectID == nil &&
		!p.AssigneeID.Set &&
		p.Status == nil &&
		p.Priority == nil &&
		p.TimePrecision == nil &&
		p.FuzzyTimeLabel == nil &&
		!p.StartAt.Set &&
		!p.DueAt.Set &&
		p.IsStarred == nil
}

func dedupeUUIDs(ids []uuid.UUID) []uuid.UUID {
	seen := make(map[uuid.UUID]struct{}, len(ids))
	out := make([]uuid.UUID, 0, len(ids))
	for _, id := range ids {
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out
}

func decodeTags(raw []byte) []string {
	if len(raw) == 0 {
		return []string{}
	}
	var out []string
	if err := json.Unmarshal(raw, &out); err != nil || out == nil {
		return []string{}
	}
	return out
}

func decodeAIMeta(raw []byte) map[string]any {
	if len(raw) == 0 {
		return map[string]any{}
	}
	var out map[string]any
	if err := json.Unmarshal(raw, &out); err != nil || out == nil {
		return map[string]any{}
	}
	return out
}

func buildAssigneeSummary(id *uuid.UUID, username, displayName, avatarColor *string) *UserSummary {
	if id == nil || username == nil || displayName == nil || avatarColor == nil {
		return nil
	}
	return &UserSummary{
		UserID:      *id,
		Username:    *username,
		DisplayName: *displayName,
		AvatarColor: *avatarColor,
	}
}

func mapGetRowToItem(r sqlcgen.GetItemForUserRow) Item {
	return Item{
		ID:             r.ID,
		ProjectID:      r.ProjectID,
		ParentID:       r.ParentID,
		CaptureID:      r.CaptureID,
		CreatorID:      r.CreatorID,
		AssigneeID:     r.AssigneeID,
		Type:           r.Type,
		Status:         r.Status,
		Priority:       r.Priority,
		Title:          r.Title,
		Description:    r.Description,
		TimePrecision:  r.TimePrecision,
		FuzzyTimeLabel: r.FuzzyTimeLabel,
		StartAt:        r.StartAt,
		DueAt:          r.DueAt,
		CompletedAt:    r.CompletedAt,
		Progress:       r.Progress,
		IsStarred:      r.IsStarred,
		WaitingFor:     r.WaitingFor,
		Rrule:          r.Rrule,
		Tags:           decodeTags(r.Tags),
		AIMeta:         decodeAIMeta(r.AiMeta),
		SortOrder:      r.SortOrder,
		Project: ProjectSummary{
			ID:       r.ProjectID,
			Name:     r.ProjectName,
			Color:    r.ProjectColor,
			IsShared: r.ProjectIsShared,
		},
		Creator: UserSummary{
			UserID:      r.CreatorID,
			Username:    r.CreatorUsername,
			DisplayName: r.CreatorDisplayName,
			AvatarColor: r.CreatorAvatarColor,
		},
		Assignee:     buildAssigneeSummary(r.AssigneeID, r.AssigneeUsername, r.AssigneeDisplayName, r.AssigneeAvatarColor),
		SubtaskTotal: r.SubtaskTotal,
		SubtaskDone:  r.SubtaskDone,
		CreatedAt:    r.CreatedAt,
		UpdatedAt:    r.UpdatedAt,
	}
}

func mapListRowToItem(r sqlcgen.ListItemsForUserRow) Item {
	return Item{
		ID:             r.ID,
		ProjectID:      r.ProjectID,
		ParentID:       r.ParentID,
		CaptureID:      r.CaptureID,
		CreatorID:      r.CreatorID,
		AssigneeID:     r.AssigneeID,
		Type:           r.Type,
		Status:         r.Status,
		Priority:       r.Priority,
		Title:          r.Title,
		Description:    r.Description,
		TimePrecision:  r.TimePrecision,
		FuzzyTimeLabel: r.FuzzyTimeLabel,
		StartAt:        r.StartAt,
		DueAt:          r.DueAt,
		CompletedAt:    r.CompletedAt,
		Progress:       r.Progress,
		IsStarred:      r.IsStarred,
		WaitingFor:     r.WaitingFor,
		Rrule:          r.Rrule,
		Tags:           decodeTags(r.Tags),
		AIMeta:         decodeAIMeta(r.AiMeta),
		SortOrder:      r.SortOrder,
		Project: ProjectSummary{
			ID:       r.ProjectID,
			Name:     r.ProjectName,
			Color:    r.ProjectColor,
			IsShared: r.ProjectIsShared,
		},
		Creator: UserSummary{
			UserID:      r.CreatorID,
			Username:    r.CreatorUsername,
			DisplayName: r.CreatorDisplayName,
			AvatarColor: r.CreatorAvatarColor,
		},
		Assignee:     buildAssigneeSummary(r.AssigneeID, r.AssigneeUsername, r.AssigneeDisplayName, r.AssigneeAvatarColor),
		SubtaskTotal: r.SubtaskTotal,
		SubtaskDone:  r.SubtaskDone,
		CreatedAt:    r.CreatedAt,
		UpdatedAt:    r.UpdatedAt,
	}
}

func mapSubtaskRowToItem(r sqlcgen.ListSubtasksForUserRow) Item {
	return Item{
		ID:             r.ID,
		ProjectID:      r.ProjectID,
		ParentID:       r.ParentID,
		CaptureID:      r.CaptureID,
		CreatorID:      r.CreatorID,
		AssigneeID:     r.AssigneeID,
		Type:           r.Type,
		Status:         r.Status,
		Priority:       r.Priority,
		Title:          r.Title,
		Description:    r.Description,
		TimePrecision:  r.TimePrecision,
		FuzzyTimeLabel: r.FuzzyTimeLabel,
		StartAt:        r.StartAt,
		DueAt:          r.DueAt,
		CompletedAt:    r.CompletedAt,
		Progress:       r.Progress,
		IsStarred:      r.IsStarred,
		WaitingFor:     r.WaitingFor,
		Rrule:          r.Rrule,
		Tags:           decodeTags(r.Tags),
		AIMeta:         decodeAIMeta(r.AiMeta),
		SortOrder:      r.SortOrder,
		Project: ProjectSummary{
			ID:       r.ProjectID,
			Name:     r.ProjectName,
			Color:    r.ProjectColor,
			IsShared: r.ProjectIsShared,
		},
		Creator: UserSummary{
			UserID:      r.CreatorID,
			Username:    r.CreatorUsername,
			DisplayName: r.CreatorDisplayName,
			AvatarColor: r.CreatorAvatarColor,
		},
		Assignee:     buildAssigneeSummary(r.AssigneeID, r.AssigneeUsername, r.AssigneeDisplayName, r.AssigneeAvatarColor),
		SubtaskTotal: 0,
		SubtaskDone:  0,
		CreatedAt:    r.CreatedAt,
		UpdatedAt:    r.UpdatedAt,
	}
}
