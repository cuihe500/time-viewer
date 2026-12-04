package ai

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/cuihe500/time-viewer/server/internal/item"
	"github.com/google/uuid"
)

type rawCaptureOutput struct {
	Intent  string           `json:"intent"`
	Summary string           `json:"summary"`
	Items   []rawPreviewItem `json:"items"`
}

type rawPreviewItem struct {
	TempID             string   `json:"temp_id"`
	Type               string   `json:"type"`
	Title              string   `json:"title"`
	Summary            string   `json:"summary"`
	Name               string   `json:"name"`
	Description        string   `json:"description"`
	Priority           *int     `json:"priority"`
	SuggestedProjectID *string  `json:"suggested_project_id"`
	VisibilityHint     string   `json:"visibility_hint"`
	AssigneeHint       string   `json:"assignee_hint"`
	TimePrecision      string   `json:"time_precision"`
	FuzzyTimeLabel     string   `json:"fuzzy_time_label"`
	StartAt            *string  `json:"start_at"`
	DueAt              *string  `json:"due_at"`
	SuggestedDueAt     *string  `json:"suggested_due_at"`
	WaitingFor         string   `json:"waiting_for"`
	Location           string   `json:"location"`
	RemindAt           *string  `json:"remind_at"`
	Subtasks           []string `json:"subtasks"`
	Tags               []string `json:"tags"`
}

// BuildCaptureUserPrompt renders minimal privacy-safe user context and the raw input for the LLM.
func BuildCaptureUserPrompt(dctx DecompositionContext, rawInput string) string {
	loc := resolveLocation(dctx.Timezone)
	nowLocal := dctx.Now.In(loc)

	type promptProject struct {
		ID        string   `json:"id"`
		Name      string   `json:"name"`
		IsShared  bool     `json:"is_shared"`
		IsDefault bool     `json:"is_default"`
		Members   []string `json:"members,omitempty"`
	}
	projects := make([]promptProject, 0, len(dctx.Projects))
	for _, p := range dctx.Projects {
		pp := promptProject{
			ID:        p.ID.String(),
			Name:      p.Name,
			IsShared:  p.IsShared,
			IsDefault: p.IsDefault,
		}
		if p.IsShared {
			for _, m := range p.Members {
				label := m.DisplayName
				if m.Username != "" && m.Username != m.DisplayName {
					label = fmt.Sprintf("%s (@%s)", m.DisplayName, m.Username)
				}
				pp.Members = append(pp.Members, label)
			}
		}
		projects = append(projects, pp)
	}
	projJSON, _ := json.Marshal(projects)

	var sb strings.Builder
	sb.WriteString("【上下文】\n")
	sb.WriteString(fmt.Sprintf("- 当前时间：%s（%s，时区：%s）\n",
		nowLocal.Format(time.RFC3339),
		weekdayZH(nowLocal.Weekday()),
		loc.String(),
	))
	sb.WriteString(fmt.Sprintf("- 当前用户：%s\n", dctx.CurrentUserName))
	sb.WriteString(fmt.Sprintf("- 默认个人空间 ID：%s\n", dctx.DefaultProjectID.String()))
	sb.WriteString(fmt.Sprintf("- 当前用户可见项目列表：%s\n", string(projJSON)))
	if len(dctx.People) > 0 {
		peopleJSON, _ := json.Marshal(dctx.People)
		sb.WriteString(fmt.Sprintf("- 当前用户常用人物及别名（提及别名时请归一化为主名称）：%s\n", string(peopleJSON)))
	}
	sb.WriteString("\n【待拆解原始输入】\n")
	sb.WriteString(strings.TrimSpace(rawInput))
	return sb.String()
}

// ParseAndSanitizeCapturePreview parses raw LLM text (including dirty/fenced JSON),
// validates enums and timestamps, preserves fuzzy time, and enforces space isolation.
func ParseAndSanitizeCapturePreview(raw string, dctx DecompositionContext) (*CapturePreview, error) {
	jsonPayload, err := extractJSONObject(raw)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrParseFailed, err)
	}

	var parsed rawCaptureOutput
	if err := json.Unmarshal([]byte(jsonPayload), &parsed); err != nil {
		return nil, fmt.Errorf("%w: invalid json: %v", ErrParseFailed, err)
	}

	loc := resolveLocation(dctx.Timezone)
	projectMap := make(map[uuid.UUID]ContextProject, len(dctx.Projects))
	for _, p := range dctx.Projects {
		projectMap[p.ID] = p
	}

	sanitized := make([]PreviewItem, 0, len(parsed.Items))
	for idx, rawItem := range parsed.Items {
		if len(sanitized) >= MaxPreviewItems {
			break
		}
		rawTitle := strings.TrimSpace(rawItem.Title)
		if rawTitle == "" {
			rawTitle = strings.TrimSpace(rawItem.Summary)
		}
		if rawTitle == "" {
			rawTitle = strings.TrimSpace(rawItem.Name)
		}
		title := truncateRunes(rawTitle, 200)
		if title == "" {
			continue
		}

		tempID := strings.TrimSpace(rawItem.TempID)
		if tempID == "" {
			tempID = fmt.Sprintf("t%d", idx+1)
		}

		itemType := sanitizeItemType(rawItem.Type)
		priority := sanitizePriority(rawItem.Priority)

		// Space routing and strict isolation defense.
		targetProjID, visibilityHint, downgraded := resolveSafeProject(
			rawItem.SuggestedProjectID,
			rawItem.VisibilityHint,
			dctx.DefaultProjectID,
			projectMap,
		)

		// Resolve assignee strictly within target project members.
		assigneeHint := truncateRunes(strings.TrimSpace(rawItem.AssigneeHint), 80)
		var assigneeID *uuid.UUID
		if targetProj, ok := projectMap[targetProjID]; ok {
			assigneeID = resolveAssignee(assigneeHint, dctx.CurrentUserID, targetProj)
		}

		startAt := parseFlexibleTime(rawItem.StartAt, loc)
		dueAt := parseFlexibleTime(rawItem.DueAt, loc)
		fuzzyLabel := truncateRunes(strings.TrimSpace(rawItem.FuzzyTimeLabel), 80)
		timePrecision := sanitizeTimePrecision(rawItem.TimePrecision, fuzzyLabel, startAt, dueAt)

		aiMeta := map[string]any{}
		if suggested := parseFlexibleTime(rawItem.SuggestedDueAt, loc); suggested != nil {
			aiMeta["suggested_due_at"] = suggested.Format(time.RFC3339)
		}
		if locStr := truncateRunes(strings.TrimSpace(rawItem.Location), 200); locStr != "" {
			aiMeta["location"] = locStr
		}
		if remindAt := parseFlexibleTime(rawItem.RemindAt, loc); remindAt != nil {
			aiMeta["remind_at"] = remindAt.Format(time.RFC3339)
		}

		// Fuzzy time invariant: never fabricate hard deadlines; keep fuzzy label and store any suggested due in ai_meta.
		switch timePrecision {
		case item.PrecisionFuzzy:
			if dueAt != nil {
				if _, exists := aiMeta["suggested_due_at"]; !exists {
					aiMeta["suggested_due_at"] = dueAt.Format(time.RFC3339)
				}
			}
			startAt = nil
			dueAt = nil
			if fuzzyLabel == "" {
				fuzzyLabel = "待排期"
			}
		case item.PrecisionNone:
			startAt = nil
			dueAt = nil
			fuzzyLabel = ""
		default:
			fuzzyLabel = ""
			if startAt != nil && dueAt != nil && startAt.After(*dueAt) {
				startAt = nil
			}
		}

		status := defaultPreviewStatus(itemType, timePrecision, startAt, dueAt)
		subtasks := sanitizeSubtasks(rawItem.Subtasks)
		tags := sanitizeTags(rawItem.Tags)

		sanitized = append(sanitized, PreviewItem{
			TempID:            tempID,
			Type:              itemType,
			Status:            status,
			Title:             title,
			Description:       truncateRunes(strings.TrimSpace(rawItem.Description), 10000),
			Priority:          priority,
			ProjectID:         targetProjID,
			AssigneeID:        assigneeID,
			AssigneeHint:      assigneeHint,
			VisibilityHint:    visibilityHint,
			ProjectDowngraded: downgraded,
			TimePrecision:     timePrecision,
			FuzzyTimeLabel:    fuzzyLabel,
			StartAt:           startAt,
			DueAt:             dueAt,
			WaitingFor:        truncateRunes(strings.TrimSpace(rawItem.WaitingFor), 80),
			Subtasks:          subtasks,
			Tags:              tags,
			AIMeta:            aiMeta,
		})
	}

	if len(sanitized) == 0 {
		return nil, fmt.Errorf("%w: no valid items extracted", ErrParseFailed)
	}

	summary := truncateRunes(strings.TrimSpace(parsed.Summary), 300)
	if summary == "" {
		summary = fmt.Sprintf("已拆解出 %d 条事项，请确认后入库", len(sanitized))
	}

	return &CapturePreview{
		Intent:  IntentCreate,
		Summary: summary,
		Items:   sanitized,
	}, nil
}

func extractJSONObject(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", fmt.Errorf("empty model response")
	}
	// Strip <think>...</think> reasoning blocks if a reasoning/VLM model emitted them.
	if endThink := strings.Index(trimmed, "</think>"); endThink >= 0 {
		after := strings.TrimSpace(trimmed[endThink+len("</think>"):])
		if after != "" {
			trimmed = after
		}
	}
	if json.Valid([]byte(trimmed)) && strings.HasPrefix(trimmed, "{") {
		return trimmed, nil
	}

	// Strip markdown code fences if present.
	if startFence := strings.Index(trimmed, "```"); startFence >= 0 {
		rest := trimmed[startFence+3:]
		if nl := strings.Index(rest, "\n"); nl >= 0 {
			rest = rest[nl+1:]
		}
		if endFence := strings.Index(rest, "```"); endFence >= 0 {
			candidate := strings.TrimSpace(rest[:endFence])
			if json.Valid([]byte(candidate)) && strings.HasPrefix(candidate, "{") {
				return candidate, nil
			}
		}
	}

	// Fallback: outermost balanced braces.
	first := strings.IndexByte(trimmed, '{')
	last := strings.LastIndexByte(trimmed, '}')
	if first >= 0 && last > first {
		candidate := strings.TrimSpace(trimmed[first : last+1])
		if json.Valid([]byte(candidate)) {
			return candidate, nil
		}
	}
	return "", fmt.Errorf("no valid json object found in response")
}

func sanitizeItemType(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case item.TypeTask, item.TypeEvent, item.TypeFollowup, item.TypeMemo, item.TypeRecurring, item.TypeMilestone:
		return strings.ToLower(strings.TrimSpace(raw))
	default:
		return item.TypeTask
	}
}

func sanitizePriority(raw *int) int16 {
	if raw == nil {
		return item.DefaultPriority
	}
	if *raw < 0 {
		return 0
	}
	if *raw > 3 {
		return 3
	}
	return int16(*raw)
}

func sanitizeTimePrecision(raw, fuzzyLabel string, startAt, dueAt *time.Time) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case item.PrecisionExact, item.PrecisionDateOnly, item.PrecisionFuzzy, item.PrecisionNone:
		return strings.ToLower(strings.TrimSpace(raw))
	}
	if fuzzyLabel != "" {
		return item.PrecisionFuzzy
	}
	if startAt != nil || dueAt != nil {
		return item.PrecisionExact
	}
	return item.PrecisionNone
}

func resolveSafeProject(
	suggested *string,
	rawVisibility string,
	defaultPersonalID uuid.UUID,
	allowed map[uuid.UUID]ContextProject,
) (uuid.UUID, string, bool) {
	vis := strings.ToLower(strings.TrimSpace(rawVisibility))
	if suggested == nil || strings.TrimSpace(*suggested) == "" {
		return defaultPersonalID, VisibilityPrivate, false
	}
	parsedID, err := uuid.Parse(strings.TrimSpace(*suggested))
	if err != nil {
		return defaultPersonalID, VisibilityPrivate, true
	}
	proj, ok := allowed[parsedID]
	if !ok {
		return defaultPersonalID, VisibilityPrivate, true
	}
	if proj.IsShared {
		if vis == VisibilityPrivate {
			return defaultPersonalID, VisibilityPrivate, true
		}
		return proj.ID, VisibilitySharedProject, false
	}
	return proj.ID, VisibilityPrivate, false
}

func resolveAssignee(hint string, currentUserID uuid.UUID, proj ContextProject) *uuid.UUID {
	normalized := strings.ToLower(strings.TrimSpace(hint))
	if normalized == "" {
		return nil
	}
	if normalized == "self" || normalized == "me" || normalized == "我" || normalized == "自己" {
		for _, m := range proj.Members {
			if m.UserID == currentUserID {
				id := m.UserID
				return &id
			}
		}
		return nil
	}
	for _, m := range proj.Members {
		if strings.EqualFold(m.Username, normalized) || strings.EqualFold(m.DisplayName, normalized) {
			id := m.UserID
			return &id
		}
	}
	return nil
}

func defaultPreviewStatus(itemType, timePrecision string, startAt, dueAt *time.Time) string {
	if itemType == item.TypeFollowup {
		return item.StatusWaiting
	}
	if timePrecision == item.PrecisionFuzzy {
		return item.StatusUnscheduled
	}
	if timePrecision == item.PrecisionNone && startAt == nil && dueAt == nil {
		if itemType == item.TypeTask || itemType == item.TypeEvent || itemType == item.TypeMilestone {
			return item.StatusUnscheduled
		}
	}
	return item.StatusTodo
}

func parseFlexibleTime(raw *string, loc *time.Location) *time.Time {
	if raw == nil {
		return nil
	}
	s := strings.TrimSpace(*raw)
	if s == "" {
		return nil
	}
	layoutsRFC := []string{
		time.RFC3339,
		time.RFC3339Nano,
	}
	for _, layout := range layoutsRFC {
		if t, err := time.Parse(layout, s); err == nil {
			return &t
		}
	}
	layoutsLocal := []string{
		"2006-01-02T15:04:05",
		"2006-01-02 15:04:05",
		"2006-01-02T15:04",
		"2006-01-02 15:04",
		"2006-01-02",
	}
	for _, layout := range layoutsLocal {
		if t, err := time.ParseInLocation(layout, s, loc); err == nil {
			if layout == "2006-01-02" {
				t = time.Date(t.Year(), t.Month(), t.Day(), 18, 0, 0, 0, loc)
			}
			return &t
		}
	}
	return nil
}

func sanitizeSubtasks(raw []string) []string {
	out := make([]string, 0, len(raw))
	for _, s := range raw {
		if len(out) >= MaxSubtasksPerItem {
			break
		}
		trimmed := truncateRunes(strings.TrimSpace(s), 200)
		if trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}

func sanitizeTags(raw []string) []string {
	seen := make(map[string]struct{}, len(raw))
	out := make([]string, 0, len(raw))
	for _, t := range raw {
		if len(out) >= MaxTagsPerItem {
			break
		}
		trimmed := truncateRunes(strings.TrimSpace(t), 32)
		if trimmed == "" {
			continue
		}
		key := strings.ToLower(trimmed)
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, trimmed)
	}
	return out
}

func resolveLocation(tz string) *time.Location {
	if s := strings.TrimSpace(tz); s != "" {
		if loc, err := time.LoadLocation(s); err == nil {
			return loc
		}
	}
	if loc, err := time.LoadLocation("Asia/Shanghai"); err == nil {
		return loc
	}
	return time.FixedZone("Asia/Shanghai", 8*3600)
}

func weekdayZH(w time.Weekday) string {
	names := [...]string{"星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"}
	return names[w]
}

func truncateRunes(s string, max int) string {
	if utf8.RuneCountInString(s) <= max {
		return s
	}
	runes := []rune(s)
	return string(runes[:max])
}
