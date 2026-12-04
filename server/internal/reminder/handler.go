package reminder

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/cuihe500/time-viewer/server/internal/auth"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

// Handler exposes HTTP endpoints for notification channels and reminders.
type Handler struct {
	svc *Service
}

// NewHandler creates a reminder HTTP handler.
func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

// HandleListChannels handles GET /api/v1/notification-channels.
func (h *Handler) HandleListChannels(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	channels, err := h.svc.ListChannels(r.Context(), user.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "获取推送通道失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"channels": channels})
}

// HandleCreateChannel handles POST /api/v1/notification-channels.
func (h *Handler) HandleCreateChannel(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	var req CreateChannelInput
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}
	ch, err := h.svc.CreateChannel(r.Context(), user.ID, req)
	if err != nil {
		if errors.Is(err, ErrInvalidInput) {
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "创建推送通道失败")
		return
	}
	writeJSON(w, http.StatusCreated, ch)
}

// HandleUpdateChannel handles PATCH /api/v1/notification-channels/{channelId}.
func (h *Handler) HandleUpdateChannel(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	chID, err := uuid.Parse(chi.URLParam(r, "channelId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "通道 ID 格式不正确")
		return
	}
	var req UpdateChannelInput
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}
	ch, err := h.svc.UpdateChannel(r.Context(), user.ID, chID, req)
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		case errors.Is(err, ErrNotFound):
			writeError(w, http.StatusNotFound, "NOT_FOUND", "推送通道不存在或无访问权限")
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "更新推送通道失败")
		}
		return
	}
	writeJSON(w, http.StatusOK, ch)
}

// HandleDeleteChannel handles DELETE /api/v1/notification-channels/{channelId}.
func (h *Handler) HandleDeleteChannel(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	chID, err := uuid.Parse(chi.URLParam(r, "channelId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "通道 ID 格式不正确")
		return
	}
	if err := h.svc.DeleteChannel(r.Context(), user.ID, chID); err != nil {
		if errors.Is(err, ErrNotFound) {
			writeError(w, http.StatusNotFound, "NOT_FOUND", "推送通道不存在或无访问权限")
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "删除推送通道失败")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// HandleTestChannel handles POST /api/v1/notification-channels/{channelId}/test.
func (h *Handler) HandleTestChannel(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	chID, err := uuid.Parse(chi.URLParam(r, "channelId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "通道 ID 格式不正确")
		return
	}
	res, err := h.svc.TestChannel(r.Context(), user.ID, chID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			writeError(w, http.StatusNotFound, "NOT_FOUND", "推送通道不存在或无访问权限")
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "测试发送失败")
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// HandleListReminders handles GET /api/v1/reminders.
func (h *Handler) HandleListReminders(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	var statusFilter *string
	if rawStatus := strings.TrimSpace(r.URL.Query().Get("status")); rawStatus != "" {
		statusFilter = &rawStatus
	}
	limit := 30
	if rawLimit := strings.TrimSpace(r.URL.Query().Get("limit")); rawLimit != "" {
		if parsed, err := strconv.Atoi(rawLimit); err == nil {
			limit = parsed
		}
	}
	res, err := h.svc.ListReminders(r.Context(), user.ID, statusFilter, limit)
	if err != nil {
		if errors.Is(err, ErrInvalidInput) {
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "查询提醒列表失败")
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// HandleListItemReminders handles GET /api/v1/items/{itemId}/reminders.
func (h *Handler) HandleListItemReminders(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	itemID, err := uuid.Parse(chi.URLParam(r, "itemId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "事项 ID 格式不正确")
		return
	}
	reminders, err := h.svc.ListItemReminders(r.Context(), user.ID, itemID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			writeError(w, http.StatusNotFound, "NOT_FOUND", "事项不存在或无访问权限")
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "查询事项提醒失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"reminders": reminders})
}

// HandleCreateItemReminder handles POST /api/v1/items/{itemId}/reminders.
func (h *Handler) HandleCreateItemReminder(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	itemID, err := uuid.Parse(chi.URLParam(r, "itemId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "事项 ID 格式不正确")
		return
	}
	var req CreateReminderInput
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}
	rem, err := h.svc.CreateReminder(r.Context(), user.ID, itemID, req)
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		case errors.Is(err, ErrNotFound):
			writeError(w, http.StatusNotFound, "NOT_FOUND", "事项不存在或无访问权限")
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "创建提醒失败")
		}
		return
	}
	writeJSON(w, http.StatusCreated, rem)
}

// HandleDeleteReminder handles DELETE /api/v1/reminders/{reminderId}.
func (h *Handler) HandleDeleteReminder(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	remID, err := uuid.Parse(chi.URLParam(r, "reminderId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "提醒 ID 格式不正确")
		return
	}
	if err := h.svc.DeleteReminder(r.Context(), user.ID, remID); err != nil {
		if errors.Is(err, ErrNotFound) {
			writeError(w, http.StatusNotFound, "NOT_FOUND", "提醒不存在或无访问权限")
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "删除提醒失败")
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
