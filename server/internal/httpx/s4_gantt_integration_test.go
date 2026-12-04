package httpx_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/item"
	"github.com/cuihe500/time-viewer/server/internal/project"
)

func TestS4DependenciesIsolationCycleAndCascadeReschedule(t *testing.T) {
	ts, _ := setupIsolatedTestServer(t)
	base := ts.URL + "/api/v1"

	aliceClient := newTestClient(t)
	bobClient := newTestClient(t)

	_ = registerUserForItemsTest(t, base, aliceClient, aliceClient, "s4_alice", "Alice", true)
	_ = registerUserForItemsTest(t, base, aliceClient, bobClient, "s4_bob", "Bob", false)

	// Alice creates a shared project and Bob joins.
	resp, raw := doJSON(t, aliceClient, http.MethodPost, base+"/projects", map[string]any{
		"name":      "杭州周末旅行",
		"is_shared": true,
		"color":     "#6cb095",
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create shared project = %d (%s)", resp.StatusCode, raw)
	}
	var sharedProj project.Project
	if err := json.Unmarshal(raw, &sharedProj); err != nil {
		t.Fatalf("unmarshal shared project: %v", err)
	}
	resp, raw = doJSON(t, bobClient, http.MethodPost, base+"/projects/join", map[string]any{
		"invite_code": *sharedProj.InviteCode,
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("bob join shared project = %d (%s)", resp.StatusCode, raw)
	}

	day := func(d int) time.Time {
		return time.Date(2026, 12, d, 9, 0, 0, 0, time.UTC)
	}

	createItem := func(client *http.Client, body map[string]any) item.Item {
		t.Helper()
		r, b := doJSON(t, client, http.MethodPost, base+"/items", body)
		if r.StatusCode != http.StatusCreated {
			t.Fatalf("create item = %d (%s)", r.StatusCode, b)
		}
		var out item.Item
		if err := json.Unmarshal(b, &out); err != nil {
			t.Fatalf("unmarshal item: %v", err)
		}
		return out
	}

	// Shared chain: A (Dec 5-7) -> B (Dec 7-9) -> C milestone (Dec 10)
	itemA := createItem(aliceClient, map[string]any{
		"project_id":     sharedProj.ID,
		"type":           "task",
		"title":          "预订高铁票",
		"time_precision": "date_only",
		"start_at":       day(5),
		"due_at":         day(7),
	})
	itemB := createItem(bobClient, map[string]any{
		"project_id":     sharedProj.ID,
		"type":           "task",
		"title":          "预订西湖酒店",
		"time_precision": "date_only",
		"start_at":       day(7),
		"due_at":         day(9),
	})
	itemC := createItem(aliceClient, map[string]any{
		"project_id":     sharedProj.ID,
		"type":           "milestone",
		"title":          "出发去杭州",
		"time_precision": "date_only",
		"due_at":         day(10),
	})

	// Private items for isolation testing
	alicePrivate := createItem(aliceClient, map[string]any{
		"type":           "task",
		"title":          "Alice 私人整理行李",
		"time_precision": "date_only",
		"start_at":       day(4),
		"due_at":         day(5),
	})
	bobPrivate := createItem(bobClient, map[string]any{
		"type":           "task",
		"title":          "Bob 私人工作收尾",
		"time_precision": "date_only",
		"start_at":       day(4),
		"due_at":         day(5),
	})

	// Unscheduled fuzzy item for pool-to-gantt drop test
	fuzzyPoolItem := createItem(aliceClient, map[string]any{
		"project_id":       sharedProj.ID,
		"type":             "task",
		"status":           "unscheduled",
		"title":            "筛选西湖咖啡馆",
		"time_precision":   "fuzzy",
		"fuzzy_time_label": "出发前抽空",
	})

	// 1. Space isolation: Alice cannot link to Bob's private item -> 404.
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/dependencies", map[string]any{
		"from_item_id": itemA.ID,
		"to_item_id":   bobPrivate.ID,
	})
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("alice linking to bob private item = %d (%s), want 404", resp.StatusCode, raw)
	}

	// 2. Create A -> B and B -> C in shared project.
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/dependencies", map[string]any{
		"from_item_id": itemA.ID,
		"to_item_id":   itemB.ID,
		"relation":     "finish_to_start",
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create A->B = %d (%s), want 201", resp.StatusCode, raw)
	}
	var depAB item.Dependency
	_ = json.Unmarshal(raw, &depAB)

	resp, raw = doJSON(t, bobClient, http.MethodPost, base+"/dependencies", map[string]any{
		"from_item_id": itemB.ID,
		"to_item_id":   itemC.ID,
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create B->C = %d (%s), want 201", resp.StatusCode, raw)
	}

	// Duplicate A->B rejected with 409 CONFLICT.
	resp, _ = doJSON(t, aliceClient, http.MethodPost, base+"/dependencies", map[string]any{
		"from_item_id": itemA.ID,
		"to_item_id":   itemB.ID,
	})
	if resp.StatusCode != http.StatusConflict {
		t.Fatalf("duplicate A->B = %d, want 409", resp.StatusCode)
	}

	// 3. Cycle rejection: C -> A creates 3-node cycle -> 409 DEPENDENCY_CYCLE.
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/dependencies", map[string]any{
		"from_item_id": itemC.ID,
		"to_item_id":   itemA.ID,
	})
	if resp.StatusCode != http.StatusConflict {
		t.Fatalf("cycle C->A = %d (%s), want 409", resp.StatusCode, raw)
	}
	var errBody struct {
		Code string `json:"code"`
	}
	_ = json.Unmarshal(raw, &errBody)
	if errBody.Code != "DEPENDENCY_CYCLE" {
		t.Fatalf("expected DEPENDENCY_CYCLE, got %q (%s)", errBody.Code, raw)
	}

	// 4. Cross-space privacy: Alice links her private prep task -> shared itemA.
	// Alice sees it; Bob MUST NOT see it in list or itemA detail, nor delete it!
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/dependencies", map[string]any{
		"from_item_id": alicePrivate.ID,
		"to_item_id":   itemA.ID,
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("alice private->shared link = %d (%s)", resp.StatusCode, raw)
	}
	var depPrivToShared item.Dependency
	_ = json.Unmarshal(raw, &depPrivToShared)

	resp, raw = doJSON(t, bobClient, http.MethodGet, base+"/dependencies", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("bob list deps = %d (%s)", resp.StatusCode, raw)
	}
	var bobDepList struct {
		Dependencies []item.Dependency `json:"dependencies"`
	}
	_ = json.Unmarshal(raw, &bobDepList)
	for _, d := range bobDepList.Dependencies {
		if d.ID == depPrivToShared.ID {
			t.Fatalf("privacy leak: bob saw alice's private->shared dependency!")
		}
	}
	if len(bobDepList.Dependencies) != 2 {
		t.Fatalf("bob expected 2 visible shared deps, got %d", len(bobDepList.Dependencies))
	}

	// Bob checking itemA detail must NOT see alicePrivate in dependencies_in
	resp, raw = doJSON(t, bobClient, http.MethodGet, base+"/items/"+itemA.ID.String(), nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("bob get itemA detail = %d", resp.StatusCode)
	}
	var bobItemADetail item.Detail
	_ = json.Unmarshal(raw, &bobItemADetail)
	if len(bobItemADetail.DependenciesIn) != 0 {
		t.Fatalf("privacy leak: bob saw %d hidden predecessors on itemA", len(bobItemADetail.DependenciesIn))
	}
	if len(bobItemADetail.DependenciesOut) != 1 {
		t.Fatalf("bob expected 1 successor on itemA, got %d", len(bobItemADetail.DependenciesOut))
	}

	// Bob cannot delete Alice's private->shared dependency -> 404
	resp, _ = doJSON(t, bobClient, http.MethodDelete, base+"/dependencies/"+depPrivToShared.ID.String(), nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("bob delete private->shared dep = %d, want 404", resp.StatusCode)
	}

	// 5. Cascade reschedule dry_run + atomic commit.
	// Move A from Dec 5-7 to Dec 9-11 -> B (7-9) shifts to 11-13, C milestone (10) shifts to 13!
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/items/"+itemA.ID.String()+"/reschedule", map[string]any{
		"start_at":           day(9),
		"due_at":             day(11),
		"cascade_dependents": true,
		"dry_run":            true,
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("dry_run reschedule = %d (%s)", resp.StatusCode, raw)
	}
	var dryRes item.RescheduleResult
	_ = json.Unmarshal(raw, &dryRes)
	if !dryRes.DryRun || len(dryRes.Cascaded) != 2 {
		t.Fatalf("expected dry_run=true with 2 cascaded items, got %+v", dryRes)
	}

	// Verify DB was NOT modified by dry_run
	resp, raw = doJSON(t, aliceClient, http.MethodGet, base+"/items/"+itemB.ID.String(), nil)
	var bAfterDry item.Detail
	_ = json.Unmarshal(raw, &bAfterDry)
	if !bAfterDry.StartAt.Equal(day(7)) {
		t.Fatalf("dry_run mutated DB: itemB start_at = %v, want Dec 7", bAfterDry.StartAt)
	}

	// Now commit with cascade_dependents=true
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/items/"+itemA.ID.String()+"/reschedule", map[string]any{
		"start_at":           day(9),
		"due_at":             day(11),
		"cascade_dependents": true,
		"dry_run":            false,
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("commit reschedule = %d (%s)", resp.StatusCode, raw)
	}
	var commitRes item.RescheduleResult
	_ = json.Unmarshal(raw, &commitRes)
	if commitRes.DryRun || len(commitRes.Cascaded) != 2 {
		t.Fatalf("expected committed cascade of 2 items, got %+v", commitRes)
	}

	// Verify B and C updated atomically in DB
	resp, raw = doJSON(t, bobClient, http.MethodGet, base+"/items/"+itemB.ID.String(), nil)
	var bAfterCommit item.Detail
	_ = json.Unmarshal(raw, &bAfterCommit)
	if !bAfterCommit.StartAt.Equal(day(11)) || !bAfterCommit.DueAt.Equal(day(13)) {
		t.Fatalf("itemB expected Dec 11-13, got %v - %v", bAfterCommit.StartAt, bAfterCommit.DueAt)
	}
	resp, raw = doJSON(t, aliceClient, http.MethodGet, base+"/items/"+itemC.ID.String(), nil)
	var cAfterCommit item.Detail
	_ = json.Unmarshal(raw, &cAfterCommit)
	if cAfterCommit.DueAt == nil || !cAfterCommit.DueAt.Equal(day(13)) {
		t.Fatalf("itemC expected Dec 13, got %v", cAfterCommit.DueAt)
	}

	// 6. Drop unscheduled fuzzy pool item onto Dec 8 -> automatically switches to date_only + todo
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/items/"+fuzzyPoolItem.ID.String()+"/reschedule", map[string]any{
		"start_at": day(8),
		"due_at":   day(8).Add(9 * time.Hour),
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("reschedule fuzzy pool item = %d (%s)", resp.StatusCode, raw)
	}
	var poolRes item.RescheduleResult
	_ = json.Unmarshal(raw, &poolRes)
	if poolRes.Item.Status != item.StatusTodo || poolRes.Item.TimePrecision != item.PrecisionDateOnly {
		t.Fatalf("expected pool item to become todo + date_only, got status=%s precision=%s", poolRes.Item.Status, poolRes.Item.TimePrecision)
	}

	// 7. Bob can delete shared dependency A->B -> 204
	resp, _ = doJSON(t, bobClient, http.MethodDelete, base+"/dependencies/"+depAB.ID.String(), nil)
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("bob delete shared dep A->B = %d, want 204", resp.StatusCode)
	}
}
