package httpx_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/ai"
	"github.com/cuihe500/time-viewer/server/internal/auth"
	"github.com/cuihe500/time-viewer/server/internal/db"
	"github.com/cuihe500/time-viewer/server/internal/httpx"
	"github.com/cuihe500/time-viewer/server/internal/item"
	"github.com/cuihe500/time-viewer/server/internal/project"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

type fakeProviderFactory struct {
	mu           sync.Mutex
	llmResponses []string
	sttText      string
	lastLLMCfg   ai.ResolvedProviderConfig
	lastSTTCfg   ai.ResolvedProviderConfig
}

func (f *fakeProviderFactory) pushLLMResponse(resp string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.llmResponses = append(f.llmResponses, resp)
}

func (f *fakeProviderFactory) NewLLM(cfg ai.ResolvedProviderConfig) (ai.LLMProvider, error) {
	f.mu.Lock()
	f.lastLLMCfg = cfg
	f.mu.Unlock()
	return &fakeLLM{factory: f, model: cfg.Model}, nil
}

func (f *fakeProviderFactory) NewSTT(cfg ai.ResolvedProviderConfig) (ai.STTProvider, error) {
	f.mu.Lock()
	f.lastSTTCfg = cfg
	f.mu.Unlock()
	return &fakeSTT{factory: f}, nil
}

type fakeLLM struct {
	factory *fakeProviderFactory
	model   string
}

func (l *fakeLLM) ChatStructured(_ context.Context, req ai.ChatRequest) (*ai.ChatResponse, error) {
	if req.UserPrompt == "ping" {
		return &ai.ChatResponse{Content: `{"ok":true}`, Model: l.model}, nil
	}
	l.factory.mu.Lock()
	defer l.factory.mu.Unlock()
	if len(l.factory.llmResponses) == 0 {
		return nil, fmt.Errorf("no fake llm response queued")
	}
	resp := l.factory.llmResponses[0]
	l.factory.llmResponses = l.factory.llmResponses[1:]
	return &ai.ChatResponse{Content: resp, Model: l.model}, nil
}

type fakeSTT struct {
	factory *fakeProviderFactory
}

func (s *fakeSTT) Transcribe(_ context.Context, _ io.Reader, filename string, _ string) (*ai.TranscriptResult, error) {
	if filename == "ping.wav" {
		return &ai.TranscriptResult{Text: "ping"}, nil
	}
	s.factory.mu.Lock()
	text := s.factory.sttText
	s.factory.mu.Unlock()
	return &ai.TranscriptResult{Text: text}, nil
}

func setupIsolatedTestServerWithAI(t *testing.T, factory ai.ProviderFactory) (*httptest.Server, *pgxpool.Pool) {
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

	schemaName := fmt.Sprintf("tv_test_%s", strings.ReplaceAll(uuid.NewString(), "-", "")[:16])
	if _, err := adminPool.Exec(ctx, fmt.Sprintf("CREATE SCHEMA %s", schemaName)); err != nil {
		adminPool.Close()
		t.Fatalf("create isolated test schema %s: %v", schemaName, err)
	}

	poolCfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		_, _ = adminPool.Exec(ctx, fmt.Sprintf("DROP SCHEMA IF EXISTS %s CASCADE", schemaName))
		adminPool.Close()
		t.Fatalf("parse test dsn: %v", err)
	}
	if poolCfg.ConnConfig.RuntimeParams == nil {
		poolCfg.ConnConfig.RuntimeParams = map[string]string{}
	}
	poolCfg.ConnConfig.RuntimeParams["search_path"] = schemaName

	pool, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil {
		_, _ = adminPool.Exec(ctx, fmt.Sprintf("DROP SCHEMA IF EXISTS %s CASCADE", schemaName))
		adminPool.Close()
		t.Fatalf("create schema-scoped pool: %v", err)
	}

	if err := db.Migrate(ctx, pool); err != nil {
		pool.Close()
		_, _ = adminPool.Exec(ctx, fmt.Sprintf("DROP SCHEMA IF EXISTS %s CASCADE", schemaName))
		adminPool.Close()
		t.Fatalf("migrate isolated schema: %v", err)
	}

	authSvc := auth.NewService(pool, auth.Options{
		AllowOpenRegister: false,
		SessionTTL:        24 * time.Hour,
		CookieSecure:      false,
	})
	projectSvc := project.NewService(pool)
	itemSvc := item.NewService(pool)
	aiSvc := ai.NewService(pool, itemSvc, ai.Options{
		AppSecret:       "integration-test-secret-32-bytes-minimum-key",
		StorageDir:      t.TempDir(),
		DefaultTimezone: "Asia/Shanghai",
		Factory:         factory,
		Clock: func() time.Time {
			loc, _ := time.LoadLocation("Asia/Shanghai")
			return time.Date(2026, 12, 3, 15, 0, 0, 0, loc)
		},
	})

	router := httpx.NewRouter(httpx.RouterDeps{
		Version: "test-s3",
		DB:      pool,
		Auth:    authSvc,
		Project: projectSvc,
		Item:    itemSvc,
		AI:      aiSvc,
	})
	ts := httptest.NewServer(router)

	t.Cleanup(func() {
		ts.Close()
		pool.Close()
		_, _ = adminPool.Exec(context.Background(), fmt.Sprintf("DROP SCHEMA IF EXISTS %s CASCADE", schemaName))
		adminPool.Close()
	})

	return ts, pool
}

func TestS3AIProvidersCapturesConfirmAndPrivacyIsolation(t *testing.T) {
	fake := &fakeProviderFactory{
		sttText: "明天下午三点和老王开会",
	}
	ts, pool := setupIsolatedTestServerWithAI(t, fake)
	base := ts.URL + "/api/v1"

	anonClient := newTestClient(t)
	aliceClient := newTestClient(t)
	bobClient := newTestClient(t)

	// 1. Unauthenticated blocked
	resp, _ := doJSON(t, anonClient, http.MethodGet, base+"/ai/providers", nil)
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unauthenticated GET /ai/providers = %d, want 401", resp.StatusCode)
	}

	alice := registerUserForItemsTest(t, base, aliceClient, aliceClient, "alice", "爱丽丝", true)
	bob := registerUserForItemsTest(t, base, aliceClient, bobClient, "bob", "鲍勃", false)

	// Fetch Alice & Bob default personal projects
	alicePersonalID := fetchDefaultPersonalProjectID(t, aliceClient, base)
	bobPersonalID := fetchDefaultPersonalProjectID(t, bobClient, base)

	// Create shared project "杭州旅行" and let Bob join
	resp, raw := doJSON(t, aliceClient, http.MethodPost, base+"/projects", map[string]any{
		"name":      "杭州旅行",
		"is_shared": true,
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create shared project = %d (%s)", resp.StatusCode, raw)
	}
	var sharedProj project.Project
	_ = json.Unmarshal(raw, &sharedProj)

	resp, raw = doJSON(t, bobClient, http.MethodPost, base+"/projects/join", map[string]any{
		"invite_code": sharedProj.InviteCode,
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("bob join shared project = %d (%s)", resp.StatusCode, raw)
	}

	// 2. Capture without configured LLM returns 422 AI_NOT_CONFIGURED
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/captures/text", map[string]any{
		"text": "明天买牛奶",
	})
	if resp.StatusCode != http.StatusUnprocessableEntity {
		t.Fatalf("text capture before config = %d (%s), want 422", resp.StatusCode, raw)
	}

	// 3. Configure LLM & STT for Alice -> encrypted in DB, masked in API, isolated from Bob
	secretLLMKey := "sk-live-super-secret-llm-9876"
	resp, raw = doJSON(t, aliceClient, http.MethodPut, base+"/ai/providers/llm", map[string]any{
		"provider_type": "openai_compatible",
		"base_url":      "https://api.example.com/v1",
		"model":         "gpt-4o-mini",
		"api_key":       secretLLMKey,
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("put llm provider = %d (%s)", resp.StatusCode, raw)
	}
	var llmCfg ai.ProviderConfigResponse
	_ = json.Unmarshal(raw, &llmCfg)
	if !llmCfg.Configured || !llmCfg.HasAPIKey || strings.Contains(string(raw), secretLLMKey) {
		t.Fatalf("llm config masking failed: %s", raw)
	}

	// Verify ciphertext in PostgreSQL does not store plaintext secret
	var storedCipher string
	if err := pool.QueryRow(context.Background(),
		`SELECT api_key_encrypted FROM ai_provider_configs WHERE user_id = $1 AND capability = 'llm'`, alice.ID,
	).Scan(&storedCipher); err != nil {
		t.Fatalf("query encrypted key: %v", err)
	}
	if storedCipher == "" || strings.Contains(storedCipher, secretLLMKey) {
		t.Fatalf("api key must be encrypted at rest, got %q", storedCipher)
	}

	// Update model without api_key preserves existing encrypted key
	resp, raw = doJSON(t, aliceClient, http.MethodPut, base+"/ai/providers/llm", map[string]any{
		"provider_type": "openai_compatible",
		"base_url":      "https://api.example.com/v1",
		"model":         "gpt-4.1-mini",
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("update llm model = %d (%s)", resp.StatusCode, raw)
	}
	_ = json.Unmarshal(raw, &llmCfg)
	if !llmCfg.HasAPIKey || llmCfg.Model != "gpt-4.1-mini" {
		t.Fatalf("expected api key preserved after model update: %+v", llmCfg)
	}

	// Bob cannot see Alice's provider config
	resp, raw = doJSON(t, bobClient, http.MethodGet, base+"/ai/providers", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("bob get providers = %d (%s)", resp.StatusCode, raw)
	}
	var bobProviders ai.ProviderListResponse
	_ = json.Unmarshal(raw, &bobProviders)
	if bobProviders.LLM.Configured || bobProviders.LLM.Source != ai.SourceNone {
		t.Fatalf("bob must not see alice's provider config: %+v", bobProviders.LLM)
	}

	// Configure STT for Alice and test both capabilities
	resp, raw = doJSON(t, aliceClient, http.MethodPut, base+"/ai/providers/stt", map[string]any{
		"provider_type": "openai_whisper",
		"base_url":      "https://api.example.com/v1",
		"model":         "whisper-1",
		"api_key":       "sk-stt-secret-4321",
		"language":      "zh",
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("put stt provider = %d (%s)", resp.StatusCode, raw)
	}

	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/ai/providers/llm/test", map[string]any{})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("test llm = %d (%s)", resp.StatusCode, raw)
	}
	var testRes ai.TestProviderResult
	_ = json.Unmarshal(raw, &testRes)
	if !testRes.OK {
		t.Fatalf("expected llm test ok=true, got %+v", testRes)
	}
	if fake.lastLLMCfg.APIKey != secretLLMKey {
		t.Fatalf("decrypted llm key passed to provider = %q, want %q", fake.lastLLMCfg.APIKey, secretLLMKey)
	}

	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/ai/providers/stt/test", map[string]any{})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("test stt = %d (%s)", resp.StatusCode, raw)
	}

	// 4. Text Capture with hallucinated unauthorized project (Bob's personal project) + shared project item
	fake.pushLLMResponse(fmt.Sprintf(`{
		"intent": "create",
		"summary": "拆解出 1 条个人弹性待办与 1 条共同旅行任务",
		"items": [
			{
				"temp_id": "t1",
				"type": "task",
				"title": "私密体检预约",
				"priority": 2,
				"suggested_project_id": "%s",
				"visibility_hint": "shared_project",
				"time_precision": "fuzzy",
				"fuzzy_time_label": "下周抽空",
				"due_at": "2026-12-10T18:00:00+08:00"
			},
			{
				"temp_id": "t2",
				"type": "task",
				"title": "订杭州高铁和酒店",
				"priority": 1,
				"suggested_project_id": "%s",
				"visibility_hint": "shared_project",
				"assignee_hint": "鲍勃",
				"time_precision": "exact",
				"due_at": "2026-12-05T20:00:00+08:00",
				"subtasks": ["订高铁票", "订西湖民宿"],
				"tags": ["出行", "杭州"]
			}
		]
	}`, bobPersonalID, sharedProj.ID))

	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/captures/text", map[string]any{
		"text":     "下周抽空去体检（私密），另外杭州旅行周六前让鲍勃订高铁和酒店",
		"timezone": "Asia/Shanghai",
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create text capture = %d (%s)", resp.StatusCode, raw)
	}
	var textCapture ai.Capture
	_ = json.Unmarshal(raw, &textCapture)
	if textCapture.Status != ai.CaptureStatusPreview || textCapture.Preview == nil || len(textCapture.Preview.Items) != 2 {
		t.Fatalf("unexpected text capture preview: %+v", textCapture)
	}

	p0 := textCapture.Preview.Items[0]
	if p0.ProjectID != alicePersonalID || !p0.ProjectDowngraded || p0.DueAt != nil || p0.Status != item.StatusUnscheduled {
		t.Fatalf("expected unauthorized project downgraded & fuzzy preserved, got %+v", p0)
	}
	p1 := textCapture.Preview.Items[1]
	if p1.ProjectID != sharedProj.ID || p1.ProjectDowngraded || p1.AssigneeID == nil || *p1.AssigneeID != bob.ID {
		t.Fatalf("expected shared project + bob assignee, got %+v", p1)
	}

	// Bob cannot view, confirm, or discard Alice's capture
	for _, tc := range []struct {
		method string
		path   string
		body   any
	}{
		{http.MethodGet, fmt.Sprintf("%s/captures/%s", base, textCapture.ID), nil},
		{http.MethodPost, fmt.Sprintf("%s/captures/%s/discard", base, textCapture.ID), nil},
		{http.MethodPost, fmt.Sprintf("%s/captures/%s/confirm", base, textCapture.ID), map[string]any{
			"items": []map[string]any{{"title": "steal", "project_id": bobPersonalID}},
		}},
	} {
		r, _ := doJSON(t, bobClient, tc.method, tc.path, tc.body)
		if r.StatusCode != http.StatusNotFound {
			t.Fatalf("bob %s %s = %d, want 404", tc.method, tc.path, r.StatusCode)
		}
	}

	// Tampered confirm targeting unauthorized project rolls back atomically
	resp, _ = doJSON(t, aliceClient, http.MethodPost, fmt.Sprintf("%s/captures/%s/confirm", base, textCapture.ID), map[string]any{
		"items": []map[string]any{
			{"title": "合法项", "project_id": alicePersonalID},
			{"title": "越权项", "project_id": bobPersonalID},
		},
	})
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("confirm with unauthorized project = %d, want 404", resp.StatusCode)
	}

	// Confirm valid items -> creates parent items + 2 subtasks linked to capture_id
	resp, raw = doJSON(t, aliceClient, http.MethodPost, fmt.Sprintf("%s/captures/%s/confirm", base, textCapture.ID), map[string]any{
		"items": []map[string]any{
			{
				"project_id":       p0.ProjectID,
				"type":             p0.Type,
				"status":           p0.Status,
				"priority":         p0.Priority,
				"title":            p0.Title,
				"time_precision":   p0.TimePrecision,
				"fuzzy_time_label": p0.FuzzyTimeLabel,
			},
			{
				"project_id":     p1.ProjectID,
				"assignee_id":    p1.AssigneeID,
				"type":           p1.Type,
				"status":         p1.Status,
				"priority":       p1.Priority,
				"title":          p1.Title,
				"time_precision": p1.TimePrecision,
				"due_at":         p1.DueAt,
				"subtasks":       p1.Subtasks,
				"tags":           p1.Tags,
			},
		},
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("confirm text capture = %d (%s)", resp.StatusCode, raw)
	}
	var confirmOut struct {
		Capture ai.Capture  `json:"capture"`
		Items   []item.Item `json:"items"`
	}
	_ = json.Unmarshal(raw, &confirmOut)
	if confirmOut.Capture.Status != ai.CaptureStatusConfirmed || len(confirmOut.Items) != 2 {
		t.Fatalf("unexpected confirm response: %+v", confirmOut)
	}
	sharedItem := confirmOut.Items[1]
	if sharedItem.SubtaskTotal != 2 || sharedItem.CaptureID == nil || *sharedItem.CaptureID != textCapture.ID {
		t.Fatalf("expected 2 subtasks and capture_id linkage, got %+v", sharedItem)
	}

	// Duplicate confirm returns 409 CONFLICT
	resp, _ = doJSON(t, aliceClient, http.MethodPost, fmt.Sprintf("%s/captures/%s/confirm", base, textCapture.ID), map[string]any{
		"items": []map[string]any{{"title": "dup", "project_id": alicePersonalID}},
	})
	if resp.StatusCode != http.StatusConflict {
		t.Fatalf("duplicate confirm = %d, want 409", resp.StatusCode)
	}

	// Source trace privacy isolation: Alice sees source_capture; Bob sees shared item but source_capture == nil!
	resp, raw = doJSON(t, aliceClient, http.MethodGet, fmt.Sprintf("%s/items/%s", base, sharedItem.ID), nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("alice get shared item = %d (%s)", resp.StatusCode, raw)
	}
	var aliceDetail item.Detail
	_ = json.Unmarshal(raw, &aliceDetail)
	if aliceDetail.SourceCapture == nil || !strings.Contains(aliceDetail.SourceCapture.RawText, "私密") {
		t.Fatalf("alice must see her own source_capture, got %+v", aliceDetail.SourceCapture)
	}

	resp, raw = doJSON(t, bobClient, http.MethodGet, fmt.Sprintf("%s/items/%s", base, sharedItem.ID), nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("bob get shared item = %d (%s)", resp.StatusCode, raw)
	}
	var bobDetail item.Detail
	_ = json.Unmarshal(raw, &bobDetail)
	if bobDetail.SourceCapture != nil {
		t.Fatalf("PRIVACY LEAK: bob must NOT see alice's mixed source_capture, got %+v", bobDetail.SourceCapture)
	}

	// 5. Voice capture upload -> STT -> LLM -> audio stream isolation -> discard
	fake.pushLLMResponse(`{
		"intent": "create",
		"summary": "识别出 1 场语音日程",
		"items": [
			{
				"temp_id": "v1",
				"type": "event",
				"title": "和老王开会",
				"time_precision": "exact",
				"start_at": "2026-12-04T15:00:00+08:00",
				"due_at": "2026-12-04T16:00:00+08:00"
			}
		]
	}`)

	audioBytes := []byte("WEBM-FAKE-AUDIO-PAYLOAD-1234567890")
	voiceResp, voiceRaw := doMultipartAudio(t, aliceClient, base+"/captures/voice", "note.webm", "audio/webm", audioBytes, "工作会议")
	if voiceResp.StatusCode != http.StatusCreated {
		t.Fatalf("create voice capture = %d (%s)", voiceResp.StatusCode, voiceRaw)
	}
	var voiceCapture ai.Capture
	_ = json.Unmarshal(voiceRaw, &voiceCapture)
	if voiceCapture.InputType != ai.InputTypeVoice || !voiceCapture.HasAudio || voiceCapture.TranscriptText != "明天下午三点和老王开会" {
		t.Fatalf("unexpected voice capture: %+v", voiceCapture)
	}

	// Alice can stream audio back; Bob gets 404
	audioReq, _ := http.NewRequest(http.MethodGet, fmt.Sprintf("%s/captures/%s/audio", base, voiceCapture.ID), nil)
	audioResp, err := aliceClient.Do(audioReq)
	if err != nil {
		t.Fatalf("alice get audio: %v", err)
	}
	gotAudio, _ := io.ReadAll(audioResp.Body)
	audioResp.Body.Close()
	if audioResp.StatusCode != http.StatusOK || !bytes.Equal(gotAudio, audioBytes) {
		t.Fatalf("alice get audio = %d len=%d, want 200 matching payload", audioResp.StatusCode, len(gotAudio))
	}

	bobAudioReq, _ := http.NewRequest(http.MethodGet, fmt.Sprintf("%s/captures/%s/audio", base, voiceCapture.ID), nil)
	bobAudioResp, err := bobClient.Do(bobAudioReq)
	if err != nil {
		t.Fatalf("bob get audio: %v", err)
	}
	bobAudioResp.Body.Close()
	if bobAudioResp.StatusCode != http.StatusNotFound {
		t.Fatalf("bob get alice audio = %d, want 404", bobAudioResp.StatusCode)
	}

	// Discard preview capture
	resp, raw = doJSON(t, aliceClient, http.MethodPost, fmt.Sprintf("%s/captures/%s/discard", base, voiceCapture.ID), nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("discard voice capture = %d (%s)", resp.StatusCode, raw)
	}
	var discarded ai.Capture
	_ = json.Unmarshal(raw, &discarded)
	if discarded.Status != ai.CaptureStatusDiscarded {
		t.Fatalf("expected status=discarded, got %q", discarded.Status)
	}

	// Confirming discarded capture returns 400
	resp, _ = doJSON(t, aliceClient, http.MethodPost, fmt.Sprintf("%s/captures/%s/confirm", base, voiceCapture.ID), map[string]any{
		"items": []map[string]any{{"title": "after discard", "project_id": alicePersonalID}},
	})
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("confirm discarded capture = %d, want 400", resp.StatusCode)
	}

	// Clear API key works
	resp, raw = doJSON(t, aliceClient, http.MethodPut, base+"/ai/providers/llm", map[string]any{
		"provider_type": "openai_compatible",
		"base_url":      "http://localhost:11434/v1",
		"model":         "qwen2.5",
		"clear_api_key": true,
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("clear api key = %d (%s)", resp.StatusCode, raw)
	}
	_ = json.Unmarshal(raw, &llmCfg)
	if llmCfg.HasAPIKey || llmCfg.APIKeyMasked != "" {
		t.Fatalf("expected api key cleared, got %+v", llmCfg)
	}
}

func fetchDefaultPersonalProjectID(t *testing.T, client *http.Client, base string) uuid.UUID {
	t.Helper()
	resp, raw := doJSON(t, client, http.MethodGet, base+"/projects", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("list projects = %d (%s)", resp.StatusCode, raw)
	}
	var out struct {
		Projects []project.Project `json:"projects"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("unmarshal projects: %v", err)
	}
	for _, p := range out.Projects {
		if p.IsDefault && !p.IsShared {
			return p.ID
		}
	}
	t.Fatalf("default personal project not found in %+v", out.Projects)
	return uuid.Nil
}

func doMultipartAudio(t *testing.T, client *http.Client, endpoint, filename, mimeType string, content []byte, hint string) (*http.Response, []byte) {
	t.Helper()
	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)

	h := make(textproto.MIMEHeader)
	h.Set("Content-Disposition", fmt.Sprintf(`form-data; name="audio"; filename="%s"`, filename))
	h.Set("Content-Type", mimeType)
	part, err := w.CreatePart(h)
	if err != nil {
		t.Fatalf("create multipart part: %v", err)
	}
	_, _ = part.Write(content)
	if hint != "" {
		_ = w.WriteField("hint", hint)
	}
	_ = w.WriteField("timezone", "Asia/Shanghai")
	_ = w.Close()

	req, err := http.NewRequest(http.MethodPost, endpoint, &buf)
	if err != nil {
		t.Fatalf("new multipart request: %v", err)
	}
	req.Header.Set("Content-Type", w.FormDataContentType())
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("do multipart request: %v", err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	return resp, raw
}
