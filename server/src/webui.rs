//! Serves the compiled frontend SPA embedded via `rust-embed` from `../web/dist`.

use axum::http::{header, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use rust_embed::Embed;

#[derive(Embed)]
#[folder = "../web/dist"]
struct WebAssets;

fn cache_control_for(path: &str) -> &'static str {
    if path == "index.html"
        || path == "sw.js"
        || path == "registerSW.js"
        || path == "manifest.webmanifest"
    {
        "no-cache"
    } else if path.starts_with("assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "public, max-age=3600"
    }
}

fn asset_response(path: &str) -> Option<Response> {
    let file = WebAssets::get(path)?;
    let mime = if path.ends_with(".webmanifest") {
        "application/manifest+json; charset=utf-8".to_string()
    } else if path.ends_with(".js") {
        "text/javascript; charset=utf-8".to_string()
    } else {
        mime_guess::from_path(path)
            .first_or_octet_stream()
            .as_ref()
            .to_string()
    };
    Some(
        (
            [
                (header::CONTENT_TYPE, mime),
                (header::CACHE_CONTROL, cache_control_for(path).to_string()),
            ],
            file.data.into_owned(),
        )
            .into_response(),
    )
}

pub async fn serve_spa(uri: Uri) -> Response {
    let raw = uri.path().trim_start_matches('/');
    if raw.starts_with("api/") {
        return (
            StatusCode::NOT_FOUND,
            [(header::CONTENT_TYPE, "application/json; charset=utf-8")],
            r#"{"code":"NOT_FOUND","message":"接口不存在"}"#,
        )
            .into_response();
    }
    let path = if raw.is_empty() { "index.html" } else { raw };
    if let Some(resp) = asset_response(path) {
        return resp;
    }
    // SPA history fallback for non-file routes.
    if !path.contains('.') {
        if let Some(resp) = asset_response("index.html") {
            return resp;
        }
    }
    if WebAssets::get("index.html").is_some() {
        return (
            StatusCode::NOT_FOUND,
            [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
            "Not Found",
        )
            .into_response();
    }
    (
        StatusCode::NOT_FOUND,
        [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
        "Time Viewer frontend assets not built yet. Run `npm run build` inside `web/`.",
    )
        .into_response()
}
