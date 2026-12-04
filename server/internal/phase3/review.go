package phase3

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/db/sqlcgen"
	"github.com/cuihe500/time-viewer/server/internal/item"
	"github.com/google/uuid"
)

// ReviewDailyBar matches OpenAPI ReviewDailyBar.
type ReviewDailyBar struct {
	Date           string `json:"date"`
	Label          string `json:"label"`
	CompletedCount int    `json:"completed_count"`
}

// ReviewDistributionEntry matches OpenAPI ReviewDistributionEntry.
type ReviewDistributionEntry struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Count int    `json:"count"`
	Color string `json:"color"`
}

// ReviewSummary matches OpenAPI ReviewSummaryResponse.
type ReviewSummary struct {
	Days                int                       `json:"days"`
	CompletedCount      int                       `json:"completed_count"`
	ActiveCount         int                       `json:"active_count"`
	UnscheduledCount    int                       `json:"unscheduled_count"`
	CompletionRate      int                       `json:"completion_rate"`
	FollowupTotal       int                       `json:"followup_total"`
	FollowupClosed      int                       `json:"followup_closed"`
	RecurringCheckins   int                       `json:"recurring_checkins"`
	RecurringStreakDays int                       `json:"recurring_streak_days"`
	DailyBars           []ReviewDailyBar          `json:"daily_bars"`
	ByType              []ReviewDistributionEntry `json:"by_type"`
	ByProject           []ReviewDistributionEntry `json:"by_project"`
}

// ReviewAIInsight matches OpenAPI ReviewAIInsightResponse.
type ReviewAIInsight struct {
	Insight   string        `json:"insight"`
	UsedAI    bool          `json:"used_ai"`
	ModelUsed string        `json:"model_used"`
	Summary   ReviewSummary `json:"summary"`
}

// GetReviewSummary computes warm, low-anxiety personal analytics strictly within userID's visible items.
func (s *Service) GetReviewSummary(ctx context.Context, userID uuid.UUID, days int, timezone string) (ReviewSummary, error) {
	if s.pool == nil {
		return ReviewSummary{}, fmt.Errorf("database not configured")
	}
	if days != 30 {
		days = 7
	}
	loc := resolveLocation(timezone, s.defaultTimezone)
	nowLocal := s.clock().In(loc)
	todayStart := time.Date(nowLocal.Year(), nowLocal.Month(), nowLocal.Day(), 0, 0, 0, 0, loc)
	windowStart := todayStart.AddDate(0, 0, -(days - 1))

	allItems, err := s.items.List(ctx, userID, item.ListFilter{
		Scope:     item.ScopeAll,
		SortBy:    "updated_at",
		SortOrder: "desc",
	})
	if err != nil {
		return ReviewSummary{}, fmt.Errorf("list items for review summary: %w", err)
	}

	recLogs, err := s.queries.ListRecurrenceLogsByUserSince(ctx, sqlcgen.ListRecurrenceLogsByUserSinceParams{
		CompletedBy: userID,
		CompletedAt: windowStart.UTC(),
	})
	if err != nil {
		recLogs = nil
	}

	dailyMap := make(map[string]int, days)
	bars := make([]ReviewDailyBar, 0, days)
	for i := 0; i < days; i++ {
		d := windowStart.AddDate(0, 0, i)
		key := d.Format("2006-01-02")
		label := d.Format("01/02")
		if days == 7 {
			weekdays := [...]string{"日", "一", "二", "三", "四", "五", "六"}
			label = fmt.Sprintf("周%s", weekdays[d.Weekday()])
		}
		bars = append(bars, ReviewDailyBar{Date: key, Label: label, CompletedCount: 0})
	}

	typeMeta := map[string]struct {
		label string
		color string
	}{
		item.TypeTask:      {"待办任务", "#c97b4b"},
		item.TypeEvent:     {"日程会议", "#5f8f7b"},
		item.TypeFollowup:  {"等待跟进", "#8c7ab8"},
		item.TypeMemo:      {"备忘承诺", "#c49448"},
		item.TypeRecurring: {"周期事项", "#5d8aa8"},
		item.TypeMilestone: {"里程碑", "#c96767"},
	}

	typeCounts := make(map[string]int)
	projCounts := make(map[uuid.UUID]*ReviewDistributionEntry)

	completedCount := 0
	activeCount := 0
	unscheduledCount := 0
	followupTotal := 0
	followupClosed := 0

	for _, it := range allItems {
		if it.Status == item.StatusCancelled {
			continue
		}
		typeCounts[it.Type]++
		if entry, ok := projCounts[it.ProjectID]; ok {
			entry.Count++
		} else {
			projCounts[it.ProjectID] = &ReviewDistributionEntry{
				Key:   it.ProjectID.String(),
				Label: it.Project.Name,
				Count: 1,
				Color: it.Project.Color,
			}
		}

		isFollowup := it.Type == item.TypeFollowup || it.Status == item.StatusWaiting
		if isFollowup {
			followupTotal++
			if it.Status == item.StatusDone {
				followupClosed++
			}
		}

		if it.Status == item.StatusDone {
			doneAt := it.UpdatedAt.In(loc)
			if it.CompletedAt != nil {
				doneAt = it.CompletedAt.In(loc)
			}
			if !doneAt.Before(windowStart) {
				completedCount++
				dailyMap[doneAt.Format("2006-01-02")]++
			}
		} else {
			activeCount++
			if it.Status == item.StatusUnscheduled || it.TimePrecision == item.PrecisionFuzzy || it.TimePrecision == item.PrecisionNone {
				unscheduledCount++
			}
		}
	}

	// Count recurring check-ins both in recurring stats and daily completion bars!
	checkinDays := make(map[string]struct{})
	for _, rl := range recLogs {
		dKey := rl.CompletedAt.In(loc).Format("2006-01-02")
		checkinDays[dKey] = struct{}{}
		dailyMap[dKey]++
	}
	completedWithCheckins := completedCount + len(recLogs)

	for i := range bars {
		bars[i].CompletedCount = dailyMap[bars[i].Date]
	}

	// Compute recurring check-in streak ending today or yesterday
	streak := 0
	cursor := todayStart
	if _, ok := checkinDays[cursor.Format("2006-01-02")]; !ok {
		cursor = cursor.AddDate(0, 0, -1)
	}
	for {
		if _, ok := checkinDays[cursor.Format("2006-01-02")]; ok {
			streak++
			cursor = cursor.AddDate(0, 0, -1)
		} else {
			break
		}
	}

	completionRate := 0
	if denom := completedWithCheckins + activeCount; denom > 0 {
		completionRate = (completedWithCheckins * 100) / denom
	}

	byType := make([]ReviewDistributionEntry, 0, len(typeCounts))
	for k, c := range typeCounts {
		m := typeMeta[k]
		if m.label == "" {
			m.label = k
			m.color = "#c97b4b"
		}
		byType = append(byType, ReviewDistributionEntry{Key: k, Label: m.label, Count: c, Color: m.color})
	}
	sort.Slice(byType, func(i, j int) bool { return byType[i].Count > byType[j].Count })

	byProject := make([]ReviewDistributionEntry, 0, len(projCounts))
	for _, e := range projCounts {
		byProject = append(byProject, *e)
	}
	sort.Slice(byProject, func(i, j int) bool { return byProject[i].Count > byProject[j].Count })

	return ReviewSummary{
		Days:                days,
		CompletedCount:      completedWithCheckins,
		ActiveCount:         activeCount,
		UnscheduledCount:    unscheduledCount,
		CompletionRate:      completionRate,
		FollowupTotal:       followupTotal,
		FollowupClosed:      followupClosed,
		RecurringCheckins:   len(recLogs),
		RecurringStreakDays: streak,
		DailyBars:           bars,
		ByType:              byType,
		ByProject:           byProject,
	}, nil
}

// GenerateReviewAIInsight produces a warm, non-judgmental reflection grounded in the user's review stats.
func (s *Service) GenerateReviewAIInsight(ctx context.Context, userID uuid.UUID, days int, timezone string) (ReviewAIInsight, error) {
	summary, err := s.GetReviewSummary(ctx, userID, days, timezone)
	if err != nil {
		return ReviewAIInsight{}, err
	}

	insight := fmt.Sprintf(
		"近 %d 天里，你一共推进完成了 %d 项安排（含 %d 次周期习惯打卡），整体完成率 %d%%。当前待排期池里还有 %d 件轻松备选事项，挑 1~2 件最想做的安排进接下来的时间轴就很好啦！",
		summary.Days,
		summary.CompletedCount,
		summary.RecurringCheckins,
		summary.CompletionRate,
		summary.UnscheduledCount,
	)
	usedAI := false
	modelUsed := ""

	if s.aiSvc != nil {
		rawMetrics, _ := json.Marshal(summary)
		sysPrompt := "你是 time-viewer 的温暖生活节奏复盘伙伴。请根据用户近期的统计摘要，用轻松、低焦虑、鼓励式的中文写一段 3~4 句的轻复盘洞察：肯定已完成的进展，温和提醒待跟进或待排期事项，给出一句下一周期的轻建议。严禁制造焦虑，不输出 JSON 或 Markdown 代码块。"
		userPrompt := fmt.Sprintf("以下是用户近 %d 天的真实轻复盘数据：\n%s", summary.Days, string(rawMetrics))
		if aiText, model, ok := s.aiSvc.GeneratePlainText(ctx, userID, sysPrompt, userPrompt); ok {
			insight = aiText
			usedAI = true
			modelUsed = model
		}
	}

	return ReviewAIInsight{
		Insight:   insight,
		UsedAI:    usedAI,
		ModelUsed: modelUsed,
		Summary:   summary,
	}, nil
}
