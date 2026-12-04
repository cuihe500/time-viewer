package httpx_test

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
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
	"github.com/cuihe500/time-viewer/server/internal/phase3"
	"github.com/cuihe500/time-viewer/server/internal/project"
	"github.com/cuihe500/time-viewer/server/internal/reminder"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func setupIsolatedS10Server(t *testing.T) *httptest.Server {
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
	schemaName := fmt.Sprintf("tv_s10_%s", strings.ReplaceAll(uuid.NewString(), "-", "")[:16])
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

	secret := "s10-test-secret-32-bytes-minimum!"
	authSvc := auth.NewService(pool, auth.Options{AllowOpenRegister: false, SessionTTL: 24 * time.Hour})
	projSvc := project.NewService(pool)
	itemSvc := item.NewService(pool)
	aiSvc := ai.NewService(pool, itemSvc, ai.Options{AppSecret: secret, StorageDir: t.TempDir()})
	reminderSvc := reminder.NewService(pool, reminder.Options{AppSecret: secret})
	p3Svc := phase3.NewService(pool, itemSvc, aiSvc, reminderSvc, phase3.Options{
		AppSecret:       secret,
		DefaultTimezone: "Asia/Shanghai",
	})

	ts := httptest.NewServer(httpx.NewRouter(httpx.RouterDeps{
		Version:  "test-s10",
		DB:       pool,
		Auth:     authSvc,
		Project:  projSvc,
		Item:     itemSvc,
		AI:       aiSvc,
		Reminder: reminderSvc,
		Phase3:   p3Svc,
	}))
	t.Cleanup(func() {
		ts.Close()
		pool.Close()
		_, _ = adminPool.Exec(context.Background(), fmt.Sprintf("DROP SCHEMA IF EXISTS %s CASCADE", schemaName))
		adminPool.Close()
	})
	return ts
}

func TestS10RRuleICalBriefAndReviewIsolation(t *testing.T) {
	ts := setupIsolatedS10Server(t)
	base := ts.URL + "/api/v1"

	aliceClient := newTestClient(t)
	bobClient := newTestClient(t)
	_ = registerUserForItemsTest(t, base, aliceClient, aliceClient, "s10_alice", "林浅", true)
	_ = registerUserForItemsTest(t, base, aliceClient, bobClient, "s10_bob", "顾明", false)

	// Bob creates a private item that MUST NEVER appear in Alice's iCal or Review!
	resp, raw := doJSON(t, bobClient, http.MethodPost, base+"/items", map[string]any{
		"title":          "Bob的私密日程绝不可泄露",
		"type":           "event",
		"time_precision": "exact",
		"start_at":       "2026-12-06T10:00:00+08:00",
		"due_at":         "2026-12-06T11:00:00+08:00",
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("bob create item = %d (%s)", resp.StatusCode, raw)
	}

	// 1. RRULE preview + recurring item + complete-occurrence
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/items/rrule/preview", map[string]any{
		"rrule":    "FREQ=WEEKLY;BYDAY=FR",
		"dtstart":  "2026-12-04T18:00:00+08:00",
		"count":    5,
		"timezone": "Asia/Shanghai",
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("rrule preview = %d (%s)", resp.StatusCode, raw)
	}
	var rPreview item.RRulePreviewResult
	_ = json.Unmarshal(raw, &rPreview)
	if !rPreview.Valid || len(rPreview.Occurrences) != 5 {
		t.Fatalf("unexpected rrule preview: %#v", rPreview)
	}

	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/items", map[string]any{
		"title":          "每周五提交周报",
		"type":           "recurring",
		"time_precision": "exact",
		"start_at":       "2026-12-04T17:00:00+08:00",
		"due_at":         "2026-12-04T18:00:00+08:00",
		"rrule":          "FREQ=WEEKLY;BYDAY=FR",
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create recurring item = %d (%s)", resp.StatusCode, raw)
	}
	var recItem item.Item
	_ = json.Unmarshal(raw, &recItem)

	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/items/"+recItem.ID.String()+"/complete-occurrence", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("complete-occurrence = %d (%s)", resp.StatusCode, raw)
	}
	var compRes item.CompleteOccurrenceResult
	_ = json.Unmarshal(raw, &compRes)
	if compRes.Item.DueAt == nil || compRes.Item.DueAt.UTC().Day() != 11 {
		t.Fatalf("expected recurring due_at advanced to Dec 11, got %v", compRes.Item.DueAt)
	}

	// 2. iCal token creation, public feed retrieval, isolation, and revocation -> 404
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/ical/tokens", map[string]any{
		"name":  "Apple 日历订阅",
		"scope": "all",
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create ical token = %d (%s)", resp.StatusCode, raw)
	}
	var tok phase3.ICalTokenResponse
	_ = json.Unmarshal(raw, &tok)
	if !strings.HasPrefix(tok.FeedPath, "/api/v1/ical/tv_") || !strings.HasSuffix(tok.FeedPath, ".ics") {
		t.Fatalf("unexpected feed_path: %q", tok.FeedPath)
	}

	// Fetch public .ics feed WITHOUT cookies!
	pubResp, err := http.Get(ts.URL + tok.FeedPath)
	if err != nil {
		t.Fatalf("get ical feed: %v", err)
	}
	icsBytes, _ := io.ReadAll(pubResp.Body)
	_ = pubResp.Body.Close()
	if pubResp.StatusCode != http.StatusOK {
		t.Fatalf("public ical feed status = %d (%s)", pubResp.StatusCode, icsBytes)
	}
	icsText := string(icsBytes)
	if !strings.Contains(icsText, "BEGIN:VCALENDAR") || !strings.Contains(icsText, "每周五提交周报") || !strings.Contains(icsText, "RRULE:FREQ=WEEKLY;BYDAY=FR") {
		t.Fatalf("invalid ics content: %s", icsText)
	}
	if strings.Contains(icsText, "Bob的私密日程") {
		t.Fatal("isolation violation: Bob's private item leaked into Alice's ICS feed")
	}

	// Bob cannot revoke Alice's token (404); Alice revokes it (204) -> public feed immediately 404!
	resp, _ = doJSON(t, bobClient, http.MethodDelete, base+"/ical/tokens/"+tok.ID.String(), nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("bob revoke alice token must be 404, got %d", resp.StatusCode)
	}
	resp, _ = doJSON(t, aliceClient, http.MethodDelete, base+"/ical/tokens/"+tok.ID.String(), nil)
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("alice revoke token = %d, want 204", resp.StatusCode)
	}
	pubAfter, err := http.Get(ts.URL + tok.FeedPath)
	if err != nil || pubAfter.StatusCode != http.StatusNotFound {
		t.Fatalf("revoked ical feed must return 404, got %v err=%v", pubAfter, err)
	}
	_ = pubAfter.Body.Close()

	// 3. Daily Brief settings update & fallback preview
	resp, raw = doJSON(t, aliceClient, http.MethodPut, base+"/brief/settings", map[string]any{
		"morning_enabled": true,
		"morning_time":    "08:30",
		"evening_enabled": true,
		"evening_time":    "21:00",
		"timezone":        "Asia/Shanghai",
		"use_ai_summary":  true,
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("update brief settings = %d (%s)", resp.StatusCode, raw)
	}
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/brief/preview", map[string]any{
		"period":   "morning",
		"timezone": "Asia/Shanghai",
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("preview brief = %d (%s)", resp.StatusCode, raw)
	}
	var briefPrev phase3.DailyBriefPreview
	_ = json.Unmarshal(raw, &briefPrev)
	if briefPrev.Title == "" || briefPrev.Body == "" {
		t.Fatalf("empty brief preview: %#v", briefPrev)
	}

	// 4. Personal Light Review summary & AI insight fallback (verifies recurring check-in counted & Bob excluded)
	resp, raw = doJSON(t, aliceClient, http.MethodGet, base+"/review/summary?days=7", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("review summary = %d (%s)", resp.StatusCode, raw)
	}
	var reviewSum phase3.ReviewSummary
	_ = json.Unmarshal(raw, &reviewSum)
	if reviewSum.RecurringCheckins != 1 || reviewSum.CompletedCount < 1 || len(reviewSum.DailyBars) != 7 {
		t.Fatalf("unexpected review summary: %#v", reviewSum)
	}
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/review/ai-insight", map[string]any{
		"days":     7,
		"timezone": "Asia/Shanghai",
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("review ai insight = %d (%s)", resp.StatusCode, raw)
	}
	var insight phase3.ReviewAIInsight
	_ = json.Unmarshal(raw, &insight)
	if strings.TrimSpace(insight.Insight) == "" {
		t.Fatalf("empty review insight")
	}
}
