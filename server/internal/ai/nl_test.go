package ai

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/item"
	"github.com/google/uuid"
)

func TestOpenAICompatibleLLMMultimodalImageRequest(t *testing.T) {
	var captured map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &captured)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"model": "mock-vlm",
			"choices": [{"message": {"role": "assistant", "content": "{\"intent\":\"create\",\"summary\":\"识别到1张车票\",\"items\":[{\"temp_id\":\"t1\",\"type\":\"event\",\"title\":\"高铁 G123\",\"time_precision\":\"exact\"}]}"}}]
		}`))
	}))
	defer srv.Close()

	client := NewOpenAICompatibleLLM(ResolvedProviderConfig{
		Capability:   CapabilityVLM,
		ProviderType: ProviderTypeOpenAICompatible,
		BaseURL:      srv.URL + "/v1",
		Model:        "mock-vlm",
		APIKey:       "vlm-key",
	}, srv.Client())

	resp, err := client.ChatStructured(context.Background(), ChatRequest{
		SystemPrompt: "sys",
		UserPrompt:   "请识别车票",
		ImageDataURL: "data:image/png;base64,AAAA",
	})
	if err != nil {
		t.Fatalf("ChatStructured with image failed: %v", err)
	}
	if resp.Model != "mock-vlm" {
		t.Fatalf("model = %q, want mock-vlm", resp.Model)
	}
	msgs, ok := captured["messages"].([]any)
	if !ok || len(msgs) != 2 {
		t.Fatalf("expected 2 messages, got %#v", captured["messages"])
	}
	userMsg := msgs[1].(map[string]any)
	parts, ok := userMsg["content"].([]any)
	if !ok || len(parts) != 2 {
		t.Fatalf("expected multimodal content array with 2 parts, got %#v", userMsg["content"])
	}
	imgPart := parts[1].(map[string]any)
	if imgPart["type"] != "image_url" {
		t.Fatalf("expected image_url part, got %#v", imgPart)
	}
}

func TestValidateImageMeta(t *testing.T) {
	cases := []struct {
		name        string
		filename    string
		contentType string
		wantErr     bool
	}{
		{"png ext", "ticket.png", "application/octet-stream", false},
		{"jpeg ext", "chat.JPG", "", false},
		{"webp mime", "clipboard", "image/webp", false},
		{"svg rejected", "evil.svg", "image/svg+xml", true},
		{"pdf rejected", "doc.pdf", "application/pdf", true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, _, err := ValidateImageMeta(tc.filename, tc.contentType)
			if (err != nil) != tc.wantErr {
				t.Fatalf("ValidateImageMeta(%q, %q) err=%v, wantErr=%v", tc.filename, tc.contentType, err, tc.wantErr)
			}
		})
	}
}

func TestSanitizeUpdatePatchesSecurityAndDiffs(t *testing.T) {
	loc := resolveLocation("Asia/Shanghai")
	allowedID := uuid.New()
	foreignID := uuid.New()
	oldStart := time.Date(2026, 12, 5, 10, 0, 0, 0, loc)
	oldDue := time.Date(2026, 12, 5, 11, 0, 0, 0, loc)

	candidates := map[uuid.UUID]item.Item{
		allowedID: {
			ID:            allowedID,
			Title:         "和老王对齐方案",
			Status:        item.StatusTodo,
			Priority:      2,
			TimePrecision: item.PrecisionExact,
			StartAt:       &oldStart,
			DueAt:         &oldDue,
			Project:       item.ProjectSummary{Name: "工作与日程"},
		},
	}

	rawLLM := "```json\n" + `{
		"summary": "已将会议推迟到次日下午两点并提升为 P0",
		"patches": [
			{
				"item_id": "` + foreignID.String() + `",
				"reason": "越权幻觉 ID",
				"changes": {"status": "done"}
			},
			{
				"item_id": "` + allowedID.String() + `",
				"reason": "用户要求推迟并设为高优",
				"changes": {
					"start_at": "2026-12-06T14:00:00+08:00",
					"priority": 0,
					"status": "invalid_status_ignored"
				}
			}
		]
	}` + "\n```"

	preview, err := SanitizeUpdatePatches(rawLLM, candidates, loc)
	if err != nil {
		t.Fatalf("SanitizeUpdatePatches failed: %v", err)
	}
	if len(preview.Patches) != 1 {
		t.Fatalf("expected 1 sanitized patch (foreign ID must be dropped), got %d", len(preview.Patches))
	}
	p := preview.Patches[0]
	if p.ItemID != allowedID {
		t.Fatalf("unexpected item_id: %s", p.ItemID)
	}
	if p.Changes.Status != nil {
		t.Fatalf("invalid status should be ignored, got %q", *p.Changes.Status)
	}
	if p.Changes.Priority == nil || *p.Changes.Priority != 0 {
		t.Fatalf("expected priority=0, got %v", p.Changes.Priority)
	}
	if p.Changes.StartAt == nil || p.Changes.DueAt == nil {
		t.Fatalf("expected both start_at and auto-shifted due_at, got start=%v due=%v", p.Changes.StartAt, p.Changes.DueAt)
	}
	if p.Changes.StartAt.After(*p.Changes.DueAt) {
		t.Fatalf("start_at %v must not be after due_at %v", p.Changes.StartAt, p.Changes.DueAt)
	}
	if len(p.Diffs) < 3 {
		t.Fatalf("expected >= 3 diffs (priority, start_at, due_at), got %d: %#v", len(p.Diffs), p.Diffs)
	}
}

func TestFilterItemsForNLQuery(t *testing.T) {
	loc := resolveLocation("Asia/Shanghai")
	now := time.Date(2026, 12, 4, 11, 0, 0, 0, loc)
	t1 := time.Date(2026, 12, 5, 14, 0, 0, 0, loc)
	tPast := time.Date(2026, 12, 2, 18, 0, 0, 0, loc)

	idWait := uuid.New()
	idShared := uuid.New()
	idOverdue := uuid.New()

	items := []item.Item{
		{
			ID:         idWait,
			Title:      "等老王发接口文档",
			Type:       item.TypeFollowup,
			Status:     item.StatusWaiting,
			Priority:   1,
			WaitingFor: "老王",
			Project:    item.ProjectSummary{Name: "个人空间", IsShared: false},
		},
		{
			ID:       idShared,
			Title:    "预订西湖民宿",
			Type:     item.TypeTask,
			Status:   item.StatusTodo,
			Priority: 1,
			StartAt:  &t1,
			DueAt:    &t1,
			Project:  item.ProjectSummary{Name: "杭州周末旅行", IsShared: true},
			Assignee: &item.UserSummary{DisplayName: "顾明", Username: "demo_bob"},
		},
		{
			ID:       idOverdue,
			Title:    "提交月度报销单",
			Type:     item.TypeTask,
			Status:   item.StatusTodo,
			Priority: 2,
			DueAt:    &tPast,
			Project:  item.ProjectSummary{Name: "个人空间", IsShared: false},
		},
	}

	// 1. Waiting only
	waitRes := FilterItemsForNLQuery(items, NLQueryFilter{Scope: item.ScopeAll, OnlyWaiting: true}, now, loc, nil)
	if len(waitRes) != 1 || waitRes[0].ID != idWait {
		t.Fatalf("waiting filter expected [idWait], got %#v", waitRes)
	}

	// 2. Shared + person
	sharedRes := FilterItemsForNLQuery(items, NLQueryFilter{Scope: item.ScopeShared, PersonName: "顾明"}, now, loc, nil)
	if len(sharedRes) != 1 || sharedRes[0].ID != idShared {
		t.Fatalf("shared+person filter expected [idShared], got %#v", sharedRes)
	}

	// 3. Overdue only
	overdueRes := FilterItemsForNLQuery(items, NLQueryFilter{Scope: item.ScopeAll, OnlyOverdue: true}, now, loc, nil)
	if len(overdueRes) != 1 || overdueRes[0].ID != idOverdue {
		t.Fatalf("overdue filter expected [idOverdue], got %#v", overdueRes)
	}

	// 4. Date window matching Dec 5 only
	dateRes := FilterItemsForNLQuery(items, NLQueryFilter{Scope: item.ScopeAll, DateFrom: "2026-12-05", DateTo: "2026-12-05"}, now, loc, nil)
	if len(dateRes) != 1 || dateRes[0].ID != idShared {
		t.Fatalf("date filter expected [idShared], got %#v", dateRes)
	}
	if !strings.Contains(formatFilterSummary(NLQueryFilter{Scope: item.ScopeShared, OnlyWaiting: true}, 2), "共享项目") {
		t.Fatalf("unexpected filter summary")
	}
}

func TestParseCapturePreviewResilientTitleAliasAndThinkBlock(t *testing.T) {
	projID := uuid.New()
	dctx := DecompositionContext{
		Now:              time.Date(2026, 12, 4, 11, 0, 0, 0, resolveLocation("Asia/Shanghai")),
		Timezone:         "Asia/Shanghai",
		CurrentUserID:    uuid.New(),
		CurrentUserName:  "林浅",
		DefaultProjectID: projID,
		Projects:         []ContextProject{{ID: projID, Name: "个人空间", IsDefault: true}},
	}
	raw := `<think>分析高铁票 {draft: 1}</think>
{"summary":"识别到1条高铁行程","items":[{"type":"event","summary":"乘坐 G7311 高铁上海虹桥→杭州东","start_at":"2026-12-06T09:30:00+08:00","due_at":"2026-12-06T10:25:00+08:00"}]}`

	preview, err := ParseAndSanitizeCapturePreview(raw, dctx)
	if err != nil {
		t.Fatalf("ParseAndSanitizeCapturePreview failed: %v", err)
	}
	if len(preview.Items) != 1 || !strings.Contains(preview.Items[0].Title, "G7311") {
		t.Fatalf("expected title fallback from summary, got %#v", preview.Items)
	}
}
