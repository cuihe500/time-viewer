package httpx_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/ai"
	"github.com/cuihe500/time-viewer/server/internal/auth"
	"github.com/cuihe500/time-viewer/server/internal/db"
	"github.com/cuihe500/time-viewer/server/internal/httpx"
	"github.com/cuihe500/time-viewer/server/internal/item"
	"github.com/cuihe500/time-viewer/server/internal/people"
	"github.com/cuihe500/time-viewer/server/internal/project"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

type s8FakeLLM struct {
	handler func(req ai.ChatRequest) (*ai.ChatResponse, error)
}

func (f *s8FakeLLM) ChatStructured(_ context.Context, req ai.ChatRequest) (*ai.ChatResponse, error) {
	return f.handler(req)
}

type s8FakeFactory struct {
	llm *s8FakeLLM
}

func (f s8FakeFactory) NewLLM(_ ai.ResolvedProviderConfig) (ai.LLMProvider, error) {
	return f.llm, nil
}

func (f s8FakeFactory) NewSTT(_ ai.ResolvedProviderConfig) (ai.STTProvider, error) {
	return nil, fmt.Errorf("stt not used in s8 test")
}

func setupIsolatedS8Server(t *testing.T, llmHandler func(req ai.ChatRequest) (*ai.ChatResponse, error)) *httptest.Server {
	t.Helper()
	dsn := strings.TrimSpace(os.Getenv("TEST_DATABASE_URL"))
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL is not set; skipping real PostgreSQL integration test")
	}

	ctx := context.Background()
	adminPool, err := db.Connect(ctx, dsn)
	if err != nil {
		t.Fatalf("connect test database: %v", err)
	}
	schemaName := fmt.Sprintf("tv_s8_%s", strings.ReplaceAll(uuid.NewString(), "-", "")[:16])
	if _, err := adminPool.Exec(ctx, fmt.Sprintf("CREATE SCHEMA %s", schemaName)); err != nil {
		adminPool.Close()
		t.Fatalf("create schema: %v", err)
	}

	poolCfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		_, _ = adminPool.Exec(ctx, fmt.Sprintf("DROP SCHEMA IF EXISTS %s CASCADE", schemaName))
		adminPool.Close()
		t.Fatalf("parse dsn: %v", err)
	}
	if poolCfg.ConnConfig.RuntimeParams == nil {
		poolCfg.ConnConfig.RuntimeParams = map[string]string{}
	}
	poolCfg.ConnConfig.RuntimeParams["search_path"] = schemaName

	pool, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil {
		_, _ = adminPool.Exec(ctx, fmt.Sprintf("DROP SCHEMA IF EXISTS %s CASCADE", schemaName))
		adminPool.Close()
		t.Fatalf("new pool: %v", err)
	}
	if err := db.Migrate(ctx, pool); err != nil {
		pool.Close()
		_, _ = adminPool.Exec(ctx, fmt.Sprintf("DROP SCHEMA IF EXISTS %s CASCADE", schemaName))
		adminPool.Close()
		t.Fatalf("migrate: %v", err)
	}

	storageDir := t.TempDir()
	authSvc := auth.NewService(pool, auth.Options{AllowOpenRegister: false, SessionTTL: 24 * time.Hour})
	projSvc := project.NewService(pool)
	itemSvc := item.NewService(pool)
	peopleSvc := people.NewService(pool, itemSvc)
	aiSvc := ai.NewService(pool, itemSvc, ai.Options{
		AppSecret:       "s8-test-secret-32-bytes-minimum!",
		StorageDir:      storageDir,
		DefaultTimezone: "Asia/Shanghai",
		Factory:         s8FakeFactory{llm: &s8FakeLLM{handler: llmHandler}},
	})

	ts := httptest.NewServer(httpx.NewRouter(httpx.RouterDeps{
		Version: "test-s8",
		DB:      pool,
		Auth:    authSvc,
		Project: projSvc,
		Item:    itemSvc,
		AI:      aiSvc,
		People:  peopleSvc,
	}))
	t.Cleanup(func() {
		ts.Close()
		pool.Close()
		_, _ = adminPool.Exec(context.Background(), fmt.Sprintf("DROP SCHEMA IF EXISTS %s CASCADE", schemaName))
		adminPool.Close()
	})
	return ts
}

func TestS8MultimodalImageCaptureNLUpdateAndQueryIsolation(t *testing.T) {
	var aliceItemID uuid.UUID
	var bobPrivateItemID uuid.UUID

	fakeHandler := func(req ai.ChatRequest) (*ai.ChatResponse, error) {
		// 1. VLM image capture
		if strings.HasPrefix(req.ImageDataURL, "data:image/png;base64,") {
			if strings.Contains(req.UserPrompt, "Confirm you can receive") {
				return &ai.ChatResponse{Content: "OK", Model: "fake-vlm"}, nil
			}
			return &ai.ChatResponse{
				Model: "fake-vlm",
				Content: `{
					"intent": "create",
					"summary": "从高铁行程截图中识别出 1 条行程安排",
					"items": [{
						"temp_id": "img1",
						"type": "event",
						"title": "高铁 G7305 上海虹桥→杭州东",
						"description": "05车08F，检票口 12B",
						"priority": 1,
						"visibility_hint": "private",
						"time_precision": "exact",
						"start_at": "2026-12-06T09:15:00+08:00",
						"due_at": "2026-12-06T10:10:00+08:00",
						"tags": ["出行"]
					}]
				}`,
			}, nil
		}
		// 2. NL Update: intentionally inject Bob's private item ID alongside Alice's item ID to prove sanitizer drops it!
		if strings.Contains(req.SystemPrompt, "自然语言事项修改助手") {
			return &ai.ChatResponse{
				Model: "fake-llm",
				Content: fmt.Sprintf(`{
					"summary": "已准备将高铁行程标为高优 P0 并完成",
					"patches": [
						{"item_id": "%s", "reason": "越权测试", "changes": {"status": "done"}},
						{"item_id": "%s", "reason": "按指令标记为 P0 并完成", "changes": {"priority": 0, "status": "done"}}
					]
				}`, bobPrivateItemID.String(), aliceItemID.String()),
			}, nil
		}
		// 3. NL Query step 1: parse filter
		if strings.Contains(req.SystemPrompt, "自然语言日程查询解析器") {
			return &ai.ChatResponse{
				Model:   "fake-llm",
				Content: `{"scope":"all","project_name":"","person_name":"","types":[],"statuses":[],"date_from":"","date_to":"","keyword":"机密","only_waiting":false,"only_overdue":false}`,
			}, nil
		}
		// 4. NL Query step 2: warm answer
		return &ai.ChatResponse{
			Model:   "fake-llm",
			Content: "当前未查到符合条件的事项。",
		}, nil
	}

	ts := setupIsolatedS8Server(t, fakeHandler)
	base := ts.URL + "/api/v1"

	aliceClient := newTestClient(t)
	bobClient := newTestClient(t)
	_ = registerUserForItemsTest(t, base, aliceClient, aliceClient, "s8_alice", "Alice", true)
	_ = registerUserForItemsTest(t, base, aliceClient, bobClient, "s8_bob", "Bob", false)

	// Bob creates a private item containing keyword "机密"
	resp, raw := doJSON(t, bobClient, http.MethodPost, base+"/items", map[string]any{
		"title": "Bob的个人机密账单",
		"type":  "task",
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("bob create item = %d (%s)", resp.StatusCode, raw)
	}
	var bobItem item.Item
	_ = json.Unmarshal(raw, &bobItem)
	bobPrivateItemID = bobItem.ID

	// Alice configures LLM & VLM providers
	for _, capName := range []string{"llm", "vlm"} {
		resp, raw = doJSON(t, aliceClient, http.MethodPut, base+"/ai/providers/"+capName, map[string]any{
			"provider_type": "openai_compatible",
			"base_url":      "https://api.example.invalid/v1",
			"model":         "fake-" + capName,
			"api_key":       "sk-secret-value-1234",
			"enabled":       true,
		})
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("upsert %s = %d (%s)", capName, resp.StatusCode, raw)
		}
	}

	// Verify VLM connectivity test succeeds
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/ai/providers/vlm/test", map[string]any{})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("test vlm = %d (%s)", resp.StatusCode, raw)
	}
	var testRes ai.TestProviderResult
	_ = json.Unmarshal(raw, &testRes)
	if !testRes.OK {
		t.Fatalf("expected vlm test ok=true, got %#v", testRes)
	}

	// 1. Alice uploads a valid 1x1 PNG to POST /captures/image
	tinyPNG, _ := base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=")
	var mp bytes.Buffer
	mw := multipart.NewWriter(&mp)
	fw, _ := mw.CreateFormFile("image", "ticket.png")
	_, _ = fw.Write(tinyPNG)
	_ = mw.WriteField("hint", "高铁车票截图")
	_ = mw.WriteField("timezone", "Asia/Shanghai")
	_ = mw.Close()

	req, _ := http.NewRequest(http.MethodPost, base+"/captures/image", &mp)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	imgResp, err := aliceClient.Do(req)
	if err != nil {
		t.Fatalf("post image capture: %v", err)
	}
	imgBody, _ := io.ReadAll(imgResp.Body)
	_ = imgResp.Body.Close()
	if imgResp.StatusCode != http.StatusCreated {
		t.Fatalf("create image capture = %d (%s)", imgResp.StatusCode, imgBody)
	}
	var imgCapture ai.Capture
	_ = json.Unmarshal(imgBody, &imgCapture)
	if imgCapture.InputType != "image" || !imgCapture.HasImage || imgCapture.Preview == nil || len(imgCapture.Preview.Items) != 1 {
		t.Fatalf("unexpected image capture: %#v", imgCapture)
	}

	// Verify Alice can fetch her image (200), while Bob gets 404 (strict isolation!)
	rAliceImg, err := aliceClient.Get(base + "/captures/" + imgCapture.ID.String() + "/image")
	if err != nil || rAliceImg.StatusCode != http.StatusOK {
		t.Fatalf("alice get own image = %v, err=%v", rAliceImg, err)
	}
	_ = rAliceImg.Body.Close()

	rBobImg, err := bobClient.Get(base + "/captures/" + imgCapture.ID.String() + "/image")
	if err != nil || rBobImg.StatusCode != http.StatusNotFound {
		t.Fatalf("bob get alice image must be 404, got %d, err=%v", rBobImg.StatusCode, err)
	}
	_ = rBobImg.Body.Close()

	// Confirm the image capture -> creates Alice's item & links source_capture.has_image=true
	pItem := imgCapture.Preview.Items[0]
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/captures/"+imgCapture.ID.String()+"/confirm", map[string]any{
		"items": []map[string]any{{
			"project_id":     pItem.ProjectID,
			"type":           pItem.Type,
			"status":         pItem.Status,
			"priority":       pItem.Priority,
			"title":          pItem.Title,
			"description":    pItem.Description,
			"time_precision": pItem.TimePrecision,
			"start_at":       pItem.StartAt,
			"due_at":         pItem.DueAt,
			"tags":           pItem.Tags,
		}},
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("confirm image capture = %d (%s)", resp.StatusCode, raw)
	}
	var confirmRes struct {
		Items []item.Item `json:"items"`
	}
	_ = json.Unmarshal(raw, &confirmRes)
	if len(confirmRes.Items) != 1 {
		t.Fatalf("expected 1 confirmed item, got %d", len(confirmRes.Items))
	}
	aliceItemID = confirmRes.Items[0].ID

	// Check L3 detail includes source_capture.has_image = true
	resp, raw = doJSON(t, aliceClient, http.MethodGet, base+"/items/"+aliceItemID.String(), nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("get item detail = %d (%s)", resp.StatusCode, raw)
	}
	var detail item.Detail
	_ = json.Unmarshal(raw, &detail)
	if detail.SourceCapture == nil || !detail.SourceCapture.HasImage {
		t.Fatalf("expected source_capture with has_image=true, got %#v", detail.SourceCapture)
	}

	// 2. Natural Language UPDATE: fake LLM returns both Bob's ID & Alice's ID -> backend MUST drop Bob's ID!
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/captures/update", map[string]any{
		"text":     "把高铁行程改成 P0 并标记完成",
		"timezone": "Asia/Shanghai",
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create update capture = %d (%s)", resp.StatusCode, raw)
	}
	var updCapture ai.Capture
	_ = json.Unmarshal(raw, &updCapture)
	if updCapture.Intent != "update" || updCapture.UpdatePreview == nil || len(updCapture.UpdatePreview.Patches) != 1 {
		t.Fatalf("expected 1 sanitized update patch, got %#v", updCapture)
	}
	if updCapture.UpdatePreview.Patches[0].ItemID != aliceItemID {
		t.Fatalf("expected only aliceItemID in preview, got %s", updCapture.UpdatePreview.Patches[0].ItemID)
	}

	// Tampering confirm-update with Bob's item ID MUST fail with 404 and NOT confirm the capture
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/captures/"+updCapture.ID.String()+"/confirm-update", map[string]any{
		"patches": []map[string]any{{
			"item_id": bobPrivateItemID,
			"changes": map[string]any{"status": "done"},
		}},
	})
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("tampered confirm-update must return 404, got %d (%s)", resp.StatusCode, raw)
	}

	// Valid confirm-update applies Alice's patch atomically
	patch := updCapture.UpdatePreview.Patches[0]
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/captures/"+updCapture.ID.String()+"/confirm-update", map[string]any{
		"patches": []map[string]any{{
			"item_id": patch.ItemID,
			"changes": patch.Changes,
		}},
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("confirm-update = %d (%s)", resp.StatusCode, raw)
	}

	// Second confirm-update returns 409 Conflict
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/captures/"+updCapture.ID.String()+"/confirm-update", map[string]any{
		"patches": []map[string]any{{
			"item_id": patch.ItemID,
			"changes": patch.Changes,
		}},
	})
	if resp.StatusCode != http.StatusConflict {
		t.Fatalf("duplicate confirm-update must return 409, got %d (%s)", resp.StatusCode, raw)
	}

	// Verify Alice's item is now P0 & done
	resp, raw = doJSON(t, aliceClient, http.MethodGet, base+"/items/"+aliceItemID.String(), nil)
	_ = json.Unmarshal(raw, &detail)
	if detail.Priority != 0 || detail.Status != "done" {
		t.Fatalf("expected updated priority=0 status=done, got priority=%d status=%s", detail.Priority, detail.Status)
	}

	// 3. Natural Language QUERY: Alice searches for keyword "机密" -> MUST NOT return Bob's private item!
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/ai/query", map[string]any{
		"question": "帮我找一下所有机密账单",
		"timezone": "Asia/Shanghai",
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("nl query = %d (%s)", resp.StatusCode, raw)
	}
	var qRes ai.NLQueryResponse
	_ = json.Unmarshal(raw, &qRes)
	if len(qRes.Items) != 0 {
		t.Fatalf("isolation violation: alice nl query must return 0 items for bob's private item, got %d", len(qRes.Items))
	}
}
