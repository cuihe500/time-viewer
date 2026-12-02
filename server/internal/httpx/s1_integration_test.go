package httpx_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/cookiejar"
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
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func setupIsolatedTestServer(t *testing.T) (*httptest.Server, *pgxpool.Pool) {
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

	router := httpx.NewRouter(httpx.RouterDeps{
		Version: "test-s1",
		DB:      pool,
		Auth:    authSvc,
		Project: projectSvc,
		Item:    itemSvc,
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

func newTestClient(t *testing.T) *http.Client {
	t.Helper()
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatalf("create cookie jar: %v", err)
	}
	return &http.Client{Jar: jar}
}

func doJSON(t *testing.T, client *http.Client, method, url string, body any) (*http.Response, []byte) {
	t.Helper()
	var reqBody *bytes.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("marshal request body: %v", err)
		}
		reqBody = bytes.NewReader(raw)
	} else {
		reqBody = bytes.NewReader(nil)
	}

	req, err := http.NewRequest(method, url, reqBody)
	if err != nil {
		t.Fatalf("new request %s %s: %v", method, url, err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}

	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("execute %s %s: %v", method, url, err)
	}
	defer resp.Body.Close()

	var buf bytes.Buffer
	_, _ = buf.ReadFrom(resp.Body)
	return resp, buf.Bytes()
}

func TestS1AuthAndSpaceIsolationMatrix(t *testing.T) {
	ts, pool := setupIsolatedTestServer(t)
	base := ts.URL + "/api/v1"

	anonClient := newTestClient(t)
	aliceClient := newTestClient(t)
	bobClient := newTestClient(t)
	charlieClient := newTestClient(t)

	// 1. Unauthenticated checks + initial status
	resp, raw := doJSON(t, anonClient, http.MethodGet, base+"/auth/status", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET /auth/status = %d (%s), want 200", resp.StatusCode, raw)
	}
	var statusResp auth.Status
	if err := json.Unmarshal(raw, &statusResp); err != nil {
		t.Fatalf("unmarshal status: %v", err)
	}
	if statusResp.Initialized || statusResp.OpenRegister {
		t.Fatalf("initial status = %+v, want initialized=false open_register=false", statusResp)
	}

	resp, _ = doJSON(t, anonClient, http.MethodGet, base+"/auth/me", nil)
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unauthenticated GET /auth/me = %d, want 401", resp.StatusCode)
	}
	resp, _ = doJSON(t, anonClient, http.MethodGet, base+"/projects", nil)
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unauthenticated GET /projects = %d, want 401", resp.StatusCode)
	}

	// 2. First user (Alice) registers without invite -> becomes admin + default personal space
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/auth/register", map[string]any{
		"username":     "Alice",
		"display_name": "爱丽丝",
		"password":     "strong-pass-123",
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("first register = %d (%s), want 201", resp.StatusCode, raw)
	}
	var aliceAuth struct {
		User auth.User `json:"user"`
	}
	if err := json.Unmarshal(raw, &aliceAuth); err != nil {
		t.Fatalf("unmarshal alice user: %v", err)
	}
	if aliceAuth.User.Role != auth.RoleAdmin || aliceAuth.User.Username != "alice" {
		t.Fatalf("unexpected first user: %+v", aliceAuth.User)
	}

	// Status should now be initialized=true
	resp, raw = doJSON(t, anonClient, http.MethodGet, base+"/auth/status", nil)
	if err := json.Unmarshal(raw, &statusResp); err != nil || !statusResp.Initialized {
		t.Fatalf("expected initialized=true after first user, got %d %s", resp.StatusCode, raw)
	}

	// 3. Second user (Bob) without invite must be rejected (403)
	resp, raw = doJSON(t, bobClient, http.MethodPost, base+"/auth/register", map[string]any{
		"username":     "bob",
		"display_name": "鲍勃",
		"password":     "strong-pass-123",
	})
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("second register without invite = %d (%s), want 403", resp.StatusCode, raw)
	}

	// Admin creates two system invites (one for Bob, one for Charlie)
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/auth/invites", map[string]any{
		"note":             "for bob",
		"expires_in_hours": 24,
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create invite 1 = %d (%s), want 201", resp.StatusCode, raw)
	}
	var bobInvite auth.SystemInvite
	_ = json.Unmarshal(raw, &bobInvite)

	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/auth/invites", map[string]any{
		"note": "for charlie",
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create invite 2 = %d (%s), want 201", resp.StatusCode, raw)
	}
	var charlieInvite auth.SystemInvite
	_ = json.Unmarshal(raw, &charlieInvite)

	// Expired invite check
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/auth/invites", map[string]any{
		"note": "will expire",
	})
	var expiredInvite auth.SystemInvite
	_ = json.Unmarshal(raw, &expiredInvite)
	if _, err := pool.Exec(context.Background(), `UPDATE system_invites SET expires_at = NOW() - INTERVAL '1 hour' WHERE id = $1`, expiredInvite.ID); err != nil {
		t.Fatalf("expire invite directly: %v", err)
	}
	resp, raw = doJSON(t, bobClient, http.MethodPost, base+"/auth/register", map[string]any{
		"username":     "bob",
		"display_name": "鲍勃",
		"password":     "strong-pass-123",
		"invite_code":  expiredInvite.Code,
	})
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("register with expired invite = %d (%s), want 400", resp.StatusCode, raw)
	}

	// Bob registers with valid invite -> becomes member
	resp, raw = doJSON(t, bobClient, http.MethodPost, base+"/auth/register", map[string]any{
		"username":     "bob",
		"display_name": "鲍勃",
		"password":     "strong-pass-123",
		"invite_code":  bobInvite.Code,
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("bob register = %d (%s), want 201", resp.StatusCode, raw)
	}
	var bobAuth struct {
		User auth.User `json:"user"`
	}
	_ = json.Unmarshal(raw, &bobAuth)
	if bobAuth.User.Role != auth.RoleMember {
		t.Fatalf("bob role = %q, want member", bobAuth.User.Role)
	}

	// Reusing Bob's consumed invite must fail (400)
	resp, raw = doJSON(t, charlieClient, http.MethodPost, base+"/auth/register", map[string]any{
		"username":     "charlie",
		"display_name": "查理",
		"password":     "strong-pass-123",
		"invite_code":  bobInvite.Code,
	})
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("reuse consumed invite = %d (%s), want 400", resp.StatusCode, raw)
	}

	// Non-admin (Bob) cannot create or list system invites (403)
	resp, _ = doJSON(t, bobClient, http.MethodPost, base+"/auth/invites", map[string]any{"note": "nope"})
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("member create invite = %d, want 403", resp.StatusCode)
	}
	resp, _ = doJSON(t, bobClient, http.MethodGet, base+"/auth/invites", nil)
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("member list invites = %d, want 403", resp.StatusCode)
	}

	// Charlie registers with his own invite
	resp, raw = doJSON(t, charlieClient, http.MethodPost, base+"/auth/register", map[string]any{
		"username":     "charlie",
		"display_name": "查理",
		"password":     "strong-pass-123",
		"invite_code":  charlieInvite.Code,
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("charlie register = %d (%s), want 201", resp.StatusCode, raw)
	}
	var charlieAuth struct {
		User auth.User `json:"user"`
	}
	_ = json.Unmarshal(raw, &charlieAuth)

	// 4. Verify Alice has default personal project & cannot delete or rotate invite on it
	resp, raw = doJSON(t, aliceClient, http.MethodGet, base+"/projects", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("alice GET /projects = %d (%s), want 200", resp.StatusCode, raw)
	}
	var listResp struct {
		Projects []project.Project `json:"projects"`
	}
	_ = json.Unmarshal(raw, &listResp)
	if len(listResp.Projects) != 1 || !listResp.Projects[0].IsDefault || listResp.Projects[0].IsShared {
		t.Fatalf("expected 1 default personal project, got %+v", listResp.Projects)
	}
	aliceDefaultID := listResp.Projects[0].ID

	resp, _ = doJSON(t, aliceClient, http.MethodDelete, fmt.Sprintf("%s/projects/%s", base, aliceDefaultID), nil)
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("delete default personal project = %d, want 400", resp.StatusCode)
	}
	resp, _ = doJSON(t, aliceClient, http.MethodPost, fmt.Sprintf("%s/projects/%s/invite-code/rotate", base, aliceDefaultID), nil)
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("rotate personal project invite = %d, want 400", resp.StatusCode)
	}

	// 5. Private space isolation matrix: Bob must NEVER access Alice's personal project (404)
	resp, _ = doJSON(t, bobClient, http.MethodGet, fmt.Sprintf("%s/projects/%s", base, aliceDefaultID), nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("bob GET alice personal project = %d, want 404", resp.StatusCode)
	}
	resp, _ = doJSON(t, bobClient, http.MethodPatch, fmt.Sprintf("%s/projects/%s", base, aliceDefaultID), map[string]any{"name": "hacked"})
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("bob PATCH alice personal project = %d, want 404", resp.StatusCode)
	}
	resp, _ = doJSON(t, bobClient, http.MethodDelete, fmt.Sprintf("%s/projects/%s", base, aliceDefaultID), nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("bob DELETE alice personal project = %d, want 404", resp.StatusCode)
	}

	// 6. Shared project creation, non-member isolation, join, role matrix, rotate, leave/remove
	resp, raw = doJSON(t, aliceClient, http.MethodPost, base+"/projects", map[string]any{
		"name":      "杭州周末旅行",
		"color":     "#6cb095",
		"is_shared": true,
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("alice create shared project = %d (%s), want 201", resp.StatusCode, raw)
	}
	var sharedProj project.Project
	_ = json.Unmarshal(raw, &sharedProj)
	if !sharedProj.IsShared || sharedProj.InviteCode == nil || *sharedProj.InviteCode == "" {
		t.Fatalf("expected shared project with invite code, got %+v", sharedProj)
	}
	oldCode := *sharedProj.InviteCode

	// Non-member Charlie gets 404
	resp, _ = doJSON(t, charlieClient, http.MethodGet, fmt.Sprintf("%s/projects/%s", base, sharedProj.ID), nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("non-member GET shared project = %d, want 404", resp.StatusCode)
	}

	// Bob joins via invite code (and idempotent second join)
	resp, raw = doJSON(t, bobClient, http.MethodPost, base+"/projects/join", map[string]any{"invite_code": oldCode})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("bob join shared project = %d (%s), want 200", resp.StatusCode, raw)
	}
	var bobJoined project.Project
	_ = json.Unmarshal(raw, &bobJoined)
	if bobJoined.MyRole != project.RoleEditor || bobJoined.InviteCode != nil || len(bobJoined.Members) != 2 {
		t.Fatalf("unexpected bob joined project view: %+v", bobJoined)
	}

	// Idempotent re-join
	resp, _ = doJSON(t, bobClient, http.MethodPost, base+"/projects/join", map[string]any{"invite_code": oldCode})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("bob idempotent re-join = %d, want 200", resp.StatusCode)
	}

	// Editor role boundary: Bob cannot PATCH, DELETE, rotate, or remove Alice (403)
	resp, _ = doJSON(t, bobClient, http.MethodPatch, fmt.Sprintf("%s/projects/%s", base, sharedProj.ID), map[string]any{"name": "nope"})
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("editor PATCH shared project = %d, want 403", resp.StatusCode)
	}
	resp, _ = doJSON(t, bobClient, http.MethodDelete, fmt.Sprintf("%s/projects/%s", base, sharedProj.ID), nil)
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("editor DELETE shared project = %d, want 403", resp.StatusCode)
	}
	resp, _ = doJSON(t, bobClient, http.MethodPost, fmt.Sprintf("%s/projects/%s/invite-code/rotate", base, sharedProj.ID), nil)
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("editor rotate invite = %d, want 403", resp.StatusCode)
	}
	resp, _ = doJSON(t, bobClient, http.MethodDelete, fmt.Sprintf("%s/projects/%s/members/%s", base, sharedProj.ID, aliceAuth.User.ID), nil)
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("editor remove owner = %d, want 403", resp.StatusCode)
	}

	// Owner cannot remove self (400)
	resp, _ = doJSON(t, aliceClient, http.MethodDelete, fmt.Sprintf("%s/projects/%s/members/%s", base, sharedProj.ID, aliceAuth.User.ID), nil)
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("owner remove self = %d, want 400", resp.StatusCode)
	}

	// Owner rotates invite code -> old code stops working, new code works for Charlie
	resp, raw = doJSON(t, aliceClient, http.MethodPost, fmt.Sprintf("%s/projects/%s/invite-code/rotate", base, sharedProj.ID), nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("owner rotate invite = %d (%s), want 200", resp.StatusCode, raw)
	}
	var rotatedProj project.Project
	_ = json.Unmarshal(raw, &rotatedProj)
	if rotatedProj.InviteCode == nil || *rotatedProj.InviteCode == oldCode {
		t.Fatalf("expected new invite code, got %+v", rotatedProj.InviteCode)
	}

	resp, _ = doJSON(t, charlieClient, http.MethodPost, base+"/projects/join", map[string]any{"invite_code": oldCode})
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("join with rotated-out old code = %d, want 404", resp.StatusCode)
	}
	resp, _ = doJSON(t, charlieClient, http.MethodPost, base+"/projects/join", map[string]any{"invite_code": *rotatedProj.InviteCode})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("charlie join with new code = %d, want 200", resp.StatusCode)
	}

	// Owner removes Charlie -> Charlie loses access
	resp, _ = doJSON(t, aliceClient, http.MethodDelete, fmt.Sprintf("%s/projects/%s/members/%s", base, sharedProj.ID, charlieAuth.User.ID), nil)
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("owner remove charlie = %d, want 204", resp.StatusCode)
	}
	resp, _ = doJSON(t, charlieClient, http.MethodGet, fmt.Sprintf("%s/projects/%s", base, sharedProj.ID), nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("removed charlie GET shared project = %d, want 404", resp.StatusCode)
	}

	// Editor Bob leaves project -> Bob loses access
	resp, _ = doJSON(t, bobClient, http.MethodDelete, fmt.Sprintf("%s/projects/%s/members/%s", base, sharedProj.ID, bobAuth.User.ID), nil)
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("bob leave shared project = %d, want 204", resp.StatusCode)
	}
	resp, _ = doJSON(t, bobClient, http.MethodGet, fmt.Sprintf("%s/projects/%s", base, sharedProj.ID), nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("left bob GET shared project = %d, want 404", resp.StatusCode)
	}

	// 7. Session logout invalidation & login check
	// Capture Alice's cookie before logout to verify server-side revocation
	aliceCookies := aliceClient.Jar.Cookies(resp.Request.URL)
	if len(aliceCookies) == 0 {
		t.Fatalf("expected alice session cookie in jar")
	}
	rawAliceCookie := aliceCookies[0]

	resp, _ = doJSON(t, aliceClient, http.MethodPost, base+"/auth/logout", nil)
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("alice logout = %d, want 204", resp.StatusCode)
	}

	// Replay old cookie after logout -> must be rejected (401)
	replayReq, _ := http.NewRequest(http.MethodGet, base+"/auth/me", nil)
	replayReq.AddCookie(rawAliceCookie)
	replayResp, err := http.DefaultClient.Do(replayReq)
	if err != nil {
		t.Fatalf("replay request failed: %v", err)
	}
	replayResp.Body.Close()
	if replayResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("replayed logged-out cookie = %d, want 401", replayResp.StatusCode)
	}

	// Wrong password rejected (401), correct password succeeds (200)
	resp, _ = doJSON(t, aliceClient, http.MethodPost, base+"/auth/login", map[string]any{
		"username": "alice",
		"password": "wrong-password",
	})
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("login with wrong password = %d, want 401", resp.StatusCode)
	}
	resp, _ = doJSON(t, aliceClient, http.MethodPost, base+"/auth/login", map[string]any{
		"username": "alice",
		"password": "strong-pass-123",
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("login with valid password = %d, want 200", resp.StatusCode)
	}

	// Owner deletes shared project (204)
	resp, _ = doJSON(t, aliceClient, http.MethodDelete, fmt.Sprintf("%s/projects/%s", base, sharedProj.ID), nil)
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("owner delete shared project = %d, want 204", resp.StatusCode)
	}
	resp, _ = doJSON(t, aliceClient, http.MethodGet, fmt.Sprintf("%s/projects/%s", base, sharedProj.ID), nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("GET deleted project = %d, want 404", resp.StatusCode)
	}
}
