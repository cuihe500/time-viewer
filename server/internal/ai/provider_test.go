package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestOpenAICompatibleLLMChatStructuredAndFallback(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" {
			t.Errorf("unexpected path: %s", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
			return
		}
		if got := r.Header.Get("Authorization"); got != "Bearer test-key" {
			t.Errorf("Authorization = %q, want Bearer test-key", got)
		}

		bodyBytes, _ := io.ReadAll(r.Body)
		var payload map[string]any
		if err := json.Unmarshal(bodyBytes, &payload); err != nil {
			t.Errorf("invalid json payload: %v", err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}

		// Simulate an OpenAI-compatible proxy that rejects response_format on first attempt.
		if calls.Add(1) == 1 && payload["response_format"] != nil {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"error":{"message":"response_format json_object is not supported"}}`))
			return
		}

		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"model": "mock-gpt",
			"choices": [
				{"message": {"role": "assistant", "content": "{\"intent\":\"create\",\"summary\":\"ok\",\"items\":[{\"temp_id\":\"t1\",\"type\":\"task\",\"title\":\"买牛奶\",\"time_precision\":\"none\"}]}"}}
			]
		}`))
	}))
	defer srv.Close()

	client := NewOpenAICompatibleLLM(ResolvedProviderConfig{
		Capability:   CapabilityLLM,
		ProviderType: ProviderTypeOpenAICompatible,
		BaseURL:      srv.URL + "/v1",
		Model:        "mock-gpt",
		APIKey:       "test-key",
	}, srv.Client())

	resp, err := client.ChatStructured(context.Background(), ChatRequest{
		SystemPrompt: "system",
		UserPrompt:   "买牛奶",
	})
	if err != nil {
		t.Fatalf("ChatStructured failed: %v", err)
	}
	if calls.Load() != 2 {
		t.Fatalf("expected fallback retry without response_format (2 calls), got %d", calls.Load())
	}
	if !strings.Contains(resp.Content, "买牛奶") {
		t.Fatalf("unexpected content: %q", resp.Content)
	}
}

func TestOpenAIWhisperSTTTranscribe(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/audio/transcriptions" {
			t.Errorf("unexpected path: %s", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
			return
		}
		if err := r.ParseMultipartForm(4 << 20); err != nil {
			t.Errorf("ParseMultipartForm failed: %v", err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if got := r.FormValue("model"); got != "whisper-1" {
			t.Errorf("model = %q, want whisper-1", got)
		}
		if got := r.FormValue("language"); got != "zh" {
			t.Errorf("language = %q, want zh", got)
		}
		file, header, err := r.FormFile("file")
		if err != nil {
			t.Errorf("missing file part: %v", err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		defer file.Close()
		if header.Filename != "voice.webm" {
			t.Errorf("filename = %q, want voice.webm", header.Filename)
		}

		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"text":"明天下午三点和老王开会"}`))
	}))
	defer srv.Close()

	stt := NewOpenAIWhisperSTT(ResolvedProviderConfig{
		Capability:   CapabilitySTT,
		ProviderType: ProviderTypeOpenAIWhisper,
		BaseURL:      srv.URL + "/v1",
		Model:        "whisper-1",
		APIKey:       "stt-key",
		Language:     "zh",
	}, srv.Client())

	res, err := stt.Transcribe(context.Background(), bytes.NewReader([]byte("fake-audio-bytes")), "voice.webm", "zh")
	if err != nil {
		t.Fatalf("Transcribe failed: %v", err)
	}
	if res.Text != "明天下午三点和老王开会" {
		t.Fatalf("Transcript = %q, want 明天下午三点和老王开会", res.Text)
	}
}
