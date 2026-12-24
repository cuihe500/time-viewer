use axum::extract::State;
use axum::Json;
use serde::Deserialize;

use crate::auth::AuthUser;
use crate::error::AppResult;
use crate::holiday_calendar::Snapshot as HolidaySnapshot;
use crate::AppState;

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefreshHolidaysRequest {
    #[serde(default)]
    pub years: Vec<i32>,
    #[serde(default)]
    pub force: bool,
}

pub async fn get_holidays(
    State(state): State<AppState>,
    AuthUser(_): AuthUser,
) -> AppResult<Json<HolidaySnapshot>> {
    Ok(Json(state.storage.get_holiday_calendar().await?))
}

pub async fn refresh_holidays(
    State(state): State<AppState>,
    AuthUser(_): AuthUser,
    body: Option<Json<RefreshHolidaysRequest>>,
) -> AppResult<Json<HolidaySnapshot>> {
    let req = body.map(|Json(v)| v).unwrap_or_default();
    Ok(Json(
        state
            .storage
            .refresh_holiday_calendar(req.years, req.force)
            .await?,
    ))
}
