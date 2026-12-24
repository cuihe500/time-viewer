pub mod api;
pub mod auth;
pub mod backup;
pub mod config;
pub mod domain;
pub mod error;
pub mod holiday_calendar;
pub mod models;
pub mod pomodoro;
pub mod storage;
pub mod webui;

use std::sync::Arc;

use axum::Router;
use tower_http::trace::TraceLayer;

use crate::backup::PendingBackupStore;
use crate::config::AppConfig;
use crate::pomodoro::UserPomodoroRegistry;
use crate::storage::Storage;

#[derive(Clone)]
pub struct AppState {
    pub config: Arc<AppConfig>,
    pub storage: Storage,
    pub pomodoro: Arc<UserPomodoroRegistry>,
    pub pending_backups: Arc<PendingBackupStore>,
}

pub fn build_app(state: AppState) -> Router {
    api::router()
        .fallback(webui::serve_spa)
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}
