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
