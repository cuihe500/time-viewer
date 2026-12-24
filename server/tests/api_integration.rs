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

    // 12. Hierarchical tags: child inherits parent color, parent recolor cascades, child delete falls back to parent
    let (status, _, sub_tag) = send_json(
        app,
        Method::POST,
        "/api/v1/tags",
        Some(&cookie_a),
        Some(json!({ "name": "核心项目", "color": "rose", "parentId": "work" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(sub_tag["parentId"], "work");
    assert_eq!(sub_tag["color"], "blue"); // inherited from "work"
    let sub_tag_id = sub_tag["id"].as_str().unwrap().to_string();

    // 3rd level nesting rejected
    let (status, _, _) = send_json(
        app,
        Method::POST,
        "/api/v1/tags",
        Some(&cookie_a),
        Some(json!({ "name": "三级标签", "color": "blue", "parentId": sub_tag_id })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Recoloring parent cascades to child
    let (status, _, _) = send_json(
        app,
        Method::PUT,
        "/api/v1/tags/work",
        Some(&cookie_a),
        Some(json!({ "name": "工作", "color": "indigo" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _, ws_tags) = send_json(app, Method::GET, "/api/v1/workspace", Some(&cookie_a), None).await;
    assert_eq!(status, StatusCode::OK);
    let found_sub = ws_tags["tags"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["id"] == sub_tag_id)
        .unwrap();
    assert_eq!(found_sub["color"], "indigo");

    // 13. Task cancellation, active pomodoro guard, restart (expired -> pool), undo-restart, undo-cancel
    // Task is currently bound to Alice's running pomodoro from step 9 -> cancel blocked
    let (status, _, _) = send_json(
        app,
        Method::POST,
        &format!("/api/v1/tasks/{task_id}/cancel"),
        Some(&cookie_a),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Create a clean past timeline task with subtasks to test auto-completion & cancellation
    let (status, _, t2) = send_json(
        app,
        Method::POST,
        "/api/v1/tasks",
        Some(&cookie_a),
        Some(json!({
            "input": {
                "title": "历史待取消任务",
                "note": "保留备注",
                "mode": "timeline",
                "tagId": sub_tag_id,
                "priority": "P2",
                "done": false,
                "date": "2020-01-01",
                "startMin": 540,
                "duration": 45,
                "dateStart": "2020-01-01",
                "dateEnd": "2020-01-01",
                "subtasks": [
                    { "id": "s-pre", "text": "预完成", "done": true },
                    { "id": "s-auto", "text": "联动项", "done": false }
                ]
            }
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let t2_id = t2["id"].as_str().unwrap().to_string();

    // Completing parent auto-completes undone subtask; uncompleting restores only auto-completed one
    let (status, _, t2_done) = send_json(
        app,
        Method::PUT,
        &format!("/api/v1/tasks/{t2_id}"),
        Some(&cookie_a),
        Some(json!({
            "title": "历史待取消任务",
            "note": "保留备注",
            "mode": "timeline",
            "tagId": sub_tag_id,
            "priority": "P2",
            "done": true,
            "date": "2020-01-01",
            "startMin": 540,
            "duration": 45,
            "dateStart": "2020-01-01",
            "dateEnd": "2020-01-01",
            "subtasks": [
                { "id": "s-pre", "text": "预完成", "done": true },
                { "id": "s-auto", "text": "联动项", "done": false }
            ],
            "changedSubtaskDoneIds": []
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(t2_done["subtasks"][0]["autoCompletedByParent"], false);
    assert_eq!(t2_done["subtasks"][1]["done"], true);
    assert_eq!(t2_done["subtasks"][1]["autoCompletedByParent"], true);

    let (status, _, t2_undone) = send_json(
        app,
        Method::PUT,
        &format!("/api/v1/tasks/{t2_id}"),
        Some(&cookie_a),
        Some(json!({
            "title": "历史待取消任务",
            "note": "保留备注",
            "mode": "timeline",
            "tagId": sub_tag_id,
            "priority": "P2",
            "done": false,
            "date": "2020-01-01",
            "startMin": 540,
            "duration": 45,
            "dateStart": "2020-01-01",
            "dateEnd": "2020-01-01",
            "subtasks": [
                { "id": "s-pre", "text": "预完成", "done": true },
                { "id": "s-auto", "text": "联动项", "done": true }
            ],
            "changedSubtaskDoneIds": []
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(t2_undone["subtasks"][0]["done"], true);
    assert_eq!(t2_undone["subtasks"][1]["done"], false);

    // Uncheck s-pre so cancel succeeds
    let (status, _, _) = send_json(
        app,
        Method::PATCH,
        &format!("/api/v1/tasks/{t2_id}/subtasks/s-pre/done"),
        Some(&cookie_a),
        Some(json!({ "done": false })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, cancelled) = send_json(
        app,
        Method::POST,
        &format!("/api/v1/tasks/{t2_id}/cancel"),
        Some(&cookie_a),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let cancelled_at = cancelled["cancelledAt"].as_str().unwrap().to_string();

    // Restart expired task moves it to pool
    let (status, _, restarted) = send_json(
        app,
        Method::POST,
        &format!("/api/v1/tasks/{t2_id}/restart"),
        Some(&cookie_a),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(restarted["mode"], "pool");
    assert!(restarted["cancelledAt"].is_null());

    // Undo restart restores timeline + cancelledAt
    let (status, _, undo_res) = send_json(
        app,
        Method::POST,
        "/api/v1/tasks/undo-restart",
        Some(&cookie_a),
        Some(json!({
            "taskId": t2_id,
            "expectedUpdatedAt": restarted["updatedAt"],
            "mode": "timeline",
            "date": "2020-01-01",
            "dateStart": "2020-01-01",
            "dateEnd": "2020-01-01",
            "cancelledAt": cancelled_at
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(undo_res["mode"], "timeline");
    assert_eq!(undo_res["cancelledAt"], cancelled_at);

    // 14. Note groups & notes CRUD, append, move, trash separation, and multi-user isolation
    let (status, _, grp1) = send_json(
        app,
        Method::POST,
        "/api/v1/note-groups",
        Some(&cookie_a),
        Some(json!({ "name": "研发笔记" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let grp1_id = grp1["id"].as_str().unwrap().to_string();

    let (status, _, note1) = send_json(
        app,
        Method::POST,
        "/api/v1/notes",
        Some(&cookie_a),
        Some(json!({
            "title": "架构记录",
            "content": "```mermaid\ngraph TD\nA-->B\n```",
            "tagId": sub_tag_id,
            "groupId": grp1_id,
            "pinned": true,
            "linkedDate": "2026-12-24"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let note1_id = note1["id"].as_str().unwrap().to_string();

    let (status, _, appended) = send_json(
        app,
        Method::POST,
        &format!("/api/v1/notes/{note1_id}/append"),
        Some(&cookie_a),
        Some(json!({ "content": "补充结论" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(appended["content"].as_str().unwrap().ends_with("\n\n补充结论"));

    // Bob cannot read/delete Alice's note
    let (status, _, _) = send_json(
        app,
        Method::DELETE,
        &format!("/api/v1/notes/{note1_id}"),
        Some(&cookie_b),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Create & trash a second note, verify empty_trash?kind=note does NOT touch trashed tasks
    let (status, _, note2) = send_json(
        app,
        Method::POST,
        "/api/v1/notes",
        Some(&cookie_a),
        Some(json!({ "title": "临时草记", "content": "待删" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let note2_id = note2["id"].as_str().unwrap().to_string();
    let (status, _, _) = send_json(
        app,
        Method::DELETE,
        &format!("/api/v1/notes/{note2_id}"),
        Some(&cookie_a),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // Full v1.1/v0.2.19 backup export from Alice -> preview & restore into Bob (notes + noteGroups + hierarchical tags + cancelled tasks)
    let (status, _, exported2) = send_json(app, Method::GET, "/api/v1/backup/export", Some(&cookie_a), None).await;
    assert_eq!(status, StatusCode::OK);
    let (status, _, preview2) = send_json(
        app,
        Method::POST,
        "/api/v1/backup/preview",
        Some(&cookie_b),
        Some(json!({ "fileName": "full-v11.tv-backup", "backup": exported2 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(preview2["notes"], 1);
    assert_eq!(preview2["noteGroups"], 1);
    assert_eq!(preview2["trash"], 1);
    let token2 = preview2["token"].as_str().unwrap().to_string();
    let (status, _, _) = send_json(
        app,
        Method::POST,
        "/api/v1/backup/restore",
        Some(&cookie_b),
        Some(json!({ "token": token2 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _, bob_ws2) = send_json(app, Method::GET, "/api/v1/workspace", Some(&cookie_b), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(bob_ws2["notes"].as_array().unwrap().len(), 1);
    assert_eq!(bob_ws2["noteGroups"].as_array().unwrap().len(), 1);
    assert_eq!(bob_ws2["trashedNotes"].as_array().unwrap().len(), 1);

    // Also verify legacy v0.2.16 backup (without notes/note_groups, 5-col tags, 15-col tasks, 9-col task_subtasks) restores cleanly!
    let mut v0216_backup = exported2.clone();
    v0216_backup["format"] = json!("dayweave-workspace");
    let data_obj = v0216_backup["data"].as_object_mut().unwrap();
    data_obj.remove("notes");
    data_obj.remove("note_groups");
    // Keep only top-level tags truncated to 5 cols, tasks truncated to 15 cols, subtasks truncated to 9 cols
    let legacy_tags: Vec<Value> = data_obj["tags"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|r| r[5].as_str().unwrap_or("").is_empty())
        .map(|r| Value::Array(r.as_array().unwrap()[..5].to_vec()))
        .collect();
    data_obj.insert("tags".into(), Value::Array(legacy_tags));
    let legacy_tasks: Vec<Value> = data_obj["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| Value::Array(r.as_array().unwrap()[..15].to_vec()))
        .collect();
    data_obj.insert("tasks".into(), Value::Array(legacy_tasks));
    let legacy_subs: Vec<Value> = data_obj["task_subtasks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| Value::Array(r.as_array().unwrap()[..9].to_vec()))
        .collect();
    data_obj.insert("task_subtasks".into(), Value::Array(legacy_subs));

    let (status, _, preview_legacy) = send_json(
        app,
        Method::POST,
        "/api/v1/backup/preview",
        Some(&cookie_b),
        Some(json!({ "fileName": "v0216.dayweave-backup", "backup": v0216_backup })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(preview_legacy["notes"], 0);
    let token_legacy = preview_legacy["token"].as_str().unwrap().to_string();
    let (status, _, _) = send_json(
        app,
        Method::POST,
        "/api/v1/backup/restore",
        Some(&cookie_b),
        Some(json!({ "token": token_legacy })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // Deleting child tag falls back Alice's note & task to parent tag "work"
    let (status, _, _) = send_json(
        app,
        Method::DELETE,
        &format!("/api/v1/tags/{sub_tag_id}"),
        Some(&cookie_a),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _, alice_ws_after_tag_del) = send_json(app, Method::GET, "/api/v1/workspace", Some(&cookie_a), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(alice_ws_after_tag_del["notes"][0]["tagId"], "work");
    let t2_after = alice_ws_after_tag_del["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["id"] == t2_id)
        .unwrap();
    assert_eq!(t2_after["tagId"], "work");

    // Empty note trash only clears notes
    let (status, _, emptied) = send_json(
        app,
        Method::DELETE,
        "/api/v1/trash?kind=note",
        Some(&cookie_a),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(emptied["deleted"], 1);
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
