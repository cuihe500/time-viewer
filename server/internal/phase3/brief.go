package phase3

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
	"github.com/cuihe500/time-viewer/server/internal/reminder"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

var hhmmPattern = regexp.MustCompile(`^([01]\d|2[0-3]):[0-5]\d$`)

// DailyBriefSettings matches OpenAPI DailyBriefSettings.
type DailyBriefSettings struct {
	MorningEnabled      bool   `json:"morning_enabled"`
	MorningTime         string `json:"morning_time"`
	EveningEnabled      bool   `json:"evening_enabled"`
	EveningTime         string `json:"evening_time"`
	Timezone            string `json:"timezone"`
	UseAISummary        bool   `json:"use_ai_summary"`
	LastMorningSentDate string `json:"last_morning_sent_date"`
	LastEveningSentDate string `json:"last_evening_sent_date"`
}

// UpdateDailyBriefSettingsInput matches OpenAPI UpdateDailyBriefSettingsRequest.
type UpdateDailyBriefSettingsInput struct {
	MorningEnabled bool   `json:"morning_enabled"`
	MorningTime    string `json:"morning_time"`
	EveningEnabled bool   `json:"evening_enabled"`
	EveningTime    string `json:"evening_time"`
	Timezone       string `json:"timezone"`
	UseAISummary   bool   `json:"use_ai_summary"`
}

// DailyBriefStats matches OpenAPI DailyBriefPreviewResponse.stats.
type DailyBriefStats struct {
	TodayFocus      int `json:"today_focus"`
	Overdue         int `json:"overdue"`
	WaitingFollowup int `json:"waiting_followup"`
	CompletedToday  int `json:"completed_today"`
}

// DailyBriefPreview matches OpenAPI DailyBriefPreviewResponse.
type DailyBriefPreview struct {
	Period      string          `json:"period"`
	Title       string          `json:"title"`
	Body        string          `json:"body"`
	UsedAI      bool            `json:"used_ai"`
	ModelUsed   string          `json:"model_used"`
	Stats       DailyBriefStats `json:"stats"`
	GeneratedAt time.Time       `json:"generated_at"`
}

// DailyBriefSendTestResult matches OpenAPI DailyBriefSendTestResponse.
type DailyBriefSendTestResult struct {
	Attempted int               `json:"attempted"`
	Succeeded int               `json:"succeeded"`
	Preview   DailyBriefPreview `json:"preview"`
}

// GetDailyBriefSettings returns the user's saved brief preferences or sensible defaults.
func (s *Service) GetDailyBriefSettings(ctx context.Context, userID uuid.UUID) (DailyBriefSettings, error) {
	if s.pool == nil {
		return DailyBriefSettings{}, fmt.Errorf("database not configured")
	}
	row, err := s.queries.GetDailyBriefSettings(ctx, userID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return DailyBriefSettings{
				MorningEnabled: false,
				MorningTime:    "08:30",
				EveningEnabled: false,
				EveningTime:    "21:00",
				Timezone:       s.defaultTimezone,
				UseAISummary:   true,
			}, nil
		}
		return DailyBriefSettings{}, fmt.Errorf("get daily brief settings: %w", err)
	}
	return DailyBriefSettings{
		MorningEnabled:      row.MorningEnabled,
		MorningTime:         row.MorningTime,
		EveningEnabled:      row.EveningEnabled,
		EveningTime:         row.EveningTime,
		Timezone:            row.Timezone,
		UseAISummary:        row.UseAiSummary,
		LastMorningSentDate: row.LastMorningSentDate,
		LastEveningSentDate: row.LastEveningSentDate,
	}, nil
}

// UpdateDailyBriefSettings validates and saves the user's morning/evening brief settings.
func (s *Service) UpdateDailyBriefSettings(ctx context.Context, userID uuid.UUID, input UpdateDailyBriefSettingsInput) (DailyBriefSettings, error) {
	if s.pool == nil {
		return DailyBriefSettings{}, fmt.Errorf("database not configured")
	}
	mTime := strings.TrimSpace(input.MorningTime)
	eTime := strings.TrimSpace(input.EveningTime)
	if !hhmmPattern.MatchString(mTime) || !hhmmPattern.MatchString(eTime) {
		return DailyBriefSettings{}, fmt.Errorf("%w: 推送时间须为 HH:MM 格式（如 08:30）", ErrInvalidInput)
	}
	tz := strings.TrimSpace(input.Timezone)
	if tz == "" {
		tz = s.defaultTimezone
	}
	if _, err := time.LoadLocation(tz); err != nil {
		tz = s.defaultTimezone
	}

	row, err := s.queries.UpsertDailyBriefSettings(ctx, sqlcgen.UpsertDailyBriefSettingsParams{
		UserID:         userID,
		MorningEnabled: input.MorningEnabled,
		MorningTime:    mTime,
		EveningEnabled: input.EveningEnabled,
		EveningTime:    eTime,
		Timezone:       tz,
		UseAiSummary:   input.UseAISummary,
	})
	if err != nil {
		return DailyBriefSettings{}, fmt.Errorf("upsert daily brief settings: %w", err)
	}
	return DailyBriefSettings{
		MorningEnabled:      row.MorningEnabled,
		MorningTime:         row.MorningTime,
		EveningEnabled:      row.EveningEnabled,
		EveningTime:         row.EveningTime,
		Timezone:            row.Timezone,
		UseAISummary:        row.UseAiSummary,
		LastMorningSentDate: row.LastMorningSentDate,
		LastEveningSentDate: row.LastEveningSentDate,
	}, nil
}

// PreviewDailyBrief generates a morning or evening brief grounded in the user's visible items.
func (s *Service) PreviewDailyBrief(ctx context.Context, userID uuid.UUID, period string, timezone string) (DailyBriefPreview, error) {
	if s.pool == nil {
		return DailyBriefPreview{}, fmt.Errorf("database not configured")
	}
	p := strings.ToLower(strings.TrimSpace(period))
	if p != "morning" && p != "evening" {
		return DailyBriefPreview{}, fmt.Errorf("%w: period 须为 morning 或 evening", ErrInvalidInput)
	}

	settings, _ := s.GetDailyBriefSettings(ctx, userID)
	tz := strings.TrimSpace(timezone)
	if tz == "" {
		tz = settings.Timezone
	}
	loc := resolveLocation(tz, s.defaultTimezone)
	nowLocal := s.clock().In(loc)
	dayStart := time.Date(nowLocal.Year(), nowLocal.Month(), nowLocal.Day(), 0, 0, 0, 0, loc)
	dayEnd := dayStart.Add(24 * time.Hour)

	allItems, err := s.items.List(ctx, userID, item.ListFilter{
		Scope:     item.ScopeAll,
		SortBy:    "due_at",
		SortOrder: "asc",
	})
	if err != nil {
		return DailyBriefPreview{}, fmt.Errorf("list items for daily brief: %w", err)
	}

	var todayFocus, overdueItems, waitingItems, doneToday []item.Item
	for _, it := range allItems {
		if it.Status == item.StatusCancelled {
			continue
		}
		if it.Status == item.StatusDone {
			if it.CompletedAt != nil && !it.CompletedAt.In(loc).Before(dayStart) && it.CompletedAt.In(loc).Before(dayEnd) {
				doneToday = append(doneToday, it)
			}
			continue
		}
		if it.Status == item.StatusWaiting || it.Type == item.TypeFollowup || strings.TrimSpace(it.WaitingFor) != "" {
			waitingItems = append(waitingItems, it)
		}
		if it.DueAt != nil && it.DueAt.Before(nowLocal) {
			overdueItems = append(overdueItems, it)
			todayFocus = append(todayFocus, it)
			continue
		}
		isToday := false
		if it.StartAt != nil && !it.StartAt.In(loc).Before(dayStart) && it.StartAt.In(loc).Before(dayEnd) {
			isToday = true
		}
		if it.DueAt != nil && !it.DueAt.In(loc).Before(dayStart) && it.DueAt.In(loc).Before(dayEnd) {
			isToday = true
		}
		if isToday || it.IsStarred {
			todayFocus = append(todayFocus, it)
		}
	}

	stats := DailyBriefStats{
		TodayFocus:      len(todayFocus),
		Overdue:         len(overdueItems),
		WaitingFollowup: len(waitingItems),
		CompletedToday:  len(doneToday),
	}

	dateLabel := nowLocal.Format("01月02日")
	title := fmt.Sprintf("早安简报 · %s", dateLabel)
	if p == "evening" {
		title = fmt.Sprintf("晚间轻复盘 · %s", dateLabel)
	}

	body := buildFallbackBriefBody(p, dateLabel, stats, todayFocus, waitingItems, doneToday, loc)
	usedAI := false
	modelUsed := ""

	if settings.UseAISummary && s.aiSvc != nil {
		type briefItem struct {
			Title      string `json:"title"`
			Project    string `json:"project"`
			Time       string `json:"time,omitempty"`
			WaitingFor string `json:"waiting_for,omitempty"`
			Priority   string `json:"priority"`
		}
		pack := func(src []item.Item, max int) []briefItem {
			if len(src) > max {
				src = src[:max]
			}
			out := make([]briefItem, 0, len(src))
			for _, it := range src {
				tStr := ""
				if it.StartAt != nil {
					tStr = it.StartAt.In(loc).Format("15:04")
				} else if it.DueAt != nil {
					tStr = "截止 " + it.DueAt.In(loc).Format("15:04")
				}
				out = append(out, briefItem{
					Title:      it.Title,
					Project:    it.Project.Name,
					Time:       tStr,
					WaitingFor: it.WaitingFor,
					Priority:   fmt.Sprintf("P%d", it.Priority),
				})
			}
			return out
		}
		snap, _ := json.Marshal(map[string]any{
			"period":           p,
			"date":             nowLocal.Format("2006-01-02"),
			"stats":            stats,
			"today_focus":      pack(todayFocus, 8),
			"waiting_followup": pack(waitingItems, 5),
			"completed_today":  pack(doneToday, 8),
		})
		sysPrompt := "你是 time-viewer 的温暖生活效率助理。请基于给定的真实事项数据，生成一段温暖、低焦虑、有条理的每日早报或晚报（3~5 行简明要点，不编造事项，不输出 Markdown 代码块，不输出 UUID）。"
		userPrompt := fmt.Sprintf("请生成 %s（%s）：\n%s", title, p, string(snap))
		if aiText, model, ok := s.aiSvc.GeneratePlainText(ctx, userID, sysPrompt, userPrompt); ok {
			body = aiText
			usedAI = true
			modelUsed = model
		}
	}

	return DailyBriefPreview{
		Period:      p,
		Title:       title,
		Body:        body,
		UsedAI:      usedAI,
		ModelUsed:   modelUsed,
		Stats:       stats,
		GeneratedAt: s.clock().UTC(),
	}, nil
}

// SendTestDailyBrief previews and immediately pushes a brief across all enabled channels of userID.
func (s *Service) SendTestDailyBrief(ctx context.Context, userID uuid.UUID, period, timezone string) (DailyBriefSendTestResult, error) {
	preview, err := s.PreviewDailyBrief(ctx, userID, period, timezone)
	if err != nil {
		return DailyBriefSendTestResult{}, err
	}
	if s.reminderSvc == nil {
		return DailyBriefSendTestResult{Attempted: 0, Succeeded: 0, Preview: preview}, nil
	}
	attempted, succeeded, err := s.reminderSvc.DispatchCustomPayloadToUser(ctx, userID, reminder.NotificationPayload{
		Title:       preview.Title,
		Body:        preview.Body,
		TriggerType: "daily_brief",
		ProjectName: "每日简报",
		Timestamp:   s.clock().UTC(),
	})
	if err != nil {
		return DailyBriefSendTestResult{}, err
	}
	return DailyBriefSendTestResult{
		Attempted: attempted,
		Succeeded: succeeded,
		Preview:   preview,
	}, nil
}

// StartBriefScheduler runs a lightweight 60s ticker dispatching due morning/evening briefs idempotently.
func (s *Service) StartBriefScheduler(ctx context.Context, interval time.Duration) {
	if s.pool == nil || s.reminderSvc == nil {
		return
	}
	if interval <= 0 {
		interval = time.Minute
	}
	s.logger.Info("daily brief scheduler started", "interval", interval.String())
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			s.logger.Info("daily brief scheduler stopped")
			return
		case <-ticker.C:
			tickCtx, cancel := context.WithTimeout(ctx, 45*time.Second)
			s.processDueBriefs(tickCtx)
			cancel()
		}
	}
}

func (s *Service) processDueBriefs(ctx context.Context) {
	rows, err := s.queries.ListEnabledDailyBriefSettings(ctx)
	if err != nil {
		return
	}
	nowUTC := s.clock().UTC()
	for _, r := range rows {
		loc := resolveLocation(r.Timezone, s.defaultTimezone)
		nowLocal := nowUTC.In(loc)
		todayStr := nowLocal.Format("2006-01-02")
		hhmm := nowLocal.Format("15:04")

		if r.MorningEnabled && r.LastMorningSentDate != todayStr && hhmm >= r.MorningTime {
			if _, err := s.SendTestDailyBrief(ctx, r.UserID, "morning", r.Timezone); err == nil {
				_ = s.queries.MarkDailyBriefSent(ctx, sqlcgen.MarkDailyBriefSentParams{
					UserID:              r.UserID,
					Column2:             "morning",
					LastMorningSentDate: todayStr,
				})
			}
		}
		if r.EveningEnabled && r.LastEveningSentDate != todayStr && hhmm >= r.EveningTime {
			if _, err := s.SendTestDailyBrief(ctx, r.UserID, "evening", r.Timezone); err == nil {
				_ = s.queries.MarkDailyBriefSent(ctx, sqlcgen.MarkDailyBriefSentParams{
					UserID:              r.UserID,
					Column2:             "evening",
					LastMorningSentDate: todayStr,
				})
			}
		}
	}
}

func buildFallbackBriefBody(
	period, dateLabel string,
	stats DailyBriefStats,
	todayFocus, waitingItems, doneToday []item.Item,
	loc *time.Location,
) string {
	var lines []string
	if period == "morning" {
		lines = append(lines, fmt.Sprintf("早安！今天（%s）共有 %d 项今日聚焦事项，%d 项在等待他人回复。", dateLabel, stats.TodayFocus, stats.WaitingFollowup))
		for i, it := range todayFocus {
			if i >= 4 {
				break
			}
			tStr := ""
			if it.StartAt != nil {
				tStr = " · " + it.StartAt.In(loc).Format("15:04")
			} else if it.DueAt != nil {
				tStr = " · 截止 " + it.DueAt.In(loc).Format("15:04")
			}
			lines = append(lines, fmt.Sprintf("• %s（%s%s）", it.Title, it.Project.Name, tStr))
		}
		if len(waitingItems) > 0 {
			lines = append(lines, fmt.Sprintf("记得顺手跟进「%s」（等待：%s）。", waitingItems[0].Title, waitingItems[0].WaitingFor))
		}
		lines = append(lines, "按自己的节奏推进就好，祝今天顺心！")
		return strings.Join(lines, "\n")
	}

	lines = append(lines, fmt.Sprintf("辛苦啦！今天（%s）你完成了 %d 项安排，仍有 %d 项待跟进。", dateLabel, stats.CompletedToday, stats.WaitingFollowup))
	for i, it := range doneToday {
		if i >= 4 {
			break
		}
		lines = append(lines, fmt.Sprintf("✓ %s（%s）", it.Title, it.Project.Name))
	}
	if stats.Overdue > 0 {
		lines = append(lines, fmt.Sprintf("有 %d 项已超期事项，明天可从容重新排期。", stats.Overdue))
	}
	lines = append(lines, "今晚好好休息，明天继续轻松前行。")
	return strings.Join(lines, "\n")
}
