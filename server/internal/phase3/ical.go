package phase3

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/cuihe500/time-viewer/server/internal/db/sqlcgen"
	"github.com/cuihe500/time-viewer/server/internal/item"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// CreateICalTokenInput matches OpenAPI CreateICalTokenRequest.
type CreateICalTokenInput struct {
	Name      string     `json:"name"`
	Scope     string     `json:"scope"`
	ProjectID *uuid.UUID `json:"project_id"`
}

// ICalTokenResponse matches OpenAPI ICalToken.
type ICalTokenResponse struct {
	ID          uuid.UUID  `json:"id"`
	Name        string     `json:"name"`
	Scope       string     `json:"scope"`
	ProjectID   *uuid.UUID `json:"project_id"`
	TokenPrefix string     `json:"token_prefix"`
	FeedPath    string     `json:"feed_path"`
	LastUsedAt  *time.Time `json:"last_used_at"`
	CreatedAt   time.Time  `json:"created_at"`
}

// ListICalTokens lists active iCal subscription tokens owned by userID.
func (s *Service) ListICalTokens(ctx context.Context, userID uuid.UUID) ([]ICalTokenResponse, error) {
	if s.pool == nil {
		return nil, fmt.Errorf("database not configured")
	}
	rows, err := s.queries.ListActiveICalTokensByUser(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("list ical tokens: %w", err)
	}
	out := make([]ICalTokenResponse, 0, len(rows))
	for _, r := range rows {
		rawTok, decErr := s.box.Decrypt(r.TokenEncrypted)
		feedPath := ""
		if decErr == nil && rawTok != "" {
			feedPath = "/api/v1/ical/" + rawTok + ".ics"
		}
		out = append(out, ICalTokenResponse{
			ID:          r.ID,
			Name:        r.Name,
			Scope:       r.Scope,
			ProjectID:   r.ProjectID,
			TokenPrefix: r.TokenPrefix,
			FeedPath:    feedPath,
			LastUsedAt:  r.LastUsedAt,
			CreatedAt:   r.CreatedAt,
		})
	}
	return out, nil
}

// CreateICalToken generates a cryptographically random read-only iCal subscription token.
func (s *Service) CreateICalToken(ctx context.Context, userID uuid.UUID, input CreateICalTokenInput) (ICalTokenResponse, error) {
	if s.pool == nil {
		return ICalTokenResponse{}, fmt.Errorf("database not configured")
	}
	name := strings.TrimSpace(input.Name)
	if name == "" {
		name = "我的日历订阅"
	}
	if utf8.RuneCountInString(name) > 80 {
		return ICalTokenResponse{}, fmt.Errorf("%w: 订阅名称不能超过 80 字符", ErrInvalidInput)
	}
	scope := strings.ToLower(strings.TrimSpace(input.Scope))
	if scope == "" {
		scope = item.ScopeAll
	}
	switch scope {
	case item.ScopeAll, item.ScopePersonal, item.ScopeShared:
	default:
		return ICalTokenResponse{}, fmt.Errorf("%w: 无效的订阅范围 %q", ErrInvalidInput, scope)
	}

	if input.ProjectID != nil {
		if _, err := s.queries.GetProjectMembershipRole(ctx, sqlcgen.GetProjectMembershipRoleParams{
			ProjectID: *input.ProjectID,
			UserID:    userID,
		}); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ICalTokenResponse{}, ErrNotFound
			}
			return ICalTokenResponse{}, fmt.Errorf("verify project membership for ical: %w", err)
		}
	}

	buf := make([]byte, 24)
	if _, err := rand.Read(buf); err != nil {
		return ICalTokenResponse{}, fmt.Errorf("generate random ical token: %w", err)
	}
	rawToken := "tv_" + base64.RawURLEncoding.EncodeToString(buf)
	hash := hashToken(rawToken)
	encrypted, err := s.box.Encrypt(rawToken)
	if err != nil {
		return ICalTokenResponse{}, fmt.Errorf("encrypt ical token: %w", err)
	}
	prefix := rawToken
	if len(prefix) > 10 {
		prefix = prefix[:10] + "..."
	}

	row, err := s.queries.CreateICalToken(ctx, sqlcgen.CreateICalTokenParams{
		UserID:         userID,
		Name:           name,
		Scope:          scope,
		ProjectID:      input.ProjectID,
		TokenHash:      hash,
		TokenEncrypted: encrypted,
		TokenPrefix:    prefix,
	})
	if err != nil {
		return ICalTokenResponse{}, fmt.Errorf("persist ical token: %w", err)
	}
	return ICalTokenResponse{
		ID:          row.ID,
		Name:        row.Name,
		Scope:       row.Scope,
		ProjectID:   row.ProjectID,
		TokenPrefix: row.TokenPrefix,
		FeedPath:    "/api/v1/ical/" + rawToken + ".ics",
		LastUsedAt:  row.LastUsedAt,
		CreatedAt:   row.CreatedAt,
	}, nil
}

// RevokeICalToken marks an iCal token revoked so future feed requests immediately return 404.
func (s *Service) RevokeICalToken(ctx context.Context, userID, tokenID uuid.UUID) error {
	if s.pool == nil {
		return fmt.Errorf("database not configured")
	}
	affected, err := s.queries.RevokeICalTokenForUser(ctx, sqlcgen.RevokeICalTokenForUserParams{
		ID:     tokenID,
		UserID: userID,
	})
	if err != nil {
		return fmt.Errorf("revoke ical token: %w", err)
	}
	if affected == 0 {
		return ErrNotFound
	}
	return nil
}

// ServeICalFeedByRawToken authenticates rawToken via SHA-256 hash and renders RFC 5545 VCALENDAR.
func (s *Service) ServeICalFeedByRawToken(ctx context.Context, rawToken string) (string, string, error) {
	if s.pool == nil {
		return "", "", fmt.Errorf("database not configured")
	}
	trimmed := strings.TrimSuffix(strings.TrimSpace(rawToken), ".ics")
	if len(trimmed) < 12 {
		return "", "", ErrNotFound
	}

	row, err := s.queries.GetActiveICalTokenByHash(ctx, hashToken(trimmed))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", "", ErrNotFound
		}
		return "", "", fmt.Errorf("lookup ical token: %w", err)
	}

	_ = s.queries.TouchICalTokenLastUsed(ctx, row.ID)

	items, err := s.items.List(ctx, row.UserID, item.ListFilter{
		Scope:     row.Scope,
		ProjectID: row.ProjectID,
		SortBy:    "due_at",
		SortOrder: "asc",
	})
	if err != nil {
		return "", "", fmt.Errorf("list items for ical feed: %w", err)
	}

	calName := "time-viewer · " + row.Name
	ics := BuildICalCalendar(calName, items, s.clock().UTC())
	return ics, row.Name, nil
}

func hashToken(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

// BuildICalCalendar renders a standards-compliant RFC 5545 VCALENDAR string for Apple/Google/Outlook Calendar.
func BuildICalCalendar(calName string, items []item.Item, now time.Time) string {
	var sb strings.Builder
	writeLine := func(line string) {
		sb.WriteString(line)
		sb.WriteString("\r\n")
	}

	dtStamp := now.UTC().Format("20060102T150405Z")
	writeLine("BEGIN:VCALENDAR")
	writeLine("VERSION:2.0")
	writeLine("PRODID:-//time-viewer//Life Efficiency Calendar//CN")
	writeLine("CALSCALE:GREGORIAN")
	writeLine("METHOD:PUBLISH")
	writeLine("X-WR-CALNAME:" + escapeICalText(calName))

	for _, it := range items {
		if it.Status == item.StatusCancelled {
			continue
		}
		uid := it.ID.String() + "@time-viewer"
		summary := escapeICalText(it.Title)
		descParts := make([]string, 0, 4)
		if it.Project.Name != "" {
			descParts = append(descParts, "项目："+it.Project.Name)
		}
		if it.WaitingFor != "" {
			descParts = append(descParts, "等待跟进："+it.WaitingFor)
		}
		if strings.TrimSpace(it.Description) != "" {
			descParts = append(descParts, strings.TrimSpace(it.Description))
		}
		desc := escapeICalText(strings.Join(descParts, "\n"))

		if it.StartAt != nil || it.DueAt != nil {
			start := it.StartAt
			end := it.DueAt
			if start == nil {
				t := end.Add(-30 * time.Minute)
				start = &t
			}
			if end == nil || !end.After(*start) {
				t := start.Add(time.Hour)
				end = &t
			}
			writeLine("BEGIN:VEVENT")
			writeLine("UID:" + uid)
			writeLine("DTSTAMP:" + dtStamp)
			writeLine("DTSTART:" + start.UTC().Format("20060102T150405Z"))
			writeLine("DTEND:" + end.UTC().Format("20060102T150405Z"))
			writeLine("SUMMARY:" + summary)
			if desc != "" {
				writeLine("DESCRIPTION:" + desc)
			}
			if len(it.Tags) > 0 {
				escapedTags := make([]string, 0, len(it.Tags))
				for _, t := range it.Tags {
					escapedTags = append(escapedTags, escapeICalText(t))
				}
				writeLine("CATEGORIES:" + strings.Join(escapedTags, ","))
			}
			if r := strings.TrimSpace(it.Rrule); r != "" {
				norm := strings.TrimPrefix(strings.ToUpper(r), "RRULE:")
				writeLine("RRULE:" + norm)
			}
			if it.Status == item.StatusDone {
				writeLine("STATUS:COMPLETED")
			} else {
				writeLine("STATUS:CONFIRMED")
			}
			writeLine("BEGIN:VALARM")
			writeLine("ACTION:DISPLAY")
			writeLine("DESCRIPTION:" + summary)
			writeLine("TRIGGER:-PT15M")
			writeLine("END:VALARM")
			writeLine("END:VEVENT")
		} else if it.Status != item.StatusDone {
			writeLine("BEGIN:VTODO")
			writeLine("UID:" + uid)
			writeLine("DTSTAMP:" + dtStamp)
			writeLine("SUMMARY:" + summary)
			if desc != "" {
				writeLine("DESCRIPTION:" + desc)
			}
			writeLine("STATUS:NEEDS-ACTION")
			writeLine("END:VTODO")
		}
	}

	writeLine("END:VCALENDAR")
	return sb.String()
}

func escapeICalText(s string) string {
	r := strings.NewReplacer(
		`\`, `\\`,
		`;`, `\;`,
		`,`, `\,`,
		"\r\n", `\n`,
		"\n", `\n`,
		"\r", `\n`,
	)
	return r.Replace(s)
}
