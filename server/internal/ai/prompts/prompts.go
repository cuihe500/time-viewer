package prompts

import (
	_ "embed"
	"encoding/json"
	"strings"
)

//go:embed capture_system.md
var captureSystemRaw string

//go:embed capture_schema.json
var captureSchemaRaw []byte

//go:embed nl_update_system.md
var nlUpdateSystemRaw string

//go:embed nl_query_parse.md
var nlQueryParseRaw string

//go:embed nl_query_answer.md
var nlQueryAnswerRaw string

// NLUpdateSystemPrompt returns the system prompt for structured natural-language update patches.
func NLUpdateSystemPrompt() string {
	return strings.TrimSpace(nlUpdateSystemRaw)
}

// NLQueryParsePrompt returns the system prompt for parsing natural-language questions into safe read-only filters.
func NLQueryParsePrompt() string {
	return strings.TrimSpace(nlQueryParseRaw)
}

// NLQueryAnswerPrompt returns the system prompt for formatting warm concise Chinese answers over matched items.
func NLQueryAnswerPrompt() string {
	return strings.TrimSpace(nlQueryAnswerRaw)
}

// CaptureSystemPrompt returns the embedded system prompt for structured capture decomposition.
func CaptureSystemPrompt() string {
	return strings.TrimSpace(captureSystemRaw)
}

// CaptureJSONSchemaRaw returns the raw embedded JSON Schema bytes.
func CaptureJSONSchemaRaw() []byte {
	out := make([]byte, len(captureSchemaRaw))
	copy(out, captureSchemaRaw)
	return out
}

// CaptureJSONSchemaObject decodes the embedded JSON Schema into a generic map for OpenAI-compatible structured outputs.
func CaptureJSONSchemaObject() map[string]any {
	var schema map[string]any
	if err := json.Unmarshal(captureSchemaRaw, &schema); err != nil {
		return map[string]any{}
	}
	return schema
}
