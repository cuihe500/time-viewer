package httpx

import (
	"context"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
)

// DBPinger checks external PostgreSQL availability.
type DBPinger interface {
	Ping(ctx context.Context) error
}

// RouterDeps groups dependencies required to assemble the HTTP router.
type RouterDeps struct {
	Version    string
	DB         DBPinger
	WebHandler http.Handler
}

// HealthResponse matches docs/openapi.yaml#/components/schemas/HealthResponse.
type HealthResponse struct {
	Status    string    `json:"status"`
	Version   string    `json:"version"`
	Database  string    `json:"database"`
	Timestamp time.Time `json:"timestamp"`
}

// NewRouter constructs the chi HTTP router with API routes and embedded SPA fallback.
func NewRouter(deps RouterDeps) http.Handler {
	r := chi.NewRouter()

	r.Use(middleware.RequestID)
	r.Use(middleware.RealIP)
	r.Use(middleware.Recoverer)
	r.Use(middleware.Timeout(60 * time.Second))

	r.Route("/api/v1", func(api chi.Router) {
		api.Get("/health", handleHealth(deps))

		api.NotFound(func(w http.ResponseWriter, r *http.Request) {
			WriteError(w, http.StatusNotFound, "NOT_FOUND", "API endpoint not found")
		})
		api.MethodNotAllowed(func(w http.ResponseWriter, r *http.Request) {
			WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "HTTP method not allowed")
		})
	})

	if deps.WebHandler != nil {
		r.NotFound(deps.WebHandler.ServeHTTP)
	}

	return r
}

func handleHealth(deps RouterDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		dbStatus := "not_configured"
		overallStatus := "ok"

		if deps.DB != nil {
			pingCtx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
			defer cancel()

			if err := deps.DB.Ping(pingCtx); err != nil {
				WriteError(w, http.StatusServiceUnavailable, "DATABASE_UNAVAILABLE", "database health check failed")
				return
			}
			dbStatus = "connected"
		}

		WriteJSON(w, http.StatusOK, HealthResponse{
			Status:    overallStatus,
			Version:   deps.Version,
			Database:  dbStatus,
			Timestamp: time.Now().UTC(),
		})
	}
}
