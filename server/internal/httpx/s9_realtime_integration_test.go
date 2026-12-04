package httpx_test

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/auth"
	"github.com/cuihe500/time-viewer/server/internal/db"
	"github.com/cuihe500/time-viewer/server/internal/httpx"
	"github.com/cuihe500/time-viewer/server/internal/item"
	"github.com/cuihe500/time-viewer/server/internal/project"
	"github.com/cuihe500/time-viewer/server/internal/realtime"
	"github.com/cuihe500/time-viewer/server/internal/reminder"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func setupIsolatedS9Server(t *testing.T) *httptest.Server {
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
	schemaName := fmt.Sprintf("tv_s9_%s", strings.ReplaceAll(uuid.NewString(), "-", "")[:16])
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
	reminderSvc := reminder.NewService(pool, reminder.Options{AppSecret: "s9-test-secret-32-bytes-minimum!"})
	hub := realtime.NewHub()

	itemSvc.SetEventHook(func(evCtx context.Context, ev item.DomainEvent) {
		actorID := ev.ActorID
		hub.PublishProjectEvent(evCtx, pool, ev.ProjectID, realtime.Event{
			Type:      ev.Type,
			ItemID:    ev.ItemID,
			ActorID:   &actorID,
			ActorName: ev.ActorName,
			Summary:   ev.Summary,
		})
		if ev.IsShared && ev.NotifyCollab && ev.ItemID != nil && ev.ActorID != uuid.Nil {
			msg := ev.Summary
			if ev.ActorName != "" {
				msg = ev.ActorName + " " + ev.Summary
			}
			reminderSvc.NotifyCollaborators(evCtx, ev.ActorID, ev.ProjectID, *ev.ItemID, msg)
		}
	})

	ts := httptest.NewServer(httpx.NewRouter(httpx.RouterDeps{
		Version:  "test-s9",
		DB:       pool,
		Auth:     authSvc,
		Project:  projSvc,
		Item:     itemSvc,
		Reminder: reminderSvc,
		Realtime: hub,
	}))
	t.Cleanup(func() {
		ts.Close()
		pool.Close()
		_, _ = adminPool.Exec(context.Background(), fmt.Sprintf("DROP SCHEMA IF EXISTS %s CASCADE", schemaName))
		adminPool.Close()
	})
	return ts
}

func openSSEStream(t *testing.T, client *http.Client, url string) (<-chan realtime.Event, func()) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		cancel()
		t.Fatalf("build sse req: %v", err)
	}
	resp, err := client.Do(req)
	if err != nil {
		cancel()
		t.Fatalf("connect sse: %v", err)
	}
	if resp.StatusCode != http.StatusOK {
		_ = resp.Body.Close()
		cancel()
		t.Fatalf("sse status = %d, want 200", resp.StatusCode)
	}

	ch := make(chan realtime.Event, 32)
	go func() {
		defer close(ch)
		defer resp.Body.Close()
		scanner := bufio.NewScanner(resp.Body)
		for scanner.Scan() {
			line := scanner.Text()
			if strings.HasPrefix(line, "data: ") {
				var ev realtime.Event
				if err := json.Unmarshal([]byte(strings.TrimPrefix(line, "data: ")), &ev); err == nil {
					ch <- ev
				}
			}
		}
	}()

	// Consume initial connected event
	select {
	case ev := <-ch:
		if ev.Type != realtime.EventConnected {
			cancel()
			t.Fatalf("first sse event = %q, want connected", ev.Type)
		}
	case <-time.After(3 * time.Second):
		cancel()
		t.Fatal("timed out waiting for connected sse event")
	}

	return ch, func() {
		cancel()
		_ = resp.Body.Close()
	}
}

func TestS9RealtimeSSEIsolationAndCollabNotificationsWithMute(t *testing.T) {
	ts := setupIsolatedS9Server(t)
	base := ts.URL + "/api/v1"

	aliceClient := newTestClient(t)
	bobClient := newTestClient(t)
	charlieClient := newTestClient(t)

	_ = registerUserForItemsTest(t, base, aliceClient, aliceClient, "s9_alice", "林浅", true)
	_ = registerUserForItemsTest(t, base, aliceClient, bobClient, "s9_bob", "顾明", false)
	_ = registerUserForItemsTest(t, base, aliceClient, charlieClient, "s9_charlie", "路人丙", false)

	// Alice creates a shared project and Bob joins; Charlie is NOT a member.
	resp, raw := doJSON(t, aliceClient, http.MethodPost, base+"/projects", map[string]any{
		"name":      "共同周末露营",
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

	// Open concurrent SSE streams for Bob (member) and Charlie (non-member).
	bobSSE, closeBob := openSSEStream(t, bobClient, base+"/events/stream")
	defer closeBob()
	charlieSSE, closeCharlie := openSSEStream(t, charlieClient, base+"/events/stream")
	defer closeCharlie()

	// 1. Alice creates a PRIVATE item -> neither Bob nor Charlie should receive SSE!
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/items", map[string]any{
		"title": "Alice私人日记",
		"type":  "memo",
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("alice create personal item = %d (%s)", resp.StatusCode, raw)
	}
	select {
	case ev := <-bobSSE:
		t.Fatalf("isolation leak: bob received alice private item SSE: %#v", ev)
	case <-time.After(150 * time.Millisecond):
	}

	// 2. Alice creates a SHARED item & adds a comment -> Bob MUST receive SSE + collab_update reminder; Charlie MUST NOT!
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/items", map[string]any{
		"project_id": sharedProj.ID,
		"title":      "准备露营帐篷",
		"type":       "task",
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("alice create shared item = %d (%s)", resp.StatusCode, raw)
	}
	var sharedItem item.Item
	_ = json.Unmarshal(raw, &sharedItem)

	select {
	case ev := <-bobSSE:
		if ev.Type != realtime.EventItemCreated || ev.ItemID == nil || *ev.ItemID != sharedItem.ID {
			t.Fatalf("unexpected bob SSE event: %#v", ev)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("bob did not receive item.created SSE")
	}

	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/items/"+sharedItem.ID.String()+"/comments", map[string]any{
		"content": "我带天幕和咖啡壶！",
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("alice comment = %d (%s)", resp.StatusCode, raw)
	}

	select {
	case ev := <-bobSSE:
		if ev.Type != realtime.EventCommentCreated || !strings.Contains(ev.Summary, "准备露营帐篷") {
			t.Fatalf("unexpected bob comment SSE: %#v", ev)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("bob did not receive comment.created SSE")
	}

	select {
	case ev := <-charlieSSE:
		t.Fatalf("isolation leak: charlie received shared project SSE: %#v", ev)
	case <-time.After(150 * time.Millisecond):
	}

	// Verify Bob got collab_update reminders (2: item.created + comment.created).
	resp, raw = doJSON(t, bobClient, http.MethodGet, base+"/reminders", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("bob list reminders = %d (%s)", resp.StatusCode, raw)
	}
	var remList struct {
		Reminders []reminder.Reminder `json:"reminders"`
	}
	_ = json.Unmarshal(raw, &remList)
	collabCount := 0
	for _, r := range remList.Reminders {
		if r.TriggerType == reminder.TriggerCollabChange {
			collabCount++
		}
	}
	if collabCount < 2 {
		t.Fatalf("expected >= 2 collab_update reminders for unmuted Bob, got %d", collabCount)
	}

	// 3. Bob mutes the shared project -> Alice updates item -> Bob STILL receives live SSE sync,
	//    but ZERO new collab_update push reminders are created!
	resp, raw = doJSON(t, bobClient, http.MethodPatch, base+"/projects/"+sharedProj.ID.String()+"/mute", map[string]any{
		"muted": true,
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("bob mute project = %d (%s)", resp.StatusCode, raw)
	}

	resp, raw = doJSON(t, aliceClient, http.MethodPatch, base+"/items/"+sharedItem.ID.String(), map[string]any{
		"status": "in_progress",
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("alice update shared item = %d (%s)", resp.StatusCode, raw)
	}
	select {
	case ev := <-bobSSE:
		if ev.Type != realtime.EventItemUpdated {
			t.Fatalf("expected item.updated SSE, got %#v", ev)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("bob did not receive item.updated SSE")
	}

	resp, raw = doJSON(t, bobClient, http.MethodGet, base+"/reminders", nil)
	var remListAfter struct {
		Reminders []reminder.Reminder `json:"reminders"`
	}
	_ = json.Unmarshal(raw, &remListAfter)
	collabCountAfter := 0
	for _, r := range remListAfter.Reminders {
		if r.TriggerType == reminder.TriggerCollabChange {
			collabCountAfter++
		}
	}
	if collabCountAfter != collabCount {
		t.Fatalf("muted Bob should not get new collab_update reminders: before=%d after=%d", collabCount, collabCountAfter)
	}
}
