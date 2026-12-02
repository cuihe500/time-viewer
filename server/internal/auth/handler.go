package auth

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
)

// Handler exposes HTTP endpoints for authentication and admin system invites.
type Handler struct {
	svc *Service
}

// NewHandler creates an HTTP handler backed by the auth Service.
func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

type authUserResponse struct {
	User User `json:"user"`
}

type systemInviteListResponse struct {
	Invites []SystemInvite `json:"invites"`
}

type createSystemInviteRequest struct {
	Note           string `json:"note"`
	ExpiresInHours int    `json:"expires_in_hours"`
}

// HandleStatus handles GET /api/v1/auth/status.
func (h *Handler) HandleStatus(w http.ResponseWriter, r *http.Request) {
	if h.svc == nil {
		writeError(w, http.StatusServiceUnavailable, "DATABASE_UNAVAILABLE", "数据库未配置")
		return
	}
	status, err := h.svc.Status(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "无法读取系统认证状态")
		return
	}
	writeJSON(w, http.StatusOK, status)
}

// HandleRegister handles POST /api/v1/auth/register.
func (h *Handler) HandleRegister(w http.ResponseWriter, r *http.Request) {
	if h.svc == nil {
		writeError(w, http.StatusServiceUnavailable, "DATABASE_UNAVAILABLE", "数据库未配置")
		return
	}
	var req RegisterInput
	if err := decodeJSON(r, &req, false); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}

	user, rawToken, err := h.svc.Register(r.Context(), req)
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		case errors.Is(err, ErrInvalidInvite):
			writeError(w, http.StatusBadRequest, "INVALID_INVITE", "邀请码无效、已被使用或已过期")
		case errors.Is(err, ErrInviteRequired):
			writeError(w, http.StatusForbidden, "INVITE_REQUIRED", "当前未开放公开注册，请填写管理员提供的邀请码")
		case errors.Is(err, ErrConflict):
			writeError(w, http.StatusConflict, "CONFLICT", "该用户名已被使用")
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "注册失败，请稍后重试")
		}
		return
	}

	SetSessionCookie(w, rawToken, h.svc.SessionTTL(), h.svc.CookieSecure())
	writeJSON(w, http.StatusCreated, authUserResponse{User: user})
}

// HandleLogin handles POST /api/v1/auth/login.
func (h *Handler) HandleLogin(w http.ResponseWriter, r *http.Request) {
	if h.svc == nil {
		writeError(w, http.StatusServiceUnavailable, "DATABASE_UNAVAILABLE", "数据库未配置")
		return
	}
	var req LoginInput
	if err := decodeJSON(r, &req, false); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}

	user, rawToken, err := h.svc.Login(r.Context(), req)
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		case errors.Is(err, ErrInvalidCredentials):
			writeError(w, http.StatusUnauthorized, "INVALID_CREDENTIALS", "用户名或密码错误")
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "登录失败，请稍后重试")
		}
		return
	}

	SetSessionCookie(w, rawToken, h.svc.SessionTTL(), h.svc.CookieSecure())
	writeJSON(w, http.StatusOK, authUserResponse{User: user})
}

// HandleLogout handles POST /api/v1/auth/logout.
func (h *Handler) HandleLogout(w http.ResponseWriter, r *http.Request) {
	if h.svc != nil {
		if cookie, err := r.Cookie(SessionCookieName); err == nil && cookie.Value != "" {
			_ = h.svc.Logout(r.Context(), cookie.Value)
		}
		ClearSessionCookie(w, h.svc.CookieSecure())
	} else {
		ClearSessionCookie(w, false)
	}
	w.WriteHeader(http.StatusNoContent)
}

// HandleMe handles GET /api/v1/auth/me.
func (h *Handler) HandleMe(w http.ResponseWriter, r *http.Request) {
	user, ok := UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	writeJSON(w, http.StatusOK, authUserResponse{User: user})
}

// HandleListInvites handles GET /api/v1/auth/invites.
func (h *Handler) HandleListInvites(w http.ResponseWriter, r *http.Request) {
	user, ok := UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}

	invites, err := h.svc.ListSystemInvites(r.Context(), user)
	if err != nil {
		if errors.Is(err, ErrForbidden) {
			writeError(w, http.StatusForbidden, "FORBIDDEN", "仅系统管理员可查看邀请码")
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "查询邀请码失败")
		return
	}

	writeJSON(w, http.StatusOK, systemInviteListResponse{Invites: invites})
}

// HandleCreateInvite handles POST /api/v1/auth/invites.
func (h *Handler) HandleCreateInvite(w http.ResponseWriter, r *http.Request) {
	user, ok := UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}

	var req createSystemInviteRequest
	if err := decodeJSON(r, &req, true); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}

	invite, err := h.svc.CreateSystemInvite(r.Context(), user, req.Note, req.ExpiresInHours)
	if err != nil {
		switch {
		case errors.Is(err, ErrForbidden):
			writeError(w, http.StatusForbidden, "FORBIDDEN", "仅系统管理员可签发邀请码")
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "生成邀请码失败")
		}
		return
	}

	writeJSON(w, http.StatusCreated, invite)
}

func decodeJSON(r *http.Request, dst any, allowEmpty bool) error {
	defer r.Body.Close()
	limited := io.LimitReader(r.Body, 1<<20)
	dec := json.NewDecoder(limited)
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		if allowEmpty && errors.Is(err, io.EOF) {
			return nil
		}
		return err
	}
	return nil
}
