package ai

import (
	"errors"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/item"
	"github.com/google/uuid"
)

const (
	CapabilityLLM = "llm"
	CapabilitySTT = "stt"
	CapabilityVLM = "vlm"

	ProviderTypeOpenAICompatible = "openai_compatible"
	ProviderTypeOpenAIWhisper    = "openai_whisper"

	SourceUser          = "user"
	SourceServerDefault = "server_default"
	SourceNone          = "none"

	InputTypeText  = "text"
	InputTypeVoice = "voice"
	InputTypeImage = "image"

	CaptureStatusPreview   = "preview"
	CaptureStatusConfirmed = "confirmed"
	CaptureStatusDiscarded = "discarded"
	CaptureStatusFailed    = "failed"

	VisibilityPrivate       = "private"
	VisibilitySharedProject = "shared_project"

	IntentCreate = "create"
	IntentUpdate = "update"
	IntentQuery  = "query"

	MaxCaptureTextLen   = 20000
	MaxVoiceUploadBytes = 20 << 20 // 20 MiB
	MaxImageUploadBytes = 15 << 20 // 15 MiB
	MaxNLQueryLen       = 500
	MaxPreviewItems     = 20
	MaxSubtasksPerItem  = 20
	MaxTagsPerItem      = 20
	DefaultCaptureLimit = 20
	MaxCaptureListLimit = 50
	DefaultHTTPTimeout  = 60 * time.Second
	DefaultTestTimeout  = 20 * time.Second
)

var (
	ErrInvalidInput    = errors.New("invalid input")
	ErrNotFound        = errors.New("capture or resource not found")
	ErrConflict        = errors.New("capture already confirmed")
	ErrNotConfigured   = errors.New("ai provider not configured")
	ErrParseFailed     = errors.New("failed to parse structured ai output")
	ErrProviderFailure = errors.New("upstream ai provider request failed")
)

// ProviderConfigResponse matches OpenAPI AIProviderConfig.
type ProviderConfigResponse struct {
	Capability   string     `json:"capability"`
	Source       string     `json:"source"`
	Configured   bool       `json:"configured"`
	Enabled      bool       `json:"enabled"`
	ProviderType string     `json:"provider_type"`
	BaseURL      string     `json:"base_url"`
	Model        string     `json:"model"`
	HasAPIKey    bool       `json:"has_api_key"`
	APIKeyMasked string     `json:"api_key_masked"`
	Language     string     `json:"language"`
	UpdatedAt    *time.Time `json:"updated_at"`
}

// ProviderListResponse matches OpenAPI AIProviderListResponse.
type ProviderListResponse struct {
	LLM ProviderConfigResponse `json:"llm"`
	STT ProviderConfigResponse `json:"stt"`
	VLM ProviderConfigResponse `json:"vlm"`
}

// UpsertProviderInput matches OpenAPI UpsertAIProviderRequest.
type UpsertProviderInput struct {
	ProviderType string `json:"provider_type"`
	BaseURL      string `json:"base_url"`
	Model        string `json:"model"`
	APIKey       string `json:"api_key"`
	ClearAPIKey  bool   `json:"clear_api_key"`
	Language     string `json:"language"`
	Enabled      *bool  `json:"enabled"`
}

// TestProviderInput matches OpenAPI TestAIProviderRequest.
type TestProviderInput struct {
	ProviderType string `json:"provider_type"`
	BaseURL      string `json:"base_url"`
	Model        string `json:"model"`
	APIKey       string `json:"api_key"`
	Language     string `json:"language"`
}

// TestProviderResult matches OpenAPI TestAIProviderResponse.
type TestProviderResult struct {
	OK         bool   `json:"ok"`
	Capability string `json:"capability"`
	LatencyMS  int64  `json:"latency_ms"`
	Message    string `json:"message"`
	Model      string `json:"model,omitempty"`
}

// PreviewItem matches OpenAPI PreviewItem.
type PreviewItem struct {
	TempID            string         `json:"temp_id"`
	Type              string         `json:"type"`
	Status            string         `json:"status"`
	Title             string         `json:"title"`
	Description       string         `json:"description"`
	Priority          int16          `json:"priority"`
	ProjectID         uuid.UUID      `json:"project_id"`
	AssigneeID        *uuid.UUID     `json:"assignee_id"`
	AssigneeHint      string         `json:"assignee_hint,omitempty"`
	VisibilityHint    string         `json:"visibility_hint"`
	ProjectDowngraded bool           `json:"project_downgraded"`
	TimePrecision     string         `json:"time_precision"`
	FuzzyTimeLabel    string         `json:"fuzzy_time_label"`
	StartAt           *time.Time     `json:"start_at"`
	DueAt             *time.Time     `json:"due_at"`
	WaitingFor        string         `json:"waiting_for"`
	Subtasks          []string       `json:"subtasks"`
	Tags              []string       `json:"tags"`
	AIMeta            map[string]any `json:"ai_meta"`
}

// CapturePreview matches OpenAPI CapturePreview.
type CapturePreview struct {
	Intent  string        `json:"intent"`
	Summary string        `json:"summary"`
	Items   []PreviewItem `json:"items"`
}

// Capture matches OpenAPI Capture.
type Capture struct {
	ID             uuid.UUID             `json:"id"`
	InputType      string                `json:"input_type"`
	Intent         string                `json:"intent"`
	RawText        string                `json:"raw_text"`
	TranscriptText string                `json:"transcript_text"`
	HasAudio       bool                  `json:"has_audio"`
	HasImage       bool                  `json:"has_image"`
	Status         string                `json:"status"`
	ErrorMessage   string                `json:"error_message"`
	ModelUsed      string                `json:"model_used"`
	Preview        *CapturePreview       `json:"preview"`
	UpdatePreview  *UpdateCapturePreview `json:"update_preview"`
	CreatedAt      time.Time             `json:"created_at"`
	ConfirmedAt    *time.Time            `json:"confirmed_at"`
	UpdatedAt      time.Time             `json:"updated_at"`
}

// FieldDiff represents a human-readable before/after field change in an NL update preview.
type FieldDiff struct {
	Field  string `json:"field"`
	Label  string `json:"label"`
	Before string `json:"before"`
	After  string `json:"after"`
}

// UpdatePatchChanges holds validated partial fields proposed by AI for an existing item.
type UpdatePatchChanges struct {
	Title          *string    `json:"title,omitempty"`
	Description    *string    `json:"description,omitempty"`
	Status         *string    `json:"status,omitempty"`
	Priority       *int16     `json:"priority,omitempty"`
	TimePrecision  *string    `json:"time_precision,omitempty"`
	FuzzyTimeLabel *string    `json:"fuzzy_time_label,omitempty"`
	StartAt        *time.Time `json:"start_at,omitempty"`
	DueAt          *time.Time `json:"due_at,omitempty"`
	WaitingFor     *string    `json:"waiting_for,omitempty"`
}

// UpdatePatchItem matches OpenAPI UpdatePatchItem.
type UpdatePatchItem struct {
	ItemID      uuid.UUID          `json:"item_id"`
	ItemTitle   string             `json:"item_title"`
	ProjectName string             `json:"project_name"`
	Reason      string             `json:"reason"`
	Changes     UpdatePatchChanges `json:"changes"`
	Diffs       []FieldDiff        `json:"diffs"`
}

// UpdateCapturePreview matches OpenAPI UpdateCapturePreview.
type UpdateCapturePreview struct {
	Summary string            `json:"summary"`
	Patches []UpdatePatchItem `json:"patches"`
}

// ConfirmUpdatePatchInput represents a single confirmed patch in ConfirmUpdateCaptureInput.
type ConfirmUpdatePatchInput struct {
	ItemID  uuid.UUID        `json:"item_id"`
	Changes item.UpdateInput `json:"changes"`
}

// ConfirmUpdateCaptureInput matches OpenAPI ConfirmUpdateCaptureRequest.
type ConfirmUpdateCaptureInput struct {
	Patches []ConfirmUpdatePatchInput `json:"patches"`
}

// NLQueryInput matches OpenAPI NLQueryRequest.
type NLQueryInput struct {
	Question string `json:"question"`
	Timezone string `json:"timezone"`
}

// NLQueryFilter represents safe structured read-only criteria extracted from a user's question.
type NLQueryFilter struct {
	Scope       string   `json:"scope"`
	ProjectName string   `json:"project_name"`
	PersonName  string   `json:"person_name"`
	Types       []string `json:"types"`
	Statuses    []string `json:"statuses"`
	DateFrom    string   `json:"date_from"`
	DateTo      string   `json:"date_to"`
	Keyword     string   `json:"keyword"`
	OnlyWaiting bool     `json:"only_waiting"`
	OnlyOverdue bool     `json:"only_overdue"`
}

// NLQueryResponse matches OpenAPI NLQueryResponse.
type NLQueryResponse struct {
	Answer        string      `json:"answer"`
	FilterSummary string      `json:"filter_summary"`
	Items         []item.Item `json:"items"`
}

// CreateTextCaptureInput matches OpenAPI CreateTextCaptureRequest.
type CreateTextCaptureInput struct {
	Text     string `json:"text"`
	Timezone string `json:"timezone"`
}

// ConfirmCaptureItemInput matches OpenAPI ConfirmCaptureItemInput.
type ConfirmCaptureItemInput struct {
	ProjectID      uuid.UUID      `json:"project_id"`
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
	WaitingFor     string         `json:"waiting_for"`
	Tags           []string       `json:"tags"`
	Subtasks       []string       `json:"subtasks"`
	AIMeta         map[string]any `json:"ai_meta"`
}

// ConfirmCaptureInput matches OpenAPI ConfirmCaptureRequest.
type ConfirmCaptureInput struct {
	Items []ConfirmCaptureItemInput `json:"items"`
}

// ContextMember describes a member inside a user-visible project for minimal AI context injection.
type ContextMember struct {
	UserID      uuid.UUID `json:"user_id"`
	Username    string    `json:"username"`
	DisplayName string    `json:"display_name"`
}

// ContextProject describes a single user-visible project for minimal AI context injection.
type ContextProject struct {
	ID        uuid.UUID       `json:"id"`
	Name      string          `json:"name"`
	IsShared  bool            `json:"is_shared"`
	IsDefault bool            `json:"is_default"`
	Members   []ContextMember `json:"members"`
}

// ContextPerson describes a known contact and aliases for the current user only.
type ContextPerson struct {
	Name     string   `json:"name"`
	Aliases  []string `json:"aliases,omitempty"`
	Relation string   `json:"relation,omitempty"`
}

// DecompositionContext holds the minimal privacy-safe context injected into the LLM prompt.
type DecompositionContext struct {
	Now              time.Time
	Timezone         string
	CurrentUserID    uuid.UUID
	CurrentUserName  string
	DefaultProjectID uuid.UUID
	Projects         []ContextProject
	People           []ContextPerson
}

// ResolvedProviderConfig holds decrypted runtime credentials ready to build a Provider client.
type ResolvedProviderConfig struct {
	Capability   string
	Source       string
	ProviderType string
	BaseURL      string
	Model        string
	APIKey       string
	Language     string
}
