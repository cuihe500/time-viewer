package ai

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/cuihe500/time-viewer/server/internal/ai/prompts"
	"github.com/cuihe500/time-viewer/server/internal/auth"
	"github.com/cuihe500/time-viewer/server/internal/db/sqlcgen"
	"github.com/cuihe500/time-viewer/server/internal/item"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// ValidateImageMeta checks that an uploaded screenshot/photo is PNG, JPEG, or WebP.
func ValidateImageMeta(filename, contentType string) (string, string, error) {
	ext := strings.ToLower(filepath.Ext(strings.TrimSpace(filename)))
	allowedExt := map[string]string{
		".png":  "image/png",
		".jpg":  "image/jpeg",
		".jpeg": "image/jpeg",
		".webp": "image/webp",
	}
	if defaultMime, ok := allowedExt[ext]; ok {
		return ext, defaultMime, nil
	}
	baseMime := strings.ToLower(strings.TrimSpace(strings.Split(contentType, ";")[0]))
	mimeToExt := map[string]string{
		"image/png":  ".png",
		"image/jpeg": ".jpg",
		"image/webp": ".webp",
	}
	if mappedExt, ok := mimeToExt[baseMime]; ok {
		return mappedExt, baseMime, nil
	}
	return "", "", fmt.Errorf("%w: 仅支持 PNG、JPEG、WebP 格式图片", ErrInvalidInput)
}

func (s *Service) saveImageFile(userID, captureID uuid.UUID, ext string, r io.Reader) (string, string, []byte, string, error) {
	limited := io.LimitReader(r, MaxImageUploadBytes+1)
	data, err := io.ReadAll(limited)
	if err != nil {
		return "", "", nil, "", fmt.Errorf("read uploaded image: %w", err)
	}
	if len(data) == 0 {
		return "", "", nil, "", fmt.Errorf("%w: 图片文件内容为空", ErrInvalidInput)
	}
	if len(data) > MaxImageUploadBytes {
		return "", "", nil, "", fmt.Errorf("%w: 图片文件不能超过 15MB", ErrInvalidInput)
	}

	detected := strings.ToLower(http.DetectContentType(data))
	switch detected {
	case "image/png":
		ext = ".png"
	case "image/jpeg":
		ext = ".jpg"
	case "image/webp":
		ext = ".webp"
	default:
		return "", "", nil, "", fmt.Errorf("%w: 图片内容校验失败（仅支持 PNG/JPEG/WebP）", ErrInvalidInput)
	}

	userDir := filepath.Join(s.storageDir, "captures", userID.String())
	if err := os.MkdirAll(userDir, 0o755); err != nil {
		return "", "", nil, "", fmt.Errorf("create capture image dir: %w", err)
	}
	relPath := filepath.Join(userID.String(), captureID.String()+ext)
	absPath := filepath.Join(s.storageDir, "captures", relPath)
	if err := os.WriteFile(absPath, data, 0o600); err != nil {
		return "", "", nil, "", fmt.Errorf("write image file: %w", err)
	}
	return filepath.ToSlash(relPath), absPath, data, detected, nil
}

// CreateImageCapture saves an uploaded screenshot/photo, calls VLM (or LLM fallback),
// and persists a preview Capture ready for user confirmation.
func (s *Service) CreateImageCapture(
	ctx context.Context,
	user auth.User,
	imgReader io.Reader,
	filename string,
	contentType string,
	hint string,
	timezone string,
) (Capture, error) {
	if s.pool == nil {
		return Capture{}, fmt.Errorf("database not configured")
	}
	if imgReader == nil {
		return Capture{}, fmt.Errorf("%w: 请上传图片文件", ErrInvalidInput)
	}
	hint = strings.TrimSpace(hint)
	if utf8.RuneCountInString(hint) > 500 {
		return Capture{}, fmt.Errorf("%w: 补充说明不能超过 500 字符", ErrInvalidInput)
	}
	ext, _, err := ValidateImageMeta(filename, contentType)
	if err != nil {
		return Capture{}, err
	}

	vlmCfg, err := s.resolveProviderConfig(ctx, user.ID, CapabilityVLM, false)
	if err != nil {
		if errors.Is(err, ErrNotConfigured) {
			vlmCfg, err = s.resolveProviderConfig(ctx, user.ID, CapabilityLLM, false)
		}
		if err != nil {
			if errors.Is(err, ErrNotConfigured) {
				return Capture{}, fmt.Errorf("%w: 请先在设置中配置识图模型（VLM）或支持多模态的 LLM 服务", ErrNotConfigured)
			}
			return Capture{}, err
		}
	}

	vlm, err := s.factory.NewLLM(vlmCfg)
	if err != nil {
		return Capture{}, err
	}

	captureID := uuid.New()
	relPath, _, imgBytes, detectedMime, err := s.saveImageFile(user.ID, captureID, ext, imgReader)
	if err != nil {
		return Capture{}, err
	}

	dctx, err := s.buildDecompositionContext(ctx, user, timezone)
	if err != nil {
		return Capture{}, err
	}

	dataURL := fmt.Sprintf("data:%s;base64,%s", detectedMime, base64.StdEncoding.EncodeToString(imgBytes))
	return s.runDecompositionAndPersist(
		ctx,
		user.ID,
		captureID,
		InputTypeImage,
		hint,
		"",
		"",
		"",
		relPath,
		detectedMime,
		dataURL,
		dctx,
		vlm,
		vlmCfg.Model,
	)
}

// GetCaptureImage resolves the validated local path and MIME type for a capture's image attachment.
// Strictly restricted to the capture creator.
func (s *Service) GetCaptureImage(ctx context.Context, userID, captureID uuid.UUID) (string, string, error) {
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
		return "", "", fmt.Errorf("get capture image metadata: %w", err)
	}
	if strings.TrimSpace(row.ImagePath) == "" {
		return "", "", ErrNotFound
	}

	rootDir, err := filepath.Abs(filepath.Join(s.storageDir, "captures"))
	if err != nil {
		return "", "", fmt.Errorf("resolve capture storage root: %w", err)
	}
	targetPath, err := filepath.Abs(filepath.Join(rootDir, filepath.Clean(row.ImagePath)))
	if err != nil {
		return "", "", ErrNotFound
	}
	if !strings.HasPrefix(targetPath, rootDir+string(filepath.Separator)) {
		return "", "", ErrNotFound
	}
	if _, statErr := os.Stat(targetPath); statErr != nil {
		return "", "", ErrNotFound
	}
	mimeType := strings.TrimSpace(row.ImageMime)
	if mimeType == "" {
		mimeType = "image/png"
	}
	return targetPath, mimeType, nil
}

// CreateUpdateCapture interprets a natural-language modification instruction into a Diff preview capture.
func (s *Service) CreateUpdateCapture(ctx context.Context, user auth.User, input CreateTextCaptureInput) (Capture, error) {
	if s.pool == nil {
		return Capture{}, fmt.Errorf("database not configured")
	}
	text := strings.TrimSpace(input.Text)
	if text == "" {
		return Capture{}, fmt.Errorf("%w: 修改指令不能为空", ErrInvalidInput)
	}
	if utf8.RuneCountInString(text) > 2000 {
		return Capture{}, fmt.Errorf("%w: 修改指令不能超过 2000 字符", ErrInvalidInput)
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

	allItems, err := s.items.List(ctx, user.ID, item.ListFilter{
		Scope:     item.ScopeAll,
		SortBy:    "updated_at",
		SortOrder: "desc",
	})
	if err != nil {
		return Capture{}, fmt.Errorf("list candidate items for nl update: %w", err)
	}

	candidates := selectUpdateCandidates(allItems, 80)
	byID := make(map[uuid.UUID]item.Item, len(candidates))
	for _, it := range candidates {
		byID[it.ID] = it
	}

	captureID := uuid.New()
	chatResp, llmErr := llm.ChatStructured(ctx, ChatRequest{
		SystemPrompt: prompts.NLUpdateSystemPrompt(),
		UserPrompt:   BuildNLUpdateUserPrompt(dctx, text, candidates),
		Temperature:  0.1,
	})
	if llmErr != nil {
		_, _ = s.queries.CreateCapture(ctx, sqlcgen.CreateCaptureParams{
			ID:            captureID,
			UserID:        user.ID,
			InputType:     InputTypeText,
			Intent:        IntentUpdate,
			RawText:       text,
			AiPreviewJson: []byte(`{}`),
			Status:        CaptureStatusFailed,
			ErrorMessage:  truncateRunes(llmErr.Error(), 500),
			ModelUsed:     llmCfg.Model,
		})
		return Capture{}, fmt.Errorf("%w: %v", ErrProviderFailure, llmErr)
	}

	modelUsed := chatResp.Model
	if strings.TrimSpace(modelUsed) == "" {
		modelUsed = llmCfg.Model
	}

	loc := resolveLocation(dctx.Timezone)
	updatePreview, parseErr := SanitizeUpdatePatches(chatResp.Content, byID, loc)
	if parseErr != nil {
		_, _ = s.queries.CreateCapture(ctx, sqlcgen.CreateCaptureParams{
			ID:            captureID,
			UserID:        user.ID,
			InputType:     InputTypeText,
			Intent:        IntentUpdate,
			RawText:       text,
			AiPreviewJson: []byte(`{}`),
			Status:        CaptureStatusFailed,
			ErrorMessage:  truncateRunes(parseErr.Error(), 500),
			ModelUsed:     modelUsed,
		})
		return Capture{}, parseErr
	}

	previewJSON, err := json.Marshal(updatePreview)
	if err != nil {
		return Capture{}, fmt.Errorf("marshal update preview: %w", err)
	}

	row, err := s.queries.CreateCapture(ctx, sqlcgen.CreateCaptureParams{
		ID:            captureID,
		UserID:        user.ID,
		InputType:     InputTypeText,
		Intent:        IntentUpdate,
		RawText:       text,
		AiPreviewJson: previewJSON,
		Status:        CaptureStatusPreview,
		ErrorMessage:  "",
		ModelUsed:     modelUsed,
	})
	if err != nil {
		return Capture{}, fmt.Errorf("persist update capture: %w", err)
	}
	return mapCaptureRow(row), nil
}

// ConfirmUpdateCapture atomically applies confirmed NL update patches inside one PostgreSQL transaction.
func (s *Service) ConfirmUpdateCapture(ctx context.Context, userID, captureID uuid.UUID, input ConfirmUpdateCaptureInput) (Capture, []item.Item, error) {
	if s.pool == nil {
		return Capture{}, nil, fmt.Errorf("database not configured")
	}
	if len(input.Patches) == 0 || len(input.Patches) > MaxPreviewItems {
		return Capture{}, nil, fmt.Errorf("%w: 每次确认需包含 1~%d 条修改补丁", ErrInvalidInput, MaxPreviewItems)
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Capture{}, nil, fmt.Errorf("begin confirm update capture tx: %w", err)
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
		return Capture{}, nil, fmt.Errorf("lock update capture: %w", err)
	}

	if row.Intent != IntentUpdate {
		return Capture{}, nil, fmt.Errorf("%w: 该记录不是修改补丁预览", ErrInvalidInput)
	}
	switch row.Status {
	case CaptureStatusConfirmed:
		return Capture{}, nil, ErrConflict
	case CaptureStatusPreview:
		// proceed
	default:
		return Capture{}, nil, fmt.Errorf("%w: 当前状态（%s）不可确认修改", ErrInvalidInput, row.Status)
	}

	updatedItems := make([]item.Item, 0, len(input.Patches))
	for _, patch := range input.Patches {
		updated, uErr := s.items.UpdateWithTx(ctx, tx, userID, patch.ItemID, patch.Changes)
		if uErr != nil {
			if errors.Is(uErr, item.ErrNotFound) {
				return Capture{}, nil, ErrNotFound
			}
			if errors.Is(uErr, item.ErrInvalidInput) {
				return Capture{}, nil, fmt.Errorf("%w: %v", ErrInvalidInput, uErr)
			}
			return Capture{}, nil, fmt.Errorf("apply update patch: %w", uErr)
		}
		updatedItems = append(updatedItems, updated)
	}

	confirmedRow, err := qtx.MarkCaptureConfirmed(ctx, sqlcgen.MarkCaptureConfirmedParams{
		ID:     captureID,
		UserID: userID,
	})
	if err != nil {
		return Capture{}, nil, fmt.Errorf("mark update capture confirmed: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return Capture{}, nil, fmt.Errorf("commit confirm update capture: %w", err)
	}
	return mapCaptureRow(confirmedRow), updatedItems, nil
}

// QueryWithAI converts a natural-language question into safe structured read-only filters,
// queries strictly within the user's visible items, and produces a concise warm answer.
func (s *Service) QueryWithAI(ctx context.Context, user auth.User, input NLQueryInput) (NLQueryResponse, error) {
	if s.pool == nil {
		return NLQueryResponse{}, fmt.Errorf("database not configured")
	}
	question := strings.TrimSpace(input.Question)
	if question == "" {
		return NLQueryResponse{}, fmt.Errorf("%w: 提问内容不能为空", ErrInvalidInput)
	}
	if utf8.RuneCountInString(question) > MaxNLQueryLen {
		return NLQueryResponse{}, fmt.Errorf("%w: 提问内容不能超过 %d 字符", ErrInvalidInput, MaxNLQueryLen)
	}

	llmCfg, err := s.resolveProviderConfig(ctx, user.ID, CapabilityLLM, false)
	if err != nil {
		return NLQueryResponse{}, err
	}
	llm, err := s.factory.NewLLM(llmCfg)
	if err != nil {
		return NLQueryResponse{}, err
	}

	dctx, err := s.buildDecompositionContext(ctx, user, input.Timezone)
	if err != nil {
		return NLQueryResponse{}, err
	}
	loc := resolveLocation(dctx.Timezone)

	parseResp, err := llm.ChatStructured(ctx, ChatRequest{
		SystemPrompt: prompts.NLQueryParsePrompt(),
		UserPrompt:   BuildNLQueryParseUserPrompt(dctx, question),
		Temperature:  0,
	})
	if err != nil {
		return NLQueryResponse{}, fmt.Errorf("%w: %v", ErrProviderFailure, err)
	}

	filter, err := ParseNLQueryFilter(parseResp.Content)
	if err != nil {
		return NLQueryResponse{}, err
	}

	allItems, err := s.items.List(ctx, user.ID, item.ListFilter{
		Scope:     filter.Scope,
		SortBy:    "due_at",
		SortOrder: "asc",
	})
	if err != nil {
		return NLQueryResponse{}, fmt.Errorf("list items for nl query: %w", err)
	}

	personMatchedIDs := s.lookupPersonItemIDs(ctx, user.ID, filter.PersonName)
	matched := FilterItemsForNLQuery(allItems, filter, dctx.Now, loc, personMatchedIDs)
	if matched == nil {
		matched = []item.Item{}
	}
	summary := formatFilterSummary(filter, len(matched))

	answer := buildFallbackQueryAnswer(matched)
	ansResp, ansErr := llm.ChatStructured(ctx, ChatRequest{
		SystemPrompt: prompts.NLQueryAnswerPrompt(),
		UserPrompt:   BuildNLQueryAnswerUserPrompt(dctx, question, matched),
		PlainText:    true,
		Temperature:  0.2,
	})
	if ansErr == nil && strings.TrimSpace(ansResp.Content) != "" {
		answer = strings.TrimSpace(ansResp.Content)
	}

	return NLQueryResponse{
		Answer:        answer,
		FilterSummary: summary,
		Items:         matched,
	}, nil
}

// GeneratePlainText invokes the user's configured LLM for a concise plain-text response
// (used by AI Daily Brief and Light Review insights). Returns usedAI=false if unconfigured or failed.
func (s *Service) GeneratePlainText(ctx context.Context, userID uuid.UUID, systemPrompt, userPrompt string) (string, string, bool) {
	if s == nil || s.pool == nil {
		return "", "", false
	}
	llmCfg, err := s.resolveProviderConfig(ctx, userID, CapabilityLLM, false)
	if err != nil {
		return "", "", false
	}
	llm, err := s.factory.NewLLM(llmCfg)
	if err != nil {
		return "", "", false
	}
	callCtx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	resp, err := llm.ChatStructured(callCtx, ChatRequest{
		SystemPrompt: systemPrompt,
		UserPrompt:   userPrompt,
		PlainText:    true,
		Temperature:  0.3,
	})
	if err != nil || resp == nil || strings.TrimSpace(resp.Content) == "" {
		return "", "", false
	}
	model := resp.Model
	if strings.TrimSpace(model) == "" {
		model = llmCfg.Model
	}
	return strings.TrimSpace(resp.Content), model, true
}

func (s *Service) lookupPersonItemIDs(ctx context.Context, userID uuid.UUID, personName string) map[uuid.UUID]struct{} {
	target := strings.ToLower(strings.TrimSpace(personName))
	if target == "" {
		return nil
	}
	peopleRows, err := s.queries.ListPeopleForOwner(ctx, userID)
	if err != nil {
		return nil
	}
	result := make(map[uuid.UUID]struct{})
	for _, p := range peopleRows {
		matched := strings.Contains(strings.ToLower(p.Name), target) || strings.Contains(target, strings.ToLower(p.Name))
		if !matched {
			var aliases []string
			if json.Unmarshal(p.Aliases, &aliases) == nil {
				for _, a := range aliases {
					al := strings.ToLower(strings.TrimSpace(a))
					if al != "" && (strings.Contains(al, target) || strings.Contains(target, al)) {
						matched = true
						break
					}
				}
			}
		}
		if matched {
			linkedRows, lErr := s.queries.ListItemPeopleLinksByPerson(ctx, sqlcgen.ListItemPeopleLinksByPersonParams{
				PersonID: p.ID,
				OwnerID:  userID,
			})
			if lErr == nil {
				for _, lr := range linkedRows {
					result[lr.ItemID] = struct{}{}
				}
			}
		}
	}
	return result
}

func selectUpdateCandidates(items []item.Item, limit int) []item.Item {
	if len(items) <= limit {
		return items
	}
	active := make([]item.Item, 0, len(items))
	finished := make([]item.Item, 0, len(items))
	for _, it := range items {
		if it.Status == item.StatusDone || it.Status == item.StatusCancelled {
			finished = append(finished, it)
		} else {
			active = append(active, it)
		}
	}
	out := make([]item.Item, 0, limit)
	for _, it := range active {
		if len(out) >= limit {
			break
		}
		out = append(out, it)
	}
	for _, it := range finished {
		if len(out) >= limit {
			break
		}
		out = append(out, it)
	}
	return out
}

// BuildNLUpdateUserPrompt constructs the privacy-safe prompt containing the user's candidate items.
func BuildNLUpdateUserPrompt(dctx DecompositionContext, instruction string, candidates []item.Item) string {
	loc := resolveLocation(dctx.Timezone)
	nowLocal := dctx.Now.In(loc)

	type candidateItem struct {
		ID             string `json:"item_id"`
		Title          string `json:"title"`
		Type           string `json:"type"`
		Status         string `json:"status"`
		Priority       int16  `json:"priority"`
		ProjectName    string `json:"project_name"`
		TimePrecision  string `json:"time_precision"`
		FuzzyTimeLabel string `json:"fuzzy_time_label,omitempty"`
		StartAt        string `json:"start_at,omitempty"`
		DueAt          string `json:"due_at,omitempty"`
		WaitingFor     string `json:"waiting_for,omitempty"`
	}
	list := make([]candidateItem, 0, len(candidates))
	for _, it := range candidates {
		c := candidateItem{
			ID:             it.ID.String(),
			Title:          it.Title,
			Type:           it.Type,
			Status:         it.Status,
			Priority:       it.Priority,
			ProjectName:    it.Project.Name,
			TimePrecision:  it.TimePrecision,
			FuzzyTimeLabel: it.FuzzyTimeLabel,
			WaitingFor:     it.WaitingFor,
		}
		if it.StartAt != nil {
			c.StartAt = it.StartAt.In(loc).Format(time.RFC3339)
		}
		if it.DueAt != nil {
			c.DueAt = it.DueAt.In(loc).Format(time.RFC3339)
		}
		list = append(list, c)
	}
	candJSON, _ := json.Marshal(list)

	var sb strings.Builder
	sb.WriteString("【上下文】\n")
	sb.WriteString(fmt.Sprintf("- 当前时间：%s（%s，时区：%s）\n",
		nowLocal.Format(time.RFC3339),
		weekdayZH(nowLocal.Weekday()),
		loc.String(),
	))
	sb.WriteString(fmt.Sprintf("- 当前用户：%s\n", dctx.CurrentUserName))
	sb.WriteString(fmt.Sprintf("- 当前用户已有事项候选列表：%s\n", string(candJSON)))
	sb.WriteString("\n【用户修改指令】\n")
	sb.WriteString(strings.TrimSpace(instruction))
	return sb.String()
}

type rawUpdateOutput struct {
	Summary string           `json:"summary"`
	Patches []rawUpdatePatch `json:"patches"`
}

type rawUpdatePatch struct {
	ItemID  string                `json:"item_id"`
	Reason  string                `json:"reason"`
	Changes rawUpdatePatchChanges `json:"changes"`
}

type rawUpdatePatchChanges struct {
	Title          *string `json:"title"`
	Description    *string `json:"description"`
	Status         *string `json:"status"`
	Priority       *int    `json:"priority"`
	TimePrecision  *string `json:"time_precision"`
	FuzzyTimeLabel *string `json:"fuzzy_time_label"`
	StartAt        *string `json:"start_at"`
	DueAt          *string `json:"due_at"`
	WaitingFor     *string `json:"waiting_for"`
}

// SanitizeUpdatePatches strictly validates LLM-proposed update patches against the user's allowed
// candidate items, silently dropping any unknown/foreign item IDs and computing readable diffs.
func SanitizeUpdatePatches(raw string, candidatesByID map[uuid.UUID]item.Item, loc *time.Location) (*UpdateCapturePreview, error) {
	if loc == nil {
		loc = resolveLocation("")
	}
	jsonPayload, err := extractJSONObject(raw)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrParseFailed, err)
	}

	var parsed rawUpdateOutput
	if err := json.Unmarshal([]byte(jsonPayload), &parsed); err != nil {
		return nil, fmt.Errorf("%w: invalid update json: %v", ErrParseFailed, err)
	}

	seen := make(map[uuid.UUID]struct{}, len(parsed.Patches))
	patches := make([]UpdatePatchItem, 0, len(parsed.Patches))

	for _, rp := range parsed.Patches {
		if len(patches) >= MaxPreviewItems {
			break
		}
		itemID, parseErr := uuid.Parse(strings.TrimSpace(rp.ItemID))
		if parseErr != nil {
			continue
		}
		if _, dup := seen[itemID]; dup {
			continue
		}
		existing, allowed := candidatesByID[itemID]
		if !allowed {
			// Defense in depth: drop any hallucinated or cross-user item_id immediately.
			continue
		}
		seen[itemID] = struct{}{}

		var ch UpdatePatchChanges
		diffs := make([]FieldDiff, 0, 6)

		if rp.Changes.Title != nil {
			v := truncateRunes(strings.TrimSpace(*rp.Changes.Title), 200)
			if v != "" && v != existing.Title {
				ch.Title = &v
				diffs = append(diffs, FieldDiff{Field: "title", Label: "标题", Before: existing.Title, After: v})
			}
		}
		if rp.Changes.Description != nil {
			v := truncateRunes(strings.TrimSpace(*rp.Changes.Description), 10000)
			if v != existing.Description {
				ch.Description = &v
				diffs = append(diffs, FieldDiff{Field: "description", Label: "备注", Before: emptyDash(truncateRunes(existing.Description, 40)), After: emptyDash(truncateRunes(v, 40))})
			}
		}
		if rp.Changes.Status != nil {
			st := strings.ToLower(strings.TrimSpace(*rp.Changes.Status))
			if isValidItemStatus(st) && st != existing.Status {
				ch.Status = &st
				diffs = append(diffs, FieldDiff{Field: "status", Label: "状态", Before: statusLabelZH(existing.Status), After: statusLabelZH(st)})
			}
		}
		if rp.Changes.Priority != nil {
			p := *rp.Changes.Priority
			if p >= 0 && p <= 3 && int16(p) != existing.Priority {
				pv := int16(p)
				ch.Priority = &pv
				diffs = append(diffs, FieldDiff{Field: "priority", Label: "优先级", Before: fmt.Sprintf("P%d", existing.Priority), After: fmt.Sprintf("P%d", pv)})
			}
		}
		if rp.Changes.WaitingFor != nil {
			v := truncateRunes(strings.TrimSpace(*rp.Changes.WaitingFor), 80)
			if v != existing.WaitingFor {
				ch.WaitingFor = &v
				diffs = append(diffs, FieldDiff{Field: "waiting_for", Label: "等待对象", Before: emptyDash(existing.WaitingFor), After: emptyDash(v)})
			}
		}
		if rp.Changes.FuzzyTimeLabel != nil {
			v := truncateRunes(strings.TrimSpace(*rp.Changes.FuzzyTimeLabel), 80)
			if v != existing.FuzzyTimeLabel {
				ch.FuzzyTimeLabel = &v
				diffs = append(diffs, FieldDiff{Field: "fuzzy_time_label", Label: "模糊时间", Before: emptyDash(existing.FuzzyTimeLabel), After: emptyDash(v)})
			}
		}

		proposedStart := parseFlexibleTime(rp.Changes.StartAt, loc)
		proposedDue := parseFlexibleTime(rp.Changes.DueAt, loc)
		if proposedStart != nil && proposedDue != nil && proposedStart.After(*proposedDue) {
			// Guard invariant: never permit start_at > due_at.
			proposedStart = nil
		}
		if proposedStart != nil && proposedDue == nil && existing.DueAt != nil && proposedStart.After(*existing.DueAt) {
			span := time.Hour
			if existing.StartAt != nil && existing.DueAt.After(*existing.StartAt) {
				span = existing.DueAt.Sub(*existing.StartAt)
			}
			adjustedDue := proposedStart.Add(span)
			proposedDue = &adjustedDue
		}
		if proposedDue != nil && proposedStart == nil && existing.StartAt != nil && existing.StartAt.After(*proposedDue) {
			span := time.Hour
			if existing.DueAt != nil && existing.DueAt.After(*existing.StartAt) {
				span = existing.DueAt.Sub(*existing.StartAt)
			}
			adjustedStart := proposedDue.Add(-span)
			proposedStart = &adjustedStart
		}

		if proposedStart != nil && (existing.StartAt == nil || !proposedStart.Equal(*existing.StartAt)) {
			ch.StartAt = proposedStart
			diffs = append(diffs, FieldDiff{
				Field:  "start_at",
				Label:  "开始时间",
				Before: formatTimeDiff(existing.StartAt, loc),
				After:  formatTimeDiff(proposedStart, loc),
			})
		}
		if proposedDue != nil && (existing.DueAt == nil || !proposedDue.Equal(*existing.DueAt)) {
			ch.DueAt = proposedDue
			diffs = append(diffs, FieldDiff{
				Field:  "due_at",
				Label:  "截止时间",
				Before: formatTimeDiff(existing.DueAt, loc),
				After:  formatTimeDiff(proposedDue, loc),
			})
		}

		if rp.Changes.TimePrecision != nil {
			tp := strings.ToLower(strings.TrimSpace(*rp.Changes.TimePrecision))
			if isValidTimePrecision(tp) && tp != existing.TimePrecision {
				ch.TimePrecision = &tp
			}
		} else if (ch.StartAt != nil || ch.DueAt != nil) && (existing.TimePrecision == item.PrecisionFuzzy || existing.TimePrecision == item.PrecisionNone) {
			exact := item.PrecisionExact
			ch.TimePrecision = &exact
			if ch.Status == nil && existing.Status == item.StatusUnscheduled {
				todo := item.StatusTodo
				ch.Status = &todo
				diffs = append(diffs, FieldDiff{Field: "status", Label: "状态", Before: statusLabelZH(existing.Status), After: statusLabelZH(todo)})
			}
		}

		if len(diffs) == 0 {
			continue
		}

		reason := truncateRunes(strings.TrimSpace(rp.Reason), 200)
		if reason == "" {
			reason = "按指令匹配并调整该事项"
		}

		patches = append(patches, UpdatePatchItem{
			ItemID:      existing.ID,
			ItemTitle:   existing.Title,
			ProjectName: existing.Project.Name,
			Reason:      reason,
			Changes:     ch,
			Diffs:       diffs,
		})
	}

	summary := truncateRunes(strings.TrimSpace(parsed.Summary), 300)
	if summary == "" {
		if len(patches) == 0 {
			summary = "未找到需要修改的匹配事项，请尝试补充更具体的事项名称"
		} else {
			summary = fmt.Sprintf("已为 %d 条事项生成修改预览，请确认后生效", len(patches))
		}
	}

	return &UpdateCapturePreview{
		Summary: summary,
		Patches: patches,
	}, nil
}

// BuildNLQueryParseUserPrompt builds the safe context prompt for converting a question to structured filters.
func BuildNLQueryParseUserPrompt(dctx DecompositionContext, question string) string {
	loc := resolveLocation(dctx.Timezone)
	nowLocal := dctx.Now.In(loc)

	projNames := make([]string, 0, len(dctx.Projects))
	for _, p := range dctx.Projects {
		tag := "个人"
		if p.IsShared {
			tag = "共享"
		}
		projNames = append(projNames, fmt.Sprintf("%s(%s)", p.Name, tag))
	}

	var sb strings.Builder
	sb.WriteString("【上下文】\n")
	sb.WriteString(fmt.Sprintf("- 当前时间：%s（%s，时区：%s）\n",
		nowLocal.Format(time.RFC3339),
		weekdayZH(nowLocal.Weekday()),
		loc.String(),
	))
	sb.WriteString(fmt.Sprintf("- 当前用户：%s\n", dctx.CurrentUserName))
	sb.WriteString(fmt.Sprintf("- 可见项目：%s\n", strings.Join(projNames, "、")))
	if len(dctx.People) > 0 {
		peopleJSON, _ := json.Marshal(dctx.People)
		sb.WriteString(fmt.Sprintf("- 常用人物及别名：%s\n", string(peopleJSON)))
	}
	sb.WriteString("\n【用户提问】\n")
	sb.WriteString(strings.TrimSpace(question))
	return sb.String()
}

// BuildNLQueryAnswerUserPrompt renders matched items so the LLM can compose a warm grounded answer.
func BuildNLQueryAnswerUserPrompt(dctx DecompositionContext, question string, matched []item.Item) string {
	loc := resolveLocation(dctx.Timezone)
	nowLocal := dctx.Now.In(loc)

	type answerItem struct {
		Title          string `json:"title"`
		Type           string `json:"type"`
		Status         string `json:"status"`
		Priority       string `json:"priority"`
		Project        string `json:"project"`
		Shared         bool   `json:"is_shared"`
		Assignee       string `json:"assignee,omitempty"`
		WaitingFor     string `json:"waiting_for,omitempty"`
		FuzzyTimeLabel string `json:"fuzzy_time_label,omitempty"`
		StartAt        string `json:"start_at,omitempty"`
		DueAt          string `json:"due_at,omitempty"`
	}
	maxForPrompt := len(matched)
	if maxForPrompt > 25 {
		maxForPrompt = 25
	}
	list := make([]answerItem, 0, maxForPrompt)
	for _, it := range matched[:maxForPrompt] {
		aiItem := answerItem{
			Title:          it.Title,
			Type:           it.Type,
			Status:         statusLabelZH(it.Status),
			Priority:       fmt.Sprintf("P%d", it.Priority),
			Project:        it.Project.Name,
			Shared:         it.Project.IsShared,
			WaitingFor:     it.WaitingFor,
			FuzzyTimeLabel: it.FuzzyTimeLabel,
		}
		if it.Assignee != nil {
			aiItem.Assignee = it.Assignee.DisplayName
		}
		if it.StartAt != nil {
			aiItem.StartAt = it.StartAt.In(loc).Format("2006-01-02 15:04")
		}
		if it.DueAt != nil {
			aiItem.DueAt = it.DueAt.In(loc).Format("2006-01-02 15:04")
		}
		list = append(list, aiItem)
	}
	itemsJSON, _ := json.Marshal(list)

	var sb strings.Builder
	sb.WriteString(fmt.Sprintf("当前时间：%s（%s）\n", nowLocal.Format("2006-01-02 15:04"), weekdayZH(nowLocal.Weekday())))
	sb.WriteString(fmt.Sprintf("用户提问：%s\n", strings.TrimSpace(question)))
	sb.WriteString(fmt.Sprintf("共检索到 %d 条真实事项（仅展示前 %d 条）：%s\n", len(matched), maxForPrompt, string(itemsJSON)))
	return sb.String()
}

// ParseNLQueryFilter safely parses and sanitizes LLM filter JSON.
func ParseNLQueryFilter(raw string) (NLQueryFilter, error) {
	jsonPayload, err := extractJSONObject(raw)
	if err != nil {
		return NLQueryFilter{}, fmt.Errorf("%w: %v", ErrParseFailed, err)
	}
	var f NLQueryFilter
	if err := json.Unmarshal([]byte(jsonPayload), &f); err != nil {
		return NLQueryFilter{}, fmt.Errorf("%w: invalid nl query filter json: %v", ErrParseFailed, err)
	}

	switch strings.ToLower(strings.TrimSpace(f.Scope)) {
	case item.ScopePersonal, item.ScopeShared, item.ScopeAll:
		f.Scope = strings.ToLower(strings.TrimSpace(f.Scope))
	default:
		f.Scope = item.ScopeAll
	}
	f.ProjectName = truncateRunes(strings.TrimSpace(f.ProjectName), 80)
	f.PersonName = truncateRunes(strings.TrimSpace(f.PersonName), 60)
	f.Keyword = truncateRunes(strings.TrimSpace(f.Keyword), 80)
	f.DateFrom = strings.TrimSpace(f.DateFrom)
	f.DateTo = strings.TrimSpace(f.DateTo)

	validTypes := make([]string, 0, len(f.Types))
	for _, t := range f.Types {
		tl := strings.ToLower(strings.TrimSpace(t))
		if tl == item.TypeTask || tl == item.TypeEvent || tl == item.TypeFollowup || tl == item.TypeMemo || tl == item.TypeRecurring || tl == item.TypeMilestone {
			validTypes = append(validTypes, tl)
		}
	}
	f.Types = validTypes

	validStatuses := make([]string, 0, len(f.Statuses))
	for _, st := range f.Statuses {
		stl := strings.ToLower(strings.TrimSpace(st))
		if isValidItemStatus(stl) {
			validStatuses = append(validStatuses, stl)
		}
	}
	f.Statuses = validStatuses
	return f, nil
}

// FilterItemsForNLQuery executes deterministic, read-only in-memory filtering on permission-scoped items.
func FilterItemsForNLQuery(
	items []item.Item,
	filter NLQueryFilter,
	now time.Time,
	loc *time.Location,
	personMatchedIDs map[uuid.UUID]struct{},
) []item.Item {
	if loc == nil {
		loc = resolveLocation("")
	}
	var fromTime, toTime *time.Time
	if filter.DateFrom != "" {
		s := filter.DateFrom
		fromTime = parseFlexibleTime(&s, loc)
		if fromTime != nil && len(filter.DateFrom) == 10 {
			startOfDay := time.Date(fromTime.Year(), fromTime.Month(), fromTime.Day(), 0, 0, 0, 0, loc)
			fromTime = &startOfDay
		}
	}
	if filter.DateTo != "" {
		s := filter.DateTo
		toTime = parseFlexibleTime(&s, loc)
		if toTime != nil && len(filter.DateTo) == 10 {
			endOfDay := time.Date(toTime.Year(), toTime.Month(), toTime.Day(), 23, 59, 59, 0, loc)
			toTime = &endOfDay
		}
	}

	typeSet := make(map[string]struct{}, len(filter.Types))
	for _, t := range filter.Types {
		typeSet[t] = struct{}{}
	}
	statusSet := make(map[string]struct{}, len(filter.Statuses))
	for _, st := range filter.Statuses {
		statusSet[st] = struct{}{}
	}

	projNeedle := strings.ToLower(filter.ProjectName)
	personNeedle := strings.ToLower(filter.PersonName)
	kwNeedle := strings.ToLower(filter.Keyword)

	out := make([]item.Item, 0, len(items))
	for _, it := range items {
		switch filter.Scope {
		case item.ScopePersonal:
			if it.Project.IsShared {
				continue
			}
		case item.ScopeShared:
			if !it.Project.IsShared {
				continue
			}
		}

		if projNeedle != "" && !strings.Contains(strings.ToLower(it.Project.Name), projNeedle) {
			continue
		}
		if len(typeSet) > 0 {
			if _, ok := typeSet[it.Type]; !ok {
				continue
			}
		}
		if len(statusSet) > 0 {
			if _, ok := statusSet[it.Status]; !ok {
				continue
			}
		}
		if filter.OnlyWaiting {
			isWaiting := it.Status == item.StatusWaiting || (it.Type == item.TypeFollowup && it.Status != item.StatusDone && it.Status != item.StatusCancelled) || (strings.TrimSpace(it.WaitingFor) != "" && it.Status != item.StatusDone && it.Status != item.StatusCancelled)
			if !isWaiting {
				continue
			}
		}
		if filter.OnlyOverdue {
			if it.Status == item.StatusDone || it.Status == item.StatusCancelled || it.DueAt == nil || !it.DueAt.Before(now) {
				continue
			}
		}
		if fromTime != nil || toTime != nil {
			if !itemOverlapsRange(it, fromTime, toTime) {
				continue
			}
		}
		if personNeedle != "" {
			if !matchesPerson(it, personNeedle, personMatchedIDs) {
				continue
			}
		}
		if kwNeedle != "" {
			haystack := strings.ToLower(it.Title + " " + it.Description + " " + it.Project.Name + " " + it.WaitingFor + " " + strings.Join(it.Tags, " "))
			if !strings.Contains(haystack, kwNeedle) {
				continue
			}
		}
		out = append(out, it)
	}

	// Sort active items first by due/start time ascending, then priority.
	sort.SliceStable(out, func(i, j int) bool {
		di := out[i].Status == item.StatusDone || out[i].Status == item.StatusCancelled
		dj := out[j].Status == item.StatusDone || out[j].Status == item.StatusCancelled
		if di != dj {
			return !di
		}
		ti := effectiveItemTime(out[i])
		tj := effectiveItemTime(out[j])
		if ti != nil && tj != nil && !ti.Equal(*tj) {
			return ti.Before(*tj)
		}
		if (ti != nil) != (tj != nil) {
			return ti != nil
		}
		return out[i].Priority < out[j].Priority
	})
	return out
}

func itemOverlapsRange(it item.Item, fromTime, toTime *time.Time) bool {
	s := it.StartAt
	e := it.DueAt
	if s == nil && e == nil {
		return false
	}
	if s == nil {
		s = e
	}
	if e == nil {
		e = s
	}
	if fromTime != nil && e.Before(*fromTime) {
		return false
	}
	if toTime != nil && s.After(*toTime) {
		return false
	}
	return true
}

func matchesPerson(it item.Item, personNeedle string, linkedIDs map[uuid.UUID]struct{}) bool {
	if _, ok := linkedIDs[it.ID]; ok {
		return true
	}
	if strings.Contains(strings.ToLower(it.WaitingFor), personNeedle) {
		return true
	}
	if it.Assignee != nil && (strings.Contains(strings.ToLower(it.Assignee.DisplayName), personNeedle) || strings.Contains(strings.ToLower(it.Assignee.Username), personNeedle)) {
		return true
	}
	if strings.Contains(strings.ToLower(it.Creator.DisplayName), personNeedle) {
		return true
	}
	if strings.Contains(strings.ToLower(it.Title+" "+it.Description), personNeedle) {
		return true
	}
	return false
}

func effectiveItemTime(it item.Item) *time.Time {
	if it.StartAt != nil {
		return it.StartAt
	}
	return it.DueAt
}

func formatFilterSummary(f NLQueryFilter, count int) string {
	parts := make([]string, 0, 6)
	switch f.Scope {
	case item.ScopePersonal:
		parts = append(parts, "个人空间")
	case item.ScopeShared:
		parts = append(parts, "共享项目")
	default:
		parts = append(parts, "全部空间")
	}
	if f.ProjectName != "" {
		parts = append(parts, "项目："+f.ProjectName)
	}
	if f.PersonName != "" {
		parts = append(parts, "人物："+f.PersonName)
	}
	if f.OnlyWaiting {
		parts = append(parts, "等待跟进")
	}
	if f.OnlyOverdue {
		parts = append(parts, "已逾期")
	}
	if f.Keyword != "" {
		parts = append(parts, "关键词："+f.Keyword)
	}
	parts = append(parts, fmt.Sprintf("共匹配 %d 条", count))
	return strings.Join(parts, " · ")
}

func buildFallbackQueryAnswer(matched []item.Item) string {
	if len(matched) == 0 {
		return "当前没有找到符合条件的事项，你可以放宽筛选条件再试试。"
	}
	titles := make([]string, 0, 5)
	for i, it := range matched {
		if i >= 5 {
			break
		}
		titles = append(titles, "「"+it.Title+"」")
	}
	extra := ""
	if len(matched) > 5 {
		extra = fmt.Sprintf(" 等共 %d 条事项", len(matched))
	}
	return fmt.Sprintf("为你找到了 %s%s，点击下方卡片可查看详情。", strings.Join(titles, "、"), extra)
}

func isValidItemStatus(st string) bool {
	switch st {
	case item.StatusUnscheduled, item.StatusTodo, item.StatusInProgress, item.StatusWaiting, item.StatusDone, item.StatusCancelled:
		return true
	default:
		return false
	}
}

func isValidTimePrecision(tp string) bool {
	switch tp {
	case item.PrecisionExact, item.PrecisionDateOnly, item.PrecisionFuzzy, item.PrecisionNone:
		return true
	default:
		return false
	}
}

func statusLabelZH(st string) string {
	switch st {
	case item.StatusUnscheduled:
		return "待排期"
	case item.StatusTodo:
		return "待办"
	case item.StatusInProgress:
		return "进行中"
	case item.StatusWaiting:
		return "等待跟进"
	case item.StatusDone:
		return "已完成"
	case item.StatusCancelled:
		return "已取消"
	default:
		return st
	}
}

func formatTimeDiff(t *time.Time, loc *time.Location) string {
	if t == nil {
		return "未设定"
	}
	return t.In(loc).Format("01-02 15:04")
}

func emptyDash(s string) string {
	if strings.TrimSpace(s) == "" {
		return "—"
	}
	return s
}
