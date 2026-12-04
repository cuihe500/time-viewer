package httpx_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/auth"
	"github.com/cuihe500/time-viewer/server/internal/db"
	"github.com/cuihe500/time-viewer/server/internal/httpx"
	"github.com/cuihe500/time-viewer/server/internal/item"
	"github.com/cuihe500/time-viewer/server/internal/project"
	"github.com/cuihe500/time-viewer/server/internal/reminder"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func setupIsolatedS5Server(t *testing.T, clock func() time.Time) (*httptest.Server, *reminder.Service) {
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

	schemaName := fmt.Sprintf("tv_s5_%s", strings.ReplaceAll(uuid.NewString(), "-", "")[:16])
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

	authSvc := auth.NewService(pool, auth.Options{AllowOpenRegister: false, SessionTTL: 24 * time.Hour})
	projSvc := project.NewService(pool)
	itemSvc := item.NewService(pool)
	remSvc := reminder.NewService(pool, reminder.Options{
		AppSecret: "s5-test-secret-key-minimum-32-bytes-long",
		Clock:     clock,
	})

	router := httpx.NewRouter(httpx.RouterDeps{
		Version:  "test-s5",
		DB:       pool,
		Auth:     authSvc,
		Project:  projSvc,
		Item:     itemSvc,
		Reminder: remSvc,
	})
	ts := httptest.NewServer(router)
	t.Cleanup(func() {
		ts.Close()
		pool.Close()
		_, _ = adminPool.Exec(context.Background(), fmt.Sprintf("DROP SCHEMA IF EXISTS %s CASCADE", schemaName))
		adminPool.Close()
	})
	return ts, remSvc
}

func TestS5RemindersChannelsSkipLockedAndRetryBackoff(t *testing.T) {
	var nowMu sync.Mutex
	fakeNow := time.Date(2026, 12, 4, 10, 0, 0, 0, time.UTC)
	getNow := func() time.Time {
		nowMu.Lock()
		defer nowMu.Unlock()
		return fakeNow
	}
	advanceNow := func(d time.Duration) {
		nowMu.Lock()
		fakeNow = fakeNow.Add(d)
		nowMu.Unlock()
	}

	ts, remSvc := setupIsolatedS5Server(t, getNow)
	base := ts.URL + "/api/v1"

	aliceClient := newTestClient(t)
	bobClient := newTestClient(t)

	_ = registerUserForItemsTest(t, base, aliceClient, aliceClient, "s5_alice", "Alice", true)
	_ = registerUserForItemsTest(t, base, aliceClient, bobClient, "s5_bob", "Bob", false)

	// Fake webhook server with controllable status & delivery counter
	var webhookHits atomic.Int32
	var shouldFail atomic.Bool
	webhookSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		webhookHits.Add(1)
		if shouldFail.Load() {
			w.WriteHeader(http.StatusInternalServerError)
			_, _ = w.Write([]byte("downstream error"))
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer webhookSrv.Close()

	// 1. Alice creates a custom webhook channel; verify secret masking & Bob isolation
	resp, raw := doJSON(t, aliceClient, http.MethodPost, base+"/notification-channels", map[string]any{
		"name":         "我的测试 Webhook",
		"channel_type": "webhook",
		"config": map[string]any{
			"url":     webhookSrv.URL + "/secret-path-token-99999",
			"headers": map[string]string{"X-Auth": "top-secret"},
		},
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create channel = %d (%s)", resp.StatusCode, raw)
	}
	var ch reminder.ChannelResponse
	_ = json.Unmarshal(raw, &ch)
	if strings.Contains(ch.TargetMasked, "secret-path-token-99999") {
		t.Fatalf("channel response leaked raw URL token: %s", ch.TargetMasked)
	}

	// Bob cannot test, patch, or delete Alice's channel -> 404
	resp, _ = doJSON(t, bobClient, http.MethodPost, base+"/notification-channels/"+ch.ID.String()+"/test", nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("bob test alice channel = %d, want 404", resp.StatusCode)
	}
	resp, _ = doJSON(t, bobClient, http.MethodDelete, base+"/notification-channels/"+ch.ID.String(), nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("bob delete alice channel = %d, want 404", resp.StatusCode)
	}

	// 2. Alice triggers live Test Send -> HTTP 200 ok=true
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/notification-channels/"+ch.ID.String()+"/test", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("test channel = %d (%s)", resp.StatusCode, raw)
	}
	var testRes reminder.TestChannelResult
	_ = json.Unmarshal(raw, &testRes)
	if !testRes.OK || testRes.HTTPStatus != http.StatusOK {
		t.Fatalf("expected OK test send, got %+v", testRes)
	}
	webhookHits.Store(0)

	// 3. Alice creates an item and schedules a due reminder; Bob cannot attach a reminder to Alice's private item
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/items", map[string]any{
		"type":        "followup",
		"title":       "等老王发接口文档",
		"waiting_for": "老王",
	})
	var aliceItem item.Item
	_ = json.Unmarshal(raw, &aliceItem)

	resp, _ = doJSON(t, bobClient, http.MethodPost, base+"/items/"+aliceItem.ID.String()+"/reminders", map[string]any{
		"remind_at": getNow().Add(-1 * time.Minute),
	})
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("bob create reminder on alice private item = %d, want 404", resp.StatusCode)
	}

	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/items/"+aliceItem.ID.String()+"/reminders", map[string]any{
		"remind_at":    getNow().Add(-1 * time.Minute),
		"trigger_type": "followup_nudge",
		"message":      "记得提醒老王",
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create due reminder = %d (%s)", resp.StatusCode, raw)
	}

	// 4. Concurrent FOR UPDATE SKIP LOCKED idempotency check: 3 goroutines scan simultaneously -> delivered ONCE!
	var wg sync.WaitGroup
	var totalClaimed atomic.Int32
	for i := 0; i < 3; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			n, err := remSvc.ClaimAndProcessBatch(context.Background(), 50)
			if err != nil {
				t.Errorf("ClaimAndProcessBatch error: %v", err)
			}
			totalClaimed.Add(int32(n))
		}()
	}
	wg.Wait()

	if totalClaimed.Load() != 1 || webhookHits.Load() != 1 {
		t.Fatalf("expected exactly 1 claim & 1 webhook hit under concurrency, got claimed=%d hits=%d", totalClaimed.Load(), webhookHits.Load())
	}

	// 5. Exponential backoff & max-attempts failure test
	shouldFail.Store(true)
	webhookHits.Store(0)
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/items/"+aliceItem.ID.String()+"/reminders", map[string]any{
		"remind_at": getNow().Add(-10 * time.Second),
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create failing reminder = %d (%s)", resp.StatusCode, raw)
	}
	var failRem reminder.Reminder
	_ = json.Unmarshal(raw, &failRem)

	// Attempt 1 -> pending + backoff 1m
	n, _ := remSvc.ClaimAndProcessBatch(context.Background(), 50)
	if n != 1 {
		t.Fatalf("attempt 1 claimed = %d, want 1", n)
	}
	// Scanning immediately before backoff expires claims 0
	n, _ = remSvc.ClaimAndProcessBatch(context.Background(), 50)
	if n != 0 {
		t.Fatalf("immediate rescan during backoff claimed = %d, want 0", n)
	}
	// Advance +2m -> Attempt 2 -> pending + backoff 5m
	advanceNow(2 * time.Minute)
	n, _ = remSvc.ClaimAndProcessBatch(context.Background(), 50)
	if n != 1 {
		t.Fatalf("attempt 2 claimed = %d, want 1", n)
	}
	// Advance +6m -> Attempt 3 (final) -> status = failed
	advanceNow(6 * time.Minute)
	n, _ = remSvc.ClaimAndProcessBatch(context.Background(), 50)
	if n != 1 {
		t.Fatalf("attempt 3 claimed = %d, want 1", n)
	}

	resp, raw = doJSON(t, aliceClient, http.MethodGet, base+"/reminders", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("list reminders = %d (%s)", resp.StatusCode, raw)
	}
	var center reminder.ReminderCenterResponse
	_ = json.Unmarshal(raw, &center)
	foundFailed := false
	for _, r := range center.Reminders {
		if r.ID == failRem.ID {
			if r.Status != reminder.StatusFailed || r.Attempts != 3 {
				t.Fatalf("expected failed after 3 attempts, got status=%s attempts=%d", r.Status, r.Attempts)
			}
			foundFailed = true
		}
	}
	if !foundFailed || len(center.DeliveryLogs) < 4 {
		t.Fatalf("expected failed reminder and delivery logs, foundFailed=%v logs=%d", foundFailed, len(center.DeliveryLogs))
	}

	// 6. Project mute toggle
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/projects", map[string]any{
		"name":      "双人旅行",
		"is_shared": true,
	})
	var sharedProj project.Project
	_ = json.Unmarshal(raw, &sharedProj)
	resp, raw = doJSON(t, aliceClient, http.MethodPatch, base+"/projects/"+sharedProj.ID.String()+"/mute", map[string]any{
		"muted": true,
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("mute project = %d (%s)", resp.StatusCode, raw)
	}
	var mutedProj project.Project
	_ = json.Unmarshal(raw, &mutedProj)
	if !mutedProj.MyMuted {
		t.Fatalf("expected my_muted=true after mute")
	}
}
