package ai

import (
	"testing"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/item"
	"github.com/google/uuid"
)

func testDecompositionContext(t *testing.T) (DecompositionContext, uuid.UUID, uuid.UUID, uuid.UUID, uuid.UUID) {
	t.Helper()
	aliceID := uuid.New()
	bobID := uuid.New()
	personalProjID := uuid.New()
	sharedProjID := uuid.New()

	loc, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		loc = time.FixedZone("CST", 8*3600)
	}

	ctx := DecompositionContext{
		Now:              time.Date(2026, 12, 3, 15, 0, 0, 0, loc),
		Timezone:         "Asia/Shanghai",
		CurrentUserID:    aliceID,
		CurrentUserName:  "爱丽丝",
		DefaultProjectID: personalProjID,
		Projects: []ContextProject{
			{
				ID:        personalProjID,
				Name:      "个人日常",
				IsShared:  false,
				IsDefault: true,
				Members: []ContextMember{
					{UserID: aliceID, Username: "alice", DisplayName: "爱丽丝"},
				},
			},
			{
				ID:        sharedProjID,
				Name:      "杭州旅行",
				IsShared:  true,
				IsDefault: false,
				Members: []ContextMember{
					{UserID: aliceID, Username: "alice", DisplayName: "爱丽丝"},
					{UserID: bobID, Username: "bob", DisplayName: "鲍勃"},
				},
			},
		},
	}
	return ctx, aliceID, bobID, personalProjID, sharedProjID
}

func TestParseAndSanitizeCapturePreview(t *testing.T) {
	dctx, aliceID, bobID, personalProjID, sharedProjID := testDecompositionContext(t)
	unauthorizedProjID := uuid.New()

	tests := []struct {
		name      string
		raw       string
		wantErr   bool
		checkFunc func(t *testing.T, p *CapturePreview)
	}{
		{
			name: "clean json with shared routing and assignee matching",
			raw: `{
				"intent": "create",
				"summary": "识别出 1 条共同旅行任务",
				"items": [
					{
						"temp_id": "t1",
						"type": "task",
						"title": "订杭州高铁票",
						"description": "周五晚出发",
						"priority": 1,
						"suggested_project_id": "` + sharedProjID.String() + `",
						"visibility_hint": "shared_project",
						"assignee_hint": "鲍勃",
						"time_precision": "exact",
						"start_at": "2026-12-04T19:00:00+08:00",
						"due_at": "2026-12-04T21:00:00+08:00",
						"subtasks": ["查余票", "  ", "付款"],
						"tags": ["出行", "出行", "高铁"],
						"location": "杭州东站",
						"remind_at": "2026-12-04T18:00:00+08:00"
					}
				]
			}`,
			checkFunc: func(t *testing.T, p *CapturePreview) {
				if len(p.Items) != 1 {
					t.Fatalf("items len = %d, want 1", len(p.Items))
				}
				it := p.Items[0]
				if it.ProjectID != sharedProjID || it.ProjectDowngraded {
					t.Fatalf("expected shared project without downgrade, got project=%s downgraded=%v", it.ProjectID, it.ProjectDowngraded)
				}
				if it.AssigneeID == nil || *it.AssigneeID != bobID {
					t.Fatalf("expected assignee bobID=%s, got %v", bobID, it.AssigneeID)
				}
				if len(it.Subtasks) != 2 || it.Subtasks[0] != "查余票" || it.Subtasks[1] != "付款" {
					t.Fatalf("unexpected subtasks: %#v", it.Subtasks)
				}
				if len(it.Tags) != 2 {
					t.Fatalf("expected deduplicated tags, got %#v", it.Tags)
				}
				if it.AIMeta["location"] != "杭州东站" {
					t.Fatalf("expected location in ai_meta, got %#v", it.AIMeta)
				}
			},
		},
		{
			name: "markdown fenced dirty json with unauthorized project downgraded to personal",
			raw: "好的，这是为您拆解的结果：\n```json\n" + `{
				"intent": "create",
				"summary": "隐私与越权测试",
				"items": [
					{
						"temp_id": "",
						"type": "invalid_enum_type",
						"title": "去医院做体检",
						"priority": 99,
						"suggested_project_id": "` + unauthorizedProjID.String() + `",
						"visibility_hint": "shared_project",
						"assignee_hint": "self",
						"time_precision": "fuzzy",
						"fuzzy_time_label": "下周抽空",
						"due_at": "2026-12-10T18:00:00+08:00"
					}
				]
			}` + "\n```\n希望能帮到你！",
			checkFunc: func(t *testing.T, p *CapturePreview) {
				if len(p.Items) != 1 {
					t.Fatalf("items len = %d, want 1", len(p.Items))
				}
				it := p.Items[0]
				if it.ProjectID != personalProjID {
					t.Fatalf("expected downgrade to personal project %s, got %s", personalProjID, it.ProjectID)
				}
				if !it.ProjectDowngraded {
					t.Fatalf("expected project_downgraded=true for unauthorized project id")
				}
				if it.VisibilityHint != VisibilityPrivate {
					t.Fatalf("expected visibility_hint=private after downgrade, got %q", it.VisibilityHint)
				}
				if it.Type != item.TypeTask {
					t.Fatalf("expected invalid type fallback to task, got %q", it.Type)
				}
				if it.Priority != 3 {
					t.Fatalf("expected priority clamped to 3, got %d", it.Priority)
				}
				if it.TimePrecision != item.PrecisionFuzzy || it.FuzzyTimeLabel != "下周抽空" {
					t.Fatalf("expected fuzzy time preserved, got precision=%q label=%q", it.TimePrecision, it.FuzzyTimeLabel)
				}
				// Fuzzy time must NOT fabricate hard due_at; move any model due_at into ai_meta.suggested_due_at
				if it.DueAt != nil || it.StartAt != nil {
					t.Fatalf("fuzzy time must not keep hard start_at/due_at: start=%v due=%v", it.StartAt, it.DueAt)
				}
				if it.Status != item.StatusUnscheduled {
					t.Fatalf("fuzzy item status = %q, want unscheduled", it.Status)
				}
				if _, ok := it.AIMeta["suggested_due_at"]; !ok {
					t.Fatalf("expected suggested_due_at preserved in ai_meta, got %#v", it.AIMeta)
				}
				if it.AssigneeID == nil || *it.AssigneeID != aliceID {
					t.Fatalf("expected self assignee %s, got %v", aliceID, it.AssigneeID)
				}
			},
		},
		{
			name: "private visibility hint overrides shared project id to protect privacy",
			raw: `{
				"intent": "create",
				"summary": "私密隔离",
				"items": [
					{
						"temp_id": "t1",
						"type": "followup",
						"title": "等老王发接口文档",
						"suggested_project_id": "` + sharedProjID.String() + `",
						"visibility_hint": "private",
						"waiting_for": "老王",
						"time_precision": "fuzzy",
						"fuzzy_time_label": "本周内"
					}
				]
			}`,
			checkFunc: func(t *testing.T, p *CapturePreview) {
				it := p.Items[0]
				if it.ProjectID != personalProjID || !it.ProjectDowngraded {
					t.Fatalf("private visibility_hint pointing to shared project must downgrade to personal, got proj=%s downgraded=%v", it.ProjectID, it.ProjectDowngraded)
				}
				if it.Status != item.StatusWaiting {
					t.Fatalf("followup status = %q, want waiting", it.Status)
				}
				if it.WaitingFor != "老王" {
					t.Fatalf("waiting_for = %q, want 老王", it.WaitingFor)
				}
			},
		},
		{
			name: "inverted start_at > due_at sanitized safely",
			raw: `{
				"intent": "create",
				"summary": "时间倒挂修复",
				"items": [
					{
						"temp_id": "t1",
						"type": "event",
						"title": "评审会议",
						"time_precision": "exact",
						"start_at": "2026-12-05T16:00:00+08:00",
						"due_at": "2026-12-05T14:00:00+08:00"
					}
				]
			}`,
			checkFunc: func(t *testing.T, p *CapturePreview) {
				it := p.Items[0]
				if it.StartAt != nil && it.DueAt != nil && it.StartAt.After(*it.DueAt) {
					t.Fatalf("start_at must not be after due_at after sanitization")
				}
				if it.DueAt == nil {
					t.Fatalf("expected valid timestamp kept")
				}
			},
		},
		{
			name:    "broken non-json fails cleanly",
			raw:     "抱歉，我无法理解这段话。",
			wantErr: true,
		},
		{
			name:    "empty items fails cleanly",
			raw:     `{"intent":"create","summary":"空","items":[{"title":"   "}]}`,
			wantErr: true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			preview, err := ParseAndSanitizeCapturePreview(tc.raw, dctx)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error, got preview=%+v", preview)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if tc.checkFunc != nil {
				tc.checkFunc(t, preview)
			}
		})
	}
}
