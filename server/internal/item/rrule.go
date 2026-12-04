package item

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/db/sqlcgen"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/teambition/rrule-go"
)

// RRulePreviewInput matches OpenAPI RRulePreviewRequest.
type RRulePreviewInput struct {
	Rrule    string     `json:"rrule"`
	Dtstart  *time.Time `json:"dtstart"`
	Count    int        `json:"count"`
	Timezone string     `json:"timezone"`
}

// RRulePreviewResult matches OpenAPI RRulePreviewResponse.
type RRulePreviewResult struct {
	Valid           bool        `json:"valid"`
	NormalizedRrule string      `json:"normalized_rrule"`
	HumanLabel      string      `json:"human_label"`
	Occurrences     []time.Time `json:"occurrences"`
}

// CompleteOccurrenceResult matches OpenAPI CompleteOccurrenceResponse.
type CompleteOccurrenceResult struct {
	Item        Item       `json:"item"`
	CompletedAt time.Time  `json:"completed_at"`
	NextDueAt   *time.Time `json:"next_due_at"`
	HumanLabel  string     `json:"human_label"`
}

// NormalizeAndParseRRule validates an RFC 5545 RRULE string and builds a rule anchored at dtstart.
func NormalizeAndParseRRule(raw string, dtstart time.Time) (*rrule.RRule, string, error) {
	cleaned := strings.TrimSpace(raw)
	if cleaned == "" {
		return nil, "", fmt.Errorf("%w: 重复规则不能为空", ErrInvalidInput)
	}
	if strings.HasPrefix(strings.ToUpper(cleaned), "RRULE:") {
		cleaned = strings.TrimSpace(cleaned[6:])
	}
	cleaned = strings.ToUpper(cleaned)

	opt, err := rrule.StrToROption(cleaned)
	if err != nil {
		return nil, "", fmt.Errorf("%w: 无效的 RFC 5545 重复规则（%v）", ErrInvalidInput, err)
	}
	opt.Dtstart = dtstart
	rule, err := rrule.NewRRule(*opt)
	if err != nil {
		return nil, "", fmt.Errorf("%w: 无法构建重复规则（%v）", ErrInvalidInput, err)
	}
	return rule, cleaned, nil
}

// DescribeRRuleZH converts common RFC 5545 RRULE patterns into friendly Chinese descriptions.
func DescribeRRuleZH(normalized string) string {
	upper := strings.ToUpper(strings.TrimSpace(strings.TrimPrefix(strings.ToUpper(normalized), "RRULE:")))
	if upper == "" {
		return "不重复"
	}
	parts := map[string]string{}
	for _, seg := range strings.Split(upper, ";") {
		kv := strings.SplitN(strings.TrimSpace(seg), "=", 2)
		if len(kv) == 2 {
			parts[kv[0]] = kv[1]
		}
	}
	freq := parts["FREQ"]
	interval := parts["INTERVAL"]
	if interval == "" {
		interval = "1"
	}
	byDay := parts["BYDAY"]
	byMonthDay := parts["BYMONTHDAY"]

	weekdayMap := map[string]string{
		"MO": "周一", "TU": "周二", "WE": "周三", "TH": "周四",
		"FR": "周五", "SA": "周六", "SU": "周日",
	}
	formatDays := func(raw string) string {
		days := strings.Split(raw, ",")
		out := make([]string, 0, len(days))
		for _, d := range days {
			if zh, ok := weekdayMap[strings.TrimSpace(d)]; ok {
				out = append(out, zh)
			} else if d != "" {
				out = append(out, d)
			}
		}
		return strings.Join(out, "、")
	}

	switch freq {
	case "DAILY":
		if interval == "1" {
			return "每天重复"
		}
		return fmt.Sprintf("每 %s 天重复", interval)
	case "WEEKLY":
		if byDay == "MO,TU,WE,TH,FR" && interval == "1" {
			return "每个工作日（周一至周五）"
		}
		if byDay == "SA,SU" && interval == "1" {
			return "每周末（周六、周日）"
		}
		prefix := "每周"
		if interval != "1" {
			prefix = fmt.Sprintf("每 %s 周", interval)
		}
		if byDay != "" {
			return prefix + "（" + formatDays(byDay) + "）"
		}
		return prefix + "重复"
	case "MONTHLY":
		prefix := "每月"
		if interval != "1" {
			prefix = fmt.Sprintf("每 %s 个月", interval)
		}
		if byMonthDay != "" {
			return fmt.Sprintf("%s %s 日重复", prefix, byMonthDay)
		}
		return prefix + "重复"
	case "YEARLY":
		if interval == "1" {
			return "每年重复"
		}
		return fmt.Sprintf("每 %s 年重复", interval)
	default:
		return upper
	}
}

// PreviewRRule validates an RRULE and computes its next N occurrences in the requested timezone.
func PreviewRRule(input RRulePreviewInput) (RRulePreviewResult, error) {
	loc := time.FixedZone("Asia/Shanghai", 8*3600)
	if tz := strings.TrimSpace(input.Timezone); tz != "" {
		if loaded, err := time.LoadLocation(tz); err == nil {
			loc = loaded
		}
	}
	count := input.Count
	if count <= 0 {
		count = 5
	}
	if count > 10 {
		count = 10
	}

	anchor := time.Now().In(loc)
	if input.Dtstart != nil {
		anchor = input.Dtstart.In(loc)
	}

	rule, normalized, err := NormalizeAndParseRRule(input.Rrule, anchor)
	if err != nil {
		return RRulePreviewResult{}, err
	}

	rawOccs := rule.Between(anchor.Add(-time.Second), anchor.AddDate(5, 0, 0), true)
	if len(rawOccs) > count {
		rawOccs = rawOccs[:count]
	}
	occs := make([]time.Time, 0, len(rawOccs))
	for _, t := range rawOccs {
		occs = append(occs, t.In(loc))
	}

	return RRulePreviewResult{
		Valid:           true,
		NormalizedRrule: normalized,
		HumanLabel:      DescribeRRuleZH(normalized),
		Occurrences:     occs,
	}, nil
}

// ComputeNextOccurrence advances (startAt, dueAt) according to rruleStr while preserving duration.
func ComputeNextOccurrence(rruleStr string, startAt, dueAt *time.Time, now time.Time) (*time.Time, *time.Time, string, error) {
	base := now
	hasStart := startAt != nil
	hasDue := dueAt != nil
	if hasStart {
		base = *startAt
	} else if hasDue {
		base = *dueAt
	}

	rule, normalized, err := NormalizeAndParseRRule(rruleStr, base)
	if err != nil {
		return nil, nil, "", err
	}

	after := base
	if now.After(after) {
		// Advance to the next occurrence strictly after the scheduled base (or after now if overdue).
		after = base
	}
	nextTime := rule.After(after, false)
	if nextTime.IsZero() {
		return nil, nil, normalized, fmt.Errorf("%w: 该重复规则已无后续周期", ErrInvalidInput)
	}

	if hasStart && hasDue {
		dur := dueAt.Sub(*startAt)
		if dur < 0 {
			dur = time.Hour
		}
		ns := nextTime
		nd := nextTime.Add(dur)
		return &ns, &nd, normalized, nil
	}
	if hasStart {
		ns := nextTime
		return &ns, nil, normalized, nil
	}
	nd := nextTime
	return nil, &nd, normalized, nil
}

// CompleteOccurrence records a recurring check-in in item_recurrence_logs, advances the item's
// schedule to its next RRULE occurrence, resets status to todo, and schedules the next reminder.
func (s *Service) CompleteOccurrence(ctx context.Context, userID, itemID uuid.UUID) (CompleteOccurrenceResult, error) {
	if s.pool == nil {
		return CompleteOccurrenceResult{}, fmt.Errorf("database not configured")
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return CompleteOccurrenceResult{}, fmt.Errorf("begin complete occurrence tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	qtx := s.queries.WithTx(tx)
	row, err := qtx.GetItemForUser(ctx, sqlcgen.GetItemForUserParams{
		ID:     itemID,
		UserID: userID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return CompleteOccurrenceResult{}, ErrNotFound
		}
		return CompleteOccurrenceResult{}, fmt.Errorf("load recurring item: %w", err)
	}

	if strings.TrimSpace(row.Rrule) == "" {
		return CompleteOccurrenceResult{}, fmt.Errorf("%w: 该事项未设置重复规则（RRULE）", ErrInvalidInput)
	}

	now := time.Now().UTC()
	nextStart, nextDue, normalized, err := ComputeNextOccurrence(row.Rrule, row.StartAt, row.DueAt, now)
	if err != nil {
		return CompleteOccurrenceResult{}, err
	}

	scheduledFor := row.DueAt
	if scheduledFor == nil {
		scheduledFor = row.StartAt
	}
	logRow, err := qtx.CreateItemRecurrenceLog(ctx, sqlcgen.CreateItemRecurrenceLogParams{
		ItemID:       itemID,
		CompletedBy:  userID,
		ScheduledFor: scheduledFor,
	})
	if err != nil {
		return CompleteOccurrenceResult{}, fmt.Errorf("create recurrence log: %w", err)
	}

	precision := row.TimePrecision
	if precision == PrecisionNone || precision == PrecisionFuzzy {
		precision = PrecisionExact
	}
	if _, err := qtx.UpdateItemScheduleForUser(ctx, sqlcgen.UpdateItemScheduleForUserParams{
		ID:            itemID,
		UserID:        userID,
		StartAt:       nextStart,
		DueAt:         nextDue,
		TimePrecision: precision,
		Status:        StatusTodo,
	}); err != nil {
		return CompleteOccurrenceResult{}, fmt.Errorf("advance recurring schedule: %w", err)
	}

	// Automatically schedule a recurring reminder 15 minutes before the next occurrence.
	anchorNext := nextStart
	if anchorNext == nil {
		anchorNext = nextDue
	}
	if anchorNext != nil {
		remindAt := anchorNext.Add(-15 * time.Minute)
		if remindAt.Before(now) {
			remindAt = *anchorNext
		}
		_, _ = qtx.CreateReminder(ctx, sqlcgen.CreateReminderParams{
			ItemID:      itemID,
			UserID:      userID,
			RemindAt:    remindAt.UTC(),
			TriggerType: "recurring",
			Message:     fmt.Sprintf("周期事项下一次提醒（%s）", DescribeRRuleZH(normalized)),
			MaxAttempts: 3,
		})
	}

	updatedRow, err := qtx.GetItemForUser(ctx, sqlcgen.GetItemForUserParams{
		ID:     itemID,
		UserID: userID,
	})
	if err != nil {
		return CompleteOccurrenceResult{}, fmt.Errorf("reload advanced recurring item: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return CompleteOccurrenceResult{}, fmt.Errorf("commit complete occurrence tx: %w", err)
	}

	updatedItem := mapGetRowToItem(updatedRow)
	id := updatedItem.ID
	s.emitEvent(ctx, DomainEvent{
		Type:         "item.updated",
		ProjectID:    updatedItem.ProjectID,
		IsShared:     updatedItem.Project.IsShared,
		ItemID:       &id,
		ActorID:      userID,
		Summary:      fmt.Sprintf("完成了周期事项「%s」本次打卡并推进至下一周期", updatedItem.Title),
		NotifyCollab: true,
	})

	nextDueOut := updatedItem.DueAt
	if nextDueOut == nil {
		nextDueOut = updatedItem.StartAt
	}
	return CompleteOccurrenceResult{
		Item:        updatedItem,
		CompletedAt: logRow.CompletedAt,
		NextDueAt:   nextDueOut,
		HumanLabel:  DescribeRRuleZH(normalized),
	}, nil
}
