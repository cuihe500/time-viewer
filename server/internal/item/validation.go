package item

import (
	"cmp"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"time"
)

func isValidType(v string) bool {
	switch v {
	case TypeTask, TypeEvent, TypeFollowup, TypeMemo, TypeRecurring, TypeMilestone:
		return true
	default:
		return false
	}
}

func isValidStatus(v string) bool {
	switch v {
	case StatusUnscheduled, StatusTodo, StatusInProgress, StatusWaiting, StatusDone, StatusCancelled:
		return true
	default:
		return false
	}
}

func isValidTimePrecision(v string) bool {
	switch v {
	case PrecisionExact, PrecisionDateOnly, PrecisionFuzzy, PrecisionNone:
		return true
	default:
		return false
	}
}

func isValidScope(v string) bool {
	switch v {
	case ScopeAll, ScopePersonal, ScopeShared:
		return true
	default:
		return false
	}
}

func validateTitle(raw string) (string, error) {
	title := strings.TrimSpace(raw)
	if title == "" || len([]rune(title)) > 200 {
		return "", fmt.Errorf("%w: 事项标题长度须为 1-200 个字符", ErrInvalidInput)
	}
	return title, nil
}

func validateDescription(raw string) (string, error) {
	if len([]rune(raw)) > 10000 {
		return "", fmt.Errorf("%w: 事项描述不能超过 10000 个字符", ErrInvalidInput)
	}
	return raw, nil
}

func validateShortText(raw, label string, maxLen int) (string, error) {
	v := strings.TrimSpace(raw)
	if len([]rune(v)) > maxLen {
		return "", fmt.Errorf("%w: %s不能超过 %d 个字符", ErrInvalidInput, label, maxLen)
	}
	return v, nil
}

func validatePriority(v int16) error {
	if v < 0 || v > 3 {
		return fmt.Errorf("%w: 优先级须在 0(P0) 到 3(P3) 之间", ErrInvalidInput)
	}
	return nil
}

func validateProgress(v int16) error {
	if v < 0 || v > 100 {
		return fmt.Errorf("%w: 进度须在 0 到 100 之间", ErrInvalidInput)
	}
	return nil
}

func validateDateRange(startAt, dueAt *time.Time) error {
	if startAt != nil && dueAt != nil && startAt.After(*dueAt) {
		return fmt.Errorf("%w: 开始时间不能晚于截止时间", ErrInvalidInput)
	}
	return nil
}

func normalizeTags(raw []string) ([]string, error) {
	if len(raw) == 0 {
		return []string{}, nil
	}
	seen := make(map[string]struct{}, len(raw))
	out := make([]string, 0, len(raw))
	for _, entry := range raw {
		tag := strings.TrimSpace(entry)
		if tag == "" {
			continue
		}
		if len([]rune(tag)) > 32 {
			return nil, fmt.Errorf("%w: 单个标签长度不能超过 32 个字符", ErrInvalidInput)
		}
		if _, exists := seen[tag]; exists {
			continue
		}
		seen[tag] = struct{}{}
		out = append(out, tag)
		if len(out) > 20 {
			return nil, fmt.Errorf("%w: 单条事项最多支持 20 个标签", ErrInvalidInput)
		}
	}
	return out, nil
}

func normalizeAIMeta(raw map[string]any) (map[string]any, []byte, error) {
	if raw == nil {
		return map[string]any{}, []byte("{}"), nil
	}
	encoded, err := json.Marshal(raw)
	if err != nil {
		return nil, nil, fmt.Errorf("%w: ai_meta 须为合法 JSON 对象", ErrInvalidInput)
	}
	if len(encoded) > 32*1024 {
		return nil, nil, fmt.Errorf("%w: ai_meta 体积超出限制", ErrInvalidInput)
	}
	return raw, encoded, nil
}

func resolveTimePrecision(raw, fuzzyLabel string, startAt, dueAt *time.Time) (string, error) {
	if raw != "" {
		if !isValidTimePrecision(raw) {
			return "", fmt.Errorf("%w: 无效的 time_precision 值", ErrInvalidInput)
		}
		return raw, nil
	}
	if strings.TrimSpace(fuzzyLabel) != "" {
		return PrecisionFuzzy, nil
	}
	if startAt != nil || dueAt != nil {
		return PrecisionExact, nil
	}
	return PrecisionNone, nil
}

func resolveInitialStatus(raw, itemType, timePrecision string, startAt, dueAt *time.Time) (string, error) {
	if raw != "" {
		if !isValidStatus(raw) {
			return "", fmt.Errorf("%w: 无效的事项状态", ErrInvalidInput)
		}
		return raw, nil
	}
	if itemType == TypeFollowup {
		return StatusWaiting, nil
	}
	if (timePrecision == PrecisionFuzzy || timePrecision == PrecisionNone) &&
		startAt == nil && dueAt == nil &&
		(itemType == TypeTask || itemType == TypeEvent || itemType == TypeMilestone) {
		return StatusUnscheduled, nil
	}
	return StatusTodo, nil
}

func applyCompletionTransition(
	prevStatus string,
	nextStatus string,
	prevCompletedAt *time.Time,
	prevProgress int16,
	explicitProgress *int16,
	now time.Time,
) (*time.Time, int16) {
	progress := prevProgress
	if explicitProgress != nil {
		progress = *explicitProgress
	}

	if nextStatus == StatusDone {
		completedAt := prevCompletedAt
		if prevStatus != StatusDone || completedAt == nil {
			t := now.UTC()
			completedAt = &t
		}
		if explicitProgress == nil {
			progress = 100
		}
		return completedAt, progress
	}

	if prevStatus == StatusDone {
		if explicitProgress == nil && prevProgress == 100 {
			progress = 0
		}
		return nil, progress
	}

	return prevCompletedAt, progress
}

func validateCommentContent(raw string) (string, error) {
	content := strings.TrimSpace(raw)
	if content == "" || len([]rune(content)) > 2000 {
		return "", fmt.Errorf("%w: 备注内容长度须为 1-2000 个字符", ErrInvalidInput)
	}
	return content, nil
}

func sortItems(items []Item, sortBy, sortOrder string) {
	asc := sortOrder == "asc"

	compareNullableTime := func(a, b *time.Time) int {
		switch {
		case a == nil && b == nil:
			return 0
		case a == nil:
			return 1 // nulls always last
		case b == nil:
			return -1
		default:
			if asc {
				return a.Compare(*b)
			}
			return b.Compare(*a)
		}
	}

	slices.SortStableFunc(items, func(a, b Item) int {
		var diff int
		switch sortBy {
		case "due_at":
			diff = compareNullableTime(a.DueAt, b.DueAt)
		case "start_at":
			diff = compareNullableTime(a.StartAt, b.StartAt)
		case "priority":
			if asc {
				diff = cmp.Compare(a.Priority, b.Priority)
			} else {
				diff = cmp.Compare(b.Priority, a.Priority)
			}
		case "created_at":
			if asc {
				diff = a.CreatedAt.Compare(b.CreatedAt)
			} else {
				diff = b.CreatedAt.Compare(a.CreatedAt)
			}
		default: // updated_at
			if asc {
				diff = a.UpdatedAt.Compare(b.UpdatedAt)
			} else {
				diff = b.UpdatedAt.Compare(a.UpdatedAt)
			}
		}

		if diff != 0 {
			return diff
		}
		if pDiff := cmp.Compare(a.Priority, b.Priority); pDiff != 0 {
			return pDiff
		}
		return b.UpdatedAt.Compare(a.UpdatedAt)
	})
}
