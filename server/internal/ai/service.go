package ai

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/cuihe500/time-viewer/server/internal/ai/prompts"
	"github.com/cuihe500/time-viewer/server/internal/auth"
	"github.com/cuihe500/time-viewer/server/internal/db/sqlcgen"
	"github.com/cuihe500/time-viewer/server/internal/item"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Options configures the AI service runtime behavior.
type Options struct {
	AppSecret       string
	StorageDir      string
	DefaultTimezone string
	DefaultLLM      *ResolvedProviderConfig
	DefaultSTT      *ResolvedProviderConfig
	DefaultVLM      *ResolvedProviderConfig
	Factory         ProviderFactory
	Clock           func() time.Time
}

// Service manages pluggable AI provider configurations, text/voice/image captures,
// structured decomposition previews, natural-language update/query, and transactional confirmation.
type Service struct {
	pool            *pgxpool.Pool
	queries         *sqlcgen.Queries
	items           *item.Service
	box             *SecretBox
	storageDir      string
	defaultTimezone string
	defaultLLM      *ResolvedProviderConfig
	defaultSTT      *ResolvedProviderConfig
	defaultVLM      *ResolvedProviderConfig
	factory         ProviderFactory
	clock           func() time.Time
}

// NewService creates a new AI Service.
func NewService(pool *pgxpool.Pool, itemSvc *item.Service, opts Options) *Service {
	var q *sqlcgen.Queries
	if pool != nil {
		q = sqlcgen.New(pool)
	}
	factory := opts.Factory
	if factory == nil {
		factory = DefaultProviderFactory{}
	}
	clock := opts.Clock
	if clock == nil {
		clock = time.Now
	}
	tz := strings.TrimSpace(opts.DefaultTimezone)
	if tz == "" {
		tz = "Asia/Shanghai"
	}
	storageDir := strings.TrimSpace(opts.StorageDir)
	if storageDir == "" {
		storageDir = "./data/uploads"
	}

	return &Service{
		pool:            pool,
		queries:         q,
		items:           itemSvc,
		box:             NewSecretBox(opts.AppSecret),
		storageDir:      storageDir,
		defaultTimezone: tz,
		defaultLLM:      normalizeEnvDefault(opts.DefaultLLM, CapabilityLLM),
		defaultSTT:      normalizeEnvDefault(opts.DefaultSTT, CapabilitySTT),
		defaultVLM:      normalizeEnvDefault(opts.DefaultVLM, CapabilityVLM),
		factory:         factory,
		clock:           clock,
	}
}

func normalizeEnvDefault(cfg *ResolvedProviderConfig, capability string) *ResolvedProviderConfig {
	if cfg == nil {
		return nil
	}
	baseURL := strings.TrimSpace(cfg.BaseURL)
	model := strings.TrimSpace(cfg.Model)
	if baseURL == "" || model == "" {
		return nil
	}
	providerType := ProviderTypeOpenAICompatible
	if capability == CapabilitySTT {
		providerType = ProviderTypeOpenAIWhisper
	}
	return &ResolvedProviderConfig{
		Capability:   capability,
		Source:       SourceServerDefault,
		ProviderType: providerType,
		BaseURL:      strings.TrimRight(baseURL, "/"),
		Model:        model,
		APIKey:       strings.TrimSpace(cfg.APIKey),
		Language:     strings.TrimSpace(cfg.Language),
	}
}

// ListProviders returns sanitized LLM and STT configurations for userID.
func (s *Service) ListProviders(ctx context.Context, userID uuid.UUID) (ProviderListResponse, error) {
	if s.pool == nil {
		return ProviderListResponse{}, fmt.Errorf("database not configured")
	}

	rows, err := s.queries.ListAIProviderConfigsByUser(ctx, userID)
	if err != nil {
		return ProviderListResponse{}, fmt.Errorf("list ai provider configs: %w", err)
	}

	byCap := make(map[string]sqlcgen.AiProviderConfig, len(rows))
	for _, r := range rows {
		byCap[r.Capability] = r
	}

	llmResp, err := s.buildProviderResponse(CapabilityLLM, byCap[CapabilityLLM], s.defaultLLM)
	if err != nil {
		return ProviderListResponse{}, err
	}
	sttResp, err := s.buildProviderResponse(CapabilitySTT, byCap[CapabilitySTT], s.defaultSTT)
	if err != nil {
		return ProviderListResponse{}, err
	}
	vlmResp, err := s.buildProviderResponse(CapabilityVLM, byCap[CapabilityVLM], s.defaultVLM)
	if err != nil {
		return ProviderListResponse{}, err
	}

	return ProviderListResponse{
		LLM: llmResp,
		STT: sttResp,
		VLM: vlmResp,
	}, nil
}

func (s *Service) buildProviderResponse(capability string, row sqlcgen.AiProviderConfig, envDefault *ResolvedProviderConfig) (ProviderConfigResponse, error) {
	if row.ID != uuid.Nil {
		plainKey, err := s.box.Decrypt(row.ApiKeyEncrypted)
		if err != nil {
			// Avoid crashing the settings page if APP_SECRET rotated; prompt user to re-enter key.
			plainKey = ""
		}
		updated := row.UpdatedAt
		return ProviderConfigResponse{
			Capability:   capability,
			Source:       SourceUser,
			Configured:   row.Enabled && strings.TrimSpace(row.BaseUrl) != "" && strings.TrimSpace(row.Model) != "",
			Enabled:      row.Enabled,
			ProviderType: row.ProviderType,
			BaseURL:      row.BaseUrl,
			Model:        row.Model,
			HasAPIKey:    strings.TrimSpace(row.ApiKeyEncrypted) != "",
			APIKeyMasked: MaskAPIKey(plainKey),
			Language:     row.Language,
			UpdatedAt:    &updated,
		}, nil
	}

	if envDefault != nil {
		masked := ""
		if envDefault.APIKey != "" {
			masked = "服务端默认密钥"
		}
		return ProviderConfigResponse{
			Capability:   capability,
			Source:       SourceServerDefault,
			Configured:   true,
			Enabled:      true,
			ProviderType: envDefault.ProviderType,
			BaseURL:      envDefault.BaseURL,
			Model:        envDefault.Model,
			HasAPIKey:    envDefault.APIKey != "",
			APIKeyMasked: masked,
			Language:     envDefault.Language,
			UpdatedAt:    nil,
		}, nil
	}

	defaultType := ProviderTypeOpenAICompatible
	defaultLang := ""
	if capability == CapabilitySTT {
		defaultType = ProviderTypeOpenAIWhisper
		defaultLang = "zh"
	}
	return ProviderConfigResponse{
		Capability:   capability,
		Source:       SourceNone,
		Configured:   false,
		Enabled:      false,
		ProviderType: defaultType,
		BaseURL:      "",
		Model:        "",
		HasAPIKey:    false,
		APIKeyMasked: "",
		Language:     defaultLang,
		UpdatedAt:    nil,
	}, nil
}

// UpsertProvider creates or updates a user's LLM or STT provider configuration with AES-GCM key encryption.
func (s *Service) UpsertProvider(ctx context.Context, userID uuid.UUID, capability string, input UpsertProviderInput) (ProviderConfigResponse, error) {
	if s.pool == nil {
		return ProviderConfigResponse{}, fmt.Errorf("database not configured")
	}

	if err := validateCapabilityAndProviderType(capability, input.ProviderType); err != nil {
		return ProviderConfigResponse{}, err
	}
	baseURL, err := validateBaseURL(input.BaseURL)
	if err != nil {
		return ProviderConfigResponse{}, err
	}
	model := strings.TrimSpace(input.Model)
	if model == "" || utf8.RuneCountInString(model) > 200 {
		return ProviderConfigResponse{}, fmt.Errorf("%w: 模型名称不能为空且不超过 200 字符", ErrInvalidInput)
	}
	lang := strings.TrimSpace(input.Language)
	if utf8.RuneCountInString(lang) > 20 {
		return ProviderConfigResponse{}, fmt.Errorf("%w: 语言代码过长", ErrInvalidInput)
	}

	enabled := true
	if input.Enabled != nil {
		enabled = *input.Enabled
	}

	var existingEncrypted string
	existing, err := s.queries.GetAIProviderConfigByUserAndCapability(ctx, sqlcgen.GetAIProviderConfigByUserAndCapabilityParams{
		UserID:     userID,
		Capability: capability,
	})
	if err == nil {
		existingEncrypted = existing.ApiKeyEncrypted
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return ProviderConfigResponse{}, fmt.Errorf("lookup existing ai provider config: %w", err)
	}

	encryptedKey := existingEncrypted
	switch {
	case input.ClearAPIKey:
		encryptedKey = ""
	case strings.TrimSpace(input.APIKey) != "":
		enc, encErr := s.box.Encrypt(input.APIKey)
		if encErr != nil {
			return ProviderConfigResponse{}, fmt.Errorf("encrypt ai api key: %w", encErr)
		}
		encryptedKey = enc
	}

	saved, err := s.queries.UpsertAIProviderConfig(ctx, sqlcgen.UpsertAIProviderConfigParams{
		UserID:          userID,
		Capability:      capability,
		ProviderType:    input.ProviderType,
		BaseUrl:         baseURL,
		Model:           model,
		ApiKeyEncrypted: encryptedKey,
		Language:        lang,
		Enabled:         enabled,
	})
	if err != nil {
		return ProviderConfigResponse{}, fmt.Errorf("upsert ai provider config: %w", err)
	}

	envDefault := s.defaultLLM
	switch capability {
	case CapabilitySTT:
		envDefault = s.defaultSTT
	case CapabilityVLM:
		envDefault = s.defaultVLM
	}
	return s.buildProviderResponse(capability, saved, envDefault)
}

// TestProvider verifies connectivity to a saved or inline LLM/STT/VLM provider config.
func (s *Service) TestProvider(ctx context.Context, userID uuid.UUID, capability string, input TestProviderInput) (TestProviderResult, error) {
	if s.pool == nil {
		return TestProviderResult{}, fmt.Errorf("database not configured")
	}
	if capability != CapabilityLLM && capability != CapabilitySTT && capability != CapabilityVLM {
		return TestProviderResult{}, fmt.Errorf("%w: 不支持的 AI 能力类型", ErrInvalidInput)
	}

	resolved, err := s.resolveProviderForTest(ctx, userID, capability, input)
	if err != nil {
		return TestProviderResult{}, err
	}

	testCtx, cancel := context.WithTimeout(ctx, DefaultTestTimeout)
	defer cancel()

	start := time.Now()
	if capability == CapabilityLLM || capability == CapabilityVLM {
		llm, err := s.factory.NewLLM(resolved)
		if err != nil {
			return TestProviderResult{}, err
		}
		req := ChatRequest{
			SystemPrompt: "You are a health check responder. Reply with JSON {\"ok\":true}.",
			UserPrompt:   "ping",
			Temperature:  0,
		}
		okMsg := "LLM 连通性测试成功"
		if capability == CapabilityVLM {
			req = ChatRequest{
				SystemPrompt: "You are a vision health check responder. Reply with OK.",
				UserPrompt:   "Confirm you can receive this small test image by replying OK.",
				ImageDataURL: "data:image/png;base64," + base64.StdEncoding.EncodeToString(generateTestPNG(32, 32)),
				PlainText:    true,
				Temperature:  0,
			}
			okMsg = "VLM 识图模型连通性测试成功"
		}
		resp, err := llm.ChatStructured(testCtx, req)
		latency := time.Since(start).Milliseconds()
		if err != nil {
			return TestProviderResult{
				OK:         false,
				Capability: capability,
				LatencyMS:  latency,
				Message:    fmt.Sprintf("连接失败：%v", err),
				Model:      resolved.Model,
			}, nil
		}
		return TestProviderResult{
			OK:         true,
			Capability: capability,
			LatencyMS:  latency,
			Message:    okMsg,
			Model:      resp.Model,
		}, nil
	}

	stt, err := s.factory.NewSTT(resolved)
	if err != nil {
		return TestProviderResult{}, err
	}
	wav := generateSilentWAV(1600) // ~0.1s 8kHz mono PCM
	_, err = stt.Transcribe(testCtx, bytes.NewReader(wav), "ping.wav", resolved.Language)
	latency := time.Since(start).Milliseconds()
	if err != nil {
		// An empty transcript on silent audio still proves HTTP 200 + auth + model succeeded.
		if strings.Contains(err.Error(), "empty transcript") {
			return TestProviderResult{
				OK:         true,
				Capability: capability,
				LatencyMS:  latency,
				Message:    "STT 连通性测试成功",
				Model:      resolved.Model,
			}, nil
		}
		return TestProviderResult{
			OK:         false,
			Capability: capability,
			LatencyMS:  latency,
			Message:    fmt.Sprintf("连接失败：%v", err),
			Model:      resolved.Model,
		}, nil
	}
	return TestProviderResult{
		OK:         true,
		Capability: capability,
		LatencyMS:  latency,
		Message:    "STT 连通性测试成功",
		Model:      resolved.Model,
	}, nil
}

func (s *Service) resolveProviderForTest(ctx context.Context, userID uuid.UUID, capability string, input TestProviderInput) (ResolvedProviderConfig, error) {
	saved, savedErr := s.resolveProviderConfig(ctx, userID, capability, true)

	hasOverride := strings.TrimSpace(input.BaseURL) != "" || strings.TrimSpace(input.Model) != "" || strings.TrimSpace(input.APIKey) != ""
	if !hasOverride {
		if savedErr != nil {
			return ResolvedProviderConfig{}, savedErr
		}
		return saved, nil
	}

	cfg := saved
	if savedErr != nil {
		defaultType := ProviderTypeOpenAICompatible
		if capability == CapabilitySTT {
			defaultType = ProviderTypeOpenAIWhisper
		}
		cfg = ResolvedProviderConfig{
			Capability:   capability,
			Source:       SourceUser,
			ProviderType: defaultType,
		}
	}
	if strings.TrimSpace(input.ProviderType) != "" {
		cfg.ProviderType = strings.TrimSpace(input.ProviderType)
	}
	if strings.TrimSpace(input.BaseURL) != "" {
		validURL, err := validateBaseURL(input.BaseURL)
		if err != nil {
			return ResolvedProviderConfig{}, err
		}
		cfg.BaseURL = validURL
	}
	if strings.TrimSpace(input.Model) != "" {
		cfg.Model = strings.TrimSpace(input.Model)
	}
	if strings.TrimSpace(input.APIKey) != "" {
		cfg.APIKey = strings.TrimSpace(input.APIKey)
	}
	if strings.TrimSpace(input.Language) != "" {
		cfg.Language = strings.TrimSpace(input.Language)
	}

	if err := validateCapabilityAndProviderType(capability, cfg.ProviderType); err != nil {
		return ResolvedProviderConfig{}, err
	}
	if cfg.BaseURL == "" || cfg.Model == "" {
		return ResolvedProviderConfig{}, ErrNotConfigured
	}
	return cfg, nil
}

func (s *Service) resolveProviderConfig(ctx context.Context, userID uuid.UUID, capability string, allowDisabled bool) (ResolvedProviderConfig, error) {
	row, err := s.queries.GetAIProviderConfigByUserAndCapability(ctx, sqlcgen.GetAIProviderConfigByUserAndCapabilityParams{
		UserID:     userID,
		Capability: capability,
	})
	if err == nil {
		if !allowDisabled && !row.Enabled {
			return ResolvedProviderConfig{}, ErrNotConfigured
		}
		plainKey, decErr := s.box.Decrypt(row.ApiKeyEncrypted)
		if decErr != nil {
			return ResolvedProviderConfig{}, fmt.Errorf("decrypt ai api key: %w", decErr)
		}
		return ResolvedProviderConfig{
			Capability:   capability,
			Source:       SourceUser,
			ProviderType: row.ProviderType,
			BaseURL:      row.BaseUrl,
			Model:        row.Model,
			APIKey:       plainKey,
			Language:     row.Language,
		}, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return ResolvedProviderConfig{}, fmt.Errorf("lookup ai provider config: %w", err)
	}

	if capability == CapabilityLLM && s.defaultLLM != nil {
		return *s.defaultLLM, nil
	}
	if capability == CapabilitySTT && s.defaultSTT != nil {
		return *s.defaultSTT, nil
	}
	if capability == CapabilityVLM && s.defaultVLM != nil {
		return *s.defaultVLM, nil
	}
	return ResolvedProviderConfig{}, ErrNotConfigured
}

// CreateTextCapture runs LLM decomposition on text/chat input and persists a preview Capture.
func (s *Service) CreateTextCapture(ctx context.Context, user auth.User, input CreateTextCaptureInput) (Capture, error) {
	if s.pool == nil {
		return Capture{}, fmt.Errorf("database not configured")
	}
	text := strings.TrimSpace(input.Text)
	if text == "" {
		return Capture{}, fmt.Errorf("%w: 输入内容不能为空", ErrInvalidInput)
	}
	if utf8.RuneCountInString(text) > MaxCaptureTextLen {
		return Capture{}, fmt.Errorf("%w: 输入内容不能超过 %d 字符", ErrInvalidInput, MaxCaptureTextLen)
	}

	llmCfg, err := s.resolveProviderConfig(ctx, user.ID, CapabilityLLM, false)
	if err != nil {
		return Capture{}, err
	}
	llm, err := s.factory.NewLLM(llmCfg)
	if err != nil {
		return Capture{}, err
	}

	dctx, err := s.buildDecompositionContext(ctx, user, input.Timezone)
	if err != nil {
		return Capture{}, err
	}

	return s.runDecompositionAndPersist(ctx, user.ID, uuid.New(), InputTypeText, text, "", "", "", "", "", "", dctx, llm, llmCfg.Model)
}

// CreateVoiceCapture saves uploaded audio, transcribes via STT, decomposes via LLM, and persists a preview Capture.
func (s *Service) CreateVoiceCapture(
	ctx context.Context,
	user auth.User,
	audio io.Reader,
	filename string,
	contentType string,
	hint string,
	timezone string,
) (Capture, error) {
	if s.pool == nil {
		return Capture{}, fmt.Errorf("database not configured")
	}
	if audio == nil {
		return Capture{}, fmt.Errorf("%w: 缺少语音文件", ErrInvalidInput)
	}
	hint = strings.TrimSpace(hint)
	if utf8.RuneCountInString(hint) > 500 {
		return Capture{}, fmt.Errorf("%w: 补充说明不能超过 500 字符", ErrInvalidInput)
	}

	ext, mimeType, err := validateAudioMeta(filename, contentType)
	if err != nil {
		return Capture{}, err
	}

	sttCfg, err := s.resolveProviderConfig(ctx, user.ID, CapabilitySTT, false)
	if err != nil {
		return Capture{}, fmt.Errorf("%w: 请先在设置中配置语音转写（STT）服务", ErrNotConfigured)
	}
	llmCfg, err := s.resolveProviderConfig(ctx, user.ID, CapabilityLLM, false)
	if err != nil {
		return Capture{}, fmt.Errorf("%w: 请先在设置中配置大模型（LLM）服务", ErrNotConfigured)
	}

	stt, err := s.factory.NewSTT(sttCfg)
	if err != nil {
		return Capture{}, err
	}
	llm, err := s.factory.NewLLM(llmCfg)
	if err != nil {
		return Capture{}, err
	}

	captureID := uuid.New()
	relPath, absPath, err := s.saveAudioFile(user.ID, captureID, ext, audio)
	if err != nil {
		return Capture{}, err
	}

	audioFile, err := os.Open(absPath)
	if err != nil {
		return Capture{}, fmt.Errorf("reopen saved audio: %w", err)
	}
	defer audioFile.Close()

	transcriptRes, sttErr := stt.Transcribe(ctx, audioFile, captureID.String()+ext, sttCfg.Language)
	if sttErr != nil {
		_, _ = s.queries.CreateCapture(ctx, sqlcgen.CreateCaptureParams{
			ID:             captureID,
			UserID:         user.ID,
			InputType:      InputTypeVoice,
			Intent:         IntentCreate,
			RawText:        hint,
			TranscriptText: "",
			AudioPath:      relPath,
			AudioMime:      mimeType,
			ImagePath:      "",
			ImageMime:      "",
			AiPreviewJson:  []byte(`{}`),
			Status:         CaptureStatusFailed,
			ErrorMessage:   truncateRunes(sttErr.Error(), 500),
			ModelUsed:      sttCfg.Model,
		})
		return Capture{}, fmt.Errorf("%w: 语音转写失败: %v", ErrProviderFailure, sttErr)
	}

	transcript := strings.TrimSpace(transcriptRes.Text)
	if transcript == "" {
		return Capture{}, fmt.Errorf("%w: 语音转写结果为空", ErrParseFailed)
	}

	dctx, err := s.buildDecompositionContext(ctx, user, timezone)
	if err != nil {
		return Capture{}, err
	}

	return s.runDecompositionAndPersist(ctx, user.ID, captureID, InputTypeVoice, hint, transcript, relPath, mimeType, "", "", "", dctx, llm, llmCfg.Model)
}

func (s *Service) runDecompositionAndPersist(
	ctx context.Context,
	userID uuid.UUID,
	captureID uuid.UUID,
	inputType string,
	rawText string,
	transcriptText string,
	audioPath string,
	audioMime string,
	imagePath string,
	imageMime string,
	imageDataURL string,
	dctx DecompositionContext,
	llm LLMProvider,
	configuredModel string,
) (Capture, error) {
	decompInput := chooseDecompositionInput(rawText, transcriptText)
	if imageDataURL != "" {
		vlmInstr := "请仔细识别附带图片（可能是聊天截图、订单车票、海报或便签）中的所有可行动事项、日程时间、人物与地点，严格只输出纯 JSON 对象：顶层包含 intent、summary、items 数组，每条 item 必须使用字段 title（标题）、type、description、priority、suggested_project_id、visibility_hint、time_precision、start_at、due_at、waiting_for、tags。"
		if strings.TrimSpace(decompInput) != "" {
			decompInput = vlmInstr + "\n用户补充说明：" + decompInput
		} else {
			decompInput = vlmInstr
		}
	}
	chatResp, llmErr := llm.ChatStructured(ctx, ChatRequest{
		SystemPrompt: prompts.CaptureSystemPrompt(),
		UserPrompt:   BuildCaptureUserPrompt(dctx, decompInput),
		ImageDataURL: imageDataURL,
		Temperature:  0.1,
	})
	if llmErr != nil {
		_, _ = s.queries.CreateCapture(ctx, sqlcgen.CreateCaptureParams{
			ID:             captureID,
			UserID:         userID,
			InputType:      inputType,
			Intent:         IntentCreate,
			RawText:        rawText,
			TranscriptText: transcriptText,
			AudioPath:      audioPath,
			AudioMime:      audioMime,
			ImagePath:      imagePath,
			ImageMime:      imageMime,
			AiPreviewJson:  []byte(`{}`),
			Status:         CaptureStatusFailed,
			ErrorMessage:   truncateRunes(llmErr.Error(), 500),
			ModelUsed:      configuredModel,
		})
		return Capture{}, fmt.Errorf("%w: %v", ErrProviderFailure, llmErr)
	}

	modelUsed := chatResp.Model
	if strings.TrimSpace(modelUsed) == "" {
		modelUsed = configuredModel
	}

	preview, parseErr := ParseAndSanitizeCapturePreview(chatResp.Content, dctx)
	if parseErr != nil {
		_, _ = s.queries.CreateCapture(ctx, sqlcgen.CreateCaptureParams{
			ID:             captureID,
			UserID:         userID,
			InputType:      inputType,
			Intent:         IntentCreate,
			RawText:        rawText,
			TranscriptText: transcriptText,
			AudioPath:      audioPath,
			AudioMime:      audioMime,
			ImagePath:      imagePath,
			ImageMime:      imageMime,
			AiPreviewJson:  []byte(`{}`),
			Status:         CaptureStatusFailed,
			ErrorMessage:   truncateRunes(parseErr.Error(), 500),
			ModelUsed:      modelUsed,
		})
		return Capture{}, parseErr
	}

	previewJSON, err := json.Marshal(preview)
	if err != nil {
		return Capture{}, fmt.Errorf("marshal capture preview: %w", err)
	}

	row, err := s.queries.CreateCapture(ctx, sqlcgen.CreateCaptureParams{
		ID:             captureID,
		UserID:         userID,
		InputType:      inputType,
		Intent:         IntentCreate,
		RawText:        rawText,
		TranscriptText: transcriptText,
		AudioPath:      audioPath,
		AudioMime:      audioMime,
		ImagePath:      imagePath,
		ImageMime:      imageMime,
		AiPreviewJson:  previewJSON,
		Status:         CaptureStatusPreview,
		ErrorMessage:   "",
		ModelUsed:      modelUsed,
	})
	if err != nil {
		return Capture{}, fmt.Errorf("persist capture: %w", err)
	}
	return mapCaptureRow(row), nil
}

func chooseDecompositionInput(rawText, transcriptText string) string {
	if transcriptText != "" && rawText != "" {
		return fmt.Sprintf("语音转写：%s\n补充说明：%s", transcriptText, rawText)
	}
	if transcriptText != "" {
		return transcriptText
	}
	return rawText
}

func (s *Service) buildDecompositionContext(ctx context.Context, user auth.User, timezone string) (DecompositionContext, error) {
	projRows, err := s.queries.ListUserProjectsForAIContext(ctx, user.ID)
	if err != nil {
		return DecompositionContext{}, fmt.Errorf("list projects for ai context: %w", err)
	}
	memberRows, err := s.queries.ListProjectMembersForAIContext(ctx, user.ID)
	if err != nil {
		return DecompositionContext{}, fmt.Errorf("list project members for ai context: %w", err)
	}

	membersByProject := make(map[uuid.UUID][]ContextMember)
	for _, m := range memberRows {
		membersByProject[m.ProjectID] = append(membersByProject[m.ProjectID], ContextMember{
			UserID:      m.UserID,
			Username:    m.Username,
			DisplayName: m.DisplayName,
		})
	}

	var defaultProjID uuid.UUID
	projects := make([]ContextProject, 0, len(projRows))
	for _, p := range projRows {
		if p.IsDefault && !p.IsShared {
			defaultProjID = p.ID
		}
		projects = append(projects, ContextProject{
			ID:        p.ID,
			Name:      p.Name,
			IsShared:  p.IsShared,
			IsDefault: p.IsDefault,
			Members:   membersByProject[p.ID],
		})
	}
	if defaultProjID == uuid.Nil && len(projects) > 0 {
		defaultProjID = projects[0].ID
	}

	tz := strings.TrimSpace(timezone)
	if tz == "" {
		tz = s.defaultTimezone
	}
	name := user.DisplayName
	if strings.TrimSpace(name) == "" {
		name = user.Username
	}

	peopleRows, _ := s.queries.ListPeopleForOwner(ctx, user.ID)
	ctxPeople := make([]ContextPerson, 0, len(peopleRows))
	for _, pr := range peopleRows {
		var aliases []string
		_ = json.Unmarshal(pr.Aliases, &aliases)
		ctxPeople = append(ctxPeople, ContextPerson{
			Name:     pr.Name,
			Aliases:  aliases,
			Relation: pr.Relation,
		})
	}

	return DecompositionContext{
		Now:              s.clock(),
		Timezone:         tz,
		CurrentUserID:    user.ID,
		CurrentUserName:  name,
		DefaultProjectID: defaultProjID,
		Projects:         projects,
		People:           ctxPeople,
	}, nil
}

// ListCaptures returns recent captures owned strictly by userID.
func (s *Service) ListCaptures(ctx context.Context, userID uuid.UUID, limit int) ([]Capture, error) {
	if s.pool == nil {
		return nil, fmt.Errorf("database not configured")
	}
	if limit <= 0 {
		limit = DefaultCaptureLimit
	}
	if limit > MaxCaptureListLimit {
		limit = MaxCaptureListLimit
	}

	rows, err := s.queries.ListCapturesForUser(ctx, sqlcgen.ListCapturesForUserParams{
		UserID: userID,
		Limit:  int32(limit),
	})
	if err != nil {
		return nil, fmt.Errorf("list captures: %w", err)
	}
	out := make([]Capture, 0, len(rows))
	for _, r := range rows {
		out = append(out, mapCaptureRow(r))
	}
	return out, nil
}

// GetCapture returns a single capture owned by userID.
func (s *Service) GetCapture(ctx context.Context, userID, captureID uuid.UUID) (Capture, error) {
	if s.pool == nil {
		return Capture{}, fmt.Errorf("database not configured")
	}
	row, err := s.queries.GetCaptureByIDForUser(ctx, sqlcgen.GetCaptureByIDForUserParams{
		ID:     captureID,
		UserID: userID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Capture{}, ErrNotFound
		}
		return Capture{}, fmt.Errorf("get capture: %w", err)
	}
	return mapCaptureRow(row), nil
}

// GetCaptureAudio resolves the validated local path and MIME type for a capture's audio file.
func (s *Service) GetCaptureAudio(ctx context.Context, userID, captureID uuid.UUID) (string, string, error) {
	if s.pool == nil {
		return "", "", fmt.Errorf("database not configured")
	}
	row, err := s.queries.GetCaptureByIDForUser(ctx, sqlcgen.GetCaptureByIDForUserParams{
		ID:     captureID,
		UserID: userID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", "", ErrNotFound
		}
		return "", "", fmt.Errorf("get capture audio metadata: %w", err)
	}
	if strings.TrimSpace(row.AudioPath) == "" {
		return "", "", ErrNotFound
	}

	rootDir, err := filepath.Abs(filepath.Join(s.storageDir, "captures"))
	if err != nil {
		return "", "", fmt.Errorf("resolve capture storage root: %w", err)
	}
	targetPath, err := filepath.Abs(filepath.Join(rootDir, filepath.Clean(row.AudioPath)))
	if err != nil {
		return "", "", ErrNotFound
	}
	// Strictly prevent path traversal outside STORAGE_DIR/captures.
	if !strings.HasPrefix(targetPath, rootDir+string(filepath.Separator)) {
		return "", "", ErrNotFound
	}
	if _, statErr := os.Stat(targetPath); statErr != nil {
		return "", "", ErrNotFound
	}
	mimeType := strings.TrimSpace(row.AudioMime)
	if mimeType == "" {
		mimeType = "audio/webm"
	}
	return targetPath, mimeType, nil
}

// ConfirmCapture atomically inserts all confirmed items and 1-level subtasks, linking capture_id.
func (s *Service) ConfirmCapture(ctx context.Context, userID, captureID uuid.UUID, input ConfirmCaptureInput) (Capture, []item.Item, error) {
	if s.pool == nil {
		return Capture{}, nil, fmt.Errorf("database not configured")
	}
	if len(input.Items) == 0 || len(input.Items) > MaxPreviewItems {
		return Capture{}, nil, fmt.Errorf("%w: 每次确认需包含 1~%d 条事项", ErrInvalidInput, MaxPreviewItems)
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Capture{}, nil, fmt.Errorf("begin confirm capture tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	qtx := sqlcgen.New(tx)
	row, err := qtx.GetCaptureByIDForUserForUpdate(ctx, sqlcgen.GetCaptureByIDForUserForUpdateParams{
		ID:     captureID,
		UserID: userID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Capture{}, nil, ErrNotFound
		}
		return Capture{}, nil, fmt.Errorf("lock capture: %w", err)
	}

	switch row.Status {
	case CaptureStatusConfirmed:
		return Capture{}, nil, ErrConflict
	case CaptureStatusPreview:
		// proceed
	default:
		return Capture{}, nil, fmt.Errorf("%w: 当前状态（%s）不可确认入库", ErrInvalidInput, row.Status)
	}
	if row.Intent != "" && row.Intent != IntentCreate {
		return Capture{}, nil, fmt.Errorf("%w: 该记录为修改补丁预览，请通过修改确认接口提交", ErrInvalidInput)
	}

	createdItems := make([]item.Item, 0, len(input.Items))
	for _, it := range input.Items {
		if len(it.Subtasks) > MaxSubtasksPerItem {
			return Capture{}, nil, fmt.Errorf("%w: 单条事项子任务不能超过 %d 个", ErrInvalidInput, MaxSubtasksPerItem)
		}
		projID := it.ProjectID
		parentCreated, cErr := s.items.CreateWithTx(ctx, tx, userID, item.CreateInput{
			ProjectID:      &projID,
			CaptureID:      &captureID,
			AssigneeID:     it.AssigneeID,
			Type:           it.Type,
			Status:         it.Status,
			Priority:       it.Priority,
			Title:          it.Title,
			Description:    it.Description,
			TimePrecision:  it.TimePrecision,
			FuzzyTimeLabel: it.FuzzyTimeLabel,
			StartAt:        it.StartAt,
			DueAt:          it.DueAt,
			WaitingFor:     it.WaitingFor,
			Tags:           it.Tags,
			AIMeta:         it.AIMeta,
		})
		if cErr != nil {
			if errors.Is(cErr, item.ErrNotFound) {
				return Capture{}, nil, ErrNotFound
			}
			if errors.Is(cErr, item.ErrInvalidInput) {
				return Capture{}, nil, fmt.Errorf("%w: %v", ErrInvalidInput, cErr)
			}
			return Capture{}, nil, fmt.Errorf("create confirmed item: %w", cErr)
		}

		subtaskCount := int32(0)
		for _, subTitleRaw := range it.Subtasks {
			subTitle := strings.TrimSpace(subTitleRaw)
			if subTitle == "" {
				continue
			}
			parentID := parentCreated.ID
			pID := parentCreated.ProjectID
			_, sErr := s.items.CreateWithTx(ctx, tx, userID, item.CreateInput{
				ProjectID: &pID,
				ParentID:  &parentID,
				CaptureID: &captureID,
				Type:      item.TypeTask,
				Status:    item.StatusTodo,
				Title:     subTitle,
			})
			if sErr != nil {
				if errors.Is(sErr, item.ErrInvalidInput) {
					return Capture{}, nil, fmt.Errorf("%w: %v", ErrInvalidInput, sErr)
				}
				return Capture{}, nil, fmt.Errorf("create confirmed subtask: %w", sErr)
			}
			subtaskCount++
		}
		parentCreated.SubtaskTotal = subtaskCount
		createdItems = append(createdItems, parentCreated)

		// Auto-persist AI-suggested reminder if ai_meta.remind_at is a valid timestamp.
		if rawRemind, ok := it.AIMeta["remind_at"].(string); ok && strings.TrimSpace(rawRemind) != "" {
			if remindAt, parseErr := time.Parse(time.RFC3339, strings.TrimSpace(rawRemind)); parseErr == nil {
				trig := "scheduled"
				if parentCreated.Type == item.TypeFollowup {
					trig = "followup_nudge"
				}
				_, _ = qtx.CreateReminder(ctx, sqlcgen.CreateReminderParams{
					ItemID:      parentCreated.ID,
					UserID:      userID,
					RemindAt:    remindAt.UTC(),
					TriggerType: trig,
					Message:     "AI 智能建议提醒",
					MaxAttempts: 3,
				})
			}
		}

		// Auto-resolve and link people from waiting_for or ai_meta.people for this user.
		if wf := strings.TrimSpace(it.WaitingFor); wf != "" {
			if pid, pErr := resolveOrCreatePersonTx(ctx, qtx, userID, wf); pErr == nil && pid != uuid.Nil {
				_ = qtx.UpsertItemPerson(ctx, sqlcgen.UpsertItemPersonParams{
					ItemID:   parentCreated.ID,
					PersonID: pid,
					Role:     "waiting_for",
				})
			}
		}
		if rawPeople, ok := it.AIMeta["people"].([]any); ok {
			for _, entry := range rawPeople {
				m, ok := entry.(map[string]any)
				if !ok {
					continue
				}
				nameStr, _ := m["name"].(string)
				roleStr, _ := m["role"].(string)
				nameStr = strings.TrimSpace(nameStr)
				if nameStr == "" {
					continue
				}
				switch roleStr {
				case "assignee", "waiting_for", "promised_to", "participant":
				default:
					roleStr = "participant"
				}
				if pid, pErr := resolveOrCreatePersonTx(ctx, qtx, userID, nameStr); pErr == nil && pid != uuid.Nil {
					_ = qtx.UpsertItemPerson(ctx, sqlcgen.UpsertItemPersonParams{
						ItemID:   parentCreated.ID,
						PersonID: pid,
						Role:     roleStr,
					})
				}
			}
		}
	}

	confirmedRow, err := qtx.MarkCaptureConfirmed(ctx, sqlcgen.MarkCaptureConfirmedParams{
		ID:     captureID,
		UserID: userID,
	})
	if err != nil {
		return Capture{}, nil, fmt.Errorf("mark capture confirmed: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return Capture{}, nil, fmt.Errorf("commit confirm capture: %w", err)
	}

	return mapCaptureRow(confirmedRow), createdItems, nil
}

// DiscardCapture transitions a preview capture to discarded.
func (s *Service) DiscardCapture(ctx context.Context, userID, captureID uuid.UUID) (Capture, error) {
	if s.pool == nil {
		return Capture{}, fmt.Errorf("database not configured")
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Capture{}, fmt.Errorf("begin discard capture tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	qtx := sqlcgen.New(tx)
	row, err := qtx.GetCaptureByIDForUserForUpdate(ctx, sqlcgen.GetCaptureByIDForUserForUpdateParams{
		ID:     captureID,
		UserID: userID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Capture{}, ErrNotFound
		}
		return Capture{}, fmt.Errorf("lock capture: %w", err)
	}
	if row.Status != CaptureStatusPreview {
		return Capture{}, fmt.Errorf("%w: 仅待确认状态的捕获可放弃", ErrInvalidInput)
	}

	discarded, err := qtx.MarkCaptureDiscarded(ctx, sqlcgen.MarkCaptureDiscardedParams{
		ID:     captureID,
		UserID: userID,
	})
	if err != nil {
		return Capture{}, fmt.Errorf("mark capture discarded: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return Capture{}, fmt.Errorf("commit discard capture: %w", err)
	}
	return mapCaptureRow(discarded), nil
}

func (s *Service) saveAudioFile(userID, captureID uuid.UUID, ext string, r io.Reader) (string, string, error) {
	userDir := filepath.Join(s.storageDir, "captures", userID.String())
	if err := os.MkdirAll(userDir, 0o755); err != nil {
		return "", "", fmt.Errorf("create capture audio dir: %w", err)
	}

	relPath := filepath.Join(userID.String(), captureID.String()+ext)
	absPath := filepath.Join(s.storageDir, "captures", relPath)

	limited := io.LimitReader(r, MaxVoiceUploadBytes+1)
	data, err := io.ReadAll(limited)
	if err != nil {
		return "", "", fmt.Errorf("read uploaded audio: %w", err)
	}
	if len(data) == 0 {
		return "", "", fmt.Errorf("%w: 语音文件内容为空", ErrInvalidInput)
	}
	if len(data) > MaxVoiceUploadBytes {
		return "", "", fmt.Errorf("%w: 语音文件不能超过 20MB", ErrInvalidInput)
	}

	if err := os.WriteFile(absPath, data, 0o600); err != nil {
		return "", "", fmt.Errorf("write audio file: %w", err)
	}
	return filepath.ToSlash(relPath), absPath, nil
}

func mapCaptureRow(row sqlcgen.Capture) Capture {
	intent := row.Intent
	if intent == "" {
		intent = IntentCreate
	}
	var preview *CapturePreview
	var updatePreview *UpdateCapturePreview
	if len(row.AiPreviewJson) > 2 {
		if intent == IntentUpdate {
			var up UpdateCapturePreview
			if err := json.Unmarshal(row.AiPreviewJson, &up); err == nil {
				if up.Patches == nil {
					up.Patches = []UpdatePatchItem{}
				}
				updatePreview = &up
			}
		} else {
			var p CapturePreview
			if err := json.Unmarshal(row.AiPreviewJson, &p); err == nil && len(p.Items) > 0 {
				preview = &p
			}
		}
	}
	return Capture{
		ID:             row.ID,
		InputType:      row.InputType,
		Intent:         intent,
		RawText:        row.RawText,
		TranscriptText: row.TranscriptText,
		HasAudio:       strings.TrimSpace(row.AudioPath) != "",
		HasImage:       strings.TrimSpace(row.ImagePath) != "",
		Status:         row.Status,
		ErrorMessage:   row.ErrorMessage,
		ModelUsed:      row.ModelUsed,
		Preview:        preview,
		UpdatePreview:  updatePreview,
		CreatedAt:      row.CreatedAt,
		ConfirmedAt:    row.ConfirmedAt,
		UpdatedAt:      row.UpdatedAt,
	}
}

func validateCapabilityAndProviderType(capability, providerType string) error {
	switch capability {
	case CapabilityLLM, CapabilityVLM:
		if providerType != ProviderTypeOpenAICompatible {
			return fmt.Errorf("%w: LLM/VLM 仅支持 openai_compatible 协议", ErrInvalidInput)
		}
	case CapabilitySTT:
		if providerType != ProviderTypeOpenAIWhisper {
			return fmt.Errorf("%w: STT 仅支持 openai_whisper 协议", ErrInvalidInput)
		}
	default:
		return fmt.Errorf("%w: 不支持的 AI 能力类型 %q", ErrInvalidInput, capability)
	}
	return nil
}

func validateBaseURL(raw string) (string, error) {
	trimmed := strings.TrimRight(strings.TrimSpace(raw), "/")
	if trimmed == "" || len(trimmed) > 500 {
		return "", fmt.Errorf("%w: Base URL 不能为空且不超过 500 字符", ErrInvalidInput)
	}
	u, err := url.Parse(trimmed)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return "", fmt.Errorf("%w: Base URL 必须是有效的 http(s) 地址", ErrInvalidInput)
	}
	return trimmed, nil
}

func validateAudioMeta(filename, contentType string) (string, string, error) {
	ext := strings.ToLower(filepath.Ext(strings.TrimSpace(filename)))
	allowedExt := map[string]string{
		".webm": "audio/webm",
		".mp3":  "audio/mpeg",
		".mpeg": "audio/mpeg",
		".wav":  "audio/wav",
		".m4a":  "audio/mp4",
		".mp4":  "audio/mp4",
		".ogg":  "audio/ogg",
		".flac": "audio/flac",
	}
	if defaultMime, ok := allowedExt[ext]; ok {
		mime := strings.TrimSpace(strings.Split(contentType, ";")[0])
		if mime == "" || mime == "application/octet-stream" {
			mime = defaultMime
		}
		return ext, mime, nil
	}

	baseMime := strings.ToLower(strings.TrimSpace(strings.Split(contentType, ";")[0]))
	mimeToExt := map[string]string{
		"audio/webm":  ".webm",
		"video/webm":  ".webm",
		"audio/mpeg":  ".mp3",
		"audio/mp3":   ".mp3",
		"audio/wav":   ".wav",
		"audio/x-wav": ".wav",
		"audio/mp4":   ".m4a",
		"audio/m4a":   ".m4a",
		"audio/x-m4a": ".m4a",
		"audio/ogg":   ".ogg",
		"audio/flac":  ".flac",
	}
	if mappedExt, ok := mimeToExt[baseMime]; ok {
		if baseMime == "video/webm" {
			baseMime = "audio/webm"
		}
		return mappedExt, baseMime, nil
	}
	return "", "", fmt.Errorf("%w: 不支持的语音文件格式，请上传 webm/mp3/wav/m4a/ogg/flac", ErrInvalidInput)
}

// generateSilentWAV builds a minimal valid 8kHz 16-bit mono PCM WAV for STT connectivity tests.
func generateSilentWAV(dataBytes uint32) []byte {
	buf := bytes.NewBuffer(make([]byte, 0, 44+dataBytes))
	buf.WriteString("RIFF")
	_ = binary.Write(buf, binary.LittleEndian, uint32(36+dataBytes))
	buf.WriteString("WAVE")
	buf.WriteString("fmt ")
	_ = binary.Write(buf, binary.LittleEndian, uint32(16))
	_ = binary.Write(buf, binary.LittleEndian, uint16(1))     // PCM
	_ = binary.Write(buf, binary.LittleEndian, uint16(1))     // mono
	_ = binary.Write(buf, binary.LittleEndian, uint32(8000))  // sample rate
	_ = binary.Write(buf, binary.LittleEndian, uint32(16000)) // byte rate
	_ = binary.Write(buf, binary.LittleEndian, uint16(2))     // block align
	_ = binary.Write(buf, binary.LittleEndian, uint16(16))    // bits per sample
	buf.WriteString("data")
	_ = binary.Write(buf, binary.LittleEndian, dataBytes)
	buf.Write(make([]byte, dataBytes))
	return buf.Bytes()
}

// generateTestPNG builds a tiny valid PNG (e.g. 32x32) compatible with VLMs such as Qwen3-VL
// that require dimensions strictly larger than 28px.
func generateTestPNG(width, height int) []byte {
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	fill := color.RGBA{R: 245, G: 240, B: 232, A: 255}
	for y := 0; y < height; y++ {
		for x := 0; x < width; x++ {
			img.SetRGBA(x, y, fill)
		}
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return buf.Bytes()
}

func resolveOrCreatePersonTx(ctx context.Context, qtx *sqlcgen.Queries, ownerID uuid.UUID, rawName string) (uuid.UUID, error) {
	name := strings.TrimSpace(rawName)
	if name == "" || utf8.RuneCountInString(name) > 60 {
		return uuid.Nil, nil
	}
	targetLower := strings.ToLower(name)
	existing, err := qtx.ListPeopleForOwner(ctx, ownerID)
	if err != nil {
		return uuid.Nil, err
	}
	for _, p := range existing {
		if strings.ToLower(strings.TrimSpace(p.Name)) == targetLower {
			return p.ID, nil
		}
		var aliases []string
		if json.Unmarshal(p.Aliases, &aliases) == nil {
			for _, a := range aliases {
				if strings.ToLower(strings.TrimSpace(a)) == targetLower {
					return p.ID, nil
				}
			}
		}
	}
	created, err := qtx.CreatePerson(ctx, sqlcgen.CreatePersonParams{
		OwnerID:     ownerID,
		Name:        name,
		Aliases:     []byte(`[]`),
		Relation:    "",
		AvatarColor: "#9b88cf",
		Notes:       "",
	})
	if err != nil {
		return uuid.Nil, err
	}
	return created.ID, nil
}
