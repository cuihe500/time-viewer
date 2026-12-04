package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/ai"
	"github.com/cuihe500/time-viewer/server/internal/auth"
	"github.com/cuihe500/time-viewer/server/internal/config"
	"github.com/cuihe500/time-viewer/server/internal/db"
	"github.com/cuihe500/time-viewer/server/internal/httpx"
	"github.com/cuihe500/time-viewer/server/internal/item"
	"github.com/cuihe500/time-viewer/server/internal/people"
	"github.com/cuihe500/time-viewer/server/internal/phase3"
	"github.com/cuihe500/time-viewer/server/internal/project"
	"github.com/cuihe500/time-viewer/server/internal/realtime"
	"github.com/cuihe500/time-viewer/server/internal/reminder"
	"github.com/cuihe500/time-viewer/server/internal/webui"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Version is injected at build time via -ldflags "-X main.Version=...".
var Version = "0.3.0-dev"

func main() {
	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	slog.SetDefault(logger)

	if err := run(context.Background(), logger); err != nil {
		logger.Error("server exited with error", "error", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, logger *slog.Logger) error {
	cfg, err := config.Load(Version)
	if err != nil {
		return err
	}

	if err := os.MkdirAll(cfg.StorageDir, 0o755); err != nil {
		return err
	}

	var pool *pgxpool.Pool
	if cfg.DatabaseURL != "" {
		pool, err = db.Connect(ctx, cfg.DatabaseURL)
		if err != nil {
			return err
		}
		defer pool.Close()

		logger.Info("connected to PostgreSQL, running embedded goose migrations")
		if err := db.Migrate(ctx, pool); err != nil {
			return err
		}
		logger.Info("database migrations up to date")
	} else {
		logger.Warn("DATABASE_URL is not set; starting in development mode without PostgreSQL")
	}

	var (
		pinger      httpx.DBPinger
		authSvc     *auth.Service
		projectSvc  *project.Service
		itemSvc     *item.Service
		aiSvc       *ai.Service
		reminderSvc *reminder.Service
		peopleSvc   *people.Service
		phase3Svc   *phase3.Service
		realtimeHub = realtime.NewHub()
	)
	if pool != nil {
		pinger = pool
		authSvc = auth.NewService(pool, auth.Options{
			AllowOpenRegister: cfg.AllowOpenRegister,
			SessionTTL:        cfg.SessionTTL,
			CookieSecure:      cfg.CookieSecure,
		})
		projectSvc = project.NewService(pool)
		itemSvc = item.NewService(pool)

		var defaultLLM, defaultVLM, defaultSTT *ai.ResolvedProviderConfig
		if cfg.DefaultLLM.BaseURL != "" && cfg.DefaultLLM.Model != "" {
			defaultLLM = &ai.ResolvedProviderConfig{
				BaseURL: cfg.DefaultLLM.BaseURL,
				Model:   cfg.DefaultLLM.Model,
				APIKey:  cfg.DefaultLLM.APIKey,
			}
		}
		if cfg.DefaultVLM.BaseURL != "" && cfg.DefaultVLM.Model != "" {
			defaultVLM = &ai.ResolvedProviderConfig{
				BaseURL: cfg.DefaultVLM.BaseURL,
				Model:   cfg.DefaultVLM.Model,
				APIKey:  cfg.DefaultVLM.APIKey,
			}
		}
		if cfg.DefaultSTT.BaseURL != "" && cfg.DefaultSTT.Model != "" {
			defaultSTT = &ai.ResolvedProviderConfig{
				BaseURL:  cfg.DefaultSTT.BaseURL,
				Model:    cfg.DefaultSTT.Model,
				APIKey:   cfg.DefaultSTT.APIKey,
				Language: cfg.DefaultSTT.Language,
			}
		}
		aiSvc = ai.NewService(pool, itemSvc, ai.Options{
			AppSecret:       cfg.AppSecret,
			StorageDir:      cfg.StorageDir,
			DefaultTimezone: cfg.Timezone,
			DefaultLLM:      defaultLLM,
			DefaultVLM:      defaultVLM,
			DefaultSTT:      defaultSTT,
		})
		reminderSvc = reminder.NewService(pool, reminder.Options{
			AppSecret: cfg.AppSecret,
			Logger:    logger,
		})
		peopleSvc = people.NewService(pool, itemSvc)
		phase3Svc = phase3.NewService(pool, itemSvc, aiSvc, reminderSvc, phase3.Options{
			AppSecret:       cfg.AppSecret,
			DefaultTimezone: cfg.Timezone,
			Logger:          logger,
		})

		itemSvc.SetEventHook(func(evCtx context.Context, ev item.DomainEvent) {
			actorID := ev.ActorID
			realtimeHub.PublishProjectEvent(evCtx, pool, ev.ProjectID, realtime.Event{
				Type:      ev.Type,
				ItemID:    ev.ItemID,
				ActorID:   &actorID,
				ActorName: ev.ActorName,
				Summary:   ev.Summary,
			})
			if ev.IsShared && ev.NotifyCollab && ev.ItemID != nil && ev.ActorID != uuid.Nil {
				msg := ev.Summary
				if ev.ActorName != "" {
					msg = ev.ActorName + " " + ev.Summary
				}
				go func(aid, pid, iid uuid.UUID, m string) {
					nCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
					defer cancel()
					reminderSvc.NotifyCollaborators(nCtx, aid, pid, iid, m)
				}(ev.ActorID, ev.ProjectID, *ev.ItemID, msg)
			}
		})
		projectSvc.SetEventHook(func(evCtx context.Context, ev project.DomainEvent) {
			actorID := ev.ActorID
			realtimeHub.PublishProjectEvent(evCtx, pool, ev.ProjectID, realtime.Event{
				Type:      ev.Type,
				ActorID:   &actorID,
				ActorName: ev.ActorName,
				Summary:   ev.Summary,
			})
		})
	}

	router := httpx.NewRouter(httpx.RouterDeps{
		Version:    cfg.Version,
		DB:         pinger,
		Auth:       authSvc,
		Project:    projectSvc,
		Item:       itemSvc,
		AI:         aiSvc,
		Reminder:   reminderSvc,
		People:     peopleSvc,
		Phase3:     phase3Svc,
		Realtime:   realtimeHub,
		WebHandler: webui.Handler(),
	})

	srv := &http.Server{
		Addr:              cfg.Addr(),
		Handler:           router,
		ReadHeaderTimeout: 10 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() {
		logger.Info("time-viewer server listening", "addr", cfg.Addr(), "env", cfg.Env, "version", cfg.Version)
		if serveErr := srv.ListenAndServe(); serveErr != nil && !errors.Is(serveErr, http.ErrServerClosed) {
			errCh <- serveErr
		}
		close(errCh)
	}()

	sigCtx, stop := signal.NotifyContext(ctx, syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	if reminderSvc != nil {
		go reminderSvc.StartScheduler(sigCtx, 30*time.Second)
	}
	if phase3Svc != nil {
		go phase3Svc.StartBriefScheduler(sigCtx, time.Minute)
	}

	select {
	case err := <-errCh:
		return err
	case <-sigCtx.Done():
		logger.Info("shutdown signal received, draining connections")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		return srv.Shutdown(shutdownCtx)
	}
}
