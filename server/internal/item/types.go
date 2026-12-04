package item

import (
	"bytes"
	"encoding/json"
	"errors"
	"time"

	"github.com/google/uuid"
)

const (
	TypeTask      = "task"
	TypeEvent     = "event"
	TypeFollowup  = "followup"
	TypeMemo      = "memo"
	TypeRecurring = "recurring"
	TypeMilestone = "milestone"

	StatusUnscheduled = "unscheduled"
	StatusTodo        = "todo"
	StatusInProgress  = "in_progress"
	StatusWaiting     = "waiting"
	StatusDone        = "done"
	StatusCancelled   = "cancelled"

	PrecisionExact    = "exact"
	PrecisionDateOnly = "date_only"
	PrecisionFuzzy    = "fuzzy"
	PrecisionNone     = "none"

	ScopeAll      = "all"
	ScopePersonal = "personal"
	ScopeShared   = "shared"

	BatchActionUpdate = "update"
	BatchActionDelete = "delete"

	DefaultPriority int16 = 2
	MaxBatchItems         = 100
)

var (
	ErrInvalidInput = errors.New("invalid input")
	ErrNotFound     = errors.New("item or resource not found")
	ErrForbidden    = errors.New("forbidden")
)

// Nullable distinguishes an omitted JSON field from an explicit null or value.
type Nullable[T any] struct {
	Set   bool
	Value *T
}

// UnmarshalJSON tracks field presence and nullable values.
func (n *Nullable[T]) UnmarshalJSON(data []byte) error {
	n.Set = true
	if bytes.Equal(bytes.TrimSpace(data), []byte("null")) {
		n.Value = nil
		return nil
	}
	var v T
	if err := json.Unmarshal(data, &v); err != nil {
		return err
	}
	n.Value = &v
	return nil
}

// ProjectSummary represents compact project context embedded in Item responses.
type ProjectSummary struct {
	ID       uuid.UUID `json:"id"`
	Name     string    `json:"name"`
	Color    string    `json:"color"`
	IsShared bool      `json:"is_shared"`
}

// UserSummary represents compact user context for creators, assignees, and comment authors.
type UserSummary struct {
	UserID      uuid.UUID `json:"user_id"`
	Username    string    `json:"username"`
	DisplayName string    `json:"display_name"`
	AvatarColor string    `json:"avatar_color"`
}

// Item matches docs/openapi.yaml#/components/schemas/Item.
type Item struct {
	ID             uuid.UUID      `json:"id"`
	ProjectID      uuid.UUID      `json:"project_id"`
	ParentID       *uuid.UUID     `json:"parent_id"`
	CaptureID      *uuid.UUID     `json:"capture_id"`
	CreatorID      uuid.UUID      `json:"creator_id"`
	AssigneeID     *uuid.UUID     `json:"assignee_id"`
	Type           string         `json:"type"`
	Status         string         `json:"status"`
	Priority       int16          `json:"priority"`
	Title          string         `json:"title"`
	Description    string         `json:"description"`
	TimePrecision  string         `json:"time_precision"`
	FuzzyTimeLabel string         `json:"fuzzy_time_label"`
	StartAt        *time.Time     `json:"start_at"`
	DueAt          *time.Time     `json:"due_at"`
	CompletedAt    *time.Time     `json:"completed_at"`
	Progress       int16          `json:"progress"`
	IsStarred      bool           `json:"is_starred"`
	WaitingFor     string         `json:"waiting_for"`
	Rrule          string         `json:"rrule"`
	Tags           []string       `json:"tags"`
	AIMeta         map[string]any `json:"ai_meta"`
	SortOrder      float64        `json:"sort_order"`
	Project        ProjectSummary `json:"project"`
	Creator        UserSummary    `json:"creator"`
	Assignee       *UserSummary   `json:"assignee"`
	SubtaskTotal   int32          `json:"subtask_total"`
	SubtaskDone    int32          `json:"subtask_done"`
	CreatedAt      time.Time      `json:"created_at"`
	UpdatedAt      time.Time      `json:"updated_at"`
}

// Comment matches docs/openapi.yaml#/components/schemas/ItemComment.
type Comment struct {
	ID        uuid.UUID   `json:"id"`
	ItemID    uuid.UUID   `json:"item_id"`
	Author    UserSummary `json:"author"`
	Content   string      `json:"content"`
	CreatedAt time.Time   `json:"created_at"`
	UpdatedAt time.Time   `json:"updated_at"`
}

// SourceCapture matches docs/openapi.yaml#/components/schemas/SourceCapture.
// Only populated for the original capture owner to prevent cross-user privacy leakage.
type SourceCapture struct {
	ID             uuid.UUID `json:"id"`
	InputType      string    `json:"input_type"`
	RawText        string    `json:"raw_text"`
	TranscriptText string    `json:"transcript_text"`
	HasAudio       bool      `json:"has_audio"`
	HasImage       bool      `json:"has_image"`
	CreatedAt      time.Time `json:"created_at"`
}

// ItemPersonLink matches docs/openapi.yaml#/components/schemas/ItemPersonLink.
type ItemPersonLink struct {
	PersonID    uuid.UUID `json:"person_id"`
	Name        string    `json:"name"`
	Relation    string    `json:"relation"`
	AvatarColor string    `json:"avatar_color"`
	Role        string    `json:"role"`
}

// Detail matches docs/openapi.yaml#/components/schemas/ItemDetail.
type Detail struct {
	Item
	Subtasks        []Item           `json:"subtasks"`
	Comments        []Comment        `json:"comments"`
	DependenciesIn  []Dependency     `json:"dependencies_in"`
	DependenciesOut []Dependency     `json:"dependencies_out"`
	People          []ItemPersonLink `json:"people"`
	SourceCapture   *SourceCapture   `json:"source_capture"`
}

// ListFilter represents validated query parameters for GET /api/v1/items.
type ListFilter struct {
	Scope           string
	ProjectID       *uuid.UUID
	Types           []string
	Statuses        []string
	Priority        *int16
	AssigneeID      *uuid.UUID
	UnassignedOnly  bool
	TimePrecision   *string
	IsStarred       *bool
	Tag             *string
	Query           *string
	IncludeSubtasks bool
	SortBy          string
	SortOrder       string
}

// CreateInput matches docs/openapi.yaml#/components/schemas/CreateItemRequest.
type CreateInput struct {
	ProjectID      *uuid.UUID     `json:"project_id"`
	ParentID       *uuid.UUID     `json:"parent_id"`
	CaptureID      *uuid.UUID     `json:"-"`
	AssigneeID     *uuid.UUID     `json:"assignee_id"`
	Type           string         `json:"type"`
	Status         string         `json:"status"`
	Priority       *int16         `json:"priority"`
	Title          string         `json:"title"`
	Description    string         `json:"description"`
	TimePrecision  string         `json:"time_precision"`
	FuzzyTimeLabel string         `json:"fuzzy_time_label"`
	StartAt        *time.Time     `json:"start_at"`
	DueAt          *time.Time     `json:"due_at"`
	Progress       *int16         `json:"progress"`
	IsStarred      bool           `json:"is_starred"`
	WaitingFor     string         `json:"waiting_for"`
	Rrule          string         `json:"rrule"`
	Tags           []string       `json:"tags"`
	AIMeta         map[string]any `json:"ai_meta"`
	SortOrder      float64        `json:"sort_order"`
}

// UpdateInput matches docs/openapi.yaml#/components/schemas/UpdateItemRequest.
type UpdateInput struct {
	ProjectID      *uuid.UUID          `json:"project_id"`
	AssigneeID     Nullable[uuid.UUID] `json:"assignee_id"`
	Type           *string             `json:"type"`
	Status         *string             `json:"status"`
	Priority       *int16              `json:"priority"`
	Title          *string             `json:"title"`
	Description    *string             `json:"description"`
	TimePrecision  *string             `json:"time_precision"`
	FuzzyTimeLabel *string             `json:"fuzzy_time_label"`
	StartAt        Nullable[time.Time] `json:"start_at"`
	DueAt          Nullable[time.Time] `json:"due_at"`
	Progress       *int16              `json:"progress"`
	IsStarred      *bool               `json:"is_starred"`
	WaitingFor     *string             `json:"waiting_for"`
	Rrule          *string             `json:"rrule"`
	Tags           *[]string           `json:"tags"`
	AIMeta         *map[string]any     `json:"ai_meta"`
	SortOrder      *float64            `json:"sort_order"`
}

// BatchPatch matches docs/openapi.yaml#/components/schemas/BatchItemsPatch.
type BatchPatch struct {
	ProjectID      *uuid.UUID          `json:"project_id"`
	AssigneeID     Nullable[uuid.UUID] `json:"assignee_id"`
	Status         *string             `json:"status"`
	Priority       *int16              `json:"priority"`
	TimePrecision  *string             `json:"time_precision"`
	FuzzyTimeLabel *string             `json:"fuzzy_time_label"`
	StartAt        Nullable[time.Time] `json:"start_at"`
	DueAt          Nullable[time.Time] `json:"due_at"`
	IsStarred      *bool               `json:"is_starred"`
}

// BatchInput matches docs/openapi.yaml#/components/schemas/BatchItemsRequest.
type BatchInput struct {
	ItemIDs []uuid.UUID `json:"item_ids"`
	Action  string      `json:"action"`
	Patch   *BatchPatch `json:"patch"`
}

// BatchResult matches docs/openapi.yaml#/components/schemas/BatchItemsResponse.
type BatchResult struct {
	AffectedCount int    `json:"affected_count"`
	Items         []Item `json:"items"`
}
