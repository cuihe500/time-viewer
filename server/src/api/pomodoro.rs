use axum::extract::{Query, State};
use axum::Json;
use serde::Deserialize;

use crate::auth::AuthUser;
use crate::error::AppResult;
use crate::models::{
    PomodoroDailyStatDto, PomodoroScope, PomodoroSession, PomodoroTargetStat,
};
use crate::pomodoro::{
    Phase, PomodoroAction, PomodoroDispatchResponse, PomodoroInput, PomodoroSettingsDto,
};
use crate::AppState;

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerationBody {
    pub expected_generation: Option<u64>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResetBody {
    pub phase: Option<Phase>,
    pub expected_generation: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddMinutesBody {
    pub minutes: u32,
    pub expected_generation: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FinishFlowBody {
    pub start_break: bool,
    pub expected_generation: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HoldGraceBody {
    pub hold: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyStatsQuery {
    pub from: String,
    pub to: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TargetStatsQuery {
    pub today: String,
}

pub async fn get_state(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> AppResult<Json<PomodoroDispatchResponse>> {
    Ok(Json(
        state
            .pomodoro
            .dispatch(&state.storage, user.id, PomodoroAction::Tick)
            .await?,
    ))
}

pub async fn start(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    input: Option<Json<PomodoroInput>>,
) -> AppResult<Json<PomodoroDispatchResponse>> {
    Ok(Json(
        state
            .pomodoro
            .dispatch(
                &state.storage,
                user.id,
                PomodoroAction::Start(input.map(|Json(v)| v)),
            )
            .await?,
    ))
}

pub async fn toggle(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    input: Option<Json<PomodoroInput>>,
) -> AppResult<Json<PomodoroDispatchResponse>> {
    Ok(Json(
        state
            .pomodoro
            .dispatch(
                &state.storage,
                user.id,
                PomodoroAction::Toggle(input.map(|Json(v)| v)),
            )
            .await?,
    ))
}

pub async fn pause(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    body: Option<Json<GenerationBody>>,
) -> AppResult<Json<PomodoroDispatchResponse>> {
    let expected_generation = body.and_then(|Json(b)| b.expected_generation);
    Ok(Json(
        state
            .pomodoro
            .dispatch(
                &state.storage,
                user.id,
                PomodoroAction::Pause {
                    expected_generation,
                },
            )
            .await?,
    ))
}

pub async fn resume(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    body: Option<Json<GenerationBody>>,
) -> AppResult<Json<PomodoroDispatchResponse>> {
    let expected_generation = body.and_then(|Json(b)| b.expected_generation);
    Ok(Json(
        state
            .pomodoro
            .dispatch(
                &state.storage,
                user.id,
                PomodoroAction::Resume {
                    expected_generation,
                },
            )
            .await?,
    ))
}

pub async fn reset(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    body: Option<Json<ResetBody>>,
) -> AppResult<Json<PomodoroDispatchResponse>> {
    let body = body.map(|Json(b)| b).unwrap_or_default();
    Ok(Json(
        state
            .pomodoro
            .dispatch(
                &state.storage,
                user.id,
                PomodoroAction::Reset {
                    phase: body.phase,
                    expected_generation: body.expected_generation,
                },
            )
            .await?,
    ))
}

pub async fn skip(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    body: Option<Json<GenerationBody>>,
) -> AppResult<Json<PomodoroDispatchResponse>> {
    let expected_generation = body.and_then(|Json(b)| b.expected_generation);
    Ok(Json(
        state
            .pomodoro
            .dispatch(
                &state.storage,
                user.id,
                PomodoroAction::Skip {
                    expected_generation,
                },
            )
            .await?,
    ))
}

pub async fn add_minutes(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<AddMinutesBody>,
) -> AppResult<Json<PomodoroDispatchResponse>> {
    Ok(Json(
        state
            .pomodoro
            .dispatch(
                &state.storage,
                user.id,
                PomodoroAction::Add {
                    minutes: body.minutes,
                    expected_generation: body.expected_generation,
                },
            )
            .await?,
    ))
}

pub async fn enter_flow(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    body: Option<Json<GenerationBody>>,
) -> AppResult<Json<PomodoroDispatchResponse>> {
    let expected_generation = body.and_then(|Json(b)| b.expected_generation);
    Ok(Json(
        state
            .pomodoro
            .dispatch(
                &state.storage,
                user.id,
                PomodoroAction::EnterFlow {
                    expected_generation,
                },
            )
            .await?,
    ))
}

pub async fn finish_flow(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<FinishFlowBody>,
) -> AppResult<Json<PomodoroDispatchResponse>> {
    Ok(Json(
        state
            .pomodoro
            .dispatch(
                &state.storage,
                user.id,
                PomodoroAction::FinishFlow {
                    start_break: body.start_break,
                    expected_generation: body.expected_generation,
                },
            )
            .await?,
    ))
}

pub async fn hold_grace(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<HoldGraceBody>,
) -> AppResult<Json<PomodoroDispatchResponse>> {
    Ok(Json(
        state
            .pomodoro
            .dispatch(
                &state.storage,
                user.id,
                PomodoroAction::HoldGrace { hold: body.hold },
            )
            .await?,
    ))
}

pub async fn bind(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(input): Json<PomodoroInput>,
) -> AppResult<Json<PomodoroDispatchResponse>> {
    Ok(Json(
        state
            .pomodoro
            .dispatch(&state.storage, user.id, PomodoroAction::Bind(input))
            .await?,
    ))
}

pub async fn update_settings(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(settings): Json<PomodoroSettingsDto>,
) -> AppResult<Json<PomodoroDispatchResponse>> {
    Ok(Json(
        state
            .pomodoro
            .dispatch(&state.storage, user.id, PomodoroAction::Settings(settings))
            .await?,
    ))
}

pub async fn daily_stats(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Query(query): Query<DailyStatsQuery>,
) -> AppResult<Json<Vec<PomodoroDailyStatDto>>> {
    Ok(Json(
        state
            .storage
            .list_pomodoro_daily_stats(user.id, &query.from, &query.to)
            .await?,
    ))
}

pub async fn target_stats(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Query(query): Query<TargetStatsQuery>,
) -> AppResult<Json<Vec<PomodoroTargetStat>>> {
    Ok(Json(
        state
            .storage
            .pomodoro_target_stats(user.id, &query.today)
            .await?,
    ))
}

pub async fn history(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(scope): Json<PomodoroScope>,
) -> AppResult<Json<Vec<PomodoroSession>>> {
    Ok(Json(state.storage.pomodoro_history(user.id, scope).await?))
}
