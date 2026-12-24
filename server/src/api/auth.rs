use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use axum_extra::extract::cookie::CookieJar;
use serde::{Deserialize, Serialize};

use crate::auth::{
    build_clear_session_cookie, build_session_cookie, generate_session_token, hash_password,
    hash_session_token, verify_password, AdminUser, AuthUser, OptionalAuthUser,
    SESSION_COOKIE_NAME,
};
use crate::domain::validate_password;
use crate::error::{AppError, AppResult};
use crate::models::{InviteCodeDto, UserDto};
use crate::AppState;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthStatusResponse {
    pub initialized: bool,
    pub allow_open_register: bool,
    pub authenticated: bool,
    pub user: Option<UserDto>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisterRequest {
    pub username: String,
    pub display_name: Option<String>,
    pub password: String,
    pub invite_code: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginRequest {
    pub username: String,
    pub password: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthUserResponse {
    pub user: UserDto,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProfileRequest {
    pub display_name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangePasswordRequest {
    pub current_password: String,
    pub new_password: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateInviteRequest {
    #[serde(default)]
    pub note: String,
    pub expires_in_days: Option<i64>,
}

pub async fn auth_status(
    State(state): State<AppState>,
    OptionalAuthUser(user): OptionalAuthUser,
) -> AppResult<Json<AuthStatusResponse>> {
    let count = state.storage.user_count().await?;
    Ok(Json(AuthStatusResponse {
        initialized: count > 0,
        allow_open_register: state.config.allow_open_register,
        authenticated: user.is_some(),
        user,
    }))
}

pub async fn register(
    State(state): State<AppState>,
    jar: CookieJar,
    Json(req): Json<RegisterRequest>,
) -> AppResult<(CookieJar, Json<AuthUserResponse>)> {
    let user = state
        .storage
        .register_user(
            &req.username,
            req.display_name.as_deref(),
            &req.password,
            req.invite_code.as_deref(),
            state.config.allow_open_register,
        )
        .await?;
    let token = generate_session_token();
    let token_hash = hash_session_token(&token);
    state
        .storage
        .create_session(user.id, &token_hash, state.config.session_ttl_days)
        .await?;
    let cookie = build_session_cookie(
        token,
        state.config.cookie_secure,
        state.config.session_ttl_days,
    );
    Ok((jar.add(cookie), Json(AuthUserResponse { user })))
}

pub async fn login(
    State(state): State<AppState>,
    jar: CookieJar,
    Json(req): Json<LoginRequest>,
) -> AppResult<(CookieJar, Json<AuthUserResponse>)> {
    let Some(record) = state.storage.find_user_by_username(&req.username).await? else {
        return Err(AppError::Unauthorized("用户名或密码错误".into()));
    };
    if !verify_password(&req.password, &record.password_hash) {
        return Err(AppError::Unauthorized("用户名或密码错误".into()));
    }
    let token = generate_session_token();
    let token_hash = hash_session_token(&token);
    state
        .storage
        .create_session(record.id, &token_hash, state.config.session_ttl_days)
        .await?;
    let cookie = build_session_cookie(
        token,
        state.config.cookie_secure,
        state.config.session_ttl_days,
    );
    Ok((
        jar.add(cookie),
        Json(AuthUserResponse {
            user: record.into(),
        }),
    ))
}

pub async fn logout(
    State(state): State<AppState>,
    jar: CookieJar,
) -> AppResult<(CookieJar, StatusCode)> {
    if let Some(cookie) = jar.get(SESSION_COOKIE_NAME) {
        let token_hash = hash_session_token(cookie.value().trim());
        let _ = state.storage.delete_session_by_hash(&token_hash).await;
    }
    let cleared = build_clear_session_cookie(state.config.cookie_secure);
    Ok((jar.add(cleared), StatusCode::NO_CONTENT))
}

pub async fn me(AuthUser(user): AuthUser) -> Json<AuthUserResponse> {
    Json(AuthUserResponse { user })
}

pub async fn update_me(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(req): Json<UpdateProfileRequest>,
) -> AppResult<Json<AuthUserResponse>> {
    let updated = state
        .storage
        .update_display_name(user.id, &req.display_name)
        .await?;
    Ok(Json(AuthUserResponse { user: updated }))
}

pub async fn change_password(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(req): Json<ChangePasswordRequest>,
) -> AppResult<StatusCode> {
    let record = state
        .storage
        .find_user_by_id(user.id)
        .await?
        .ok_or_else(|| AppError::NotFound("找不到该用户".into()))?;
    if !verify_password(&req.current_password, &record.password_hash) {
        return Err(AppError::Unauthorized("当前密码不正确".into()));
    }
    validate_password(&req.new_password)?;
    let new_hash = hash_password(&req.new_password)?;
    state
        .storage
        .update_password_hash(user.id, &new_hash)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn admin_list_users(
    State(state): State<AppState>,
    AdminUser(_): AdminUser,
) -> AppResult<Json<Vec<UserDto>>> {
    Ok(Json(state.storage.list_users().await?))
}

pub async fn admin_list_invites(
    State(state): State<AppState>,
    AdminUser(_): AdminUser,
) -> AppResult<Json<Vec<InviteCodeDto>>> {
    Ok(Json(state.storage.list_invite_codes().await?))
}

pub async fn admin_create_invite(
    State(state): State<AppState>,
    AdminUser(admin): AdminUser,
    Json(req): Json<CreateInviteRequest>,
) -> AppResult<Json<InviteCodeDto>> {
    let invite = state
        .storage
        .create_invite_code(admin.id, &req.note, req.expires_in_days)
        .await?;
    Ok(Json(invite))
}

pub async fn admin_revoke_invite(
    State(state): State<AppState>,
    AdminUser(_): AdminUser,
    Path(code): Path<String>,
) -> AppResult<StatusCode> {
    state.storage.revoke_invite_code(&code).await?;
    Ok(StatusCode::NO_CONTENT)
}
