use std::net::SocketAddr;
use std::sync::Arc;

use tokio::net::TcpListener;
use tracing_subscriber::EnvFilter;

use time_viewer_server::backup::PendingBackupStore;
use time_viewer_server::config::AppConfig;
use time_viewer_server::pomodoro::UserPomodoroRegistry;
use time_viewer_server::storage::Storage;
use time_viewer_server::{build_app, AppState};

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("time_viewer_server=info,tower_http=info")),
        )
        .init();

    let config = match AppConfig::from_env() {
        Ok(cfg) => cfg,
        Err(err) => {
            tracing::error!(error = %err, "configuration error");
            std::process::exit(1);
        }
    };

    let storage = match Storage::init(&config.storage).await {
        Ok(s) => s,
        Err(err) => {
            tracing::error!(error = %err, "failed to initialize storage backend");
            std::process::exit(1);
        }
    };

    tracing::info!(
        version = %config.app_version,
        storage = storage.driver_name(),
        allow_open_register = config.allow_open_register,
        "Time Viewer storage initialized"
    );

    let addr: SocketAddr = format!("{}:{}", config.host, config.port)
        .parse()
        .expect("valid APP_HOST:APP_PORT bind address");

    let state = AppState {
        config: Arc::new(config),
        storage,
        pomodoro: Arc::new(UserPomodoroRegistry::default()),
        pending_backups: Arc::new(PendingBackupStore::default()),
    };

    let app = build_app(state);
    let listener = TcpListener::bind(addr)
        .await
        .expect("failed to bind TCP listener");
    tracing::info!(%addr, "Time Viewer server listening");

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .expect("server terminated unexpectedly");
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sig) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sig.recv().await;
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
    tracing::info!("shutdown signal received, draining connections");
}
