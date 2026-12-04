package reminder

import (
	"errors"
	"time"

	"github.com/google/uuid"
)

const (
	ChannelBark       = "bark"
	ChannelWeCom      = "wecom"
	ChannelFeishu     = "feishu"
	ChannelDingTalk   = "dingtalk"
	ChannelServerChan = "serverchan"
	ChannelPushPlus   = "pushplus"
	ChannelWebhook    = "webhook"

	TriggerScheduled     = "scheduled"
	TriggerFollowupNudge = "followup_nudge"
	TriggerRecurring     = "recurring"
	TriggerCollabChange  = "collab_change"

	StatusPending   = "pending"
	StatusSending   = "sending"
	StatusSent      = "sent"
	StatusFailed    = "failed"
	StatusCancelled = "cancelled"

	DefaultMaxAttempts = 3
	DefaultScanBatch   = 50
	DefaultHTTPTimeout = 10 * time.Second
)

var (
	ErrInvalidInput = errors.New("invalid input")
	ErrNotFound     = errors.New("reminder or channel not found")
)

// ChannelConfig stores decrypted channel configuration persisted as AES-GCM JSON.
type ChannelConfig struct {
	URL          string            `json:"url,omitempty"`
	DeviceKey    string            `json:"device_key,omitempty"`
	Group        string            `json:"group,omitempty"`
	Secret       string            `json:"secret,omitempty"`
	Token        string            `json:"token,omitempty"`
	Headers      map[string]string `json:"headers,omitempty"`
	BodyTemplate string            `json:"body_template,omitempty"`
}

// ChannelResponse matches OpenAPI NotificationChannel (strictly sanitized).
type ChannelResponse struct {
	ID               uuid.UUID `json:"id"`
	Name             string    `json:"name"`
	ChannelType      string    `json:"channel_type"`
	Enabled          bool      `json:"enabled"`
	TargetMasked     string    `json:"target_masked"`
	HasSecret        bool      `json:"has_secret"`
	Group            string    `json:"group"`
	HasCustomHeaders bool      `json:"has_custom_headers"`
	HasBodyTemplate  bool      `json:"has_body_template"`
	CreatedAt        time.Time `json:"created_at"`
	UpdatedAt        time.Time `json:"updated_at"`
}

// CreateChannelInput matches OpenAPI CreateNotificationChannelRequest.
type CreateChannelInput struct {
	Name        string        `json:"name"`
	ChannelType string        `json:"channel_type"`
	Enabled     *bool         `json:"enabled"`
	Config      ChannelConfig `json:"config"`
}

// UpdateChannelInput matches OpenAPI UpdateNotificationChannelRequest.
type UpdateChannelInput struct {
	Name    *string        `json:"name"`
	Enabled *bool          `json:"enabled"`
	Config  *ChannelConfig `json:"config"`
}

// TestChannelResult matches OpenAPI TestNotificationChannelResponse.
type TestChannelResult struct {
	OK         bool   `json:"ok"`
	HTTPStatus int    `json:"http_status"`
	LatencyMS  int64  `json:"latency_ms"`
	Message    string `json:"message"`
}

// Reminder matches OpenAPI Reminder.
type Reminder struct {
	ID           uuid.UUID  `json:"id"`
	ItemID       uuid.UUID  `json:"item_id"`
	ItemTitle    string     `json:"item_title"`
	ItemType     string     `json:"item_type"`
	ItemStatus   string     `json:"item_status"`
	ProjectID    uuid.UUID  `json:"project_id"`
	ProjectName  string     `json:"project_name"`
	ProjectColor string     `json:"project_color"`
	RemindAt     time.Time  `json:"remind_at"`
	TriggerType  string     `json:"trigger_type"`
	Message      string     `json:"message"`
	Status       string     `json:"status"`
	Attempts     int32      `json:"attempts"`
	MaxAttempts  int32      `json:"max_attempts"`
	LastError    string     `json:"last_error"`
	SentAt       *time.Time `json:"sent_at"`
	CreatedAt    time.Time  `json:"created_at"`
}

// DeliveryLog matches OpenAPI ReminderDeliveryLog.
type DeliveryLog struct {
	ID           uuid.UUID  `json:"id"`
	ReminderID   *uuid.UUID `json:"reminder_id"`
	ChannelID    *uuid.UUID `json:"channel_id"`
	ChannelType  string     `json:"channel_type"`
	ChannelName  string     `json:"channel_name"`
	Status       string     `json:"status"`
	HTTPStatus   int32      `json:"http_status"`
	ErrorMessage string     `json:"error_message"`
	DeliveredAt  time.Time  `json:"delivered_at"`
}

// CreateReminderInput matches OpenAPI CreateReminderRequest.
type CreateReminderInput struct {
	RemindAt    time.Time `json:"remind_at"`
	TriggerType string    `json:"trigger_type"`
	Message     string    `json:"message"`
}

// ReminderCenterResponse matches OpenAPI ReminderCenterResponse.
type ReminderCenterResponse struct {
	Reminders    []Reminder    `json:"reminders"`
	DeliveryLogs []DeliveryLog `json:"delivery_logs"`
}

// NotificationPayload represents a normalized reminder message dispatched across notifiers.
type NotificationPayload struct {
	Title       string
	Body        string
	ItemID      string
	ItemType    string
	ProjectName string
	TriggerType string
	ClickURL    string
	Timestamp   time.Time
}

// DeliveryOutcome captures the HTTP result of dispatching a notification to one channel.
type DeliveryOutcome struct {
	OK         bool
	HTTPStatus int
	LatencyMS  int64
	Error      string
}
