package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"strings"
)

// ChatRequest carries prompts for a structured or plain-text LLM/VLM completion.
type ChatRequest struct {
	SystemPrompt string
	UserPrompt   string
	ImageDataURL string
	PlainText    bool
	Temperature  float64
}

// ChatResponse carries the text response and reported model from an LLMProvider.
type ChatResponse struct {
	Content string
	Model   string
}

// LLMProvider abstracts pluggable chat/structured LLM backends (OpenAI-compatible).
type LLMProvider interface {
	ChatStructured(ctx context.Context, req ChatRequest) (*ChatResponse, error)
}

// TranscriptResult carries transcribed speech text from an STTProvider.
type TranscriptResult struct {
	Text string
}

// STTProvider abstracts pluggable speech-to-text backends (Whisper-compatible).
type STTProvider interface {
	Transcribe(ctx context.Context, audio io.Reader, filename string, lang string) (*TranscriptResult, error)
}

// ProviderFactory builds runtime LLMProvider / STTProvider instances from resolved configs.
// Swappable in tests to inject deterministic fake providers.
type ProviderFactory interface {
	NewLLM(cfg ResolvedProviderConfig) (LLMProvider, error)
	NewSTT(cfg ResolvedProviderConfig) (STTProvider, error)
}

// DefaultProviderFactory constructs real HTTP-based OpenAI-compatible providers.
type DefaultProviderFactory struct {
	HTTPClient *http.Client
}

func (f DefaultProviderFactory) client() *http.Client {
	if f.HTTPClient != nil {
		return f.HTTPClient
	}
	return &http.Client{Timeout: DefaultHTTPTimeout}
}

func (f DefaultProviderFactory) NewLLM(cfg ResolvedProviderConfig) (LLMProvider, error) {
	if cfg.ProviderType != "" && cfg.ProviderType != ProviderTypeOpenAICompatible {
		return nil, fmt.Errorf("%w: unsupported llm provider_type %q", ErrInvalidInput, cfg.ProviderType)
	}
	return NewOpenAICompatibleLLM(cfg, f.client()), nil
}

func (f DefaultProviderFactory) NewSTT(cfg ResolvedProviderConfig) (STTProvider, error) {
	if cfg.ProviderType != "" && cfg.ProviderType != ProviderTypeOpenAIWhisper {
		return nil, fmt.Errorf("%w: unsupported stt provider_type %q", ErrInvalidInput, cfg.ProviderType)
	}
	return NewOpenAIWhisperSTT(cfg, f.client()), nil
}

// OpenAICompatibleLLM calls any OpenAI `/chat/completions` compatible endpoint.
type OpenAICompatibleLLM struct {
	cfg    ResolvedProviderConfig
	client *http.Client
}

// NewOpenAICompatibleLLM creates an OpenAI-compatible LLM adapter.
func NewOpenAICompatibleLLM(cfg ResolvedProviderConfig, client *http.Client) *OpenAICompatibleLLM {
	if client == nil {
		client = &http.Client{Timeout: DefaultHTTPTimeout}
	}
	return &OpenAICompatibleLLM{cfg: cfg, client: client}
}

type openAIChatMessage struct {
	Role    string `json:"role"`
	Content any    `json:"content"`
}

type openAIChatRequest struct {
	Model          string              `json:"model"`
	Messages       []openAIChatMessage `json:"messages"`
	Temperature    float64             `json:"temperature"`
	ResponseFormat map[string]string   `json:"response_format,omitempty"`
}

type openAIChatResponse struct {
	Model   string `json:"model"`
	Choices []struct {
		Message struct {
			Content string `json:"content"`
		} `json:"message"`
	} `json:"choices"`
	Error *struct {
		Message string `json:"message"`
	} `json:"error"`
}

// ChatStructured invokes `/chat/completions` with json_object response_format (unless PlainText is true),
// gracefully retrying without response_format if the provider rejects that parameter.
func (c *OpenAICompatibleLLM) ChatStructured(ctx context.Context, req ChatRequest) (*ChatResponse, error) {
	if req.PlainText {
		resp, _, _, err := c.doChat(ctx, req, false)
		return resp, err
	}
	resp, statusCode, bodySnippet, err := c.doChat(ctx, req, true)
	if err == nil {
		return resp, nil
	}
	// Some OpenAI-compatible endpoints (proxies, Ollama, or VLM endpoints) return 400 on response_format.
	if statusCode == http.StatusBadRequest && (strings.Contains(strings.ToLower(bodySnippet), "response_format") || strings.TrimSpace(req.ImageDataURL) != "") {
		resp2, _, _, err2 := c.doChat(ctx, req, false)
		if err2 == nil {
			return resp2, nil
		}
		return nil, err2
	}
	return nil, err
}

func (c *OpenAICompatibleLLM) doChat(ctx context.Context, req ChatRequest, withJSONFormat bool) (*ChatResponse, int, string, error) {
	endpoint := strings.TrimRight(strings.TrimSpace(c.cfg.BaseURL), "/") + "/chat/completions"
	var userContent any = req.UserPrompt
	if img := strings.TrimSpace(req.ImageDataURL); img != "" {
		userContent = []map[string]any{
			{
				"type": "text",
				"text": req.UserPrompt,
			},
			{
				"type": "image_url",
				"image_url": map[string]string{
					"url": img,
				},
			},
		}
	}
	payload := openAIChatRequest{
		Model: c.cfg.Model,
		Messages: []openAIChatMessage{
			{Role: "system", Content: req.SystemPrompt},
			{Role: "user", Content: userContent},
		},
		Temperature: req.Temperature,
	}
	if withJSONFormat {
		payload.ResponseFormat = map[string]string{"type": "json_object"}
	}

	rawBody, err := json.Marshal(payload)
	if err != nil {
		return nil, 0, "", fmt.Errorf("marshal llm request: %w", err)
	}

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(rawBody))
	if err != nil {
		return nil, 0, "", fmt.Errorf("%w: build llm request: %v", ErrProviderFailure, err)
	}
	httpReq.Header.Set("Content-Type", "application/json")
	if strings.TrimSpace(c.cfg.APIKey) != "" {
		httpReq.Header.Set("Authorization", "Bearer "+strings.TrimSpace(c.cfg.APIKey))
	}

	httpResp, err := c.client.Do(httpReq)
	if err != nil {
		return nil, 0, "", fmt.Errorf("%w: llm request failed: %v", ErrProviderFailure, err)
	}
	defer httpResp.Body.Close()

	respBytes, err := io.ReadAll(io.LimitReader(httpResp.Body, 4<<20))
	if err != nil {
		return nil, httpResp.StatusCode, "", fmt.Errorf("%w: read llm response: %v", ErrProviderFailure, err)
	}

	if httpResp.StatusCode < 200 || httpResp.StatusCode >= 300 {
		snippet := truncateRunes(strings.TrimSpace(string(respBytes)), 300)
		return nil, httpResp.StatusCode, snippet, fmt.Errorf("%w: llm http %d: %s", ErrProviderFailure, httpResp.StatusCode, snippet)
	}

	var parsed openAIChatResponse
	if err := json.Unmarshal(respBytes, &parsed); err != nil {
		return nil, httpResp.StatusCode, "", fmt.Errorf("%w: decode llm response: %v", ErrProviderFailure, err)
	}
	if parsed.Error != nil && parsed.Error.Message != "" {
		return nil, httpResp.StatusCode, parsed.Error.Message, fmt.Errorf("%w: %s", ErrProviderFailure, parsed.Error.Message)
	}
	if len(parsed.Choices) == 0 || strings.TrimSpace(parsed.Choices[0].Message.Content) == "" {
		return nil, httpResp.StatusCode, "", fmt.Errorf("%w: empty choices in llm response", ErrProviderFailure)
	}

	modelUsed := parsed.Model
	if strings.TrimSpace(modelUsed) == "" {
		modelUsed = c.cfg.Model
	}
	return &ChatResponse{
		Content: parsed.Choices[0].Message.Content,
		Model:   modelUsed,
	}, httpResp.StatusCode, "", nil
}

// OpenAIWhisperSTT calls any OpenAI `/audio/transcriptions` compatible endpoint (OpenAI, Groq, Faster-Whisper).
type OpenAIWhisperSTT struct {
	cfg    ResolvedProviderConfig
	client *http.Client
}

// NewOpenAIWhisperSTT creates a Whisper-compatible STT adapter.
func NewOpenAIWhisperSTT(cfg ResolvedProviderConfig, client *http.Client) *OpenAIWhisperSTT {
	if client == nil {
		client = &http.Client{Timeout: DefaultHTTPTimeout}
	}
	return &OpenAIWhisperSTT{cfg: cfg, client: client}
}

type whisperResponse struct {
	Text  string `json:"text"`
	Error *struct {
		Message string `json:"message"`
	} `json:"error"`
}

// Transcribe uploads the audio stream to `/audio/transcriptions` and returns the recognized text.
func (c *OpenAIWhisperSTT) Transcribe(ctx context.Context, audio io.Reader, filename string, lang string) (*TranscriptResult, error) {
	if audio == nil {
		return nil, errors.New("audio reader is nil")
	}
	if strings.TrimSpace(filename) == "" {
		filename = "voice.webm"
	}

	var body bytes.Buffer
	writer := multipart.NewWriter(&body)

	part, err := writer.CreateFormFile("file", filename)
	if err != nil {
		return nil, fmt.Errorf("create multipart audio file: %w", err)
	}
	if _, err := io.Copy(part, audio); err != nil {
		return nil, fmt.Errorf("copy audio stream: %w", err)
	}
	if err := writer.WriteField("model", c.cfg.Model); err != nil {
		return nil, fmt.Errorf("write model field: %w", err)
	}
	effectiveLang := strings.TrimSpace(lang)
	if effectiveLang == "" {
		effectiveLang = strings.TrimSpace(c.cfg.Language)
	}
	if effectiveLang != "" {
		if err := writer.WriteField("language", effectiveLang); err != nil {
			return nil, fmt.Errorf("write language field: %w", err)
		}
	}
	if err := writer.WriteField("response_format", "json"); err != nil {
		return nil, fmt.Errorf("write response_format field: %w", err)
	}
	if err := writer.Close(); err != nil {
		return nil, fmt.Errorf("close multipart writer: %w", err)
	}

	endpoint := strings.TrimRight(strings.TrimSpace(c.cfg.BaseURL), "/") + "/audio/transcriptions"
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, &body)
	if err != nil {
		return nil, fmt.Errorf("%w: build stt request: %v", ErrProviderFailure, err)
	}
	httpReq.Header.Set("Content-Type", writer.FormDataContentType())
	if strings.TrimSpace(c.cfg.APIKey) != "" {
		httpReq.Header.Set("Authorization", "Bearer "+strings.TrimSpace(c.cfg.APIKey))
	}

	httpResp, err := c.client.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("%w: stt request failed: %v", ErrProviderFailure, err)
	}
	defer httpResp.Body.Close()

	respBytes, err := io.ReadAll(io.LimitReader(httpResp.Body, 2<<20))
	if err != nil {
		return nil, fmt.Errorf("%w: read stt response: %v", ErrProviderFailure, err)
	}
	if httpResp.StatusCode < 200 || httpResp.StatusCode >= 300 {
		snippet := truncateRunes(strings.TrimSpace(string(respBytes)), 300)
		return nil, fmt.Errorf("%w: stt http %d: %s", ErrProviderFailure, httpResp.StatusCode, snippet)
	}

	var parsed whisperResponse
	if err := json.Unmarshal(respBytes, &parsed); err != nil {
		// Some Whisper-compatible servers return plain text even when json is requested.
		plain := strings.TrimSpace(string(respBytes))
		if plain == "" {
			return nil, fmt.Errorf("%w: decode stt response: %v", ErrProviderFailure, err)
		}
		return &TranscriptResult{Text: plain}, nil
	}
	if parsed.Error != nil && parsed.Error.Message != "" {
		return nil, fmt.Errorf("%w: %s", ErrProviderFailure, parsed.Error.Message)
	}
	text := strings.TrimSpace(parsed.Text)
	if text == "" {
		return nil, fmt.Errorf("%w: empty transcript returned", ErrProviderFailure)
	}
	return &TranscriptResult{Text: text}, nil
}
