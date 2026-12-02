package httpx_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/auth"
	"github.com/cuihe500/time-viewer/server/internal/item"
	"github.com/cuihe500/time-viewer/server/internal/project"
	"github.com/google/uuid"
)

func registerUserForItemsTest(
	t *testing.T,
	base string,
	adminClient *http.Client,
	client *http.Client,
	username string,
	displayName string,
	isFirst bool,
) auth.User {
	t.Helper()

	payload := map[string]any{
		"username":     username,
		"display_name": displayName,
		"password":     "strong-pass-123",
	}
	if !isFirst {
		resp, raw := doJSON(t, adminClient, http.MethodPost, base+"/auth/invites", map[string]any{
			"note": "for " + username,
		})
		if resp.StatusCode != http.StatusCreated {
			t.Fatalf("create invite for %s = %d (%s), want 201", username, resp.StatusCode, raw)
		}
		var inv auth.SystemInvite
		if err := json.Unmarshal(raw, &inv); err != nil {
			t.Fatalf("unmarshal invite: %v", err)
		}
		payload["invite_code"] = inv.Code
	}

	resp, raw := doJSON(t, client, http.MethodPost, base+"/auth/register", payload)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("register %s = %d (%s), want 201", username, resp.StatusCode, raw)
	}
	var out struct {
		User auth.User `json:"user"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("unmarshal user %s: %v", username, err)
	}
	return out.User
}

func TestS2ItemsIsolationSubtasksBatchAndComments(t *testing.T) {
	ts, _ := setupIsolatedTestServer(t)
	base := ts.URL + "/api/v1"

	anonClient := newTestClient(t)
	aliceClient := newTestClient(t)
	bobClient := newTestClient(t)
	charlieClient := newTestClient(t)

	// Unauthenticated access rejected
	resp, _ := doJSON(t, anonClient, http.MethodGet, base+"/items", nil)
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unauthenticated GET /items = %d, want 401", resp.StatusCode)
	}

	alice := registerUserForItemsTest(t, base, aliceClient, aliceClient, "alice", "爱丽丝", true)
	bob := registerUserForItemsTest(t, base, aliceClient, bobClient, "bob", "鲍勃", false)
	charlie := registerUserForItemsTest(t, base, aliceClient, charlieClient, "charlie", "查理", false)

	// Get Alice's default personal project
	resp, raw := doJSON(t, aliceClient, http.MethodGet, base+"/projects", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("alice list projects = %d (%s)", resp.StatusCode, raw)
	}
	var projList struct {
		Projects []project.Project `json:"projects"`
	}
	_ = json.Unmarshal(raw, &projList)
	alicePersonalID := projList.Projects[0].ID

	// Alice creates a shared project and Bob joins; Charlie stays outside
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/projects", map[string]any{
		"name":      "杭州周末旅行",
		"color":     "#6cb095",
		"is_shared": true,
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create shared project = %d (%s)", resp.StatusCode, raw)
	}
	var sharedProj project.Project
	_ = json.Unmarshal(raw, &sharedProj)

	resp, raw = doJSON(t, bobClient, http.MethodPost, base+"/projects/join", map[string]any{
		"invite_code": *sharedProj.InviteCode,
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("bob join shared project = %d (%s)", resp.StatusCode, raw)
	}

	// 1. Alice creates a fuzzy-time private item (default project, auto unscheduled)
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/items", map[string]any{
		"title":            "预约年度体检",
		"type":             "task",
		"time_precision":   "fuzzy",
		"fuzzy_time_label": "下周弹性",
		"tags":             []string{"健康", "生活", "健康"},
		"is_starred":       true,
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("alice create private item = %d (%s), want 201", resp.StatusCode, raw)
	}
	var alicePrivateItem item.Item
	if err := json.Unmarshal(raw, &alicePrivateItem); err != nil {
		t.Fatalf("unmarshal private item: %v", err)
	}
	if alicePrivateItem.ProjectID != alicePersonalID ||
		alicePrivateItem.Status != item.StatusUnscheduled ||
		alicePrivateItem.TimePrecision != item.PrecisionFuzzy ||
		alicePrivateItem.FuzzyTimeLabel != "下周弹性" ||
		len(alicePrivateItem.Tags) != 2 {
		t.Fatalf("unexpected created private item: %+v", alicePrivateItem)
	}

	// 2. Private space isolation matrix: Bob must NEVER see, read, edit, delete, comment, subtask, or batch Alice's private item
	resp, raw = doJSON(t, bobClient, http.MethodGet, base+"/items", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("bob list items = %d (%s)", resp.StatusCode, raw)
	}
	var bobList struct {
		Items []item.Item `json:"items"`
	}
	_ = json.Unmarshal(raw, &bobList)
	if len(bobList.Items) != 0 {
		t.Fatalf("bob saw unexpected items: %+v", bobList.Items)
	}

	resp, _ = doJSON(t, bobClient, http.MethodGet, fmt.Sprintf("%s/items/%s", base, alicePrivateItem.ID), nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("bob GET alice private item = %d, want 404", resp.StatusCode)
	}
	resp, _ = doJSON(t, bobClient, http.MethodPatch, fmt.Sprintf("%s/items/%s", base, alicePrivateItem.ID), map[string]any{"title": "hacked"})
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("bob PATCH alice private item = %d, want 404", resp.StatusCode)
	}
	resp, _ = doJSON(t, bobClient, http.MethodDelete, fmt.Sprintf("%s/items/%s", base, alicePrivateItem.ID), nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("bob DELETE alice private item = %d, want 404", resp.StatusCode)
	}
	resp, _ = doJSON(t, bobClient, http.MethodPost, fmt.Sprintf("%s/items/%s/comments", base, alicePrivateItem.ID), map[string]any{"content": "peek"})
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("bob comment on alice private item = %d, want 404", resp.StatusCode)
	}
	resp, _ = doJSON(t, bobClient, http.MethodPost, base+"/items", map[string]any{
		"title":     "sneaky subtask",
		"parent_id": alicePrivateItem.ID,
	})
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("bob subtask under alice private item = %d, want 404", resp.StatusCode)
	}
	resp, _ = doJSON(t, bobClient, http.MethodPost, base+"/items/batch", map[string]any{
		"item_ids": []uuid.UUID{alicePrivateItem.ID},
		"action":   "delete",
	})
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("bob batch delete alice private item = %d, want 404", resp.StatusCode)
	}

	// 3. Shared project collaboration + invalid assignee / invalid date range guards
	startAt := time.Date(2026, 12, 5, 9, 0, 0, 0, time.UTC)
	dueAt := time.Date(2026, 12, 5, 18, 0, 0, 0, time.UTC)

	// Invalid date range (start > due) -> 400
	resp, _ = doJSON(t, aliceClient, http.MethodPost, base+"/items", map[string]any{
		"project_id": sharedProj.ID,
		"title":      "时间倒挂测试",
		"start_at":   dueAt,
		"due_at":     startAt,
	})
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("start_at > due_at = %d, want 400", resp.StatusCode)
	}

	// Assign to non-member Charlie -> 400
	resp, _ = doJSON(t, aliceClient, http.MethodPost, base+"/items", map[string]any{
		"project_id":  sharedProj.ID,
		"title":       "非法指派测试",
		"assignee_id": charlie.ID,
	})
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("assign to non-member charlie = %d, want 400", resp.StatusCode)
	}

	// Valid shared project item assigned to Bob
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/items", map[string]any{
		"project_id":  sharedProj.ID,
		"assignee_id": bob.ID,
		"type":        "task",
		"priority":    1,
		"title":       "预订杭州高铁票与西湖酒店",
		"start_at":    startAt,
		"due_at":      dueAt,
		"tags":        []string{"出行"},
		"ai_meta":     map[string]any{"location": "杭州东站", "source_snippet": "周五下班直接坐高铁去杭州"},
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create shared item = %d (%s), want 201", resp.StatusCode, raw)
	}
	var sharedItem item.Item
	_ = json.Unmarshal(raw, &sharedItem)
	if sharedItem.Assignee == nil || sharedItem.Assignee.UserID != bob.ID || sharedItem.Status != item.StatusTodo {
		t.Fatalf("unexpected shared item: %+v", sharedItem)
	}

	// Non-member Charlie cannot access shared item (404)
	resp, _ = doJSON(t, charlieClient, http.MethodGet, fmt.Sprintf("%s/items/%s", base, sharedItem.ID), nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("charlie GET shared item = %d, want 404", resp.StatusCode)
	}

	// Bob adds a subtask under sharedItem; nesting a grandchild must fail (400)
	resp, raw = doJSON(t, bobClient, http.MethodPost, base+"/items", map[string]any{
		"parent_id":   sharedItem.ID,
		"assignee_id": bob.ID,
		"title":       "查周五晚高铁余票",
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("bob create subtask = %d (%s), want 201", resp.StatusCode, raw)
	}
	var subtask item.Item
	_ = json.Unmarshal(raw, &subtask)
	if subtask.ProjectID != sharedProj.ID {
		t.Fatalf("subtask should inherit parent project_id, got %s", subtask.ProjectID)
	}

	resp, _ = doJSON(t, bobClient, http.MethodPost, base+"/items", map[string]any{
		"parent_id": subtask.ID,
		"title":     "不允许的二级子任务",
	})
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("nested grandchild subtask = %d, want 400", resp.StatusCode)
	}

	// Subtask cannot be moved individually to another project (400)
	resp, _ = doJSON(t, aliceClient, http.MethodPatch, fmt.Sprintf("%s/items/%s", base, subtask.ID), map[string]any{
		"project_id": alicePersonalID,
	})
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("move subtask individually = %d, want 400", resp.StatusCode)
	}

	// Completion transition + explicit null clearing
	resp, raw = doJSON(t, bobClient, http.MethodPatch, fmt.Sprintf("%s/items/%s", base, subtask.ID), map[string]any{
		"status": "done",
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("mark subtask done = %d (%s)", resp.StatusCode, raw)
	}
	var doneSub item.Item
	_ = json.Unmarshal(raw, &doneSub)
	if doneSub.CompletedAt == nil || doneSub.Progress != 100 {
		t.Fatalf("expected completed_at & progress=100, got %+v", doneSub)
	}

	// Check parent detail aggregates subtask_total=1, subtask_done=1
	resp, raw = doJSON(t, aliceClient, http.MethodGet, fmt.Sprintf("%s/items/%s", base, sharedItem.ID), nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET shared item detail = %d (%s)", resp.StatusCode, raw)
	}
	var detail item.Detail
	_ = json.Unmarshal(raw, &detail)
	if detail.SubtaskTotal != 1 || detail.SubtaskDone != 1 || len(detail.Subtasks) != 1 {
		t.Fatalf("unexpected detail subtask counts: total=%d done=%d len=%d", detail.SubtaskTotal, detail.SubtaskDone, len(detail.Subtasks))
	}

	// Explicit null clears due_at and assignee_id; reopening clears completed_at
	resp, raw = doJSON(t, bobClient, http.MethodPatch, fmt.Sprintf("%s/items/%s", base, subtask.ID), map[string]any{
		"status":      "todo",
		"assignee_id": nil,
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("reopen & unassign subtask = %d (%s)", resp.StatusCode, raw)
	}
	var reopenedSub item.Item
	_ = json.Unmarshal(raw, &reopenedSub)
	if reopenedSub.CompletedAt != nil || reopenedSub.Progress != 0 || reopenedSub.AssigneeID != nil {
		t.Fatalf("unexpected reopened subtask: %+v", reopenedSub)
	}

	// 4. Comments permission matrix: Alice comments, Bob comments; Bob cannot delete Alice's comment (403); Owner Alice can delete Bob's comment (204)
	resp, raw = doJSON(t, aliceClient, http.MethodPost, fmt.Sprintf("%s/items/%s/comments", base, sharedItem.ID), map[string]any{
		"content": "记得选靠西湖这边的酒店",
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("alice create comment = %d (%s)", resp.StatusCode, raw)
	}
	var aliceComment item.Comment
	_ = json.Unmarshal(raw, &aliceComment)

	resp, raw = doJSON(t, bobClient, http.MethodPost, fmt.Sprintf("%s/items/%s/comments", base, sharedItem.ID), map[string]any{
		"content": "收到，我今晚看几家发你",
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("bob create comment = %d (%s)", resp.StatusCode, raw)
	}
	var bobComment item.Comment
	_ = json.Unmarshal(raw, &bobComment)

	resp, _ = doJSON(t, bobClient, http.MethodDelete, fmt.Sprintf("%s/items/%s/comments/%s", base, sharedItem.ID, aliceComment.ID), nil)
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("editor bob delete owner comment = %d, want 403", resp.StatusCode)
	}
	resp, _ = doJSON(t, charlieClient, http.MethodDelete, fmt.Sprintf("%s/items/%s/comments/%s", base, sharedItem.ID, aliceComment.ID), nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("non-member charlie delete comment = %d, want 404", resp.StatusCode)
	}
	resp, _ = doJSON(t, aliceClient, http.MethodDelete, fmt.Sprintf("%s/items/%s/comments/%s", base, sharedItem.ID, bobComment.ID), nil)
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("owner alice delete bob comment = %d, want 204", resp.StatusCode)
	}

	// 5. Move parent item from shared project to Alice's personal project:
	//    subtask must move along, and Bob (non-member of Alice's personal space) must be auto-unassigned!
	resp, raw = doJSON(t, aliceClient, http.MethodPatch, fmt.Sprintf("%s/items/%s", base, sharedItem.ID), map[string]any{
		"project_id": alicePersonalID,
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("move shared item to personal = %d (%s)", resp.StatusCode, raw)
	}
	var movedItem item.Item
	_ = json.Unmarshal(raw, &movedItem)
	if movedItem.ProjectID != alicePersonalID || movedItem.AssigneeID != nil {
		t.Fatalf("moved item should be in personal project with nil assignee, got %+v", movedItem)
	}
	// Bob can no longer see either parent or subtask
	resp, _ = doJSON(t, bobClient, http.MethodGet, fmt.Sprintf("%s/items/%s", base, sharedItem.ID), nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("bob GET moved parent = %d, want 404", resp.StatusCode)
	}
	resp, _ = doJSON(t, bobClient, http.MethodGet, fmt.Sprintf("%s/items/%s", base, subtask.ID), nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("bob GET moved subtask = %d, want 404", resp.StatusCode)
	}

	// 6. Filtering + Batch update + Batch atomic rollback + Cascade delete
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/items", map[string]any{
		"project_id":  sharedProj.ID,
		"type":        "followup",
		"title":       "等老王发接口文档",
		"waiting_for": "老王",
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create followup item = %d (%s)", resp.StatusCode, raw)
	}
	var followupItem item.Item
	_ = json.Unmarshal(raw, &followupItem)
	if followupItem.Status != item.StatusWaiting || followupItem.WaitingFor != "老王" {
		t.Fatalf("unexpected followup item: %+v", followupItem)
	}

	// Filter by scope=shared & type=followup & q=老王
	resp, raw = doJSON(t, aliceClient, http.MethodGet, base+"/items?scope=shared&type=followup&q=%E8%80%81%E7%8E%8B", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("filtered list = %d (%s)", resp.StatusCode, raw)
	}
	var filtered struct {
		Items []item.Item `json:"items"`
	}
	_ = json.Unmarshal(raw, &filtered)
	if len(filtered.Items) != 1 || filtered.Items[0].ID != followupItem.ID {
		t.Fatalf("expected 1 followup match, got %+v", filtered.Items)
	}

	// Batch atomic rollback: Bob tries to batch update one visible shared item + one forbidden Alice private item -> 404 and NO partial update
	resp, _ = doJSON(t, bobClient, http.MethodPost, base+"/items/batch", map[string]any{
		"item_ids": []uuid.UUID{followupItem.ID, alicePrivateItem.ID},
		"action":   "update",
		"patch":    map[string]any{"status": "done"},
	})
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("mixed unauthorized batch = %d, want 404", resp.StatusCode)
	}
	// Verify followupItem remained waiting (rolled back)
	resp, raw = doJSON(t, bobClient, http.MethodGet, fmt.Sprintf("%s/items/%s", base, followupItem.ID), nil)
	var checkFollowup item.Detail
	_ = json.Unmarshal(raw, &checkFollowup)
	if checkFollowup.Status != item.StatusWaiting {
		t.Fatalf("expected rollback to keep status=waiting, got %q", checkFollowup.Status)
	}

	// Valid batch update by Alice: mark private + moved items done
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/items/batch", map[string]any{
		"item_ids": []uuid.UUID{alicePrivateItem.ID, sharedItem.ID},
		"action":   "update",
		"patch":    map[string]any{"status": "done"},
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("alice batch update = %d (%s)", resp.StatusCode, raw)
	}
	var batchRes item.BatchResult
	_ = json.Unmarshal(raw, &batchRes)
	if batchRes.AffectedCount != 2 || len(batchRes.Items) != 2 {
		t.Fatalf("unexpected batch result: %+v", batchRes)
	}

	// Delete parent item cascades to subtask
	resp, _ = doJSON(t, aliceClient, http.MethodDelete, fmt.Sprintf("%s/items/%s", base, sharedItem.ID), nil)
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("delete parent item = %d, want 204", resp.StatusCode)
	}
	resp, _ = doJSON(t, aliceClient, http.MethodGet, fmt.Sprintf("%s/items/%s", base, subtask.ID), nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("subtask should be cascade deleted, got %d", resp.StatusCode)
	}

	_ = alice
}
