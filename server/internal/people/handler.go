package people

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/cuihe500/time-viewer/server/internal/auth"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

// Handler exposes HTTP endpoints for people profiles, alias merging, and follow-up aggregation.
type Handler struct {
	svc *Service
}

// NewHandler creates a people HTTP handler.
func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

// HandleList handles GET /api/v1/people.
func (h *Handler) HandleList(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	list, err := h.svc.List(r.Context(), user.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "查询人物列表失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"people": list})
}

// HandleCreate handles POST /api/v1/people.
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
	person, err := h.svc.Create(r.Context(), user.ID, req)
	if err != nil {
		if errors.Is(err, ErrInvalidInput) {
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "创建人物失败")
		return
	}
	writeJSON(w, http.StatusCreated, person)
}

// HandleUpdate handles PATCH /api/v1/people/{personId}.
func (h *Handler) HandleUpdate(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	personID, err := uuid.Parse(chi.URLParam(r, "personId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "人物 ID 格式不正确")
		return
	}
	var req UpdateInput
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}
	person, err := h.svc.Update(r.Context(), user.ID, personID, req)
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		case errors.Is(err, ErrNotFound):
			writeError(w, http.StatusNotFound, "NOT_FOUND", "人物不存在或无访问权限")
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "更新人物失败")
		}
		return
	}
	writeJSON(w, http.StatusOK, person)
}

// HandleDelete handles DELETE /api/v1/people/{personId}.
func (h *Handler) HandleDelete(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	personID, err := uuid.Parse(chi.URLParam(r, "personId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "人物 ID 格式不正确")
		return
	}
	if err := h.svc.Delete(r.Context(), user.ID, personID); err != nil {
		if errors.Is(err, ErrNotFound) {
			writeError(w, http.StatusNotFound, "NOT_FOUND", "人物不存在或无访问权限")
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "删除人物失败")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// HandleGetSummary handles GET /api/v1/people/{personId}/summary.
func (h *Handler) HandleGetSummary(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	personID, err := uuid.Parse(chi.URLParam(r, "personId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "人物 ID 格式不正确")
		return
	}
	summary, err := h.svc.GetSummary(r.Context(), user.ID, personID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			writeError(w, http.StatusNotFound, "NOT_FOUND", "人物不存在或无访问权限")
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "获取人物聚合详情失败")
		return
	}
	writeJSON(w, http.StatusOK, summary)
}

type mergePersonRequest struct {
	SourcePersonID uuid.UUID `json:"source_person_id"`
}

// HandleMerge handles POST /api/v1/people/{personId}/merge.
func (h *Handler) HandleMerge(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	targetID, err := uuid.Parse(chi.URLParam(r, "personId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "目标人物 ID 格式不正确")
		return
	}
	var req mergePersonRequest
	if err := decodeJSON(r, &req); err != nil || req.SourcePersonID == uuid.Nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请提供有效的 source_person_id")
		return
	}
	merged, err := h.svc.Merge(r.Context(), user.ID, targetID, req.SourcePersonID)
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		case errors.Is(err, ErrNotFound):
			writeError(w, http.StatusNotFound, "NOT_FOUND", "目标或源人物不存在或无访问权限")
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "合并人物别名失败")
		}
		return
	}
	writeJSON(w, http.StatusOK, merged)
}

// HandleSetItemPeople handles PUT /api/v1/items/{itemId}/people.
func (h *Handler) HandleSetItemPeople(w http.ResponseWriter, r *http.Request) {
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
	var req SetItemPeopleInput
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}
	links, err := h.svc.SetItemPeople(r.Context(), user.ID, itemID, req)
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		case errors.Is(err, ErrNotFound):
			writeError(w, http.StatusNotFound, "NOT_FOUND", "事项或人物不存在或无访问权限")
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "更新事项人物关联失败")
		}
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"people": links})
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
