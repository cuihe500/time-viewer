package phase3

import (
	"errors"
	"log/slog"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/ai"
	"github.com/cuihe500/time-viewer/server/internal/db/sqlcgen"
	"github.com/cuihe500/time-viewer/server/internal/item"
	"github.com/cuihe500/time-viewer/server/internal/reminder"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	ErrInvalidInput = errors.New("invalid input")
	ErrNotFound     = errors.New("resource not found")
)

// Options configures Phase 3 efficiency services (iCal, Daily Brief, Light Review).
type Options struct {
	AppSecret       string
	DefaultTimezone string
	Clock           func() time.Time
	Logger          *slog.Logger
}

// Service manages iCal read-only subscriptions, AI Daily Brief scheduling/preview, and Personal Light Review.
type Service struct {
	pool            *pgxpool.Pool
	queries         *sqlcgen.Queries
	items           *item.Service
	aiSvc           *ai.Service
	reminderSvc     *reminder.Service
	box             *ai.SecretBox
	defaultTimezone string
	clock           func() time.Time
	logger          *slog.Logger
}

// NewService creates a new Phase 3 Service.
func NewService(
	pool *pgxpool.Pool,
	itemSvc *item.Service,
	aiSvc *ai.Service,
	reminderSvc *reminder.Service,
	opts Options,
) *Service {
	var q *sqlcgen.Queries
	if pool != nil {
		q = sqlcgen.New(pool)
	}
	tz := opts.DefaultTimezone
	if tz == "" {
		tz = "Asia/Shanghai"
	}
	clk := opts.Clock
	if clk == nil {
		clk = time.Now
	}
	log := opts.Logger
	if log == nil {
		log = slog.Default()
	}
	return &Service{
		pool:            pool,
		queries:         q,
		items:           itemSvc,
		aiSvc:           aiSvc,
		reminderSvc:     reminderSvc,
		box:             ai.NewSecretBox(opts.AppSecret),
		defaultTimezone: tz,
		clock:           clk,
		logger:          log,
	}
}

func resolveLocation(tz, fallback string) *time.Location {
	for _, cand := range []string{tz, fallback, "Asia/Shanghai"} {
		if cand != "" {
			if loc, err := time.LoadLocation(cand); err == nil {
				return loc
			}
		}
	}
	return time.FixedZone("Asia/Shanghai", 8*3600)
}
