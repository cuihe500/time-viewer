package project

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/auth"
	"github.com/cuihe500/time-viewer/server/internal/db/sqlcgen"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	RoleOwner  = "owner"
	RoleEditor = "editor"

	DefaultColor = "#c97b4b"
	DefaultIcon  = "folder"
)

var (
	ErrInvalidInput = errors.New("invalid input")
	ErrNotFound     = errors.New("project or resource not found")
	ErrForbidden    = errors.New("forbidden")
)

var hexColorPattern = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

// Member represents a member of a project matching OpenAPI ProjectMember schema.
type Member struct {
	UserID      uuid.UUID `json:"user_id"`
	Username    string    `json:"username"`
	DisplayName string    `json:"display_name"`
	AvatarColor string    `json:"avatar_color"`
	Role        string    `json:"role"`
	JoinedAt    time.Time `json:"joined_at"`
}

// Project represents a personal space or shared project matching OpenAPI Project schema.
type Project struct {
	ID         uuid.UUID `json:"id"`
	Name       string    `json:"name"`
	Color      string    `json:"color"`
	Icon       string    `json:"icon"`
	IsShared   bool      `json:"is_shared"`
	IsDefault  bool      `json:"is_default"`
	OwnerID    uuid.UUID `json:"owner_id"`
	InviteCode *string   `json:"invite_code"`
	MyRole     string    `json:"my_role"`
	MyMuted    bool      `json:"my_muted"`
	Members    []Member  `json:"members"`
	CreatedAt  time.Time `json:"created_at"`
	UpdatedAt  time.Time `json:"updated_at"`
}

// CreateInput holds validated project creation parameters.
type CreateInput struct {
	Name     string `json:"name"`
	Color    string `json:"color"`
	Icon     string `json:"icon"`
	IsShared bool   `json:"is_shared"`
}

// UpdateInput holds partial project update parameters.
type UpdateInput struct {
	Name  *string `json:"name"`
	Color *string `json:"color"`
	Icon  *string `json:"icon"`
}

// DomainEvent describes a project metadata or membership change for SSE broadcast.
type DomainEvent struct {
	Type      string
	ProjectID uuid.UUID
	ActorID   uuid.UUID
	ActorName string
	Summary   string
}

// Service manages personal spaces and shared projects with strict membership isolation.
type Service struct {
	pool      *pgxpool.Pool
	queries   *sqlcgen.Queries
	eventHook func(ctx context.Context, ev DomainEvent)
}

// NewService creates a new project Service.
func NewService(pool *pgxpool.Pool) *Service {
	var q *sqlcgen.Queries
	if pool != nil {
		q = sqlcgen.New(pool)
	}
	return &Service{
		pool:    pool,
		queries: q,
	}
}

// SetEventHook registers a listener invoked after committed project updates or joins.
func (s *Service) SetEventHook(fn func(ctx context.Context, ev DomainEvent)) {
	s.eventHook = fn
}

func (s *Service) emitEvent(ctx context.Context, ev DomainEvent) {
	if s.eventHook == nil || ev.ProjectID == uuid.Nil {
		return
	}
	if strings.TrimSpace(ev.ActorName) == "" && s.pool != nil && ev.ActorID != uuid.Nil {
		var name string
		if err := s.pool.QueryRow(ctx, `SELECT COALESCE(NULLIF(display_name, ''), username) FROM users WHERE id = $1`, ev.ActorID).Scan(&name); err == nil {
			ev.ActorName = name
		}
	}
	s.eventHook(ctx, ev)
}

// List returns all personal and shared projects visible to userID.
func (s *Service) List(ctx context.Context, userID uuid.UUID) ([]Project, error) {
	if s.pool == nil {
		return nil, fmt.Errorf("database not configured")
	}

	rows, err := s.queries.ListUserProjects(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("list user projects: %w", err)
	}

	memberRows, err := s.queries.ListMembersForUserProjects(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("list members for user projects: %w", err)
	}

	membersByProject := make(map[uuid.UUID][]Member, len(rows))
	for _, m := range memberRows {
		membersByProject[m.ProjectID] = append(membersByProject[m.ProjectID], Member{
			UserID:      m.UserID,
			Username:    m.Username,
			DisplayName: m.DisplayName,
			AvatarColor: m.AvatarColor,
			Role:        m.Role,
			JoinedAt:    m.JoinedAt,
		})
	}

	projects := make([]Project, 0, len(rows))
	for _, r := range rows {
		members := membersByProject[r.ID]
		if members == nil {
			members = []Member{}
		}
		projects = append(projects, Project{
			ID:         r.ID,
			Name:       r.Name,
			Color:      r.Color,
			Icon:       r.Icon,
			IsShared:   r.IsShared,
			IsDefault:  r.IsDefault,
			OwnerID:    r.OwnerID,
			InviteCode: optionalInviteCode(r.InviteCode),
			MyRole:     r.MyRole,
			MyMuted:    r.MyMuted,
			Members:    members,
			CreatedAt:  r.CreatedAt,
			UpdatedAt:  r.UpdatedAt,
		})
	}

	return projects, nil
}

// Get returns a single project only if userID is a member; otherwise ErrNotFound.
func (s *Service) Get(ctx context.Context, userID, projectID uuid.UUID) (Project, error) {
	if s.pool == nil {
		return Project{}, fmt.Errorf("database not configured")
	}

	row, err := s.queries.GetUserProject(ctx, sqlcgen.GetUserProjectParams{
		ID:     projectID,
		UserID: userID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Project{}, ErrNotFound
		}
		return Project{}, fmt.Errorf("get user project: %w", err)
	}

	memberRows, err := s.queries.ListProjectMembersForUser(ctx, sqlcgen.ListProjectMembersForUserParams{
		ProjectID: projectID,
		UserID:    userID,
	})
	if err != nil {
		return Project{}, fmt.Errorf("list project members: %w", err)
	}

	members := make([]Member, 0, len(memberRows))
	for _, m := range memberRows {
		members = append(members, Member{
			UserID:      m.UserID,
			Username:    m.Username,
			DisplayName: m.DisplayName,
			AvatarColor: m.AvatarColor,
			Role:        m.Role,
			JoinedAt:    m.JoinedAt,
		})
	}

	return Project{
		ID:         row.ID,
		Name:       row.Name,
		Color:      row.Color,
		Icon:       row.Icon,
		IsShared:   row.IsShared,
		IsDefault:  row.IsDefault,
		OwnerID:    row.OwnerID,
		InviteCode: optionalInviteCode(row.InviteCode),
		MyRole:     row.MyRole,
		MyMuted:    row.MyMuted,
		Members:    members,
		CreatedAt:  row.CreatedAt,
		UpdatedAt:  row.UpdatedAt,
	}, nil
}

// SetMute toggles collaborative notification mute for userID inside projectID.
func (s *Service) SetMute(ctx context.Context, userID, projectID uuid.UUID, muted bool) (Project, error) {
	if s.pool == nil {
		return Project{}, fmt.Errorf("database not configured")
	}
	affected, err := s.queries.UpdateProjectMemberMute(ctx, sqlcgen.UpdateProjectMemberMuteParams{
		ProjectID: projectID,
		UserID:    userID,
		Muted:     muted,
	})
	if err != nil {
		return Project{}, fmt.Errorf("update project member mute: %w", err)
	}
	if affected == 0 {
		return Project{}, ErrNotFound
	}
	return s.Get(ctx, userID, projectID)
}

// Create creates a new personal or shared project owned by userID.
func (s *Service) Create(ctx context.Context, userID uuid.UUID, input CreateInput) (Project, error) {
	if s.pool == nil {
		return Project{}, fmt.Errorf("database not configured")
	}

	name, err := validateProjectName(input.Name)
	if err != nil {
		return Project{}, err
	}
	color, err := normalizeColor(input.Color)
	if err != nil {
		return Project{}, err
	}
	icon, err := normalizeIcon(input.Icon)
	if err != nil {
		return Project{}, err
	}

	var inviteCode *string
	if input.IsShared {
		code, genErr := auth.GenerateReadableCode("PJ")
		if genErr != nil {
			return Project{}, fmt.Errorf("generate project invite code: %w", genErr)
		}
		inviteCode = &code
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Project{}, fmt.Errorf("begin create project tx: %w", err)
	}
	defer func() {
		_ = tx.Rollback(ctx)
	}()

	qtx := s.queries.WithTx(tx)
	created, err := qtx.CreateProject(ctx, sqlcgen.CreateProjectParams{
		Name:       name,
		Color:      color,
		Icon:       icon,
		IsShared:   input.IsShared,
		IsDefault:  false,
		OwnerID:    userID,
		InviteCode: inviteCode,
	})
	if err != nil {
		return Project{}, fmt.Errorf("insert project: %w", err)
	}

	if err := qtx.AddProjectMember(ctx, sqlcgen.AddProjectMemberParams{
		ProjectID: created.ID,
		UserID:    userID,
		Role:      RoleOwner,
	}); err != nil {
		return Project{}, fmt.Errorf("add owner membership: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return Project{}, fmt.Errorf("commit create project tx: %w", err)
	}

	return s.Get(ctx, userID, created.ID)
}

// Update updates a project's metadata (owner only).
func (s *Service) Update(ctx context.Context, userID, projectID uuid.UUID, input UpdateInput) (Project, error) {
	if s.pool == nil {
		return Project{}, fmt.Errorf("database not configured")
	}

	existing, err := s.queries.GetUserProject(ctx, sqlcgen.GetUserProjectParams{
		ID:     projectID,
		UserID: userID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Project{}, ErrNotFound
		}
		return Project{}, fmt.Errorf("check project membership: %w", err)
	}

	if existing.MyRole != RoleOwner {
		return Project{}, ErrForbidden
	}

	name := existing.Name
	if input.Name != nil {
		validated, valErr := validateProjectName(*input.Name)
		if valErr != nil {
			return Project{}, valErr
		}
		name = validated
	}

	color := existing.Color
	if input.Color != nil {
		validated, valErr := normalizeColor(*input.Color)
		if valErr != nil {
			return Project{}, valErr
		}
		color = validated
	}

	icon := existing.Icon
	if input.Icon != nil {
		validated, valErr := normalizeIcon(*input.Icon)
		if valErr != nil {
			return Project{}, valErr
		}
		icon = validated
	}

	if _, err := s.queries.UpdateProjectByOwner(ctx, sqlcgen.UpdateProjectByOwnerParams{
		ID:      projectID,
		OwnerID: userID,
		Name:    name,
		Color:   color,
		Icon:    icon,
	}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Project{}, ErrNotFound
		}
		return Project{}, fmt.Errorf("update project: %w", err)
	}

	updated, err := s.Get(ctx, userID, projectID)
	if err == nil {
		s.emitEvent(ctx, DomainEvent{
			Type:      "project.updated",
			ProjectID: updated.ID,
			ActorID:   userID,
			Summary:   fmt.Sprintf("更新了项目「%s」设置", updated.Name),
		})
	}
	return updated, err
}

// Delete removes a non-default project (owner only).
func (s *Service) Delete(ctx context.Context, userID, projectID uuid.UUID) error {
	if s.pool == nil {
		return fmt.Errorf("database not configured")
	}

	existing, err := s.queries.GetUserProject(ctx, sqlcgen.GetUserProjectParams{
		ID:     projectID,
		UserID: userID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		return fmt.Errorf("check project membership for delete: %w", err)
	}

	if existing.MyRole != RoleOwner {
		return ErrForbidden
	}
	if existing.IsDefault {
		return fmt.Errorf("%w: 默认个人空间不可删除", ErrInvalidInput)
	}

	rows, err := s.queries.DeleteProjectByOwner(ctx, sqlcgen.DeleteProjectByOwnerParams{
		ID:      projectID,
		OwnerID: userID,
	})
	if err != nil {
		return fmt.Errorf("delete project: %w", err)
	}
	if rows == 0 {
		return ErrNotFound
	}
	return nil
}

// RotateInviteCode issues a fresh invite code for a shared project (owner only).
func (s *Service) RotateInviteCode(ctx context.Context, userID, projectID uuid.UUID) (Project, error) {
	if s.pool == nil {
		return Project{}, fmt.Errorf("database not configured")
	}

	existing, err := s.queries.GetUserProject(ctx, sqlcgen.GetUserProjectParams{
		ID:     projectID,
		UserID: userID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Project{}, ErrNotFound
		}
		return Project{}, fmt.Errorf("check project membership for rotate: %w", err)
	}

	if existing.MyRole != RoleOwner {
		return Project{}, ErrForbidden
	}
	if !existing.IsShared {
		return Project{}, fmt.Errorf("%w: 个人私密空间不支持生成邀请码", ErrInvalidInput)
	}

	code, err := auth.GenerateReadableCode("PJ")
	if err != nil {
		return Project{}, fmt.Errorf("generate rotated invite code: %w", err)
	}

	if _, err := s.queries.RotateProjectInviteCode(ctx, sqlcgen.RotateProjectInviteCodeParams{
		ID:         projectID,
		OwnerID:    userID,
		InviteCode: &code,
	}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Project{}, ErrNotFound
		}
		return Project{}, fmt.Errorf("rotate invite code: %w", err)
	}

	return s.Get(ctx, userID, projectID)
}

// JoinByInviteCode adds userID as editor to a shared project (idempotent).
func (s *Service) JoinByInviteCode(ctx context.Context, userID uuid.UUID, rawCode string) (Project, error) {
	if s.pool == nil {
		return Project{}, fmt.Errorf("database not configured")
	}

	code := strings.ToUpper(strings.TrimSpace(rawCode))
	if len(code) < 4 || len(code) > 64 {
		return Project{}, fmt.Errorf("%w: 请提供有效的共同项目邀请码", ErrInvalidInput)
	}

	proj, err := s.queries.GetSharedProjectByInviteCode(ctx, &code)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Project{}, ErrNotFound
		}
		return Project{}, fmt.Errorf("lookup shared project by invite code: %w", err)
	}

	if err := s.queries.AddProjectMember(ctx, sqlcgen.AddProjectMemberParams{
		ProjectID: proj.ID,
		UserID:    userID,
		Role:      RoleEditor,
	}); err != nil {
		return Project{}, fmt.Errorf("join project as editor: %w", err)
	}

	joined, err := s.Get(ctx, userID, proj.ID)
	if err == nil {
		s.emitEvent(ctx, DomainEvent{
			Type:      "project.member_joined",
			ProjectID: joined.ID,
			ActorID:   userID,
			Summary:   fmt.Sprintf("加入了共同项目「%s」", joined.Name),
		})
	}
	return joined, err
}

// RemoveMember allows an owner to remove another member or an editor to leave the project.
func (s *Service) RemoveMember(ctx context.Context, actorUserID, projectID, targetUserID uuid.UUID) error {
	if s.pool == nil {
		return fmt.Errorf("database not configured")
	}

	existing, err := s.queries.GetUserProject(ctx, sqlcgen.GetUserProjectParams{
		ID:     projectID,
		UserID: actorUserID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		return fmt.Errorf("check project membership for member removal: %w", err)
	}

	if actorUserID == targetUserID {
		if existing.MyRole == RoleOwner {
			return fmt.Errorf("%w: 项目所有者不可退出自己的项目", ErrInvalidInput)
		}
	} else if existing.MyRole != RoleOwner {
		return ErrForbidden
	}

	rows, err := s.queries.RemoveProjectMember(ctx, sqlcgen.RemoveProjectMemberParams{
		ProjectID: projectID,
		UserID:    targetUserID,
	})
	if err != nil {
		return fmt.Errorf("remove project member: %w", err)
	}
	if rows == 0 {
		return ErrNotFound
	}
	return nil
}

func validateProjectName(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	if name == "" || len([]rune(name)) > 50 {
		return "", fmt.Errorf("%w: 项目名称长度须为 1-50 个字符", ErrInvalidInput)
	}
	return name, nil
}

func normalizeColor(raw string) (string, error) {
	color := strings.TrimSpace(raw)
	if color == "" {
		return DefaultColor, nil
	}
	if !hexColorPattern.MatchString(color) {
		return "", fmt.Errorf("%w: 项目颜色须为 6 位十六进制色值（如 #c97b4b）", ErrInvalidInput)
	}
	return strings.ToLower(color), nil
}

func normalizeIcon(raw string) (string, error) {
	icon := strings.TrimSpace(raw)
	if icon == "" {
		return DefaultIcon, nil
	}
	if len([]rune(icon)) > 32 {
		return "", fmt.Errorf("%w: 图标标识不能超过 32 个字符", ErrInvalidInput)
	}
	return icon, nil
}

func optionalInviteCode(raw string) *string {
	if raw == "" {
		return nil
	}
	copyVal := raw
	return &copyVal
}
