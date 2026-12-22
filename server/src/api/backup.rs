use axum::extract::State;
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::Json;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::auth::AuthUser;
use crate::backup::validate_and_preview_backup;
use crate::domain::{now_rfc3339, shanghai_now};
use crate::error::AppResult;
use crate::models::{BackupPreviewDto, WorkspaceBackup};
use crate::AppState;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewBackupRequest {
    pub file_name: String,
    pub backup: WorkspaceBackup,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreTokenRequest {
    pub token: Uuid,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreResponse {
    pub restored_at: String,
}

pub async fn export_backup(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> AppResult<impl IntoResponse> {
    let backup = state.storage.export_backup(user.id).await?;
    let body = serde_json::to_vec(&backup)?;
    let stamp = shanghai_now().format("%Y%m%d-%H%M%S");
    let filename = format!("time-viewer-backup-{stamp}.tv-backup");
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CONTENT_TYPE,
        "application/json; charset=utf-8".parse().unwrap(),
    );
    headers.insert(
        header::CONTENT_DISPOSITION,
        format!("attachment; filename=\"{filename}\"")
            .parse()
            .unwrap(),
    );
    headers.insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    Ok((headers, body))
}

pub async fn preview_backup(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(req): Json<PreviewBackupRequest>,
) -> AppResult<Json<BackupPreviewDto>> {
    let preview = validate_and_preview_backup(&req.backup, req.file_name)?;
    state
        .pending_backups
        .store(user.id, preview.token, req.backup)?;
    Ok(Json(preview))
}

pub async fn restore_backup(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(req): Json<RestoreTokenRequest>,
) -> AppResult<Json<RestoreResponse>> {
    let backup = state.pending_backups.take(user.id, req.token)?;
    state.storage.restore_backup(user.id, &backup).await?;
    state.pomodoro.invalidate_user(user.id).await;
    Ok(Json(RestoreResponse {
        restored_at: now_rfc3339(),
    }))
}

pub async fn cancel_restore(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(req): Json<RestoreTokenRequest>,
) -> AppResult<StatusCode> {
    state.pending_backups.cancel(user.id, req.token)?;
    Ok(StatusCode::NO_CONTENT)
}
