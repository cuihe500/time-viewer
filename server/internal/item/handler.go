package item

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

// Handler exposes HTTP endpoints for unified items and comments.
type Handler struct {
	svc *Service
}

// NewHandler creates an item HTTP handler.
func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

type itemListResponse struct {
	Items []Item `json:"items"`
}

type createCommentRequest struct {
	Content string `json:"content"`
}

// HandleList handles GET /api/v1/items.
func (h *Handler) HandleList(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}

	filter, err := parseListFilter(r, user.ID)
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		return
	}

	items, err := h.svc.List(r.Context(), user.ID, filter)
	if err != nil {
		if errors.Is(err, ErrInvalidInput) {
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "查询事项列表失败")
		return
	}

	writeJSON(w, http.StatusOK, itemListResponse{Items: items})
}

// HandleCreate handles POST /api/v1/items.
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

	created, err := h.svc.Create(r.Context(), user.ID, req)
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		case errors.Is(err, ErrNotFound):
			writeError(w, http.StatusNotFound, "NOT_FOUND", "目标项目或父任务不存在或无访问权限")
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "创建事项失败")
		}
		return
	}

	writeJSON(w, http.StatusCreated, created)
}

// HandleBatch handles POST /api/v1/items/batch.
func (h *Handler) HandleBatch(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}

	var req BatchInput
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}

	result, err := h.svc.Batch(r.Context(), user.ID, req)
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		case errors.Is(err, ErrNotFound):
			writeError(w, http.StatusNotFound, "NOT_FOUND", "包含不存在或无访问权限的事项或目标项目")
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "批量操作失败")
		}
		return
	}

	writeJSON(w, http.StatusOK, result)
}

// HandleGet handles GET /api/v1/items/{itemId}.
func (h *Handler) HandleGet(w http.ResponseWriter, r *http.Request) {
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

	detail, err := h.svc.GetDetail(r.Context(), user.ID, itemID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			writeError(w, http.StatusNotFound, "NOT_FOUND", "事项不存在或无访问权限")
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "获取事项详情失败")
		return
	}

	writeJSON(w, http.StatusOK, detail)
}

// HandleUpdate handles PATCH /api/v1/items/{itemId}.
func (h *Handler) HandleUpdate(w http.ResponseWriter, r *http.Request) {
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

	var req UpdateInput
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}

	updated, err := h.svc.Update(r.Context(), user.ID, itemID, req)
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		case errors.Is(err, ErrNotFound):
			writeError(w, http.StatusNotFound, "NOT_FOUND", "事项或目标项目不存在或无访问权限")
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "更新事项失败")
		}
		return
	}

	writeJSON(w, http.StatusOK, updated)
}

// HandleDelete handles DELETE /api/v1/items/{itemId}.
func (h *Handler) HandleDelete(w http.ResponseWriter, r *http.Request) {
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

	if err := h.svc.Delete(r.Context(), user.ID, itemID); err != nil {
		if errors.Is(err, ErrNotFound) {
			writeError(w, http.StatusNotFound, "NOT_FOUND", "事项不存在或无访问权限")
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "删除事项失败")
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

// HandleCreateComment handles POST /api/v1/items/{itemId}/comments.
func (h *Handler) HandleCreateComment(w http.ResponseWriter, r *http.Request) {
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

	var req createCommentRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}

	comment, err := h.svc.CreateComment(r.Context(), user.ID, itemID, req.Content)
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		case errors.Is(err, ErrNotFound):
			writeError(w, http.StatusNotFound, "NOT_FOUND", "事项不存在或无访问权限")
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "添加备注失败")
		}
		return
	}

	writeJSON(w, http.StatusCreated, comment)
}

// HandleDeleteComment handles DELETE /api/v1/items/{itemId}/comments/{commentId}.
func (h *Handler) HandleDeleteComment(w http.ResponseWriter, r *http.Request) {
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
	commentID, err := uuid.Parse(chi.URLParam(r, "commentId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "备注 ID 格式不正确")
		return
	}

	if err := h.svc.DeleteComment(r.Context(), user.ID, itemID, commentID); err != nil {
		switch {
		case errors.Is(err, ErrForbidden):
			writeError(w, http.StatusForbidden, "FORBIDDEN", "仅备注作者或项目所有者可删除该备注")
		case errors.Is(err, ErrNotFound):
			writeError(w, http.StatusNotFound, "NOT_FOUND", "事项或备注不存在或无访问权限")
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "删除备注失败")
		}
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

type dependencyListResponse struct {
	Dependencies []Dependency `json:"dependencies"`
}

// HandleReschedule handles POST /api/v1/items/{itemId}/reschedule.
func (h *Handler) HandleReschedule(w http.ResponseWriter, r *http.Request) {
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

	var req RescheduleInput
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}

	res, err := h.svc.Reschedule(r.Context(), user.ID, itemID, req)
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		case errors.Is(err, ErrNotFound):
			writeError(w, http.StatusNotFound, "NOT_FOUND", "事项不存在或无访问权限")
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "调整排期失败")
		}
		return
	}

	writeJSON(w, http.StatusOK, res)
}

// HandleListDependencies handles GET /api/v1/dependencies.
func (h *Handler) HandleListDependencies(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}

	q := r.URL.Query()
	scope := strings.TrimSpace(q.Get("scope"))
	var projectID *uuid.UUID
	if rawPID := strings.TrimSpace(q.Get("project_id")); rawPID != "" {
		pid, err := uuid.Parse(rawPID)
		if err != nil {
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "project_id 格式不正确")
			return
		}
		projectID = &pid
	}

	deps, err := h.svc.ListDependencies(r.Context(), user.ID, scope, projectID)
	if err != nil {
		if errors.Is(err, ErrInvalidInput) {
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "查询前置依赖失败")
		return
	}

	writeJSON(w, http.StatusOK, dependencyListResponse{Dependencies: deps})
}

// HandleCreateDependency handles POST /api/v1/dependencies.
func (h *Handler) HandleCreateDependency(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}

	var req CreateDependencyInput
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}

	dep, err := h.svc.CreateDependency(r.Context(), user.ID, req)
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		case errors.Is(err, ErrNotFound):
			writeError(w, http.StatusNotFound, "NOT_FOUND", "前置或后置事项不存在或无访问权限")
		case errors.Is(err, ErrDependencyCycle):
			writeError(w, http.StatusConflict, "DEPENDENCY_CYCLE", "该依赖会形成循环依赖，已被拦截")
		case errors.Is(err, ErrConflict):
			writeError(w, http.StatusConflict, "CONFLICT", "该前置依赖关系已存在")
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "创建前置依赖失败")
		}
		return
	}

	writeJSON(w, http.StatusCreated, dep)
}

// HandleDeleteDependency handles DELETE /api/v1/dependencies/{dependencyId}.
func (h *Handler) HandleDeleteDependency(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}

	depID, err := uuid.Parse(chi.URLParam(r, "dependencyId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "依赖 ID 格式不正确")
		return
	}

	if err := h.svc.DeleteDependency(r.Context(), user.ID, depID); err != nil {
		if errors.Is(err, ErrNotFound) {
			writeError(w, http.StatusNotFound, "NOT_FOUND", "依赖不存在或无访问权限")
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "删除前置依赖失败")
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

// HandlePreviewRRule handles POST /api/v1/items/rrule/preview.
func (h *Handler) HandlePreviewRRule(w http.ResponseWriter, r *http.Request) {
	if _, ok := auth.UserFromContext(r.Context()); !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	var req RRulePreviewInput
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}
	res, err := PreviewRRule(req)
	if err != nil {
		if errors.Is(err, ErrInvalidInput) {
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "解析重复规则失败")
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// HandleCompleteOccurrence handles POST /api/v1/items/{itemId}/complete-occurrence.
func (h *Handler) HandleCompleteOccurrence(w http.ResponseWriter, r *http.Request) {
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
	res, err := h.svc.CompleteOccurrence(r.Context(), user.ID, itemID)
	if err != nil {
		switch {
		case errors.Is(err, ErrNotFound):
			writeError(w, http.StatusNotFound, "NOT_FOUND", "事项不存在或无访问权限")
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "推进周期事项失败")
		}
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func parseListFilter(r *http.Request, currentUserID uuid.UUID) (ListFilter, error) {
	q := r.URL.Query()
	filter := ListFilter{
		Scope:     strings.TrimSpace(q.Get("scope")),
		SortBy:    strings.TrimSpace(q.Get("sort_by")),
		SortOrder: strings.TrimSpace(q.Get("sort_order")),
	}

	if rawProjectID := strings.TrimSpace(q.Get("project_id")); rawProjectID != "" {
		pid, err := uuid.Parse(rawProjectID)
		if err != nil {
			return ListFilter{}, errors.New("project_id 格式不正确")
		}
		filter.ProjectID = &pid
	}

	if rawTypes := strings.TrimSpace(q.Get("type")); rawTypes != "" {
		filter.Types = splitCSV(rawTypes)
	}
	if rawStatuses := strings.TrimSpace(q.Get("status")); rawStatuses != "" {
		filter.Statuses = splitCSV(rawStatuses)
	}

	if rawPriority := strings.TrimSpace(q.Get("priority")); rawPriority != "" {
		val, err := strconv.Atoi(rawPriority)
		if err != nil || val < 0 || val > 3 {
			return ListFilter{}, errors.New("priority 须为 0-3 的整数")
		}
		p := int16(val)
		filter.Priority = &p
	}

	if rawAssignee := strings.TrimSpace(q.Get("assignee_id")); rawAssignee != "" {
		switch rawAssignee {
		case "me":
			uid := currentUserID
			filter.AssigneeID = &uid
		case "unassigned":
			filter.UnassignedOnly = true
		default:
			aid, err := uuid.Parse(rawAssignee)
			if err != nil {
				return ListFilter{}, errors.New("assignee_id 格式不正确")
			}
			filter.AssigneeID = &aid
		}
	}

	if rawPrecision := strings.TrimSpace(q.Get("time_precision")); rawPrecision != "" {
		p := rawPrecision
		filter.TimePrecision = &p
	}

	if rawStarred := strings.TrimSpace(q.Get("starred")); rawStarred != "" {
		b, err := strconv.ParseBool(rawStarred)
		if err != nil {
			return ListFilter{}, errors.New("starred 须为布尔值")
		}
		filter.IsStarred = &b
	}

	if rawTag := strings.TrimSpace(q.Get("tag")); rawTag != "" {
		t := rawTag
		filter.Tag = &t
	}

	if rawQuery := strings.TrimSpace(q.Get("q")); rawQuery != "" {
		kw := rawQuery
		filter.Query = &kw
	}

	if rawInc := strings.TrimSpace(q.Get("include_subtasks")); rawInc != "" {
		b, err := strconv.ParseBool(rawInc)
		if err != nil {
			return ListFilter{}, errors.New("include_subtasks 须为布尔值")
		}
		filter.IncludeSubtasks = b
	}

	return filter, nil
}

func splitCSV(raw string) []string {
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		trimmed := strings.TrimSpace(p)
		if trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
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
