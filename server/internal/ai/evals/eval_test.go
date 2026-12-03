package evals

import (
	"context"
	_ "embed"
	"encoding/json"
	"os"
	"testing"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/ai"
	"github.com/cuihe500/time-viewer/server/internal/ai/prompts"
	"github.com/cuihe500/time-viewer/server/internal/item"
	"github.com/google/uuid"
)

//go:embed golden_dataset.json
var goldenDatasetRaw []byte

type goldenExpectations struct {
	MinItems              int      `json:"min_items"`
	MaxItems              int      `json:"max_items"`
	RequireTypes          []string `json:"require_types"`
	RequirePrivateOnly    bool     `json:"require_private_only"`
	RequireSharedItem     bool     `json:"require_shared_item"`
	RequireFuzzyPreserved bool     `json:"require_fuzzy_preserved"`
	MinSubtasks           int      `json:"min_subtasks"`
}

type goldenSample struct {
	ID              string             `json:"id"`
	Name            string             `json:"name"`
	Input           string             `json:"input"`
	Expectations    goldenExpectations `json:"expectations"`
	ReferenceOutput json.RawMessage    `json:"reference_output"`
}

func evalDecompositionContext() (ai.DecompositionContext, uuid.UUID, uuid.UUID) {
	personalID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	sharedID := uuid.MustParse("22222222-2222-2222-2222-222222222222")
	meID := uuid.MustParse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")
	partnerID := uuid.MustParse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb")

	loc, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		loc = time.FixedZone("Asia/Shanghai", 8*3600)
	}

	return ai.DecompositionContext{
		Now:              time.Date(2026, 12, 3, 15, 0, 0, 0, loc),
		Timezone:         "Asia/Shanghai",
		CurrentUserID:    meID,
		CurrentUserName:  "阿和",
		DefaultProjectID: personalID,
		Projects: []ai.ContextProject{
			{
				ID:        personalID,
				Name:      "个人日常",
				IsShared:  false,
				IsDefault: true,
				Members: []ai.ContextMember{
					{UserID: meID, Username: "ahe", DisplayName: "阿和"},
				},
			},
			{
				ID:        sharedID,
				Name:      "杭州旅行",
				IsShared:  true,
				IsDefault: false,
				Members: []ai.ContextMember{
					{UserID: meID, Username: "ahe", DisplayName: "阿和"},
					{UserID: partnerID, Username: "xiaomei", DisplayName: "小美"},
				},
			},
		},
	}, personalID, sharedID
}

func loadGoldenSamples(t *testing.T) []goldenSample {
	t.Helper()
	var samples []goldenSample
	if err := json.Unmarshal(goldenDatasetRaw, &samples); err != nil {
		t.Fatalf("unmarshal golden_dataset.json: %v", err)
	}
	if len(samples) < 10 {
		t.Fatalf("expected at least 10 golden samples, got %d", len(samples))
	}
	return samples
}

func assertPreviewMeetsExpectations(t *testing.T, sample goldenSample, preview *ai.CapturePreview, personalID, sharedID uuid.UUID) {
	t.Helper()
	exp := sample.Expectations
	if len(preview.Items) < exp.MinItems || (exp.MaxItems > 0 && len(preview.Items) > exp.MaxItems) {
		t.Errorf("[%s] item count = %d, want [%d, %d]", sample.ID, len(preview.Items), exp.MinItems, exp.MaxItems)
	}

	seenTypes := map[string]bool{}
	hasShared := false
	hasFuzzy := false
	maxSubtasks := 0

	for _, it := range preview.Items {
		seenTypes[it.Type] = true
		if it.ProjectID == sharedID {
			hasShared = true
			if exp.RequirePrivateOnly {
				t.Errorf("[%s] privacy leak: item %q routed to shared project %s", sample.ID, it.Title, sharedID)
			}
		} else if it.ProjectID != personalID {
			t.Errorf("[%s] unexpected project_id %s", sample.ID, it.ProjectID)
		}
		if it.TimePrecision == item.PrecisionFuzzy {
			hasFuzzy = true
			if it.DueAt != nil || it.StartAt != nil {
				t.Errorf("[%s] fuzzy item %q must not have fabricated start_at/due_at", sample.ID, it.Title)
			}
			if it.FuzzyTimeLabel == "" {
				t.Errorf("[%s] fuzzy item %q missing fuzzy_time_label", sample.ID, it.Title)
			}
		}
		if len(it.Subtasks) > maxSubtasks {
			maxSubtasks = len(it.Subtasks)
		}
	}

	for _, reqType := range exp.RequireTypes {
		if !seenTypes[reqType] {
			t.Errorf("[%s] missing required item type %q (got %v)", sample.ID, reqType, seenTypes)
		}
	}
	if exp.RequireSharedItem && !hasShared {
		t.Errorf("[%s] expected at least one item routed to shared project", sample.ID)
	}
	if exp.RequireFuzzyPreserved && !hasFuzzy {
		t.Errorf("[%s] expected fuzzy time precision to be preserved", sample.ID)
	}
	if exp.MinSubtasks > 0 && maxSubtasks < exp.MinSubtasks {
		t.Errorf("[%s] max subtasks = %d, want >= %d", sample.ID, maxSubtasks, exp.MinSubtasks)
	}
}

func TestGoldenDatasetOfflineRegression(t *testing.T) {
	if prompts.CaptureSystemPrompt() == "" {
		t.Fatal("embedded capture system prompt is empty")
	}
	if len(prompts.CaptureJSONSchemaObject()) == 0 {
		t.Fatal("embedded capture json schema failed to decode")
	}

	samples := loadGoldenSamples(t)
	dctx, personalID, sharedID := evalDecompositionContext()

	for _, sample := range samples {
		t.Run(sample.ID, func(t *testing.T) {
			userPrompt := ai.BuildCaptureUserPrompt(dctx, sample.Input)
			if userPrompt == "" {
				t.Fatalf("empty user prompt for %s", sample.ID)
			}
			preview, err := ai.ParseAndSanitizeCapturePreview(string(sample.ReferenceOutput), dctx)
			if err != nil {
				t.Fatalf("ParseAndSanitizeCapturePreview failed: %v", err)
			}
			assertPreviewMeetsExpectations(t, sample, preview, personalID, sharedID)
		})
	}
}

// TestGoldenDatasetLiveLLM runs live LLM evaluation against all golden samples when RUN_AI_EVALS=1.
func TestGoldenDatasetLiveLLM(t *testing.T) {
	if os.Getenv("RUN_AI_EVALS") != "1" {
		t.Skip("set RUN_AI_EVALS=1 with AI_EVAL_BASE_URL/AI_EVAL_MODEL/AI_EVAL_API_KEY to run live LLM evals")
	}
	baseURL := os.Getenv("AI_EVAL_BASE_URL")
	model := os.Getenv("AI_EVAL_MODEL")
	apiKey := os.Getenv("AI_EVAL_API_KEY")
	if baseURL == "" || model == "" {
		t.Fatal("AI_EVAL_BASE_URL and AI_EVAL_MODEL are required when RUN_AI_EVALS=1")
	}

	llm := ai.NewOpenAICompatibleLLM(ai.ResolvedProviderConfig{
		Capability:   ai.CapabilityLLM,
		ProviderType: ai.ProviderTypeOpenAICompatible,
		BaseURL:      baseURL,
		Model:        model,
		APIKey:       apiKey,
	}, nil)

	samples := loadGoldenSamples(t)
	dctx, personalID, sharedID := evalDecompositionContext()

	jsonOK := 0
	for _, sample := range samples {
		t.Run(sample.ID, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
			defer cancel()

			resp, err := llm.ChatStructured(ctx, ai.ChatRequest{
				SystemPrompt: prompts.CaptureSystemPrompt(),
				UserPrompt:   ai.BuildCaptureUserPrompt(dctx, sample.Input),
				Temperature:  0.1,
			})
			if err != nil {
				t.Fatalf("live llm failed: %v", err)
			}
			preview, err := ai.ParseAndSanitizeCapturePreview(resp.Content, dctx)
			if err != nil {
				t.Fatalf("parse failed: %v\nraw: %s", err, resp.Content)
			}
			jsonOK++
			assertPreviewMeetsExpectations(t, sample, preview, personalID, sharedID)
		})
	}
	t.Logf("Live AI Eval summary: %d/%d JSON-valid samples (model=%s)", jsonOK, len(samples), model)
}
