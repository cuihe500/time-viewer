package item

import (
	"encoding/json"
	"testing"
	"time"
)

func TestResolveDefaultsForCreate(t *testing.T) {
	now := time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC)
	due := now.Add(24 * time.Hour)

	tests := []struct {
		name              string
		itemType          string
		rawStatus         string
		rawPrecision      string
		fuzzyLabel        string
		startAt           *time.Time
		dueAt             *time.Time
		wantStatus        string
		wantTimePrecision string
	}{
		{
			name:              "followup defaults to waiting",
			itemType:          TypeFollowup,
			rawPrecision:      PrecisionNone,
			wantStatus:        StatusWaiting,
			wantTimePrecision: PrecisionNone,
		},
		{
			name:              "fuzzy task without dates defaults to unscheduled",
			itemType:          TypeTask,
			rawPrecision:      PrecisionFuzzy,
			fuzzyLabel:        "下周弹性",
			wantStatus:        StatusUnscheduled,
			wantTimePrecision: PrecisionFuzzy,
		},
		{
			name:              "task with fuzzy label infers fuzzy precision and unscheduled",
			itemType:          TypeTask,
			fuzzyLabel:        "过几天看看",
			wantStatus:        StatusUnscheduled,
			wantTimePrecision: PrecisionFuzzy,
		},
		{
			name:              "task with exact due date defaults to todo and exact precision",
			itemType:          TypeTask,
			dueAt:             &due,
			wantStatus:        StatusTodo,
			wantTimePrecision: PrecisionExact,
		},
		{
			name:              "memo without dates defaults to todo",
			itemType:          TypeMemo,
			wantStatus:        StatusTodo,
			wantTimePrecision: PrecisionNone,
		},
		{
			name:              "explicit status is preserved",
			itemType:          TypeTask,
			rawStatus:         StatusInProgress,
			wantStatus:        StatusInProgress,
			wantTimePrecision: PrecisionNone,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			precision, err := resolveTimePrecision(tc.rawPrecision, tc.fuzzyLabel, tc.startAt, tc.dueAt)
			if err != nil {
				t.Fatalf("resolveTimePrecision returned error: %v", err)
			}
			if precision != tc.wantTimePrecision {
				t.Fatalf("precision = %q, want %q", precision, tc.wantTimePrecision)
			}
			status, err := resolveInitialStatus(tc.rawStatus, tc.itemType, precision, tc.startAt, tc.dueAt)
			if err != nil {
				t.Fatalf("resolveInitialStatus returned error: %v", err)
			}
			if status != tc.wantStatus {
				t.Fatalf("status = %q, want %q", status, tc.wantStatus)
			}
		})
	}
}

func TestApplyCompletionTransition(t *testing.T) {
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	prevDoneAt := now.Add(-2 * time.Hour)

	completedAt, progress := applyCompletionTransition(StatusTodo, StatusDone, nil, 30, nil, now)
	if completedAt == nil || !completedAt.Equal(now) || progress != 100 {
		t.Fatalf("todo->done got (%v, %d), want (%v, 100)", completedAt, progress, now)
	}

	completedAt, progress = applyCompletionTransition(StatusDone, StatusTodo, &prevDoneAt, 100, nil, now)
	if completedAt != nil || progress != 0 {
		t.Fatalf("done->todo got (%v, %d), want (nil, 0)", completedAt, progress)
	}

	explicit := int16(45)
	completedAt, progress = applyCompletionTransition(StatusDone, StatusInProgress, &prevDoneAt, 100, &explicit, now)
	if completedAt != nil || progress != 45 {
		t.Fatalf("done->in_progress explicit got (%v, %d), want (nil, 45)", completedAt, progress)
	}

	completedAt, progress = applyCompletionTransition(StatusDone, StatusDone, &prevDoneAt, 100, nil, now)
	if completedAt == nil || !completedAt.Equal(prevDoneAt) || progress != 100 {
		t.Fatalf("done->done should keep previous completed_at, got (%v, %d)", completedAt, progress)
	}
}

func TestNormalizeTagsAndNullableUnmarshal(t *testing.T) {
	tags, err := normalizeTags([]string{" 出行 ", "出行", "", "预订", "预订 "})
	if err != nil {
		t.Fatalf("normalizeTags error: %v", err)
	}
	if len(tags) != 2 || tags[0] != "出行" || tags[1] != "预订" {
		t.Fatalf("tags = %v, want [出行 预订]", tags)
	}

	var u UpdateInput
	if err := json.Unmarshal([]byte(`{"due_at": null, "title": "新标题"}`), &u); err != nil {
		t.Fatalf("unmarshal UpdateInput: %v", err)
	}
	if !u.DueAt.Set || u.DueAt.Value != nil {
		t.Fatalf("expected DueAt Set=true Value=nil, got %+v", u.DueAt)
	}
	if u.StartAt.Set {
		t.Fatalf("expected omitted StartAt Set=false, got %+v", u.StartAt)
	}
}

func TestSortItemsNullsLast(t *testing.T) {
	t1 := time.Date(2026, 12, 3, 10, 0, 0, 0, time.UTC)
	t2 := time.Date(2026, 12, 5, 10, 0, 0, 0, time.UTC)

	list := []Item{
		{Title: "no-due", Priority: 0},
		{Title: "later", DueAt: &t2, Priority: 1},
		{Title: "earlier", DueAt: &t1, Priority: 2},
	}

	sortItems(list, "due_at", "asc")
	if list[0].Title != "earlier" || list[1].Title != "later" || list[2].Title != "no-due" {
		t.Fatalf("due_at asc order = [%s, %s, %s]", list[0].Title, list[1].Title, list[2].Title)
	}

	sortItems(list, "priority", "asc")
	if list[0].Title != "no-due" || list[1].Title != "later" || list[2].Title != "earlier" {
		t.Fatalf("priority asc order = [%s, %s, %s]", list[0].Title, list[1].Title, list[2].Title)
	}
}
