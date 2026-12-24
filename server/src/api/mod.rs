pub mod auth;
pub mod backup;
pub mod holidays;
pub mod notes;
pub mod pomodoro;
pub mod recurring;
pub mod workspace;

use axum::extract::{DefaultBodyLimit, State};
use axum::http::StatusCode;
use axum::routing::{delete, get, patch, post, put};
use axum::{Json, Router};
use serde::Serialize;

use crate::backup::MAX_BACKUP_BYTES;
use crate::AppState;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HealthResponse {
    status: &'static str,
    version: String,
    storage: &'static str,
    database: &'static str,
}

async fn health(State(state): State<AppState>) -> (StatusCode, Json<HealthResponse>) {
    match state.storage.ping().await {
        Ok(()) => (
            StatusCode::OK,
            Json(HealthResponse {
                status: "ok",
                version: state.config.app_version.clone(),
                storage: state.storage.driver_name(),
                database: "connected",
            }),
        ),
        Err(err) => {
            tracing::error!(error = %err, "health check database ping failed");
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(HealthResponse {
                    status: "degraded",
                    version: state.config.app_version.clone(),
                    storage: state.storage.driver_name(),
                    database: "disconnected",
                }),
            )
        }
    }
}

pub fn router() -> Router<AppState> {
    let backup_preview = Router::new()
        .route("/api/v1/backup/preview", post(backup::preview_backup))
        .layer(DefaultBodyLimit::max(MAX_BACKUP_BYTES));

    Router::new()
        .route("/api/v1/health", get(health))
        // Auth & Admin
        .route("/api/v1/auth/status", get(auth::auth_status))
        .route("/api/v1/auth/register", post(auth::register))
        .route("/api/v1/auth/login", post(auth::login))
        .route("/api/v1/auth/logout", post(auth::logout))
        .route("/api/v1/auth/me", get(auth::me).patch(auth::update_me))
        .route("/api/v1/auth/password", post(auth::change_password))
        .route("/api/v1/admin/users", get(auth::admin_list_users))
        .route(
            "/api/v1/admin/invites",
            get(auth::admin_list_invites).post(auth::admin_create_invite),
        )
        .route("/api/v1/admin/invites/{code}", delete(auth::admin_revoke_invite))
        // Workspace, Settings, Tags, Tasks, Subtasks, Trash, Drafts
        .route("/api/v1/workspace", get(workspace::get_workspace))
        .route("/api/v1/settings/{key}", put(workspace::set_setting))
        .route("/api/v1/tags", post(workspace::create_tag))
        .route(
            "/api/v1/tags/{id}",
            put(workspace::update_tag).delete(workspace::delete_tag),
        )
        .route("/api/v1/tasks", post(workspace::create_task))
        .route("/api/v1/tasks/schedules", post(workspace::update_task_schedules))
        .route("/api/v1/tasks/undo-restart", post(workspace::undo_restart_task))
        .route(
            "/api/v1/tasks/{id}",
            put(workspace::update_task).delete(workspace::soft_delete_task),
        )
        .route("/api/v1/tasks/{id}/cancel", post(workspace::cancel_task))
        .route(
            "/api/v1/tasks/{id}/undo-cancel",
            post(workspace::undo_cancel_task),
        )
        .route("/api/v1/tasks/{id}/restart", post(workspace::restart_task))
        .route(
            "/api/v1/tasks/{task_id}/subtasks/{subtask_id}/done",
            patch(workspace::set_subtask_done),
        )
        .route(
            "/api/v1/tasks/{task_id}/subtasks/{subtask_id}/schedule",
            put(workspace::set_subtask_schedule),
        )
        .route("/api/v1/trash", delete(workspace::empty_trash))
        .route(
            "/api/v1/trash/notes/{id}",
            delete(notes::purge_note),
        )
        .route(
            "/api/v1/trash/notes/{id}/restore",
            post(notes::restore_note),
        )
        .route("/api/v1/trash/{id}", delete(workspace::purge_task))
        .route("/api/v1/trash/{id}/restore", post(workspace::restore_task))
        .route("/api/v1/drafts", put(workspace::upsert_draft))
        .route("/api/v1/drafts/{id}", delete(workspace::delete_draft))
        // Note Groups & Notes
        .route("/api/v1/note-groups", post(notes::create_note_group))
        .route(
            "/api/v1/note-groups/reorder",
            put(notes::reorder_note_groups),
        )
        .route(
            "/api/v1/note-groups/{id}",
            put(notes::update_note_group).delete(notes::delete_note_group),
        )
        .route("/api/v1/notes", post(notes::create_note))
        .route(
            "/api/v1/notes/{id}",
            put(notes::update_note).delete(notes::soft_delete_note),
        )
        .route("/api/v1/notes/{id}/append", post(notes::append_note))
        .route("/api/v1/notes/{id}/group", patch(notes::move_note_to_group))
        // Recurring Rules & Occurrences
        .route("/api/v1/recurring/rules", post(recurring::create_rule))
        .route("/api/v1/recurring/rules/{id}", put(recurring::update_rule))
        .route(
            "/api/v1/recurring/rules/{id}/toggle",
            patch(recurring::toggle_rule),
        )
        .route(
            "/api/v1/recurring/rules/{id}/archive",
            post(recurring::archive_rule),
        )
        .route(
            "/api/v1/recurring/rules/{id}/restore",
            post(recurring::restore_rule),
        )
        .route(
            "/api/v1/recurring/occurrences",
            get(recurring::list_occurrences),
        )
        .route(
            "/api/v1/recurring/occurrences/state",
            post(recurring::set_occurrence_state),
        )
        .route(
            "/api/v1/recurring/occurrences/subtask-done",
            post(recurring::set_occurrence_subtask_done),
        )
        .route(
            "/api/v1/recurring/occurrences/reschedule",
            post(recurring::reschedule_occurrence),
        )
        .route(
            "/api/v1/recurring/occurrences/postpone",
            post(recurring::postpone_occurrence),
        )
        .route(
            "/api/v1/recurring/occurrences/undo-postpone",
            post(recurring::undo_postpone_occurrence),
        )
        // Pomodoro
        .route("/api/v1/pomodoro/state", get(pomodoro::get_state))
        .route("/api/v1/pomodoro/start", post(pomodoro::start))
        .route("/api/v1/pomodoro/toggle", post(pomodoro::toggle))
        .route("/api/v1/pomodoro/pause", post(pomodoro::pause))
        .route("/api/v1/pomodoro/resume", post(pomodoro::resume))
        .route("/api/v1/pomodoro/reset", post(pomodoro::reset))
        .route("/api/v1/pomodoro/skip", post(pomodoro::skip))
        .route("/api/v1/pomodoro/add-minutes", post(pomodoro::add_minutes))
        .route("/api/v1/pomodoro/enter-flow", post(pomodoro::enter_flow))
        .route("/api/v1/pomodoro/finish-flow", post(pomodoro::finish_flow))
        .route("/api/v1/pomodoro/hold-grace", post(pomodoro::hold_grace))
        .route("/api/v1/pomodoro/bind", post(pomodoro::bind))
        .route("/api/v1/pomodoro/settings", put(pomodoro::update_settings))
        .route("/api/v1/pomodoro/stats/daily", get(pomodoro::daily_stats))
        .route("/api/v1/pomodoro/stats/targets", get(pomodoro::target_stats))
        .route("/api/v1/pomodoro/history", post(pomodoro::history))
        // Holidays
        .route("/api/v1/holidays", get(holidays::get_holidays))
        .route("/api/v1/holidays/refresh", post(holidays::refresh_holidays))
        // Backup & Restore
        .route("/api/v1/backup/export", get(backup::export_backup))
        .route("/api/v1/backup/restore", post(backup::restore_backup))
        .route("/api/v1/backup/cancel", post(backup::cancel_restore))
        .merge(backup_preview)
}
