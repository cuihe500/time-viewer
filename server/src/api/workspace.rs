use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};

use crate::auth::AuthUser;
use crate::error::AppResult;
use crate::models::{
    DraftDto, DraftInput, SubtaskSchedule, TagDto, TaskDto, TaskInput, TaskScheduleChange,
    WorkspaceSnapshotDto,
};
use crate::AppState;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetSettingRequest {
    pub value: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagRequest {
    pub name: String,
    pub color: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTaskRequest {
    pub input: TaskInput,
    #[serde(default)]
    pub from_draft_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSchedulesRequest {
    pub changes: Vec<TaskScheduleChange>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtaskDoneRequest {
    pub done: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtaskScheduleRequest {
    pub schedule: Option<SubtaskSchedule>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmptyTrashResponse {
    pub deleted: usize,
}

pub async fn get_workspace(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> AppResult<Json<WorkspaceSnapshotDto>> {
    Ok(Json(state.storage.get_workspace_snapshot(user.id).await?))
}

pub async fn set_setting(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(key): Path<String>,
    Json(req): Json<SetSettingRequest>,
) -> AppResult<StatusCode> {
    state
        .storage
        .set_ui_setting(user.id, &key, &req.value)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn create_tag(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(req): Json<TagRequest>,
) -> AppResult<Json<TagDto>> {
    Ok(Json(
        state
            .storage
            .create_tag(user.id, &req.name, &req.color)
            .await?,
    ))
}

pub async fn update_tag(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
    Json(req): Json<TagRequest>,
) -> AppResult<Json<TagDto>> {
    Ok(Json(
        state
            .storage
            .update_tag(user.id, &id, &req.name, &req.color)
            .await?,
    ))
}

pub async fn delete_tag(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
) -> AppResult<StatusCode> {
    state.storage.delete_tag(user.id, &id).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn create_task(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(req): Json<CreateTaskRequest>,
) -> AppResult<Json<TaskDto>> {
    Ok(Json(
        state
            .storage
            .create_task(user.id, req.input, req.from_draft_id.as_deref())
            .await?,
    ))
}

pub async fn update_task(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
    Json(input): Json<TaskInput>,
) -> AppResult<Json<TaskDto>> {
    Ok(Json(state.storage.update_task(user.id, &id, input).await?))
}

pub async fn update_task_schedules(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(req): Json<UpdateSchedulesRequest>,
) -> AppResult<Json<Vec<TaskDto>>> {
    Ok(Json(
        state
            .storage
            .update_task_schedules(user.id, req.changes)
            .await?,
    ))
}

pub async fn set_subtask_done(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path((task_id, subtask_id)): Path<(String, String)>,
    Json(req): Json<SubtaskDoneRequest>,
) -> AppResult<Json<TaskDto>> {
    Ok(Json(
        state
            .storage
            .set_subtask_done(user.id, &task_id, &subtask_id, req.done)
            .await?,
    ))
}

pub async fn set_subtask_schedule(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path((task_id, subtask_id)): Path<(String, String)>,
    Json(req): Json<SubtaskScheduleRequest>,
) -> AppResult<Json<TaskDto>> {
    Ok(Json(
        state
            .storage
            .set_subtask_schedule(user.id, &task_id, &subtask_id, req.schedule)
            .await?,
    ))
}

pub async fn soft_delete_task(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
) -> AppResult<Json<TaskDto>> {
    Ok(Json(state.storage.soft_delete_task(user.id, &id).await?))
}

pub async fn restore_task(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
) -> AppResult<Json<TaskDto>> {
    Ok(Json(state.storage.restore_task(user.id, &id).await?))
}

pub async fn purge_task(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
) -> AppResult<StatusCode> {
    state.storage.purge_task(user.id, &id).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn empty_trash(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> AppResult<Json<EmptyTrashResponse>> {
    let deleted = state.storage.empty_trash(user.id).await?;
    Ok(Json(EmptyTrashResponse { deleted }))
}

pub async fn upsert_draft(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(input): Json<DraftInput>,
) -> AppResult<Json<DraftDto>> {
    Ok(Json(state.storage.upsert_draft(user.id, input).await?))
}

pub async fn delete_draft(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
) -> AppResult<StatusCode> {
    state.storage.delete_draft(user.id, &id).await?;
    Ok(StatusCode::NO_CONTENT)
}
