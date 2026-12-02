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

	"github.com/cuihe500/time-viewer/server/internal/auth"
	"github.com/cuihe500/time-viewer/server/internal/config"
	"github.com/cuihe500/time-viewer/server/internal/db"
	"github.com/cuihe500/time-viewer/server/internal/httpx"
	"github.com/cuihe500/time-viewer/server/internal/item"
	"github.com/cuihe500/time-viewer/server/internal/project"
	"github.com/cuihe500/time-viewer/server/internal/webui"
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
		pinger     httpx.DBPinger
		authSvc    *auth.Service
		projectSvc *project.Service
		itemSvc    *item.Service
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
	}

	router := httpx.NewRouter(httpx.RouterDeps{
		Version:    cfg.Version,
		DB:         pinger,
		Auth:       authSvc,
		Project:    projectSvc,
		Item:       itemSvc,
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
