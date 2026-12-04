package item

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestDetectCycle(t *testing.T) {
	a := uuid.New()
	b := uuid.New()
	c := uuid.New()
	d := uuid.New()

	tests := []struct {
		name   string
		edges  []DependencyEdge
		fromID uuid.UUID
		toID   uuid.UUID
		want   bool
	}{
		{
			name:   "self loop is cycle",
			edges:  nil,
			fromID: a,
			toID:   a,
			want:   true,
		},
		{
			name:   "empty graph single edge is valid",
			edges:  nil,
			fromID: a,
			toID:   b,
			want:   false,
		},
		{
			name:   "direct 2-node reverse edge creates cycle",
			edges:  []DependencyEdge{{FromItemID: a, ToItemID: b, Relation: RelationFinishToStart}},
			fromID: b,
			toID:   a,
			want:   true,
		},
		{
			name: "3-node chain closing back creates cycle",
			edges: []DependencyEdge{
				{FromItemID: a, ToItemID: b, Relation: RelationFinishToStart},
				{FromItemID: b, ToItemID: c, Relation: RelationFinishToStart},
			},
			fromID: c,
			toID:   a,
			want:   true,
		},
		{
			name: "diamond DAG is valid acyclic",
			edges: []DependencyEdge{
				{FromItemID: a, ToItemID: b, Relation: RelationFinishToStart},
				{FromItemID: a, ToItemID: c, Relation: RelationFinishToStart},
				{FromItemID: b, ToItemID: d, Relation: RelationFinishToStart},
			},
			fromID: c,
			toID:   d,
			want:   false,
		},
		{
			name: "diamond DAG back edge D->A creates cycle",
			edges: []DependencyEdge{
				{FromItemID: a, ToItemID: b, Relation: RelationFinishToStart},
				{FromItemID: a, ToItemID: c, Relation: RelationFinishToStart},
				{FromItemID: b, ToItemID: d, Relation: RelationFinishToStart},
				{FromItemID: c, ToItemID: d, Relation: RelationFinishToStart},
			},
			fromID: d,
			toID:   a,
			want:   true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := DetectCycle(tc.edges, tc.fromID, tc.toID)
			if got != tc.want {
				t.Fatalf("DetectCycle() = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestComputeCascadeShift(t *testing.T) {
	day := func(d int) *time.Time {
		tm := time.Date(2026, 12, d, 9, 0, 0, 0, time.UTC)
		return &tm
	}

	a := uuid.New()
	b := uuid.New()
	c := uuid.New()
	d := uuid.New()

	t.Run("linear chain A->B->C shifts transitively preserving durations", func(t *testing.T) {
		nodes := map[uuid.UUID]ScheduleNode{
			a: {ID: a, Title: "A", Type: TypeTask, Status: StatusTodo, StartAt: day(1), DueAt: day(3)},
			b: {ID: b, Title: "B", Type: TypeTask, Status: StatusTodo, StartAt: day(3), DueAt: day(5)},
			c: {ID: c, Title: "C", Type: TypeMilestone, Status: StatusTodo, StartAt: nil, DueAt: day(5)},
		}
		edges := []DependencyEdge{
			{FromItemID: a, ToItemID: b, Relation: RelationFinishToStart},
			{FromItemID: b, ToItemID: c, Relation: RelationFinishToStart},
		}

		// Push A by +3 days (1..3 -> 4..6)
		changes := ComputeCascadeShift(nodes, edges, a, day(4), day(6))
		if len(changes) != 2 {
			t.Fatalf("expected 2 cascaded changes, got %d: %+v", len(changes), changes)
		}

		byID := map[uuid.UUID]CascadeItemChange{}
		for _, ch := range changes {
			byID[ch.ItemID] = ch
		}

		if got := byID[b]; got.NewStartAt == nil || !got.NewStartAt.Equal(*day(6)) || got.NewDueAt == nil || !got.NewDueAt.Equal(*day(8)) {
			t.Fatalf("unexpected B shift: %+v", got)
		}
		if got := byID[c]; got.NewStartAt != nil || got.NewDueAt == nil || !got.NewDueAt.Equal(*day(8)) {
			t.Fatalf("unexpected milestone C shift: %+v", got)
		}
	})

	t.Run("diamond DAG takes maximal downstream shift", func(t *testing.T) {
		nodes := map[uuid.UUID]ScheduleNode{
			a: {ID: a, Title: "A", Type: TypeTask, Status: StatusTodo, StartAt: day(1), DueAt: day(2)},
			b: {ID: b, Title: "B", Type: TypeTask, Status: StatusTodo, StartAt: day(2), DueAt: day(6)},
			c: {ID: c, Title: "C", Type: TypeTask, Status: StatusTodo, StartAt: day(2), DueAt: day(4)},
			d: {ID: d, Title: "D", Type: TypeTask, Status: StatusTodo, StartAt: day(6), DueAt: day(8)},
		}
		edges := []DependencyEdge{
			{FromItemID: a, ToItemID: b, Relation: RelationFinishToStart},
			{FromItemID: a, ToItemID: c, Relation: RelationFinishToStart},
			{FromItemID: b, ToItemID: d, Relation: RelationFinishToStart},
			{FromItemID: c, ToItemID: d, Relation: RelationFinishToStart},
		}

		// Move A to 3..5 -> B becomes 5..9, C becomes 5..7, D must start at max(9,7)=9 -> 9..11
		changes := ComputeCascadeShift(nodes, edges, a, day(3), day(5))
		byID := map[uuid.UUID]CascadeItemChange{}
		for _, ch := range changes {
			byID[ch.ItemID] = ch
		}
		if len(changes) != 3 {
			t.Fatalf("expected 3 changes, got %d", len(changes))
		}
		if !byID[d].NewStartAt.Equal(*day(9)) || !byID[d].NewDueAt.Equal(*day(11)) {
			t.Fatalf("expected D to shift to 9..11, got %+v", byID[d])
		}
	})

	t.Run("moving predecessor earlier or without overlap produces zero shifts", func(t *testing.T) {
		nodes := map[uuid.UUID]ScheduleNode{
			a: {ID: a, Title: "A", Type: TypeTask, Status: StatusTodo, StartAt: day(3), DueAt: day(5)},
			b: {ID: b, Title: "B", Type: TypeTask, Status: StatusTodo, StartAt: day(7), DueAt: day(9)},
		}
		edges := []DependencyEdge{
			{FromItemID: a, ToItemID: b, Relation: RelationFinishToStart},
		}

		// Move A to 4..6 (still finishes before B starts on day 7)
		if changes := ComputeCascadeShift(nodes, edges, a, day(4), day(6)); len(changes) != 0 {
			t.Fatalf("expected no cascade, got %+v", changes)
		}
	})

	t.Run("done and unscheduled downstream items are skipped", func(t *testing.T) {
		nodes := map[uuid.UUID]ScheduleNode{
			a: {ID: a, Title: "A", Type: TypeTask, Status: StatusTodo, StartAt: day(1), DueAt: day(2)},
			b: {ID: b, Title: "B-done", Type: TypeTask, Status: StatusDone, StartAt: day(2), DueAt: day(4)},
			c: {ID: c, Title: "C-unsched", Type: TypeTask, Status: StatusUnscheduled, StartAt: nil, DueAt: nil},
		}
		edges := []DependencyEdge{
			{FromItemID: a, ToItemID: b, Relation: RelationFinishToStart},
			{FromItemID: a, ToItemID: c, Relation: RelationFinishToStart},
		}

		if changes := ComputeCascadeShift(nodes, edges, a, day(5), day(6)); len(changes) != 0 {
			t.Fatalf("expected done/unscheduled items skipped, got %+v", changes)
		}
	})

	t.Run("start_to_start and finish_to_finish relations shift accurately", func(t *testing.T) {
		nodes := map[uuid.UUID]ScheduleNode{
			a: {ID: a, Title: "A", Type: TypeTask, Status: StatusTodo, StartAt: day(2), DueAt: day(4)},
			b: {ID: b, Title: "B-SS", Type: TypeTask, Status: StatusTodo, StartAt: day(3), DueAt: day(5)},
			c: {ID: c, Title: "C-FF", Type: TypeTask, Status: StatusTodo, StartAt: day(3), DueAt: day(6)},
		}
		edges := []DependencyEdge{
			{FromItemID: a, ToItemID: b, Relation: RelationStartToStart},
			{FromItemID: a, ToItemID: c, Relation: RelationFinishToFinish},
		}

		// Move A to 5..8 -> B-SS must start >= 5 (+2d -> 5..7), C-FF must finish >= 8 (+2d -> 5..8)
		changes := ComputeCascadeShift(nodes, edges, a, day(5), day(8))
		byID := map[uuid.UUID]CascadeItemChange{}
		for _, ch := range changes {
			byID[ch.ItemID] = ch
		}
		if len(changes) != 2 {
			t.Fatalf("expected 2 changes, got %d", len(changes))
		}
		if !byID[b].NewStartAt.Equal(*day(5)) || !byID[b].NewDueAt.Equal(*day(7)) {
			t.Fatalf("unexpected B-SS: %+v", byID[b])
		}
		if !byID[c].NewStartAt.Equal(*day(5)) || !byID[c].NewDueAt.Equal(*day(8)) {
			t.Fatalf("unexpected C-FF: %+v", byID[c])
		}
	})
}
