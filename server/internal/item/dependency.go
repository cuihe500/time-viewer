package item

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/db/sqlcgen"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

const (
	RelationFinishToStart  = "finish_to_start"
	RelationStartToStart   = "start_to_start"
	RelationFinishToFinish = "finish_to_finish"
)

var (
	ErrConflict        = errors.New("resource already exists")
	ErrDependencyCycle = errors.New("dependency creates a cycle")
)

// DependencyEdge is a minimal directed edge for pure DAG validation and cascade computation.
type DependencyEdge struct {
	FromItemID uuid.UUID
	ToItemID   uuid.UUID
	Relation   string
}

// ScheduleNode is a minimal item schedule snapshot used for pure cascade calculation.
type ScheduleNode struct {
	ID      uuid.UUID
	Title   string
	Type    string
	Status  string
	StartAt *time.Time
	DueAt   *time.Time
}

// Dependency matches docs/openapi.yaml#/components/schemas/ItemDependency.
type Dependency struct {
	ID             uuid.UUID `json:"id"`
	FromItemID     uuid.UUID `json:"from_item_id"`
	ToItemID       uuid.UUID `json:"to_item_id"`
	Relation       string    `json:"relation"`
	CreatedBy      uuid.UUID `json:"created_by"`
	CreatedAt      time.Time `json:"created_at"`
	FromItemTitle  string    `json:"from_item_title"`
	FromItemType   string    `json:"from_item_type"`
	FromItemStatus string    `json:"from_item_status"`
	ToItemTitle    string    `json:"to_item_title"`
	ToItemType     string    `json:"to_item_type"`
	ToItemStatus   string    `json:"to_item_status"`
}

// CreateDependencyInput matches docs/openapi.yaml#/components/schemas/CreateDependencyRequest.
type CreateDependencyInput struct {
	FromItemID uuid.UUID `json:"from_item_id"`
	ToItemID   uuid.UUID `json:"to_item_id"`
	Relation   string    `json:"relation"`
}

// RescheduleInput matches docs/openapi.yaml#/components/schemas/RescheduleItemRequest.
type RescheduleInput struct {
	StartAt           Nullable[time.Time] `json:"start_at"`
	DueAt             Nullable[time.Time] `json:"due_at"`
	TimePrecision     *string             `json:"time_precision"`
	Status            *string             `json:"status"`
	CascadeDependents bool                `json:"cascade_dependents"`
	DryRun            bool                `json:"dry_run"`
}

// CascadeItemChange matches docs/openapi.yaml#/components/schemas/CascadeItemChange.
type CascadeItemChange struct {
	ItemID       uuid.UUID  `json:"item_id"`
	Title        string     `json:"title"`
	OldStartAt   *time.Time `json:"old_start_at"`
	OldDueAt     *time.Time `json:"old_due_at"`
	NewStartAt   *time.Time `json:"new_start_at"`
	NewDueAt     *time.Time `json:"new_due_at"`
	ShiftSeconds int64      `json:"shift_seconds"`
}

// RescheduleResult matches docs/openapi.yaml#/components/schemas/RescheduleItemResponse.
type RescheduleResult struct {
	Item     Item                `json:"item"`
	DryRun   bool                `json:"dry_run"`
	Cascaded []CascadeItemChange `json:"cascaded"`
}

func isValidDependencyRelation(rel string) bool {
	switch rel {
	case RelationFinishToStart, RelationStartToStart, RelationFinishToFinish:
		return true
	default:
		return false
	}
}

// DetectCycle reports whether adding directed edge (fromID -> toID) introduces a cycle in edges.
func DetectCycle(edges []DependencyEdge, fromID, toID uuid.UUID) bool {
	if fromID == toID {
		return true
	}
	adj := make(map[uuid.UUID][]uuid.UUID, len(edges))
	for _, e := range edges {
		adj[e.FromItemID] = append(adj[e.FromItemID], e.ToItemID)
	}

	visited := make(map[uuid.UUID]struct{}, len(edges)+1)
	queue := []uuid.UUID{toID}
	visited[toID] = struct{}{}

	for len(queue) > 0 {
		curr := queue[0]
		queue = queue[1:]
		if curr == fromID {
			return true
		}
		for _, next := range adj[curr] {
			if _, seen := visited[next]; seen {
				continue
			}
			visited[next] = struct{}{}
			queue = append(queue, next)
		}
	}
	return false
}

func effectiveScheduleBounds(start, due *time.Time) (time.Time, time.Time, bool) {
	switch {
	case start != nil && due != nil:
		return *start, *due, true
	case start != nil:
		return *start, *start, true
	case due != nil:
		return *due, *due, true
	default:
		return time.Time{}, time.Time{}, false
	}
}

func cloneTimePtr(t *time.Time) *time.Time {
	if t == nil {
		return nil
	}
	v := *t
	return &v
}

// ComputeCascadeShift calculates downstream positive shifts triggered when movedID is rescheduled.
func ComputeCascadeShift(
	nodes map[uuid.UUID]ScheduleNode,
	edges []DependencyEdge,
	movedID uuid.UUID,
	newStart, newDue *time.Time,
) []CascadeItemChange {
	if _, ok := nodes[movedID]; !ok {
		return []CascadeItemChange{}
	}

	outgoing := make(map[uuid.UUID][]DependencyEdge)
	for _, e := range edges {
		outgoing[e.FromItemID] = append(outgoing[e.FromItemID], e)
	}

	currStart := make(map[uuid.UUID]*time.Time, len(nodes))
	currDue := make(map[uuid.UUID]*time.Time, len(nodes))
	for id, n := range nodes {
		currStart[id] = cloneTimePtr(n.StartAt)
		currDue[id] = cloneTimePtr(n.DueAt)
	}
	currStart[movedID] = cloneTimePtr(newStart)
	currDue[movedID] = cloneTimePtr(newDue)

	shifted := make(map[uuid.UUID]bool)
	queue := []uuid.UUID{movedID}
	maxSteps := (len(nodes)+1)*(len(edges)+1) + 16
	steps := 0

	for len(queue) > 0 && steps < maxSteps {
		steps++
		u := queue[0]
		queue = queue[1:]

		uStart, uEnd, uOK := effectiveScheduleBounds(currStart[u], currDue[u])
		if !uOK {
			continue
		}

		for _, edge := range outgoing[u] {
			v := edge.ToItemID
			if v == movedID {
				continue
			}
			targetNode, exists := nodes[v]
			if !exists {
				continue
			}
			if targetNode.Status == StatusDone || targetNode.Status == StatusCancelled || targetNode.Status == StatusUnscheduled {
				continue
			}
			vStart, vEnd, vOK := effectiveScheduleBounds(currStart[v], currDue[v])
			if !vOK {
				continue
			}

			var delta time.Duration
			switch edge.Relation {
			case RelationStartToStart:
				if uStart.After(vStart) {
					delta = uStart.Sub(vStart)
				}
			case RelationFinishToFinish:
				if uEnd.After(vEnd) {
					delta = uEnd.Sub(vEnd)
				}
			default: // finish_to_start
				if uEnd.After(vStart) {
					delta = uEnd.Sub(vStart)
				}
			}

			if delta > 0 {
				if currStart[v] != nil {
					ns := currStart[v].Add(delta)
					currStart[v] = &ns
				}
				if currDue[v] != nil {
					nd := currDue[v].Add(delta)
					currDue[v] = &nd
				}
				shifted[v] = true
				queue = append(queue, v)
			}
		}
	}

	changes := make([]CascadeItemChange, 0, len(shifted))
	for id := range shifted {
		orig := nodes[id]
		var totalShift time.Duration
		if orig.StartAt != nil && currStart[id] != nil {
			totalShift = currStart[id].Sub(*orig.StartAt)
		} else if orig.DueAt != nil && currDue[id] != nil {
			totalShift = currDue[id].Sub(*orig.DueAt)
		}
		changes = append(changes, CascadeItemChange{
			ItemID:       id,
			Title:        orig.Title,
			OldStartAt:   cloneTimePtr(orig.StartAt),
			OldDueAt:     cloneTimePtr(orig.DueAt),
			NewStartAt:   cloneTimePtr(currStart[id]),
			NewDueAt:     cloneTimePtr(currDue[id]),
			ShiftSeconds: int64(totalShift.Seconds()),
		})
	}

	sort.Slice(changes, func(i, j int) bool {
		ti, _, oki := effectiveScheduleBounds(changes[i].NewStartAt, changes[i].NewDueAt)
		tj, _, okj := effectiveScheduleBounds(changes[j].NewStartAt, changes[j].NewDueAt)
		if oki && okj && !ti.Equal(tj) {
			return ti.Before(tj)
		}
		return changes[i].ItemID.String() < changes[j].ItemID.String()
	})
	return changes
}

// ListDependencies returns dependency edges where both endpoints are visible to userID.
func (s *Service) ListDependencies(ctx context.Context, userID uuid.UUID, scope string, projectID *uuid.UUID) ([]Dependency, error) {
	if s.pool == nil {
		return nil, fmt.Errorf("database not configured")
	}
	if scope == "" {
		scope = ScopeAll
	}
	if !isValidScope(scope) {
		return nil, fmt.Errorf("%w: 无效的空间视角 scope", ErrInvalidInput)
	}

	rows, err := s.queries.ListDependenciesForUser(ctx, sqlcgen.ListDependenciesForUserParams{
		UserID:    userID,
		ProjectID: projectID,
		Scope:     scope,
	})
	if err != nil {
		return nil, fmt.Errorf("list dependencies: %w", err)
	}

	deps := make([]Dependency, 0, len(rows))
	for _, r := range rows {
		deps = append(deps, Dependency{
			ID:             r.ID,
			FromItemID:     r.FromItemID,
			ToItemID:       r.ToItemID,
			Relation:       r.Relation,
			CreatedBy:      r.CreatedBy,
			CreatedAt:      r.CreatedAt,
			FromItemTitle:  r.FromItemTitle,
			FromItemType:   r.FromItemType,
			FromItemStatus: r.FromItemStatus,
			ToItemTitle:    r.ToItemTitle,
			ToItemType:     r.ToItemType,
			ToItemStatus:   r.ToItemStatus,
		})
	}
	return deps, nil
}

// CreateDependency validates permissions on both endpoints, checks DAG acyclicity, and creates the edge.
func (s *Service) CreateDependency(ctx context.Context, userID uuid.UUID, input CreateDependencyInput) (Dependency, error) {
	if s.pool == nil {
		return Dependency{}, fmt.Errorf("database not configured")
	}
	if input.FromItemID == uuid.Nil || input.ToItemID == uuid.Nil {
		return Dependency{}, fmt.Errorf("%w: 前置事项和后置事项 ID 不能为空", ErrInvalidInput)
	}
	if input.FromItemID == input.ToItemID {
		return Dependency{}, fmt.Errorf("%w: 事项不能依赖自身", ErrInvalidInput)
	}

	relation := input.Relation
	if relation == "" {
		relation = RelationFinishToStart
	}
	if !isValidDependencyRelation(relation) {
		return Dependency{}, fmt.Errorf("%w: 无效的依赖关系类型", ErrInvalidInput)
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Dependency{}, fmt.Errorf("begin create dependency tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	qtx := sqlcgen.New(tx)

	// Strictly verify membership on BOTH endpoints before checking graph or inserting.
	if _, err := qtx.GetItemForUser(ctx, sqlcgen.GetItemForUserParams{
		ID:     input.FromItemID,
		UserID: userID,
	}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Dependency{}, ErrNotFound
		}
		return Dependency{}, fmt.Errorf("verify from_item membership: %w", err)
	}
	if _, err := qtx.GetItemForUser(ctx, sqlcgen.GetItemForUserParams{
		ID:     input.ToItemID,
		UserID: userID,
	}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Dependency{}, ErrNotFound
		}
		return Dependency{}, fmt.Errorf("verify to_item membership: %w", err)
	}

	edgeRows, err := qtx.ListAllDependencyEdgesForUser(ctx, userID)
	if err != nil {
		return Dependency{}, fmt.Errorf("load dependency graph: %w", err)
	}
	edges := make([]DependencyEdge, 0, len(edgeRows))
	for _, r := range edgeRows {
		if r.FromItemID == input.FromItemID && r.ToItemID == input.ToItemID {
			return Dependency{}, ErrConflict
		}
		edges = append(edges, DependencyEdge{
			FromItemID: r.FromItemID,
			ToItemID:   r.ToItemID,
			Relation:   r.Relation,
		})
	}
	if DetectCycle(edges, input.FromItemID, input.ToItemID) {
		return Dependency{}, ErrDependencyCycle
	}

	created, err := qtx.CreateItemDependency(ctx, sqlcgen.CreateItemDependencyParams{
		FromItemID: input.FromItemID,
		ToItemID:   input.ToItemID,
		Relation:   relation,
		CreatedBy:  userID,
	})
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return Dependency{}, ErrConflict
		}
		return Dependency{}, fmt.Errorf("insert item dependency: %w", err)
	}

	fullRow, err := qtx.GetItemDependencyForUser(ctx, sqlcgen.GetItemDependencyForUserParams{
		ID:     created.ID,
		UserID: userID,
	})
	if err != nil {
		return Dependency{}, fmt.Errorf("load created dependency: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return Dependency{}, fmt.Errorf("commit create dependency: %w", err)
	}

	return Dependency{
		ID:             fullRow.ID,
		FromItemID:     fullRow.FromItemID,
		ToItemID:       fullRow.ToItemID,
		Relation:       fullRow.Relation,
		CreatedBy:      fullRow.CreatedBy,
		CreatedAt:      fullRow.CreatedAt,
		FromItemTitle:  fullRow.FromItemTitle,
		FromItemType:   fullRow.FromItemType,
		FromItemStatus: fullRow.FromItemStatus,
		ToItemTitle:    fullRow.ToItemTitle,
		ToItemType:     fullRow.ToItemType,
		ToItemStatus:   fullRow.ToItemStatus,
	}, nil
}

// DeleteDependency removes a dependency edge if the user has membership on both endpoints.
func (s *Service) DeleteDependency(ctx context.Context, userID, dependencyID uuid.UUID) error {
	if s.pool == nil {
		return fmt.Errorf("database not configured")
	}
	affected, err := s.queries.DeleteItemDependencyForUser(ctx, sqlcgen.DeleteItemDependencyForUserParams{
		ID:     dependencyID,
		UserID: userID,
	})
	if err != nil {
		return fmt.Errorf("delete item dependency: %w", err)
	}
	if affected == 0 {
		return ErrNotFound
	}
	return nil
}

// Reschedule adjusts an item's schedule and optionally previews or atomically cascades dependent items.
func (s *Service) Reschedule(ctx context.Context, userID, itemID uuid.UUID, input RescheduleInput) (RescheduleResult, error) {
	if s.pool == nil {
		return RescheduleResult{}, fmt.Errorf("database not configured")
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return RescheduleResult{}, fmt.Errorf("begin reschedule tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	qtx := sqlcgen.New(tx)

	existingRow, err := qtx.GetItemForUser(ctx, sqlcgen.GetItemForUserParams{
		ID:     itemID,
		UserID: userID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return RescheduleResult{}, ErrNotFound
		}
		return RescheduleResult{}, fmt.Errorf("load item for reschedule: %w", err)
	}
	current := mapGetRowToItem(existingRow)

	newStart := current.StartAt
	if input.StartAt.Set {
		newStart = input.StartAt.Value
	}
	newDue := current.DueAt
	if input.DueAt.Set {
		newDue = input.DueAt.Value
	}
	if err := validateDateRange(newStart, newDue); err != nil {
		return RescheduleResult{}, err
	}

	newPrecision := current.TimePrecision
	if input.TimePrecision != nil {
		if !isValidTimePrecision(*input.TimePrecision) {
			return RescheduleResult{}, fmt.Errorf("%w: 无效的时间精度", ErrInvalidInput)
		}
		newPrecision = *input.TimePrecision
	} else if newStart != nil || newDue != nil {
		if newPrecision == PrecisionNone || newPrecision == PrecisionFuzzy {
			newPrecision = PrecisionDateOnly
		}
	}

	newStatus := current.Status
	if input.Status != nil {
		if !isValidStatus(*input.Status) {
			return RescheduleResult{}, fmt.Errorf("%w: 无效的事项状态", ErrInvalidInput)
		}
		newStatus = *input.Status
	} else if current.Status == StatusUnscheduled && (newStart != nil || newDue != nil) {
		newStatus = StatusTodo
	}

	// Load visible items and dependency graph for cascade computation.
	edgeRows, err := qtx.ListAllDependencyEdgesForUser(ctx, userID)
	if err != nil {
		return RescheduleResult{}, fmt.Errorf("load edges for cascade: %w", err)
	}
	edges := make([]DependencyEdge, 0, len(edgeRows))
	for _, r := range edgeRows {
		edges = append(edges, DependencyEdge{
			FromItemID: r.FromItemID,
			ToItemID:   r.ToItemID,
			Relation:   r.Relation,
		})
	}

	var cascaded []CascadeItemChange
	if len(edges) > 0 && (input.CascadeDependents || input.DryRun) {
		allRows, err := qtx.ListItemsForUser(ctx, sqlcgen.ListItemsForUserParams{
			UserID:          userID,
			IncludeSubtasks: true,
			Scope:           ScopeAll,
			Types:           []string{},
			Statuses:        []string{},
		})
		if err != nil {
			return RescheduleResult{}, fmt.Errorf("load visible items for cascade: %w", err)
		}
		nodes := make(map[uuid.UUID]ScheduleNode, len(allRows))
		rowMap := make(map[uuid.UUID]sqlcgen.ListItemsForUserRow, len(allRows))
		for _, r := range allRows {
			nodes[r.ID] = ScheduleNode{
				ID:      r.ID,
				Title:   r.Title,
				Type:    r.Type,
				Status:  r.Status,
				StartAt: r.StartAt,
				DueAt:   r.DueAt,
			}
			rowMap[r.ID] = r
		}
		cascaded = ComputeCascadeShift(nodes, edges, itemID, newStart, newDue)

		if input.DryRun {
			previewItem := current
			previewItem.StartAt = cloneTimePtr(newStart)
			previewItem.DueAt = cloneTimePtr(newDue)
			previewItem.TimePrecision = newPrecision
			previewItem.Status = newStatus
			return RescheduleResult{
				Item:     previewItem,
				DryRun:   true,
				Cascaded: cascaded,
			}, nil
		}

		if input.CascadeDependents {
			for _, ch := range cascaded {
				targetRow := rowMap[ch.ItemID]
				if _, err := qtx.UpdateItemScheduleForUser(ctx, sqlcgen.UpdateItemScheduleForUserParams{
					ID:            ch.ItemID,
					UserID:        userID,
					StartAt:       ch.NewStartAt,
					DueAt:         ch.NewDueAt,
					TimePrecision: targetRow.TimePrecision,
					Status:        targetRow.Status,
				}); err != nil {
					return RescheduleResult{}, fmt.Errorf("apply cascaded item schedule: %w", err)
				}
			}
		} else {
			cascaded = []CascadeItemChange{}
		}
	} else {
		cascaded = []CascadeItemChange{}
		if input.DryRun {
			previewItem := current
			previewItem.StartAt = cloneTimePtr(newStart)
			previewItem.DueAt = cloneTimePtr(newDue)
			previewItem.TimePrecision = newPrecision
			previewItem.Status = newStatus
			return RescheduleResult{
				Item:     previewItem,
				DryRun:   true,
				Cascaded: cascaded,
			}, nil
		}
	}

	affected, err := qtx.UpdateItemScheduleForUser(ctx, sqlcgen.UpdateItemScheduleForUserParams{
		ID:            itemID,
		UserID:        userID,
		StartAt:       newStart,
		DueAt:         newDue,
		TimePrecision: newPrecision,
		Status:        newStatus,
	})
	if err != nil {
		return RescheduleResult{}, fmt.Errorf("update item schedule: %w", err)
	}
	if affected == 0 {
		return RescheduleResult{}, ErrNotFound
	}

	updatedRow, err := qtx.GetItemForUser(ctx, sqlcgen.GetItemForUserParams{
		ID:     itemID,
		UserID: userID,
	})
	if err != nil {
		return RescheduleResult{}, fmt.Errorf("reload rescheduled item: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return RescheduleResult{}, fmt.Errorf("commit reschedule tx: %w", err)
	}

	rescheduled := mapGetRowToItem(updatedRow)
	id := rescheduled.ID
	s.emitEvent(ctx, DomainEvent{
		Type:         "item.rescheduled",
		ProjectID:    rescheduled.ProjectID,
		IsShared:     rescheduled.Project.IsShared,
		ItemID:       &id,
		ActorID:      userID,
		Summary:      fmt.Sprintf("调整了「%s」的排期", rescheduled.Title),
		NotifyCollab: true,
	})

	return RescheduleResult{
		Item:     rescheduled,
		DryRun:   false,
		Cascaded: cascaded,
	}, nil
}
