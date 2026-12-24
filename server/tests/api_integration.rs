use std::sync::Arc;

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tempfile::TempDir;
use tower::ServiceExt;

use time_viewer_server::backup::PendingBackupStore;
use time_viewer_server::config::{AppConfig, StorageConfig};
use time_viewer_server::pomodoro::UserPomodoroRegistry;
use time_viewer_server::storage::Storage;
use time_viewer_server::{build_app, AppState};

async fn make_sqlite_app() -> (axum::Router, TempDir) {
    let dir = TempDir::new().expect("tempdir");
    let config = AppConfig {
        host: "127.0.0.1".into(),
        port: 0,
        storage: StorageConfig::Sqlite {
            data_dir: dir.path().to_path_buf(),
        },
        allow_open_register: false,
        cookie_secure: false,
        session_ttl_days: 7,
        app_version: "1.0.0-test".into(),
    };
    let storage = Storage::init(&config.storage).await.expect("sqlite storage");
    let state = AppState {
        config: Arc::new(config),
        storage,
        pomodoro: Arc::new(UserPomodoroRegistry::default()),
        pending_backups: Arc::new(PendingBackupStore::default()),
    };
    (build_app(state), dir)
}

async fn send_json(
    app: &axum::Router,
    method: Method,
    uri: &str,
    cookie: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Option<String>, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(c) = cookie {
        builder = builder.header(header::COOKIE, c);
    }
    let req = if let Some(b) = body {
        builder
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(b.to_string()))
            .unwrap()
    } else {
        builder.body(Body::empty()).unwrap()
    };
    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let set_cookie = resp
        .headers()
        .get(header::SET_COOKIE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.split(';').next().unwrap_or("").to_string());
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let parsed = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into()))
    };
    (status, set_cookie, parsed)
}

async fn run_full_multi_tenant_suite(app: &axum::Router) {
    // 1. Health endpoint works unauthenticated
    let (status, _, health) = send_json(app, Method::GET, "/api/v1/health", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(health["status"], "ok");
    assert_eq!(health["database"], "connected");

    // 2. Unauthenticated workspace access is rejected
    let (status, _, _) = send_json(app, Method::GET, "/api/v1/workspace", None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // 3. First user registers without invite code and becomes admin
    let (status, cookie_a, reg_a) = send_json(
        app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "username": "alice",
            "displayName": "Alice",
            "password": "password1234"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(reg_a["user"]["role"], "admin");
    let cookie_a = cookie_a.expect("session cookie for alice");

    // 4. Second user cannot register without invite code
    let (status, _, _) = send_json(
        app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "username": "bob",
            "password": "password1234"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // 5. Admin creates an invite code and Bob registers with it
    let (status, _, invite) = send_json(
        app,
        Method::POST,
        "/api/v1/admin/invites",
        Some(&cookie_a),
        Some(json!({ "note": "for bob", "expiresInDays": 7 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let code = invite["code"].as_str().unwrap().to_string();

    let (status, cookie_b, reg_b) = send_json(
        app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "username": "bob",
            "displayName": "Bob",
            "password": "password1234",
            "inviteCode": code
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(reg_b["user"]["role"], "member");
    let cookie_b = cookie_b.expect("session cookie for bob");

    // Non-admin Bob cannot list invites
    let (status, _, _) = send_json(app, Method::GET, "/api/v1/admin/invites", Some(&cookie_b), None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // 6. Alice creates a draft, converts it to a flex task, and schedules a subtask
    let (status, _, draft) = send_json(
        app,
        Method::PUT,
        "/api/v1/drafts",
        Some(&cookie_a),
        Some(json!({
            "title": "Q4 规划",
            "mode": "flex",
            "tagId": "work",
            "priority": "P1",
            "dateStart": "2026-12-22",
            "dateEnd": "2026-12-25"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let draft_id = draft["id"].as_str().unwrap().to_string();

    let (status, _, task) = send_json(
        app,
        Method::POST,
        "/api/v1/tasks",
        Some(&cookie_a),
        Some(json!({
            "fromDraftId": draft_id,
            "input": {
                "title": "Q4 规划",
                "note": "仅 Alice 可见",
                "mode": "flex",
                "tagId": "work",
                "priority": "P1",
                "done": false,
                "date": "2026-12-22",
                "startMin": 600,
                "duration": 60,
                "dateStart": "2026-12-22",
                "dateEnd": "2026-12-25",
                "subtasks": [
                    { "id": "sub-1", "text": "拆解里程碑", "done": false }
                ]
            }
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let task_id = task["id"].as_str().unwrap().to_string();

    let (status, _, scheduled) = send_json(
        app,
        Method::PUT,
        &format!("/api/v1/tasks/{task_id}/subtasks/sub-1/schedule"),
        Some(&cookie_a),
        Some(json!({
            "schedule": { "date": "2026-12-23", "startMin": 600, "duration": 30 }
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(scheduled["subtasks"][0]["schedule"]["date"], "2026-12-23");

    // 7. Strict Multi-User Isolation: Bob cannot see or delete Alice's task
    let (status, _, bob_ws) = send_json(app, Method::GET, "/api/v1/workspace", Some(&cookie_b), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(bob_ws["tasks"].as_array().unwrap().len(), 0);
    assert_eq!(bob_ws["tags"].as_array().unwrap().len(), 5);

    let (status, _, _) = send_json(
        app,
        Method::DELETE,
        &format!("/api/v1/tasks/{task_id}"),
        Some(&cookie_b),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // 8. Recurring rule + occurrence + reschedule this_and_future freeze
    let (status, _, rule) = send_json(
        app,
        Method::POST,
        "/api/v1/recurring/rules",
        Some(&cookie_a),
        Some(json!({
            "title": "晨间站会",
            "frequency": "daily",
            "mode": "timeline",
            "startMin": 570,
            "duration": 30,
            "startsOn": "2026-12-20",
            "active": true
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let rule_id = rule["id"].as_str().unwrap().to_string();

    let (status, _, resched) = send_json(
        app,
        Method::POST,
        "/api/v1/recurring/occurrences/reschedule",
        Some(&cookie_a),
        Some(json!({
            "ruleId": rule_id,
            "occurrenceDate": "2026-12-22",
            "startMin": 600,
            "duration": 45,
            "scope": "this_and_future"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(resched["occurrence"]["startMin"], 600);

    // Verify past day 2026-12-21 remained frozen at 570 while 2026-12-22 is 600
    let (status, _, occs) = send_json(
        app,
        Method::GET,
        "/api/v1/recurring/occurrences?from=2026-12-20&to=2026-12-23",
        Some(&cookie_a),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let occ_arr = occs.as_array().unwrap();
    let d21 = occ_arr.iter().find(|o| o["occurrenceDate"] == "2026-12-21").unwrap();
    let d22 = occ_arr.iter().find(|o| o["occurrenceDate"] == "2026-12-22").unwrap();
    assert_eq!(d21["startMin"], 570);
    assert_eq!(d22["startMin"], 600);

    // 9. Pomodoro per-user state machine isolation
    let (status, _, pomo_a) = send_json(
        app,
        Method::POST,
        "/api/v1/pomodoro/start",
        Some(&cookie_a),
        Some(json!({ "taskId": task_id, "title": "Q4 规划" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(pomo_a["state"]["status"], "running");

    let (status, _, pomo_b) = send_json(app, Method::GET, "/api/v1/pomodoro/state", Some(&cookie_b), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(pomo_b["state"]["status"], "idle");

    // 10. Backup export from Alice -> import preview + restore into Bob (proving format & isolation)
    let (status, _, exported) = send_json(app, Method::GET, "/api/v1/backup/export", Some(&cookie_a), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(exported["format"], "time-viewer-workspace");

    // Also test legacy dayweave-workspace format acceptance!
    let mut legacy_backup = exported.clone();
    legacy_backup["format"] = json!("dayweave-workspace");

    let (status, _, preview) = send_json(
        app,
        Method::POST,
        "/api/v1/backup/preview",
        Some(&cookie_b),
        Some(json!({ "fileName": "legacy.dayweave-backup", "backup": legacy_backup })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(preview["tasks"], 1);
    assert_eq!(preview["recurringRules"], 1);
    let restore_token = preview["token"].as_str().unwrap().to_string();

    let (status, _, _) = send_json(
        app,
        Method::POST,
        "/api/v1/backup/restore",
        Some(&cookie_b),
        Some(json!({ "token": restore_token })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, bob_after) = send_json(app, Method::GET, "/api/v1/workspace", Some(&cookie_b), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(bob_after["tasks"].as_array().unwrap().len(), 1);
    assert_eq!(bob_after["tasks"][0]["title"], "Q4 规划");

    // 11. Holidays endpoint returns bundled 2026 baseline
    let (status, _, holidays) = send_json(app, Method::GET, "/api/v1/holidays", Some(&cookie_a), None).await;
    assert_eq!(status, StatusCode::OK);
    assert!(holidays["availableYears"].as_array().unwrap().contains(&json!(2026)));
}

#[tokio::test]
async fn sqlite_full_multi_tenant_and_domain_suite() {
    let (app, _dir) = make_sqlite_app().await;
    run_full_multi_tenant_suite(&app).await;
}

#[tokio::test]
#[ignore = "Set TEST_DATABASE_URL to run against a real PostgreSQL instance"]
async fn postgres_full_multi_tenant_and_domain_suite() {
    let url = std::env::var("TEST_DATABASE_URL").expect("TEST_DATABASE_URL must be set");
    let config = AppConfig {
        host: "127.0.0.1".into(),
        port: 0,
        storage: StorageConfig::Postgres { database_url: url },
        allow_open_register: false,
        cookie_secure: false,
        session_ttl_days: 7,
        app_version: "1.0.0-pg-test".into(),
    };
    let storage = Storage::init(&config.storage).await.expect("pg storage");
    let state = AppState {
        config: Arc::new(config),
        storage,
        pomodoro: Arc::new(UserPomodoroRegistry::default()),
        pending_backups: Arc::new(PendingBackupStore::default()),
    };
    let app = build_app(state);
    run_full_multi_tenant_suite(&app).await;
}
