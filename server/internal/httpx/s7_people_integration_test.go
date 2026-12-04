package httpx_test

import (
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
	"github.com/cuihe500/time-viewer/server/internal/people"
	"github.com/cuihe500/time-viewer/server/internal/project"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func setupIsolatedS7Server(t *testing.T) *httptest.Server {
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
	schemaName := fmt.Sprintf("tv_s7_%s", strings.ReplaceAll(uuid.NewString(), "-", "")[:16])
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
	peopleSvc := people.NewService(pool, itemSvc)

	ts := httptest.NewServer(httpx.NewRouter(httpx.RouterDeps{
		Version: "test-s7",
		DB:      pool,
		Auth:    authSvc,
		Project: projSvc,
		Item:    itemSvc,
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

func TestS7PeoplePrivacyIsolationMergeAliasesAndFourBucketSummary(t *testing.T) {
	ts := setupIsolatedS7Server(t)
	base := ts.URL + "/api/v1"

	aliceClient := newTestClient(t)
	bobClient := newTestClient(t)

	_ = registerUserForItemsTest(t, base, aliceClient, aliceClient, "s7_alice", "Alice", true)
	bobUser := registerUserForItemsTest(t, base, aliceClient, bobClient, "s7_bob", "Bob", false)

	// Shared project for Alice & Bob
	resp, raw := doJSON(t, aliceClient, http.MethodPost, base+"/projects", map[string]any{
		"name":      "共同旅行",
		"is_shared": true,
	})
	var sharedProj project.Project
	_ = json.Unmarshal(raw, &sharedProj)
	_, _ = doJSON(t, bobClient, http.MethodPost, base+"/projects/join", map[string]any{
		"invite_code": *sharedProj.InviteCode,
	})

	// 1. Alice creates two duplicate people ("女友" and "小美")
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/people", map[string]any{
		"name":           "女友",
		"aliases":        []string{"宝贝"},
		"relation":       "伴侣",
		"linked_user_id": bobUser.ID,
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create primary person = %d (%s)", resp.StatusCode, raw)
	}
	var gf people.Person
	_ = json.Unmarshal(raw, &gf)

	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/people", map[string]any{
		"name":    "小美",
		"aliases": []string{"美美"},
	})
	var aliasDup people.Person
	_ = json.Unmarshal(raw, &aliasDup)

	// 2. Strict privacy: Bob cannot view, update, merge, or delete Alice's person -> 404
	resp, _ = doJSON(t, bobClient, http.MethodGet, base+"/people/"+gf.ID.String()+"/summary", nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("bob get alice person summary = %d, want 404", resp.StatusCode)
	}
	resp, _ = doJSON(t, bobClient, http.MethodDelete, base+"/people/"+gf.ID.String(), nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("bob delete alice person = %d, want 404", resp.StatusCode)
	}

	// 3. Create items across all 4 buckets and link to both gf & aliasDup
	mkItem := func(body map[string]any) item.Item {
		r, b := doJSON(t, aliceClient, http.MethodPost, base+"/items", body)
		if r.StatusCode != http.StatusCreated {
			t.Fatalf("create item = %d (%s)", r.StatusCode, b)
		}
		var out item.Item
		_ = json.Unmarshal(b, &out)
		return out
	}

	waitItem := mkItem(map[string]any{"type": "followup", "title": "等小美发机票截图", "waiting_for": "小美"})
	promiseItem := mkItem(map[string]any{"type": "task", "title": "周末帮她修电脑"})
	memoItem := mkItem(map[string]any{"type": "memo", "title": "她提过想吃城西那家日料"})
	sharedItem := mkItem(map[string]any{"project_id": sharedProj.ID, "type": "task", "title": "共同确定酒店", "assignee_id": bobUser.ID})

	// Link promiseItem to gf, memoItem to aliasDup, sharedItem to gf
	resp, raw = doJSON(t, aliceClient, http.MethodPut, base+"/items/"+promiseItem.ID.String()+"/people", map[string]any{
		"links": []map[string]any{{"person_id": gf.ID, "role": "promised_to"}},
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("link promiseItem = %d (%s)", resp.StatusCode, raw)
	}
	resp, _ = doJSON(t, aliceClient, http.MethodPut, base+"/items/"+memoItem.ID.String()+"/people", map[string]any{
		"links": []map[string]any{{"person_id": aliasDup.ID, "role": "participant"}},
	})
	resp, _ = doJSON(t, aliceClient, http.MethodPut, base+"/items/"+sharedItem.ID.String()+"/people", map[string]any{
		"links": []map[string]any{{"person_id": gf.ID, "role": "participant"}},
	})

	// Shared item detail privacy check: Bob viewing sharedItem MUST NOT see Alice's private "女友" tag!
	resp, raw = doJSON(t, bobClient, http.MethodGet, base+"/items/"+sharedItem.ID.String(), nil)
	var bobDetail item.Detail
	_ = json.Unmarshal(raw, &bobDetail)
	if len(bobDetail.People) != 0 {
		t.Fatalf("privacy leak: bob saw alice's private people links on shared item: %+v", bobDetail.People)
	}

	// 4. Merge "小美" into "女友" -> aliases merged, memoItem migrated, "小美" deleted!
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/people/"+gf.ID.String()+"/merge", map[string]any{
		"source_person_id": aliasDup.ID,
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("merge person = %d (%s)", resp.StatusCode, raw)
	}
	var merged people.Person
	_ = json.Unmarshal(raw, &merged)
	if len(merged.Aliases) != 3 { // 宝贝, 小美, 美美
		t.Fatalf("expected 3 merged aliases, got %+v", merged.Aliases)
	}

	// 5. Verify 4-bucket summary on merged "女友":
	// waiting_from_them includes waitItem (matched by alias "小美"!), promised_to_them includes promiseItem,
	// shared_items includes sharedItem, related_memos includes memoItem (migrated from aliasDup!).
	resp, raw = doJSON(t, aliceClient, http.MethodGet, base+"/people/"+gf.ID.String()+"/summary", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("get summary = %d (%s)", resp.StatusCode, raw)
	}
	var summary people.SummaryResponse
	_ = json.Unmarshal(raw, &summary)

	if len(summary.WaitingFromThem) != 1 || summary.WaitingFromThem[0].ID != waitItem.ID {
		t.Fatalf("expected waitItem in WaitingFromThem, got %+v", summary.WaitingFromThem)
	}
	if len(summary.PromisedToThem) != 1 || summary.PromisedToThem[0].ID != promiseItem.ID {
		t.Fatalf("expected promiseItem in PromisedToThem, got %+v", summary.PromisedToThem)
	}
	if len(summary.RelatedMemos) != 1 || summary.RelatedMemos[0].ID != memoItem.ID {
		t.Fatalf("expected memoItem migrated into RelatedMemos, got %+v", summary.RelatedMemos)
	}
	if len(summary.SharedItems) != 1 || summary.SharedItems[0].ID != sharedItem.ID {
		t.Fatalf("expected sharedItem in SharedItems, got %+v", summary.SharedItems)
	}
}
