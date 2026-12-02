package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/db/sqlcgen"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

const (
	RoleAdmin  = "admin"
	RoleMember = "member"

	DefaultPersonalProjectName  = "个人日常"
	DefaultPersonalProjectColor = "#c97b4b"
	DefaultPersonalProjectIcon  = "home"
)

var (
	ErrInvalidInput       = errors.New("invalid input")
	ErrUnauthorized       = errors.New("unauthorized")
	ErrInvalidCredentials = errors.New("invalid username or password")
	ErrForbidden          = errors.New("forbidden")
	ErrConflict           = errors.New("username already exists")
	ErrInviteRequired     = errors.New("system invite code is required")
	ErrInvalidInvite      = errors.New("invite code is invalid or expired")
)

var usernamePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{2,31}$`)

var warmAvatarPalette = []string{
	"#c97b4b",
	"#6cb095",
	"#9b88cf",
	"#d6b472",
	"#6fa6cc",
	"#df7b70",
}

// Options configures authentication behavior.
type Options struct {
	AllowOpenRegister bool
	SessionTTL        time.Duration
	CookieSecure      bool
}

// User represents a sanitized authenticated user matching OpenAPI User schema.
type User struct {
	ID          uuid.UUID `json:"id"`
	Username    string    `json:"username"`
	DisplayName string    `json:"display_name"`
	AvatarColor string    `json:"avatar_color"`
	Role        string    `json:"role"`
	CreatedAt   time.Time `json:"created_at"`
}

// Status reports system initialization and open registration status.
type Status struct {
	Initialized  bool `json:"initialized"`
	OpenRegister bool `json:"open_register"`
}

// RegisterInput contains validated user registration parameters.
type RegisterInput struct {
	Username    string `json:"username"`
	DisplayName string `json:"display_name"`
	Password    string `json:"password"`
	InviteCode  string `json:"invite_code"`
}

// LoginInput contains login credentials.
type LoginInput struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

// SystemInvite represents a one-time registration invite issued by an admin.
type SystemInvite struct {
	ID                uuid.UUID  `json:"id"`
	Code              string     `json:"code"`
	Note              string     `json:"note"`
	CreatedBy         uuid.UUID  `json:"created_by"`
	UsedBy            *uuid.UUID `json:"used_by"`
	UsedByUsername    *string    `json:"used_by_username"`
	UsedByDisplayName *string    `json:"used_by_display_name"`
	ExpiresAt         time.Time  `json:"expires_at"`
	UsedAt            *time.Time `json:"used_at"`
	CreatedAt         time.Time  `json:"created_at"`
}

// Service implements lightweight account authentication, sessions, and system invites.
type Service struct {
	pool    *pgxpool.Pool
	queries *sqlcgen.Queries
	opts    Options
}

// NewService creates a new auth Service backed by PostgreSQL.
func NewService(pool *pgxpool.Pool, opts Options) *Service {
	if opts.SessionTTL <= 0 {
		opts.SessionTTL = 720 * time.Hour
	}
	var q *sqlcgen.Queries
	if pool != nil {
		q = sqlcgen.New(pool)
	}
	return &Service{
		pool:    pool,
		queries: q,
		opts:    opts,
	}
}

// CookieSecure reports whether session cookies should carry the Secure attribute.
func (s *Service) CookieSecure() bool {
	return s.opts.CookieSecure
}

// SessionTTL returns the configured session lifetime.
func (s *Service) SessionTTL() time.Duration {
	return s.opts.SessionTTL
}

// NormalizeUsername trims spaces and lowercases usernames.
func NormalizeUsername(raw string) string {
	return strings.ToLower(strings.TrimSpace(raw))
}

// ValidateUsername checks whether a normalized username conforms to policy.
func ValidateUsername(username string) error {
	if !usernamePattern.MatchString(username) {
		return fmt.Errorf("%w: 用户名须为 3-32 位字母、数字、下划线或连字符，且以字母或数字开头", ErrInvalidInput)
	}
	return nil
}

// Status returns whether the first admin account has been initialized.
func (s *Service) Status(ctx context.Context) (Status, error) {
	if s.pool == nil {
		return Status{}, fmt.Errorf("database not configured")
	}
	count, err := s.queries.CountUsers(ctx)
	if err != nil {
		return Status{}, fmt.Errorf("count users: %w", err)
	}
	return Status{
		Initialized:  count > 0,
		OpenRegister: s.opts.AllowOpenRegister,
	}, nil
}

// Register creates a user, initializes their default personal space, and opens a session.
func (s *Service) Register(ctx context.Context, input RegisterInput) (User, string, error) {
	if s.pool == nil {
		return User{}, "", fmt.Errorf("database not configured")
	}

	username := NormalizeUsername(input.Username)
	if err := ValidateUsername(username); err != nil {
		return User{}, "", err
	}

	displayName := strings.TrimSpace(input.DisplayName)
	if displayName == "" || len([]rune(displayName)) > 40 {
		return User{}, "", fmt.Errorf("%w: 昵称长度须为 1-40 个字符", ErrInvalidInput)
	}

	if len(input.Password) < 8 || len(input.Password) > 128 {
		return User{}, "", fmt.Errorf("%w: 密码长度须为 8-128 位", ErrInvalidInput)
	}

	passwordHash, err := bcrypt.GenerateFromPassword([]byte(input.Password), bcrypt.DefaultCost)
	if err != nil {
		return User{}, "", fmt.Errorf("hash password: %w", err)
	}

	rawToken, tokenHash, err := generateSessionToken()
	if err != nil {
		return User{}, "", fmt.Errorf("generate session token: %w", err)
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return User{}, "", fmt.Errorf("begin register tx: %w", err)
	}
	defer func() {
		_ = tx.Rollback(ctx)
	}()

	qtx := s.queries.WithTx(tx)
	if err := qtx.AcquireRegistrationLock(ctx); err != nil {
		return User{}, "", fmt.Errorf("acquire registration lock: %w", err)
	}

	count, err := qtx.CountUsers(ctx)
	if err != nil {
		return User{}, "", fmt.Errorf("count users in tx: %w", err)
	}

	role := RoleMember
	inviteCode := strings.ToUpper(strings.TrimSpace(input.InviteCode))
	needInvite := false
	if count == 0 {
		role = RoleAdmin
	} else if !s.opts.AllowOpenRegister {
		if inviteCode == "" {
			return User{}, "", ErrInviteRequired
		}
		needInvite = true
	} else if inviteCode != "" {
		needInvite = true
	}

	avatarColor := pickAvatarColor(username)
	created, err := qtx.CreateUser(ctx, sqlcgen.CreateUserParams{
		Username:     username,
		DisplayName:  displayName,
		AvatarColor:  avatarColor,
		Role:         role,
		PasswordHash: string(passwordHash),
	})
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return User{}, "", ErrConflict
		}
		return User{}, "", fmt.Errorf("create user: %w", err)
	}

	if needInvite {
		usedBy := created.ID
		if _, err := qtx.ConsumeSystemInvite(ctx, sqlcgen.ConsumeSystemInviteParams{
			UsedBy: &usedBy,
			Code:   inviteCode,
		}); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return User{}, "", ErrInvalidInvite
			}
			return User{}, "", fmt.Errorf("consume system invite: %w", err)
		}
	}

	defaultProj, err := qtx.CreateProject(ctx, sqlcgen.CreateProjectParams{
		Name:       DefaultPersonalProjectName,
		Color:      DefaultPersonalProjectColor,
		Icon:       DefaultPersonalProjectIcon,
		IsShared:   false,
		IsDefault:  true,
		OwnerID:    created.ID,
		InviteCode: nil,
	})
	if err != nil {
		return User{}, "", fmt.Errorf("create default personal project: %w", err)
	}

	if err := qtx.AddProjectMember(ctx, sqlcgen.AddProjectMemberParams{
		ProjectID: defaultProj.ID,
		UserID:    created.ID,
		Role:      "owner",
	}); err != nil {
		return User{}, "", fmt.Errorf("add default project owner membership: %w", err)
	}

	expiresAt := time.Now().UTC().Add(s.opts.SessionTTL)
	if _, err := qtx.CreateSession(ctx, sqlcgen.CreateSessionParams{
		UserID:    created.ID,
		TokenHash: tokenHash,
		ExpiresAt: expiresAt,
	}); err != nil {
		return User{}, "", fmt.Errorf("create session: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return User{}, "", fmt.Errorf("commit register tx: %w", err)
	}

	return User{
		ID:          created.ID,
		Username:    created.Username,
		DisplayName: created.DisplayName,
		AvatarColor: created.AvatarColor,
		Role:        created.Role,
		CreatedAt:   created.CreatedAt,
	}, rawToken, nil
}

// Login verifies credentials and creates a new session.
func (s *Service) Login(ctx context.Context, input LoginInput) (User, string, error) {
	if s.pool == nil {
		return User{}, "", fmt.Errorf("database not configured")
	}

	username := NormalizeUsername(input.Username)
	if username == "" || input.Password == "" {
		return User{}, "", fmt.Errorf("%w: 请填写用户名和密码", ErrInvalidInput)
	}

	row, err := s.queries.GetUserByUsername(ctx, username)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return User{}, "", ErrInvalidCredentials
		}
		return User{}, "", fmt.Errorf("get user by username: %w", err)
	}

	if err := bcrypt.CompareHashAndPassword([]byte(row.PasswordHash), []byte(input.Password)); err != nil {
		return User{}, "", ErrInvalidCredentials
	}

	rawToken, tokenHash, err := generateSessionToken()
	if err != nil {
		return User{}, "", fmt.Errorf("generate session token: %w", err)
	}

	expiresAt := time.Now().UTC().Add(s.opts.SessionTTL)
	if _, err := s.queries.CreateSession(ctx, sqlcgen.CreateSessionParams{
		UserID:    row.ID,
		TokenHash: tokenHash,
		ExpiresAt: expiresAt,
	}); err != nil {
		return User{}, "", fmt.Errorf("create login session: %w", err)
	}

	return User{
		ID:          row.ID,
		Username:    row.Username,
		DisplayName: row.DisplayName,
		AvatarColor: row.AvatarColor,
		Role:        row.Role,
		CreatedAt:   row.CreatedAt,
	}, rawToken, nil
}

// Authenticate validates a raw session token and returns the associated user.
func (s *Service) Authenticate(ctx context.Context, rawToken string) (User, error) {
	if s.pool == nil {
		return User{}, fmt.Errorf("database not configured")
	}
	trimmed := strings.TrimSpace(rawToken)
	if trimmed == "" {
		return User{}, ErrUnauthorized
	}

	row, err := s.queries.GetSessionWithUser(ctx, hashSessionToken(trimmed))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return User{}, ErrUnauthorized
		}
		return User{}, fmt.Errorf("get session with user: %w", err)
	}

	_ = s.queries.TouchSession(ctx, row.SessionID)

	return User{
		ID:          row.ID,
		Username:    row.Username,
		DisplayName: row.DisplayName,
		AvatarColor: row.AvatarColor,
		Role:        row.Role,
		CreatedAt:   row.CreatedAt,
	}, nil
}

// Logout revokes the given session token if present.
func (s *Service) Logout(ctx context.Context, rawToken string) error {
	if s.pool == nil || strings.TrimSpace(rawToken) == "" {
		return nil
	}
	if err := s.queries.DeleteSessionByTokenHash(ctx, hashSessionToken(strings.TrimSpace(rawToken))); err != nil {
		return fmt.Errorf("delete session: %w", err)
	}
	return nil
}

// CreateSystemInvite creates a one-time registration invite code (admin only).
func (s *Service) CreateSystemInvite(ctx context.Context, actor User, note string, expiresInHours int) (SystemInvite, error) {
	if s.pool == nil {
		return SystemInvite{}, fmt.Errorf("database not configured")
	}
	if actor.Role != RoleAdmin {
		return SystemInvite{}, ErrForbidden
	}

	trimmedNote := strings.TrimSpace(note)
	if len([]rune(trimmedNote)) > 80 {
		return SystemInvite{}, fmt.Errorf("%w: 备注不能超过 80 个字符", ErrInvalidInput)
	}

	if expiresInHours == 0 {
		expiresInHours = 168
	}
	if expiresInHours < 1 || expiresInHours > 720 {
		return SystemInvite{}, fmt.Errorf("%w: 邀请码有效期须在 1-720 小时之间", ErrInvalidInput)
	}

	code, err := GenerateReadableCode("TV")
	if err != nil {
		return SystemInvite{}, fmt.Errorf("generate system invite code: %w", err)
	}

	created, err := s.queries.CreateSystemInvite(ctx, sqlcgen.CreateSystemInviteParams{
		Code:      code,
		Note:      trimmedNote,
		CreatedBy: actor.ID,
		ExpiresAt: time.Now().UTC().Add(time.Duration(expiresInHours) * time.Hour),
	})
	if err != nil {
		return SystemInvite{}, fmt.Errorf("insert system invite: %w", err)
	}

	return SystemInvite{
		ID:        created.ID,
		Code:      created.Code,
		Note:      created.Note,
		CreatedBy: created.CreatedBy,
		UsedBy:    created.UsedBy,
		ExpiresAt: created.ExpiresAt,
		UsedAt:    created.UsedAt,
		CreatedAt: created.CreatedAt,
	}, nil
}

// ListSystemInvites returns recent system registration invites (admin only).
func (s *Service) ListSystemInvites(ctx context.Context, actor User) ([]SystemInvite, error) {
	if s.pool == nil {
		return nil, fmt.Errorf("database not configured")
	}
	if actor.Role != RoleAdmin {
		return nil, ErrForbidden
	}

	rows, err := s.queries.ListSystemInvites(ctx)
	if err != nil {
		return nil, fmt.Errorf("list system invites: %w", err)
	}

	invites := make([]SystemInvite, 0, len(rows))
	for _, r := range rows {
		invites = append(invites, SystemInvite{
			ID:                r.ID,
			Code:              r.Code,
			Note:              r.Note,
			CreatedBy:         r.CreatedBy,
			UsedBy:            r.UsedBy,
			UsedByUsername:    r.UsedByUsername,
			UsedByDisplayName: r.UsedByDisplayName,
			ExpiresAt:         r.ExpiresAt,
			UsedAt:            r.UsedAt,
			CreatedAt:         r.CreatedAt,
		})
	}
	return invites, nil
}

func generateSessionToken() (string, string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", "", err
	}
	raw := base64.RawURLEncoding.EncodeToString(buf)
	return raw, hashSessionToken(raw), nil
}

func hashSessionToken(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

// GenerateReadableCode produces an uppercase human-readable invite code (e.g. TV-XXXX-XXXX-XXXX).
func GenerateReadableCode(prefix string) (string, error) {
	const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
	buf := make([]byte, 12)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	chars := make([]byte, 12)
	for i, b := range buf {
		chars[i] = alphabet[int(b)%len(alphabet)]
	}
	return fmt.Sprintf("%s-%s-%s-%s", prefix, string(chars[0:4]), string(chars[4:8]), string(chars[8:12])), nil
}

func pickAvatarColor(seed string) string {
	sum := sha256.Sum256([]byte(seed))
	return warmAvatarPalette[int(sum[0])%len(warmAvatarPalette)]
}
