use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use serde::Deserialize;

use crate::auth::AuthUser;
use crate::error::AppResult;
use crate::models::{NoteDto, NoteGroupDto, NoteInput};
use crate::AppState;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteGroupRequest {
    pub name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReorderNoteGroupsRequest {
    pub group_ids: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppendNoteRequest {
    pub content: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveNoteGroupRequest {
    pub group_id: String,
}

pub async fn create_note_group(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(req): Json<NoteGroupRequest>,
) -> AppResult<Json<NoteGroupDto>> {
    Ok(Json(
        state.storage.create_note_group(user.id, &req.name).await?,
    ))
}

pub async fn update_note_group(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
    Json(req): Json<NoteGroupRequest>,
) -> AppResult<Json<NoteGroupDto>> {
    Ok(Json(
        state
            .storage
            .update_note_group(user.id, &id, &req.name)
            .await?,
    ))
}

pub async fn delete_note_group(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
) -> AppResult<StatusCode> {
    state.storage.delete_note_group(user.id, &id).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn reorder_note_groups(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(req): Json<ReorderNoteGroupsRequest>,
) -> AppResult<Json<Vec<NoteGroupDto>>> {
    Ok(Json(
        state
            .storage
            .reorder_note_groups(user.id, &req.group_ids)
            .await?,
    ))
}

pub async fn create_note(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(input): Json<NoteInput>,
) -> AppResult<Json<NoteDto>> {
    Ok(Json(state.storage.create_note(user.id, input).await?))
}

pub async fn update_note(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
    Json(input): Json<NoteInput>,
) -> AppResult<Json<NoteDto>> {
    Ok(Json(state.storage.update_note(user.id, &id, input).await?))
}

pub async fn append_note(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
    Json(req): Json<AppendNoteRequest>,
) -> AppResult<Json<NoteDto>> {
    Ok(Json(
        state.storage.append_note(user.id, &id, &req.content).await?,
    ))
}

pub async fn move_note_to_group(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
    Json(req): Json<MoveNoteGroupRequest>,
) -> AppResult<Json<NoteDto>> {
    Ok(Json(
        state
            .storage
            .move_note_to_group(user.id, &id, &req.group_id)
            .await?,
    ))
}

pub async fn soft_delete_note(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
) -> AppResult<Json<NoteDto>> {
    Ok(Json(state.storage.soft_delete_note(user.id, &id).await?))
}

pub async fn restore_note(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
) -> AppResult<Json<NoteDto>> {
    Ok(Json(state.storage.restore_note(user.id, &id).await?))
}

pub async fn purge_note(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
) -> AppResult<StatusCode> {
    state.storage.purge_note(user.id, &id).await?;
    Ok(StatusCode::NO_CONTENT)
}
