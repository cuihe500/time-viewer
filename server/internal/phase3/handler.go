package phase3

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

// Handler exposes HTTP endpoints for iCal feeds, Daily Briefs, and Personal Light Review.
type Handler struct {
	svc *Service
}

// NewHandler creates a Phase 3 HTTP handler.
func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

// HandleListICalTokens handles GET /api/v1/ical/tokens.
func (h *Handler) HandleListICalTokens(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	tokens, err := h.svc.ListICalTokens(r.Context(), user.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "获取日历订阅列表失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"tokens": tokens})
}

// HandleCreateICalToken handles POST /api/v1/ical/tokens.
func (h *Handler) HandleCreateICalToken(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	var req CreateICalTokenInput
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}
	tok, err := h.svc.CreateICalToken(r.Context(), user.ID, req)
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		case errors.Is(err, ErrNotFound):
			writeError(w, http.StatusNotFound, "NOT_FOUND", "目标项目不存在或无访问权限")
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "创建日历订阅失败")
		}
		return
	}
	writeJSON(w, http.StatusCreated, tok)
}

// HandleRevokeICalToken handles DELETE /api/v1/ical/tokens/{tokenId}.
func (h *Handler) HandleRevokeICalToken(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	tokenID, err := uuid.Parse(chi.URLParam(r, "tokenId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "无效的订阅令牌 ID")
		return
	}
	if err := h.svc.RevokeICalToken(r.Context(), user.ID, tokenID); err != nil {
		if errors.Is(err, ErrNotFound) {
			writeError(w, http.StatusNotFound, "NOT_FOUND", "订阅令牌不存在或已撤销")
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "撤销日历订阅失败")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// HandleServeICalFeed handles GET /api/v1/ical/{token}.ics (public token-authenticated).
func (h *Handler) HandleServeICalFeed(w http.ResponseWriter, r *http.Request) {
	rawParam := chi.URLParam(r, "token")
	if !strings.HasSuffix(rawParam, ".ics") {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "日历订阅链接格式无效")
		return
	}
	ics, _, err := h.svc.ServeICalFeedByRawToken(r.Context(), rawParam)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			writeError(w, http.StatusNotFound, "NOT_FOUND", "日历订阅链接无效或已撤销")
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "生成日历订阅失败")
		return
	}
	w.Header().Set("Content-Type", "text/calendar; charset=utf-8")
	w.Header().Set("Content-Disposition", `inline; filename="time-viewer.ics"`)
	w.Header().Set("Cache-Control", "no-cache, private")
	w.WriteHeader(http.StatusOK)
	_, _ = io.WriteString(w, ics)
}

// HandleGetBriefSettings handles GET /api/v1/brief/settings.
func (h *Handler) HandleGetBriefSettings(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	cfg, err := h.svc.GetDailyBriefSettings(r.Context(), user.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "获取每日简报设置失败")
		return
	}
	writeJSON(w, http.StatusOK, cfg)
}

// HandleUpdateBriefSettings handles PUT /api/v1/brief/settings.
func (h *Handler) HandleUpdateBriefSettings(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	var req UpdateDailyBriefSettingsInput
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}
	cfg, err := h.svc.UpdateDailyBriefSettings(r.Context(), user.ID, req)
	if err != nil {
		if errors.Is(err, ErrInvalidInput) {
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "保存每日简报设置失败")
		return
	}
	writeJSON(w, http.StatusOK, cfg)
}

type briefPreviewReq struct {
	Period   string `json:"period"`
	Timezone string `json:"timezone"`
}

// HandlePreviewBrief handles POST /api/v1/brief/preview.
func (h *Handler) HandlePreviewBrief(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	var req briefPreviewReq
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}
	res, err := h.svc.PreviewDailyBrief(r.Context(), user.ID, req.Period, req.Timezone)
	if err != nil {
		if errors.Is(err, ErrInvalidInput) {
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "生成每日简报预览失败")
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// HandleSendTestBrief handles POST /api/v1/brief/send-test.
func (h *Handler) HandleSendTestBrief(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	var req briefPreviewReq
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}
	res, err := h.svc.SendTestDailyBrief(r.Context(), user.ID, req.Period, req.Timezone)
	if err != nil {
		if errors.Is(err, ErrInvalidInput) {
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "推送每日简报失败")
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// HandleGetReviewSummary handles GET /api/v1/review/summary.
func (h *Handler) HandleGetReviewSummary(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	days := 7
	if raw := strings.TrimSpace(r.URL.Query().Get("days")); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && (parsed == 7 || parsed == 30) {
			days = parsed
		}
	}
	tz := strings.TrimSpace(r.URL.Query().Get("timezone"))
	summary, err := h.svc.GetReviewSummary(r.Context(), user.ID, days, tz)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "获取轻复盘统计失败")
		return
	}
	writeJSON(w, http.StatusOK, summary)
}

type reviewInsightReq struct {
	Days     int    `json:"days"`
	Timezone string `json:"timezone"`
}

// HandleReviewAIInsight handles POST /api/v1/review/ai-insight.
func (h *Handler) HandleReviewAIInsight(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	var req reviewInsightReq
	if r.Body != nil {
		_ = decodeOptionalJSON(r, &req)
	}
	res, err := h.svc.GenerateReviewAIInsight(r.Context(), user.ID, req.Days, req.Timezone)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "生成 AI 轻复盘洞察失败")
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func decodeJSON(r *http.Request, dst any) error {
	dec := json.NewDecoder(io.LimitReader(r.Body, 1<<20))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return err
	}
	if err := dec.Decode(&struct{}{}); err != io.EOF {
		return errors.New("unexpected trailing tokens")
	}
	return nil
}

func decodeOptionalJSON(r *http.Request, dst any) error {
	raw, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil || len(strings.TrimSpace(string(raw))) == 0 {
		return nil
	}
	dec := json.NewDecoder(strings.NewReader(string(raw)))
	dec.DisallowUnknownFields()
	return dec.Decode(dst)
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]string{
		"code":    code,
		"message": message,
	})
}
