use axum::extract::{Path, Query, State};
use axum::Json;
use serde::Deserialize;

use crate::auth::AuthUser;
use crate::error::AppResult;
use crate::models::{
    PostponeRecurringOccurrenceInput, PostponeRecurringResultDto, RecurringOccurrenceDto,
    RecurringOccurrenceStateInput, RecurringRuleDto, RecurringRuleInput,
    RescheduleRecurringOccurrenceInput, RescheduleRecurringResultDto,
    UndoPostponeRecurringOccurrenceInput,
};
use crate::AppState;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToggleRuleRequest {
    pub active: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OccurrenceRangeQuery {
    pub from: String,
    pub to: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OccurrenceSubtaskDoneRequest {
    pub rule_id: String,
    pub occurrence_date: String,
    pub subtask_id: String,
    pub done: bool,
}

pub async fn create_rule(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(input): Json<RecurringRuleInput>,
) -> AppResult<Json<RecurringRuleDto>> {
    Ok(Json(
        state.storage.create_recurring_rule(user.id, input).await?,
    ))
}

pub async fn update_rule(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
    Json(input): Json<RecurringRuleInput>,
) -> AppResult<Json<RecurringRuleDto>> {
    Ok(Json(
        state
            .storage
            .update_recurring_rule(user.id, &id, input)
            .await?,
    ))
}

pub async fn toggle_rule(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
    Json(req): Json<ToggleRuleRequest>,
) -> AppResult<Json<RecurringRuleDto>> {
    Ok(Json(
        state
            .storage
            .toggle_recurring_rule(user.id, &id, req.active)
            .await?,
    ))
}

pub async fn archive_rule(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
) -> AppResult<Json<RecurringRuleDto>> {
    Ok(Json(
        state.storage.archive_recurring_rule(user.id, &id).await?,
    ))
}

pub async fn restore_rule(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
) -> AppResult<Json<RecurringRuleDto>> {
    Ok(Json(
        state.storage.restore_recurring_rule(user.id, &id).await?,
    ))
}

pub async fn list_occurrences(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Query(query): Query<OccurrenceRangeQuery>,
) -> AppResult<Json<Vec<RecurringOccurrenceDto>>> {
    Ok(Json(
        state
            .storage
            .list_recurring_occurrences_range(user.id, &query.from, &query.to)
            .await?,
    ))
}

pub async fn set_occurrence_state(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(input): Json<RecurringOccurrenceStateInput>,
) -> AppResult<Json<RecurringOccurrenceDto>> {
    Ok(Json(
        state
            .storage
            .set_recurring_occurrence_state(user.id, input)
            .await?,
    ))
}

pub async fn set_occurrence_subtask_done(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(req): Json<OccurrenceSubtaskDoneRequest>,
) -> AppResult<Json<RecurringOccurrenceDto>> {
    Ok(Json(
        state
            .storage
            .set_recurring_occurrence_subtask_done(
                user.id,
                &req.rule_id,
                &req.occurrence_date,
                &req.subtask_id,
                req.done,
            )
            .await?,
    ))
}

pub async fn reschedule_occurrence(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(input): Json<RescheduleRecurringOccurrenceInput>,
) -> AppResult<Json<RescheduleRecurringResultDto>> {
    Ok(Json(
        state
            .storage
            .reschedule_recurring_occurrence(user.id, input)
            .await?,
    ))
}

pub async fn postpone_occurrence(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(input): Json<PostponeRecurringOccurrenceInput>,
) -> AppResult<Json<PostponeRecurringResultDto>> {
    Ok(Json(
        state
            .storage
            .postpone_recurring_occurrence(user.id, input)
            .await?,
    ))
}

pub async fn undo_postpone_occurrence(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(input): Json<UndoPostponeRecurringOccurrenceInput>,
) -> AppResult<Json<RecurringOccurrenceDto>> {
    Ok(Json(
        state
            .storage
            .undo_postpone_recurring_occurrence(user.id, input)
            .await?,
    ))
}
