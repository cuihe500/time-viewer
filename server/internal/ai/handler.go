package ai

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/cuihe500/time-viewer/server/internal/auth"
	"github.com/cuihe500/time-viewer/server/internal/item"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

// Handler exposes HTTP endpoints for AI Provider settings and Capture decomposition.
type Handler struct {
	svc *Service
}

// NewHandler creates an AI HTTP handler.
func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

type captureListResponse struct {
	Captures []Capture `json:"captures"`
}

type confirmCaptureResponse struct {
	Capture Capture     `json:"capture"`
	Items   []item.Item `json:"items"`
}

// HandleListProviders handles GET /api/v1/ai/providers.
func (h *Handler) HandleListProviders(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	res, err := h.svc.ListProviders(r.Context(), user.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "获取 AI Provider 配置失败")
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// HandleUpsertProvider handles PUT /api/v1/ai/providers/{capability}.
func (h *Handler) HandleUpsertProvider(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	capability := strings.ToLower(strings.TrimSpace(chi.URLParam(r, "capability")))

	var req UpsertProviderInput
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}

	res, err := h.svc.UpsertProvider(r.Context(), user.ID, capability, req)
	if err != nil {
		if errors.Is(err, ErrInvalidInput) {
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "保存 AI Provider 配置失败")
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// HandleTestProvider handles POST /api/v1/ai/providers/{capability}/test.
func (h *Handler) HandleTestProvider(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	capability := strings.ToLower(strings.TrimSpace(chi.URLParam(r, "capability")))

	var req TestProviderInput
	if r.Body != nil {
		if err := decodeOptionalJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
			return
		}
	}

	res, err := h.svc.TestProvider(r.Context(), user.ID, capability, req)
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		case errors.Is(err, ErrNotConfigured):
			writeError(w, http.StatusUnprocessableEntity, "AI_NOT_CONFIGURED", "尚未配置对应的 AI Provider")
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "测试 AI Provider 连通性失败")
		}
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// HandleListCaptures handles GET /api/v1/captures.
func (h *Handler) HandleListCaptures(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	limit := DefaultCaptureLimit
	if raw := strings.TrimSpace(r.URL.Query().Get("limit")); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 1 || parsed > MaxCaptureListLimit {
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "limit 须为 1~50 的整数")
			return
		}
		limit = parsed
	}

	captures, err := h.svc.ListCaptures(r.Context(), user.ID, limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "获取捕获记录失败")
		return
	}
	writeJSON(w, http.StatusOK, captureListResponse{Captures: captures})
}

// HandleCreateTextCapture handles POST /api/v1/captures/text.
func (h *Handler) HandleCreateTextCapture(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	var req CreateTextCaptureInput
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}

	capture, err := h.svc.CreateTextCapture(r.Context(), user, req)
	if err != nil {
		h.writeCaptureError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, capture)
}

// HandleCreateVoiceCapture handles POST /api/v1/captures/voice.
func (h *Handler) HandleCreateVoiceCapture(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, MaxVoiceUploadBytes+(1<<20))
	if err := r.ParseMultipartForm(4 << 20); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "音频上传格式错误或超过 20MB 限制")
		return
	}
	file, header, err := r.FormFile("audio")
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请上传名为 audio 的语音文件")
		return
	}
	defer file.Close()

	hint := r.FormValue("hint")
	timezone := r.FormValue("timezone")
	contentType := header.Header.Get("Content-Type")

	capture, err := h.svc.CreateVoiceCapture(r.Context(), user, file, header.Filename, contentType, hint, timezone)
	if err != nil {
		h.writeCaptureError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, capture)
}

// HandleCreateImageCapture handles POST /api/v1/captures/image.
func (h *Handler) HandleCreateImageCapture(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, MaxImageUploadBytes+(1<<20))
	if err := r.ParseMultipartForm(4 << 20); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "图片上传格式错误或超过 15MB 限制")
		return
	}
	file, header, err := r.FormFile("image")
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请上传名为 image 的图片文件")
		return
	}
	defer file.Close()

	hint := r.FormValue("hint")
	timezone := r.FormValue("timezone")
	contentType := header.Header.Get("Content-Type")

	capture, err := h.svc.CreateImageCapture(r.Context(), user, file, header.Filename, contentType, hint, timezone)
	if err != nil {
		h.writeCaptureError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, capture)
}

// HandleGetCaptureImage handles GET /api/v1/captures/{captureId}/image.
func (h *Handler) HandleGetCaptureImage(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	captureID, err := uuid.Parse(chi.URLParam(r, "captureId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "无效的捕获 ID")
		return
	}

	absPath, mimeType, err := h.svc.GetCaptureImage(r.Context(), user.ID, captureID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			writeError(w, http.StatusNotFound, "NOT_FOUND", "截图不存在或无访问权限")
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "读取截图附件失败")
		return
	}

	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("Cache-Control", "private, max-age=3600")
	http.ServeFile(w, r, absPath)
}

// HandleCreateUpdateCapture handles POST /api/v1/captures/update.
func (h *Handler) HandleCreateUpdateCapture(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	var req CreateTextCaptureInput
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}

	capture, err := h.svc.CreateUpdateCapture(r.Context(), user, req)
	if err != nil {
		h.writeCaptureError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, capture)
}

// HandleConfirmUpdateCapture handles POST /api/v1/captures/{captureId}/confirm-update.
func (h *Handler) HandleConfirmUpdateCapture(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	captureID, err := uuid.Parse(chi.URLParam(r, "captureId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "无效的捕获 ID")
		return
	}

	var req ConfirmUpdateCaptureInput
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}

	capture, updatedItems, err := h.svc.ConfirmUpdateCapture(r.Context(), user.ID, captureID, req)
	if err != nil {
		switch {
		case errors.Is(err, ErrNotFound):
			writeError(w, http.StatusNotFound, "NOT_FOUND", "捕获记录或目标事项不存在或无访问权限")
		case errors.Is(err, ErrConflict):
			writeError(w, http.StatusConflict, "CONFLICT", "该修改补丁已应用，无需重复提交")
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "应用修改补丁失败")
		}
		return
	}
	writeJSON(w, http.StatusOK, confirmCaptureResponse{
		Capture: capture,
		Items:   updatedItems,
	})
}

// HandleNLQuery handles POST /api/v1/ai/query.
func (h *Handler) HandleNLQuery(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	var req NLQueryInput
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}

	res, err := h.svc.QueryWithAI(r.Context(), user, req)
	if err != nil {
		h.writeCaptureError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// HandleGetCapture handles GET /api/v1/captures/{captureId}.
func (h *Handler) HandleGetCapture(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	captureID, err := uuid.Parse(chi.URLParam(r, "captureId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "无效的捕获 ID")
		return
	}

	capture, err := h.svc.GetCapture(r.Context(), user.ID, captureID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			writeError(w, http.StatusNotFound, "NOT_FOUND", "捕获记录不存在或无访问权限")
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "获取捕获详情失败")
		return
	}
	writeJSON(w, http.StatusOK, capture)
}

// HandleGetCaptureAudio handles GET /api/v1/captures/{captureId}/audio.
func (h *Handler) HandleGetCaptureAudio(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	captureID, err := uuid.Parse(chi.URLParam(r, "captureId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "无效的捕获 ID")
		return
	}

	absPath, mimeType, err := h.svc.GetCaptureAudio(r.Context(), user.ID, captureID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			writeError(w, http.StatusNotFound, "NOT_FOUND", "语音附件不存在或无访问权限")
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "读取语音附件失败")
		return
	}

	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("Cache-Control", "private, max-age=3600")
	http.ServeFile(w, r, absPath)
}

// HandleConfirmCapture handles POST /api/v1/captures/{captureId}/confirm.
func (h *Handler) HandleConfirmCapture(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	captureID, err := uuid.Parse(chi.URLParam(r, "captureId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "无效的捕获 ID")
		return
	}

	var req ConfirmCaptureInput
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "请求体 JSON 格式不正确")
		return
	}

	capture, createdItems, err := h.svc.ConfirmCapture(r.Context(), user.ID, captureID, req)
	if err != nil {
		switch {
		case errors.Is(err, ErrNotFound):
			writeError(w, http.StatusNotFound, "NOT_FOUND", "捕获记录或目标项目不存在或无访问权限")
		case errors.Is(err, ErrConflict):
			writeError(w, http.StatusConflict, "CONFLICT", "该捕获记录已确认入库，无需重复提交")
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "确认入库失败")
		}
		return
	}
	writeJSON(w, http.StatusCreated, confirmCaptureResponse{
		Capture: capture,
		Items:   createdItems,
	})
}

// HandleDiscardCapture handles POST /api/v1/captures/{captureId}/discard.
func (h *Handler) HandleDiscardCapture(w http.ResponseWriter, r *http.Request) {
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未登录")
		return
	}
	captureID, err := uuid.Parse(chi.URLParam(r, "captureId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "无效的捕获 ID")
		return
	}

	capture, err := h.svc.DiscardCapture(r.Context(), user.ID, captureID)
	if err != nil {
		switch {
		case errors.Is(err, ErrNotFound):
			writeError(w, http.StatusNotFound, "NOT_FOUND", "捕获记录不存在或无访问权限")
		case errors.Is(err, ErrInvalidInput):
			writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "放弃预览失败")
		}
		return
	}
	writeJSON(w, http.StatusOK, capture)
}

func (h *Handler) writeCaptureError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrInvalidInput):
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
	case errors.Is(err, ErrNotConfigured):
		writeError(w, http.StatusUnprocessableEntity, "AI_NOT_CONFIGURED", err.Error())
	case errors.Is(err, ErrParseFailed):
		writeError(w, http.StatusUnprocessableEntity, "AI_PARSE_FAILED", "AI 返回结果未能解析为有效事项，请稍后重试或调整模型")
	case errors.Is(err, ErrProviderFailure):
		writeError(w, http.StatusBadGateway, "AI_PROVIDER_ERROR", err.Error())
	default:
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "AI 拆解处理失败")
	}
}

func decodeJSON(r *http.Request, dst any) error {
	dec := json.NewDecoder(io.LimitReader(r.Body, 2<<20))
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
	if err != nil {
		return err
	}
	if len(strings.TrimSpace(string(raw))) == 0 {
		return nil
	}
	dec := json.NewDecoder(strings.NewReader(string(raw)))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return err
	}
	return nil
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
