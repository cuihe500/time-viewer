package project

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/cuihe500/time-viewer/server/internal/auth"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

// Handler exposes HTTP endpoints for personal spaces and shared projects.
type Handler struct {
	svc *Service
}

// NewHandler creates a project HTTP handler.
func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

type projectListResponse struct {
	Projects []Project `json:"projects"`
}

type joinProjectRequest struct {
	InviteCode string `json:"invite_code"`
}

// HandleList handles GET /api/v1/projects.
func (h *Handler) HandleList(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}

	projects, err := h.svc.List(r.Context(), user.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "获取项目列表失败")
		return
	}

	writeJSON(w, http.StatusOK, projectListResponse{Projects: projects})
}

// HandleCreate handles POST /api/v1/projects.
func (h *Handler) HandleCreate(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}

	var req CreateInput
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}

	proj, err := h.svc.Create(r.Context(), user.ID, req)
	if err != nil {
		if errors.Is(err, ErrInvalidInput) {
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "创建项目失败")
		return
	}

	writeJSON(w, http.StatusCreated, proj)
}

// HandleGet handles GET /api/v1/projects/{projectId}.
func (h *Handler) HandleGet(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}

	projectID, err := uuid.Parse(chi.URLParam(r, "projectId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "项目 ID 格式不正确")
		return
	}

	proj, err := h.svc.Get(r.Context(), user.ID, projectID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			writeError(w, http.StatusNotFound, "NOT_FOUND", "项目不存在或无访问权限")
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "查询项目失败")
		return
	}

	writeJSON(w, http.StatusOK, proj)
}

// HandleUpdate handles PATCH /api/v1/projects/{projectId}.
func (h *Handler) HandleUpdate(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}

	projectID, err := uuid.Parse(chi.URLParam(r, "projectId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "项目 ID 格式不正确")
		return
	}

	var req UpdateInput
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}

	proj, err := h.svc.Update(r.Context(), user.ID, projectID, req)
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		case errors.Is(err, ErrForbidden):
			writeError(w, http.StatusForbidden, "FORBIDDEN", "仅项目所有者可修改项目设置")
		case errors.Is(err, ErrNotFound):
			writeError(w, http.StatusNotFound, "NOT_FOUND", "项目不存在或无访问权限")
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "更新项目失败")
		}
		return
	}

	writeJSON(w, http.StatusOK, proj)
}

// HandleDelete handles DELETE /api/v1/projects/{projectId}.
func (h *Handler) HandleDelete(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}

	projectID, err := uuid.Parse(chi.URLParam(r, "projectId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "项目 ID 格式不正确")
		return
	}

	err = h.svc.Delete(r.Context(), user.ID, projectID)
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		case errors.Is(err, ErrForbidden):
			writeError(w, http.StatusForbidden, "FORBIDDEN", "仅项目所有者可删除项目")
		case errors.Is(err, ErrNotFound):
			writeError(w, http.StatusNotFound, "NOT_FOUND", "项目不存在或无访问权限")
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "删除项目失败")
		}
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

// HandleRotateInviteCode handles POST /api/v1/projects/{projectId}/invite-code/rotate.
func (h *Handler) HandleRotateInviteCode(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}

	projectID, err := uuid.Parse(chi.URLParam(r, "projectId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "项目 ID 格式不正确")
		return
	}

	proj, err := h.svc.RotateInviteCode(r.Context(), user.ID, projectID)
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		case errors.Is(err, ErrForbidden):
			writeError(w, http.StatusForbidden, "FORBIDDEN", "仅项目所有者可重置邀请码")
		case errors.Is(err, ErrNotFound):
			writeError(w, http.StatusNotFound, "NOT_FOUND", "项目不存在或无访问权限")
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "重置邀请码失败")
		}
		return
	}

	writeJSON(w, http.StatusOK, proj)
}

type setMuteRequest struct {
	Muted bool `json:"muted"`
}

// HandleSetMute handles PATCH /api/v1/projects/{projectId}/mute.
func (h *Handler) HandleSetMute(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}

	projectID, err := uuid.Parse(chi.URLParam(r, "projectId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "项目 ID 格式不正确")
		return
	}

	var req setMuteRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}

	proj, err := h.svc.SetMute(r.Context(), user.ID, projectID, req.Muted)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			writeError(w, http.StatusNotFound, "NOT_FOUND", "项目不存在或无访问权限")
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "更新免打扰状态失败")
		return
	}

	writeJSON(w, http.StatusOK, proj)
}

// HandleJoin handles POST /api/v1/projects/join.
func (h *Handler) HandleJoin(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}

	var req joinProjectRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}

	proj, err := h.svc.JoinByInviteCode(r.Context(), user.ID, req.InviteCode)
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		case errors.Is(err, ErrNotFound):
			writeError(w, http.StatusNotFound, "NOT_FOUND", "共同项目邀请码不存在或已失效")
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "加入共同项目失败")
		}
		return
	}

	writeJSON(w, http.StatusOK, proj)
}

// HandleRemoveMember handles DELETE /api/v1/projects/{projectId}/members/{userId}.
func (h *Handler) HandleRemoveMember(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}

	projectID, err := uuid.Parse(chi.URLParam(r, "projectId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "项目 ID 格式不正确")
		return
	}

	targetUserID, err := uuid.Parse(chi.URLParam(r, "userId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "成员用户 ID 格式不正确")
		return
	}

	err = h.svc.RemoveMember(r.Context(), user.ID, projectID, targetUserID)
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		case errors.Is(err, ErrForbidden):
			writeError(w, http.StatusForbidden, "FORBIDDEN", "仅项目所有者可移除其他成员")
		case errors.Is(err, ErrNotFound):
			writeError(w, http.StatusNotFound, "NOT_FOUND", "项目或成员不存在或无访问权限")
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "移除成员失败")
		}
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

type apiError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, apiError{Code: code, Message: message})
}

func decodeJSON(r *http.Request, dst any) error {
	defer r.Body.Close()
	limited := io.LimitReader(r.Body, 1<<20)
	dec := json.NewDecoder(limited)
	dec.DisallowUnknownFields()
	return dec.Decode(dst)
}
