package phase3

import (
	"strings"
	"testing"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/item"
	"github.com/google/uuid"
)

func TestBuildICalCalendarRFC5545Compliance(t *testing.T) {
	now := time.Date(2026, 12, 4, 3, 0, 0, 0, time.UTC)
	start := time.Date(2026, 12, 6, 1, 30, 0, 0, time.UTC)
	due := time.Date(2026, 12, 6, 2, 25, 0, 0, time.UTC)

	items := []item.Item{
		{
			ID:          uuid.New(),
			Title:       "每周复盘, 团队同步; 周五",
			Description: "第一行\n第二行",
			Type:        item.TypeRecurring,
			Status:      item.StatusTodo,
			StartAt:     &start,
			DueAt:       &due,
			Rrule:       "RRULE:FREQ=WEEKLY;BYDAY=FR",
			Tags:        []string{"工作", "周期"},
			Project:     item.ProjectSummary{Name: "个人日常"},
		},
		{
			ID:      uuid.New(),
			Title:   "下周抽空去洗牙",
			Type:    item.TypeTask,
			Status:  item.StatusUnscheduled,
			Project: item.ProjectSummary{Name: "个人日常"},
		},
		{
			ID:      uuid.New(),
			Title:   "已取消事项不应出现",
			Type:    item.TypeTask,
			Status:  item.StatusCancelled,
			Project: item.ProjectSummary{Name: "个人日常"},
		},
	}

	ics := BuildICalCalendar("我的订阅", items, now)

	requiredSnippets := []string{
		"BEGIN:VCALENDAR\r\n",
		"VERSION:2.0\r\n",
		"BEGIN:VEVENT\r\n",
		"SUMMARY:每周复盘\\, 团队同步\\; 周五\r\n",
		"DESCRIPTION:项目：个人日常\\n第一行\\n第二行\r\n",
		"RRULE:FREQ=WEEKLY;BYDAY=FR\r\n",
		"BEGIN:VALARM\r\n",
		"TRIGGER:-PT15M\r\n",
		"BEGIN:VTODO\r\n",
		"SUMMARY:下周抽空去洗牙\r\n",
		"END:VCALENDAR\r\n",
	}
	for _, want := range requiredSnippets {
		if !strings.Contains(ics, want) {
			t.Fatalf("ICS missing expected snippet %q\nFull ICS:\n%s", want, ics)
		}
	}
	if strings.Contains(ics, "已取消事项不应出现") {
		t.Fatal("cancelled item should not be emitted into ICS feed")
	}
}
