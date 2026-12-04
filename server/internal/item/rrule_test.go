package item

import (
	"testing"
	"time"
)

func TestPreviewRRuleAndDescribeZH(t *testing.T) {
	loc := time.FixedZone("Asia/Shanghai", 8*3600)
	// Friday 2026-12-04 09:30 +08:00
	start := time.Date(2026, 12, 4, 9, 30, 0, 0, loc)

	res, err := PreviewRRule(RRulePreviewInput{
		Rrule:    "RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
		Dtstart:  &start,
		Count:    5,
		Timezone: "Asia/Shanghai",
	})
	if err != nil {
		t.Fatalf("PreviewRRule weekdays failed: %v", err)
	}
	if !res.Valid || res.HumanLabel != "每个工作日（周一至周五）" {
		t.Fatalf("unexpected preview meta: %#v", res)
	}
	if len(res.Occurrences) != 5 {
		t.Fatalf("expected 5 occurrences, got %d", len(res.Occurrences))
	}
	// Friday Dec 4, Monday Dec 7, Tuesday Dec 8, Wednesday Dec 9, Thursday Dec 10 (skips Sat/Sun!)
	if res.Occurrences[1].Weekday() != time.Monday || res.Occurrences[1].Day() != 7 {
		t.Fatalf("expected 2nd occurrence on Monday Dec 7, got %v", res.Occurrences[1])
	}

	if _, err := PreviewRRule(RRulePreviewInput{Rrule: "NOT_A_VALID_RRULE"}); err == nil {
		t.Fatal("expected invalid rrule to return error")
	}
}

func TestComputeNextOccurrencePreservesDuration(t *testing.T) {
	loc := time.FixedZone("Asia/Shanghai", 8*3600)
	start := time.Date(2026, 12, 4, 10, 0, 0, 0, loc)
	due := time.Date(2026, 12, 4, 11, 30, 0, 0, loc) // 90 min duration

	nextStart, nextDue, norm, err := ComputeNextOccurrence("FREQ=WEEKLY;BYDAY=FR", &start, &due, start)
	if err != nil {
		t.Fatalf("ComputeNextOccurrence failed: %v", err)
	}
	if norm != "FREQ=WEEKLY;BYDAY=FR" {
		t.Fatalf("norm = %q", norm)
	}
	if nextStart == nil || nextDue == nil {
		t.Fatalf("expected both nextStart & nextDue, got %v / %v", nextStart, nextDue)
	}
	if nextStart.Day() != 11 || nextStart.Hour() != 10 {
		t.Fatalf("expected next Friday Dec 11 10:00, got %v", nextStart)
	}
	if nextDue.Sub(*nextStart) != 90*time.Minute {
		t.Fatalf("expected preserved 90m duration, got %v", nextDue.Sub(*nextStart))
	}
}
