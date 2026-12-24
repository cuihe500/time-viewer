use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};

use crate::auth::AuthUser;
use crate::error::{AppError, AppResult};
use crate::models::{
    DraftDto, DraftInput, SubtaskSchedule, TagDto, TaskDto, TaskInput, TaskScheduleChange,
    TrashKind, UndoRestartTaskInput, WorkspaceSnapshotDto,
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
    #[serde(default)]
    pub parent_id: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UndoCancelRequest {
    #[serde(default)]
    pub expected_updated_at: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct EmptyTrashQuery {
    #[serde(default)]
    pub kind: Option<TrashKind>,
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
            .create_tag(user.id, &req.name, &req.color, req.parent_id.as_deref())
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
            .update_tag(
                user.id,
                &id,
                &req.name,
                &req.color,
                req.parent_id.as_deref(),
            )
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

pub async fn cancel_task(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
) -> AppResult<Json<TaskDto>> {
    if state.pomodoro.is_task_actively_bound(user.id, &id).await {
        return Err(AppError::Domain(
            "该任务正在番茄专注中，请先结束或解绑当前专注后再取消".into(),
        ));
    }
    Ok(Json(state.storage.cancel_task(user.id, &id).await?))
}

pub async fn undo_cancel_task(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
    body: Option<Json<UndoCancelRequest>>,
) -> AppResult<Json<TaskDto>> {
    let expected = body.and_then(|Json(req)| req.expected_updated_at);
    Ok(Json(
        state
            .storage
            .undo_cancel_task(user.id, &id, expected.as_deref())
            .await?,
    ))
}

pub async fn restart_task(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
) -> AppResult<Json<TaskDto>> {
    Ok(Json(state.storage.restart_task(user.id, &id).await?))
}

pub async fn undo_restart_task(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(input): Json<UndoRestartTaskInput>,
) -> AppResult<Json<TaskDto>> {
    if state
        .pomodoro
        .is_task_actively_bound(user.id, &input.task_id)
        .await
    {
        return Err(AppError::Domain("该任务正在番茄专注中，暂无法撤销重启".into()));
    }
    Ok(Json(
        state.storage.undo_restart_task(user.id, input).await?,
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
    Query(query): Query<EmptyTrashQuery>,
) -> AppResult<Json<EmptyTrashResponse>> {
    let deleted = state
        .storage
        .empty_trash(user.id, query.kind.unwrap_or(TrashKind::Task))
        .await?;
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
