package reminder

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/db/sqlcgen"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Options configures the reminder service and background scheduler.
type Options struct {
	AppSecret  string
	HTTPClient *http.Client
	Clock      func() time.Time
	Logger     *slog.Logger
}

// Service manages multi-channel notification configs, reminders, and the SKIP LOCKED scheduler.
type Service struct {
	pool       *pgxpool.Pool
	queries    *sqlcgen.Queries
	box        *SecretBox
	httpClient *http.Client
	clock      func() time.Time
	logger     *slog.Logger
}

// NewService creates a new reminder Service.
func NewService(pool *pgxpool.Pool, opts Options) *Service {
	var q *sqlcgen.Queries
	if pool != nil {
		q = sqlcgen.New(pool)
	}
	client := opts.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: DefaultHTTPTimeout}
	}
	clock := opts.Clock
	if clock == nil {
		clock = time.Now
	}
	logger := opts.Logger
	if logger == nil {
		logger = slog.Default()
	}
	return &Service{
		pool:       pool,
		queries:    q,
		box:        NewSecretBox(opts.AppSecret),
		httpClient: client,
		clock:      clock,
		logger:     logger,
	}
}

func (s *Service) decryptChannelConfig(encrypted string) (ChannelConfig, error) {
	plain, err := s.box.Decrypt(encrypted)
	if err != nil {
		return ChannelConfig{}, err
	}
	if strings.TrimSpace(plain) == "" {
		return ChannelConfig{}, nil
	}
	var cfg ChannelConfig
	if err := json.Unmarshal([]byte(plain), &cfg); err != nil {
		return ChannelConfig{}, fmt.Errorf("unmarshal channel config: %w", err)
	}
	return cfg, nil
}

func (s *Service) encryptChannelConfig(cfg ChannelConfig) (string, error) {
	raw, err := json.Marshal(cfg)
	if err != nil {
		return "", fmt.Errorf("marshal channel config: %w", err)
	}
	return s.box.Encrypt(string(raw))
}

func (s *Service) toChannelResponse(row sqlcgen.NotificationChannel) ChannelResponse {
	cfg, err := s.decryptChannelConfig(row.ConfigEncrypted)
	if err != nil {
		return ChannelResponse{
			ID:           row.ID,
			Name:         row.Name,
			ChannelType:  row.ChannelType,
			Enabled:      row.Enabled,
			TargetMasked: "（需重新填写凭据）",
			CreatedAt:    row.CreatedAt,
			UpdatedAt:    row.UpdatedAt,
		}
	}
	return ChannelResponse{
		ID:               row.ID,
		Name:             row.Name,
		ChannelType:      row.ChannelType,
		Enabled:          row.Enabled,
		TargetMasked:     MaskChannelTarget(row.ChannelType, cfg),
		HasSecret:        strings.TrimSpace(cfg.Secret) != "" || strings.TrimSpace(cfg.Token) != "" || strings.TrimSpace(cfg.DeviceKey) != "",
		Group:            cfg.Group,
		HasCustomHeaders: len(cfg.Headers) > 0,
		HasBodyTemplate:  strings.TrimSpace(cfg.BodyTemplate) != "",
		CreatedAt:        row.CreatedAt,
		UpdatedAt:        row.UpdatedAt,
	}
}

// ListChannels returns sanitized notification channels configured by userID.
func (s *Service) ListChannels(ctx context.Context, userID uuid.UUID) ([]ChannelResponse, error) {
	if s.pool == nil {
		return nil, fmt.Errorf("database not configured")
	}
	rows, err := s.queries.ListNotificationChannelsByUser(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("list notification channels: %w", err)
	}
	out := make([]ChannelResponse, 0, len(rows))
	for _, r := range rows {
		out = append(out, s.toChannelResponse(r))
	}
	return out, nil
}

// CreateChannel validates, encrypts, and stores a notification channel for userID.
func (s *Service) CreateChannel(ctx context.Context, userID uuid.UUID, input CreateChannelInput) (ChannelResponse, error) {
	if s.pool == nil {
		return ChannelResponse{}, fmt.Errorf("database not configured")
	}
	name := strings.TrimSpace(input.Name)
	if name == "" || len([]rune(name)) > 80 {
		return ChannelResponse{}, fmt.Errorf("%w: 通道名称需为 1~80 个字符", ErrInvalidInput)
	}
	if err := ValidateChannelConfig(input.ChannelType, input.Config); err != nil {
		return ChannelResponse{}, err
	}
	enabled := true
	if input.Enabled != nil {
		enabled = *input.Enabled
	}
	encrypted, err := s.encryptChannelConfig(input.Config)
	if err != nil {
		return ChannelResponse{}, fmt.Errorf("encrypt channel config: %w", err)
	}
	row, err := s.queries.CreateNotificationChannel(ctx, sqlcgen.CreateNotificationChannelParams{
		UserID:          userID,
		Name:            name,
		ChannelType:     input.ChannelType,
		ConfigEncrypted: encrypted,
		Enabled:         enabled,
	})
	if err != nil {
		return ChannelResponse{}, fmt.Errorf("create notification channel: %w", err)
	}
	return s.toChannelResponse(row), nil
}

// UpdateChannel updates an existing notification channel, preserving existing secrets when omitted.
func (s *Service) UpdateChannel(ctx context.Context, userID, channelID uuid.UUID, input UpdateChannelInput) (ChannelResponse, error) {
	if s.pool == nil {
		return ChannelResponse{}, fmt.Errorf("database not configured")
	}
	existing, err := s.queries.GetNotificationChannelForUser(ctx, sqlcgen.GetNotificationChannelForUserParams{
		ID:     channelID,
		UserID: userID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ChannelResponse{}, ErrNotFound
		}
		return ChannelResponse{}, fmt.Errorf("get notification channel: %w", err)
	}

	name := existing.Name
	if input.Name != nil {
		trimmed := strings.TrimSpace(*input.Name)
		if trimmed == "" || len([]rune(trimmed)) > 80 {
			return ChannelResponse{}, fmt.Errorf("%w: 通道名称需为 1~80 个字符", ErrInvalidInput)
		}
		name = trimmed
	}

	enabled := existing.Enabled
	if input.Enabled != nil {
		enabled = *input.Enabled
	}

	encrypted := existing.ConfigEncrypted
	if input.Config != nil {
		prevCfg, _ := s.decryptChannelConfig(existing.ConfigEncrypted)
		merged := mergeChannelConfig(prevCfg, *input.Config)
		if err := ValidateChannelConfig(existing.ChannelType, merged); err != nil {
			return ChannelResponse{}, err
		}
		enc, encErr := s.encryptChannelConfig(merged)
		if encErr != nil {
			return ChannelResponse{}, fmt.Errorf("encrypt merged channel config: %w", encErr)
		}
		encrypted = enc
	}

	updated, err := s.queries.UpdateNotificationChannelForUser(ctx, sqlcgen.UpdateNotificationChannelForUserParams{
		ID:              channelID,
		UserID:          userID,
		Name:            name,
		ConfigEncrypted: encrypted,
		Enabled:         enabled,
	})
	if err != nil {
		return ChannelResponse{}, fmt.Errorf("update notification channel: %w", err)
	}
	return s.toChannelResponse(updated), nil
}

func mergeChannelConfig(prev, patch ChannelConfig) ChannelConfig {
	out := prev
	if strings.TrimSpace(patch.URL) != "" {
		out.URL = strings.TrimSpace(patch.URL)
	}
	if strings.TrimSpace(patch.DeviceKey) != "" {
		out.DeviceKey = strings.TrimSpace(patch.DeviceKey)
	}
	if strings.TrimSpace(patch.Group) != "" {
		out.Group = strings.TrimSpace(patch.Group)
	}
	if strings.TrimSpace(patch.Secret) != "" {
		out.Secret = strings.TrimSpace(patch.Secret)
	}
	if strings.TrimSpace(patch.Token) != "" {
		out.Token = strings.TrimSpace(patch.Token)
	}
	if patch.Headers != nil {
		out.Headers = patch.Headers
	}
	if patch.BodyTemplate != "" {
		out.BodyTemplate = patch.BodyTemplate
	}
	return out
}

// DeleteChannel deletes a notification channel owned by userID.
func (s *Service) DeleteChannel(ctx context.Context, userID, channelID uuid.UUID) error {
	if s.pool == nil {
		return fmt.Errorf("database not configured")
	}
	affected, err := s.queries.DeleteNotificationChannelForUser(ctx, sqlcgen.DeleteNotificationChannelForUserParams{
		ID:     channelID,
		UserID: userID,
	})
	if err != nil {
		return fmt.Errorf("delete notification channel: %w", err)
	}
	if affected == 0 {
		return ErrNotFound
	}
	return nil
}

// TestChannel sends a live test notification to channelID and records a delivery log.
func (s *Service) TestChannel(ctx context.Context, userID, channelID uuid.UUID) (TestChannelResult, error) {
	if s.pool == nil {
		return TestChannelResult{}, fmt.Errorf("database not configured")
	}
	row, err := s.queries.GetNotificationChannelForUser(ctx, sqlcgen.GetNotificationChannelForUserParams{
		ID:     channelID,
		UserID: userID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return TestChannelResult{}, ErrNotFound
		}
		return TestChannelResult{}, fmt.Errorf("get channel for test: %w", err)
	}
	cfg, err := s.decryptChannelConfig(row.ConfigEncrypted)
	if err != nil {
		return TestChannelResult{OK: false, Message: "凭据解密失败，请重新保存配置"}, nil
	}

	payload := NotificationPayload{
		Title:       "time-viewer 通道测试成功",
		Body:        fmt.Sprintf("你好！推送通道「%s」已连通，后续日程与跟进提醒将通过此通道准时送达。", row.Name),
		ProjectName: "系统测试",
		TriggerType: TriggerScheduled,
		Timestamp:   s.clock().UTC(),
	}
	outcome := Dispatch(ctx, s.httpClient, row.ChannelType, cfg, payload)

	logStatus := "sent"
	msg := "测试推送已成功送达"
	if !outcome.OK {
		logStatus = "failed"
		msg = outcome.Error
	}
	chID := row.ID
	_, _ = s.queries.CreateReminderDeliveryLog(ctx, sqlcgen.CreateReminderDeliveryLogParams{
		ReminderID:   nil,
		ChannelID:    &chID,
		UserID:       userID,
		ChannelType:  row.ChannelType,
		ChannelName:  row.Name,
		Status:       logStatus,
		HttpStatus:   int32(outcome.HTTPStatus),
		ErrorMessage: outcome.Error,
	})

	return TestChannelResult{
		OK:         outcome.OK,
		HTTPStatus: outcome.HTTPStatus,
		LatencyMS:  outcome.LatencyMS,
		Message:    msg,
	}, nil
}

// CreateReminder attaches a scheduled reminder to an item visible to userID.
func (s *Service) CreateReminder(ctx context.Context, userID, itemID uuid.UUID, input CreateReminderInput) (Reminder, error) {
	if s.pool == nil {
		return Reminder{}, fmt.Errorf("database not configured")
	}
	if input.RemindAt.IsZero() {
		return Reminder{}, fmt.Errorf("%w: 提醒时间不能为空", ErrInvalidInput)
	}
	triggerType := strings.TrimSpace(input.TriggerType)
	if triggerType == "" {
		triggerType = TriggerScheduled
	}
	if !isValidTriggerType(triggerType) {
		return Reminder{}, fmt.Errorf("%w: 无效的提醒触发类型", ErrInvalidInput)
	}
	message := strings.TrimSpace(input.Message)
	if len([]rune(message)) > 300 {
		return Reminder{}, fmt.Errorf("%w: 提醒备注不能超过 300 字符", ErrInvalidInput)
	}

	itemRow, err := s.queries.GetItemForUser(ctx, sqlcgen.GetItemForUserParams{
		ID:     itemID,
		UserID: userID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Reminder{}, ErrNotFound
		}
		return Reminder{}, fmt.Errorf("verify item for reminder: %w", err)
	}

	created, err := s.queries.CreateReminder(ctx, sqlcgen.CreateReminderParams{
		ItemID:      itemID,
		UserID:      userID,
		RemindAt:    input.RemindAt.UTC(),
		TriggerType: triggerType,
		Message:     message,
		MaxAttempts: DefaultMaxAttempts,
	})
	if err != nil {
		return Reminder{}, fmt.Errorf("create reminder: %w", err)
	}

	return Reminder{
		ID:           created.ID,
		ItemID:       created.ItemID,
		ItemTitle:    itemRow.Title,
		ItemType:     itemRow.Type,
		ItemStatus:   itemRow.Status,
		ProjectID:    itemRow.ProjectID,
		ProjectName:  itemRow.ProjectName,
		ProjectColor: itemRow.ProjectColor,
		RemindAt:     created.RemindAt,
		TriggerType:  created.TriggerType,
		Message:      created.Message,
		Status:       created.Status,
		Attempts:     int32(created.Attempts),
		MaxAttempts:  int32(created.MaxAttempts),
		LastError:    created.LastError,
		SentAt:       created.SentAt,
		CreatedAt:    created.CreatedAt,
	}, nil
}

// ListReminders returns the user's reminder center feed (reminders + recent delivery logs).
func (s *Service) ListReminders(ctx context.Context, userID uuid.UUID, statusFilter *string, limit int) (ReminderCenterResponse, error) {
	if s.pool == nil {
		return ReminderCenterResponse{}, fmt.Errorf("database not configured")
	}
	if limit <= 0 || limit > 100 {
		limit = 30
	}
	if statusFilter != nil {
		switch *statusFilter {
		case StatusPending, StatusSending, StatusSent, StatusFailed, StatusCancelled:
		default:
			return ReminderCenterResponse{}, fmt.Errorf("%w: 无效的提醒状态", ErrInvalidInput)
		}
	}

	rows, err := s.queries.ListRemindersForUser(ctx, sqlcgen.ListRemindersForUserParams{
		UserID: userID,
		Status: statusFilter,
		Limit:  int32(limit),
	})
	if err != nil {
		return ReminderCenterResponse{}, fmt.Errorf("list reminders: %w", err)
	}

	reminders := make([]Reminder, 0, len(rows))
	for _, r := range rows {
		reminders = append(reminders, Reminder{
			ID:           r.ID,
			ItemID:       r.ItemID,
			ItemTitle:    r.ItemTitle,
			ItemType:     r.ItemType,
			ItemStatus:   r.ItemStatus,
			ProjectID:    r.ProjectID,
			ProjectName:  r.ProjectName,
			ProjectColor: r.ProjectColor,
			RemindAt:     r.RemindAt,
			TriggerType:  r.TriggerType,
			Message:      r.Message,
			Status:       r.Status,
			Attempts:     int32(r.Attempts),
			MaxAttempts:  int32(r.MaxAttempts),
			LastError:    r.LastError,
			SentAt:       r.SentAt,
			CreatedAt:    r.CreatedAt,
		})
	}

	logRows, err := s.queries.ListDeliveryLogsByUser(ctx, sqlcgen.ListDeliveryLogsByUserParams{
		UserID: userID,
		Limit:  20,
	})
	if err != nil {
		return ReminderCenterResponse{}, fmt.Errorf("list delivery logs: %w", err)
	}
	logs := make([]DeliveryLog, 0, len(logRows))
	for _, l := range logRows {
		logs = append(logs, DeliveryLog{
			ID:           l.ID,
			ReminderID:   l.ReminderID,
			ChannelID:    l.ChannelID,
			ChannelType:  l.ChannelType,
			ChannelName:  l.ChannelName,
			Status:       l.Status,
			HTTPStatus:   l.HttpStatus,
			ErrorMessage: l.ErrorMessage,
			DeliveredAt:  l.DeliveredAt,
		})
	}

	return ReminderCenterResponse{
		Reminders:    reminders,
		DeliveryLogs: logs,
	}, nil
}

// ListItemReminders lists current user's reminders attached to itemID.
func (s *Service) ListItemReminders(ctx context.Context, userID, itemID uuid.UUID) ([]Reminder, error) {
	if s.pool == nil {
		return nil, fmt.Errorf("database not configured")
	}
	if _, err := s.queries.GetItemForUser(ctx, sqlcgen.GetItemForUserParams{
		ID:     itemID,
		UserID: userID,
	}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("verify item membership: %w", err)
	}

	rows, err := s.queries.ListItemRemindersForUser(ctx, sqlcgen.ListItemRemindersForUserParams{
		ItemID: itemID,
		UserID: userID,
	})
	if err != nil {
		return nil, fmt.Errorf("list item reminders: %w", err)
	}
	out := make([]Reminder, 0, len(rows))
	for _, r := range rows {
		out = append(out, Reminder{
			ID:           r.ID,
			ItemID:       r.ItemID,
			ItemTitle:    r.ItemTitle,
			ItemType:     r.ItemType,
			ItemStatus:   r.ItemStatus,
			ProjectID:    r.ProjectID,
			ProjectName:  r.ProjectName,
			ProjectColor: r.ProjectColor,
			RemindAt:     r.RemindAt,
			TriggerType:  r.TriggerType,
			Message:      r.Message,
			Status:       r.Status,
			Attempts:     int32(r.Attempts),
			MaxAttempts:  int32(r.MaxAttempts),
			LastError:    r.LastError,
			SentAt:       r.SentAt,
			CreatedAt:    r.CreatedAt,
		})
	}
	return out, nil
}

// DeleteReminder deletes a reminder owned by userID.
func (s *Service) DeleteReminder(ctx context.Context, userID, reminderID uuid.UUID) error {
	if s.pool == nil {
		return fmt.Errorf("database not configured")
	}
	affected, err := s.queries.DeleteReminderForUser(ctx, sqlcgen.DeleteReminderForUserParams{
		ID:     reminderID,
		UserID: userID,
	})
	if err != nil {
		return fmt.Errorf("delete reminder: %w", err)
	}
	if affected == 0 {
		return ErrNotFound
	}
	return nil
}

// NotifyCollaborators enqueues immediate collaboration reminders for non-muted members of a shared project.
func (s *Service) NotifyCollaborators(ctx context.Context, actorID, projectID, itemID uuid.UUID, message string) {
	if s.pool == nil {
		return
	}
	recipients, err := s.queries.ListUnmutedProjectCollaborators(ctx, sqlcgen.ListUnmutedProjectCollaboratorsParams{
		ProjectID: projectID,
		UserID:    actorID,
	})
	if err != nil || len(recipients) == 0 {
		return
	}
	now := s.clock().UTC()
	for _, uid := range recipients {
		_, _ = s.queries.CreateReminder(ctx, sqlcgen.CreateReminderParams{
			ItemID:      itemID,
			UserID:      uid,
			RemindAt:    now,
			TriggerType: TriggerCollabChange,
			Message:     message,
			MaxAttempts: DefaultMaxAttempts,
		})
	}
}

// DispatchCustomPayloadToUser pushes an ad-hoc payload (such as AI Daily Brief) to all enabled channels of userID.
func (s *Service) DispatchCustomPayloadToUser(ctx context.Context, userID uuid.UUID, payload NotificationPayload) (int, int, error) {
	if s.pool == nil {
		return 0, 0, fmt.Errorf("database not configured")
	}
	channels, err := s.queries.ListEnabledNotificationChannelsByUser(ctx, userID)
	if err != nil {
		return 0, 0, fmt.Errorf("list enabled channels: %w", err)
	}
	if len(channels) == 0 {
		return 0, 0, nil
	}
	var (
		wg        sync.WaitGroup
		mu        sync.Mutex
		sentCount int
		failCount int
	)
	for _, ch := range channels {
		ch := ch
		wg.Add(1)
		go func() {
			defer wg.Done()
			cfg, decErr := s.decryptChannelConfig(ch.ConfigEncrypted)
			var outcome DeliveryOutcome
			if decErr != nil {
				outcome = DeliveryOutcome{OK: false, Error: "凭据解密失败"}
			} else {
				outcome = Dispatch(ctx, s.httpClient, ch.ChannelType, cfg, payload)
			}
			chID := ch.ID
			logStatus := "sent"
			if !outcome.OK {
				logStatus = "failed"
			}
			_, _ = s.queries.CreateReminderDeliveryLog(ctx, sqlcgen.CreateReminderDeliveryLogParams{
				ReminderID:   nil,
				ChannelID:    &chID,
				UserID:       userID,
				ChannelType:  ch.ChannelType,
				ChannelName:  ch.Name,
				Status:       logStatus,
				HttpStatus:   int32(outcome.HTTPStatus),
				ErrorMessage: outcome.Error,
			})
			mu.Lock()
			if outcome.OK {
				sentCount++
			} else {
				failCount++
			}
			mu.Unlock()
		}()
	}
	wg.Wait()
	return sentCount, failCount, nil
}

// ClaimAndProcessBatch atomically claims due reminders with FOR UPDATE SKIP LOCKED and dispatches them.
func (s *Service) ClaimAndProcessBatch(ctx context.Context, batchSize int) (int, error) {
	if s.pool == nil {
		return 0, nil
	}
	if batchSize <= 0 {
		batchSize = DefaultScanBatch
	}
	now := s.clock().UTC()

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return 0, fmt.Errorf("begin claim reminders tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	claimed, err := sqlcgen.New(tx).ClaimDueReminders(ctx, sqlcgen.ClaimDueRemindersParams{
		RemindAt: now,
		Limit:    int32(batchSize),
	})
	if err != nil {
		return 0, fmt.Errorf("claim due reminders: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, fmt.Errorf("commit claim reminders tx: %w", err)
	}
	if len(claimed) == 0 {
		return 0, nil
	}

	var wg sync.WaitGroup
	for _, r := range claimed {
		r := r
		wg.Add(1)
		go func() {
			defer wg.Done()
			s.deliverClaimedReminder(ctx, r)
		}()
	}
	wg.Wait()
	return len(claimed), nil
}

func (s *Service) deliverClaimedReminder(ctx context.Context, r sqlcgen.ClaimDueRemindersRow) {
	channels, err := s.queries.ListEnabledNotificationChannelsByUser(ctx, r.UserID)
	if err != nil {
		s.recordAttemptFailure(ctx, r, fmt.Sprintf("查询推送通道失败: %v", err))
		return
	}

	// If user has no external push channels enabled, mark as sent for in-app notification center.
	if len(channels) == 0 {
		_ = s.queries.MarkReminderSent(ctx, sqlcgen.MarkReminderSentParams{
			ID:        r.ID,
			LastError: "",
		})
		return
	}

	payload := buildReminderPayload(r, s.clock().UTC())
	var (
		wg        sync.WaitGroup
		mu        sync.Mutex
		anyOK     bool
		lastError string
	)

	for _, ch := range channels {
		ch := ch
		wg.Add(1)
		go func() {
			defer wg.Done()
			cfg, decErr := s.decryptChannelConfig(ch.ConfigEncrypted)
			var outcome DeliveryOutcome
			if decErr != nil {
				outcome = DeliveryOutcome{OK: false, Error: "凭据解密失败"}
			} else {
				outcome = Dispatch(ctx, s.httpClient, ch.ChannelType, cfg, payload)
			}

			remID := r.ID
			chID := ch.ID
			logStatus := "sent"
			if !outcome.OK {
				logStatus = "failed"
			}
			_, _ = s.queries.CreateReminderDeliveryLog(ctx, sqlcgen.CreateReminderDeliveryLogParams{
				ReminderID:   &remID,
				ChannelID:    &chID,
				UserID:       r.UserID,
				ChannelType:  ch.ChannelType,
				ChannelName:  ch.Name,
				Status:       logStatus,
				HttpStatus:   int32(outcome.HTTPStatus),
				ErrorMessage: outcome.Error,
			})

			mu.Lock()
			if outcome.OK {
				anyOK = true
			} else if outcome.Error != "" {
				lastError = fmt.Sprintf("[%s] %s", ch.Name, outcome.Error)
			}
			mu.Unlock()
		}()
	}
	wg.Wait()

	if anyOK {
		_ = s.queries.MarkReminderSent(ctx, sqlcgen.MarkReminderSentParams{
			ID:        r.ID,
			LastError: lastError,
		})
		return
	}
	s.recordAttemptFailure(ctx, r, lastError)
}

func (s *Service) recordAttemptFailure(ctx context.Context, r sqlcgen.ClaimDueRemindersRow, errMsg string) {
	if r.Attempts < r.MaxAttempts {
		nextAt := s.clock().UTC().Add(ComputeBackoff(int(r.Attempts)))
		_ = s.queries.MarkReminderRetry(ctx, sqlcgen.MarkReminderRetryParams{
			ID:            r.ID,
			NextAttemptAt: nextAt,
			LastError:     errMsg,
		})
		return
	}
	_ = s.queries.MarkReminderFailed(ctx, sqlcgen.MarkReminderFailedParams{
		ID:        r.ID,
		LastError: errMsg,
	})
}

func buildReminderPayload(r sqlcgen.ClaimDueRemindersRow, now time.Time) NotificationPayload {
	var title string
	switch r.TriggerType {
	case TriggerFollowupNudge:
		if r.ItemWaitingFor != "" {
			title = fmt.Sprintf("等待跟进催办：记得问一下 %s", r.ItemWaitingFor)
		} else {
			title = fmt.Sprintf("等待跟进催办：%s", r.ItemTitle)
		}
	case TriggerCollabChange:
		title = fmt.Sprintf("共同项目动态 · %s", r.ProjectName)
	case TriggerRecurring:
		title = fmt.Sprintf("周期事项提醒：%s", r.ItemTitle)
	default:
		title = fmt.Sprintf("日程提醒：%s", r.ItemTitle)
	}

	bodyParts := []string{fmt.Sprintf("事项：%s", r.ItemTitle), fmt.Sprintf("空间：%s", r.ProjectName)}
	if strings.TrimSpace(r.Message) != "" {
		bodyParts = append(bodyParts, fmt.Sprintf("备注：%s", strings.TrimSpace(r.Message)))
	}
	return NotificationPayload{
		Title:       title,
		Body:        strings.Join(bodyParts, "\n"),
		ItemID:      r.ItemID.String(),
		ItemType:    r.ItemType,
		ProjectName: r.ProjectName,
		TriggerType: r.TriggerType,
		Timestamp:   now,
	}
}

// StartScheduler runs the periodic reminder scanner until ctx is cancelled.
func (s *Service) StartScheduler(ctx context.Context, interval time.Duration) {
	if s.pool == nil {
		return
	}
	if interval <= 0 {
		interval = 30 * time.Second
	}
	s.logger.Info("reminder scheduler started", "interval", interval.String())
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			s.logger.Info("reminder scheduler stopped")
			return
		case <-ticker.C:
			scanCtx, cancel := context.WithTimeout(ctx, 25*time.Second)
			count, err := s.ClaimAndProcessBatch(scanCtx, DefaultScanBatch)
			cancel()
			if err != nil && !errors.Is(err, context.Canceled) {
				s.logger.Warn("reminder scheduler scan error", "error", err)
			} else if count > 0 {
				s.logger.Info("reminder scheduler processed batch", "count", count)
			}
		}
	}
}
