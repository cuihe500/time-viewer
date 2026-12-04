package httpx

import (
	"context"
	"net/http"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/ai"
	"github.com/cuihe500/time-viewer/server/internal/auth"
	"github.com/cuihe500/time-viewer/server/internal/item"
	"github.com/cuihe500/time-viewer/server/internal/people"
	"github.com/cuihe500/time-viewer/server/internal/phase3"
	"github.com/cuihe500/time-viewer/server/internal/project"
	"github.com/cuihe500/time-viewer/server/internal/realtime"
	"github.com/cuihe500/time-viewer/server/internal/reminder"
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
	Auth       *auth.Service
	Project    *project.Service
	Item       *item.Service
	AI         *ai.Service
	Reminder   *reminder.Service
	People     *people.Service
	Phase3     *phase3.Service
	Realtime   *realtime.Hub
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

	authHandler := auth.NewHandler(deps.Auth)
	projectHandler := project.NewHandler(deps.Project)
	itemHandler := item.NewHandler(deps.Item)
	aiHandler := ai.NewHandler(deps.AI)
	reminderHandler := reminder.NewHandler(deps.Reminder)
	peopleHandler := people.NewHandler(deps.People)
	phase3Handler := phase3.NewHandler(deps.Phase3)
	realtimeHandler := realtime.NewHandler(deps.Realtime)

	r.Route("/api/v1", func(api chi.Router) {
		// SSE stream MUST NOT inherit the 60s REST Timeout middleware so long-lived
		// real-time connections stay open continuously (with 25s heartbeats).
		api.Group(func(sse chi.Router) {
			sse.Use(auth.RequireAuth(deps.Auth))
			sse.Get("/events/stream", realtimeHandler.HandleStream)
		})

		api.Group(func(rest chi.Router) {
			rest.Use(middleware.Timeout(60 * time.Second))
			rest.Get("/health", handleHealth(deps))

			// Public token-authenticated iCal read-only feed
			rest.Get("/ical/{token}", phase3Handler.HandleServeICalFeed)

			// Public auth endpoints
			rest.Route("/auth", func(ar chi.Router) {
				ar.Get("/status", authHandler.HandleStatus)
				ar.Post("/register", authHandler.HandleRegister)
				ar.Post("/login", authHandler.HandleLogin)
				ar.Post("/logout", authHandler.HandleLogout)

				// Authenticated auth endpoints
				ar.Group(func(authed chi.Router) {
					authed.Use(auth.RequireAuth(deps.Auth))
					authed.Get("/me", authHandler.HandleMe)
					authed.Get("/invites", authHandler.HandleListInvites)
					authed.Post("/invites", authHandler.HandleCreateInvite)
				})
			})

			// Authenticated project & item endpoints
			rest.Group(func(authed chi.Router) {
				authed.Use(auth.RequireAuth(deps.Auth))
				authed.Route("/projects", func(pr chi.Router) {
					pr.Get("/", projectHandler.HandleList)
					pr.Post("/", projectHandler.HandleCreate)
					pr.Post("/join", projectHandler.HandleJoin)
					pr.Get("/{projectId}", projectHandler.HandleGet)
					pr.Patch("/{projectId}", projectHandler.HandleUpdate)
					pr.Delete("/{projectId}", projectHandler.HandleDelete)
					pr.Post("/{projectId}/invite-code/rotate", projectHandler.HandleRotateInviteCode)
					pr.Patch("/{projectId}/mute", projectHandler.HandleSetMute)
					pr.Delete("/{projectId}/members/{userId}", projectHandler.HandleRemoveMember)
				})
				authed.Route("/items", func(ir chi.Router) {
					ir.Get("/", itemHandler.HandleList)
					ir.Post("/", itemHandler.HandleCreate)
					ir.Post("/batch", itemHandler.HandleBatch)
					ir.Post("/rrule/preview", itemHandler.HandlePreviewRRule)
					ir.Get("/{itemId}", itemHandler.HandleGet)
					ir.Patch("/{itemId}", itemHandler.HandleUpdate)
					ir.Delete("/{itemId}", itemHandler.HandleDelete)
					ir.Post("/{itemId}/reschedule", itemHandler.HandleReschedule)
					ir.Post("/{itemId}/complete-occurrence", itemHandler.HandleCompleteOccurrence)
					ir.Get("/{itemId}/reminders", reminderHandler.HandleListItemReminders)
					ir.Post("/{itemId}/reminders", reminderHandler.HandleCreateItemReminder)
					ir.Put("/{itemId}/people", peopleHandler.HandleSetItemPeople)
					ir.Post("/{itemId}/comments", itemHandler.HandleCreateComment)
					ir.Delete("/{itemId}/comments/{commentId}", itemHandler.HandleDeleteComment)
				})
				authed.Route("/dependencies", func(dr chi.Router) {
					dr.Get("/", itemHandler.HandleListDependencies)
					dr.Post("/", itemHandler.HandleCreateDependency)
					dr.Delete("/{dependencyId}", itemHandler.HandleDeleteDependency)
				})
				authed.Route("/notification-channels", func(nc chi.Router) {
					nc.Get("/", reminderHandler.HandleListChannels)
					nc.Post("/", reminderHandler.HandleCreateChannel)
					nc.Patch("/{channelId}", reminderHandler.HandleUpdateChannel)
					nc.Delete("/{channelId}", reminderHandler.HandleDeleteChannel)
					nc.Post("/{channelId}/test", reminderHandler.HandleTestChannel)
				})
				authed.Route("/reminders", func(rr chi.Router) {
					rr.Get("/", reminderHandler.HandleListReminders)
					rr.Delete("/{reminderId}", reminderHandler.HandleDeleteReminder)
				})
				authed.Route("/people", func(pr chi.Router) {
					pr.Get("/", peopleHandler.HandleList)
					pr.Post("/", peopleHandler.HandleCreate)
					pr.Patch("/{personId}", peopleHandler.HandleUpdate)
					pr.Delete("/{personId}", peopleHandler.HandleDelete)
					pr.Get("/{personId}/summary", peopleHandler.HandleGetSummary)
					pr.Post("/{personId}/merge", peopleHandler.HandleMerge)
				})
				authed.Route("/ai", func(air chi.Router) {
					air.Get("/providers", aiHandler.HandleListProviders)
					air.Put("/providers/{capability}", aiHandler.HandleUpsertProvider)
					air.Post("/providers/{capability}/test", aiHandler.HandleTestProvider)
					air.Post("/query", aiHandler.HandleNLQuery)
				})
				authed.Route("/captures", func(cr chi.Router) {
					cr.Get("/", aiHandler.HandleListCaptures)
					cr.Post("/text", aiHandler.HandleCreateTextCapture)
					cr.Post("/voice", aiHandler.HandleCreateVoiceCapture)
					cr.Post("/image", aiHandler.HandleCreateImageCapture)
					cr.Post("/update", aiHandler.HandleCreateUpdateCapture)
					cr.Get("/{captureId}", aiHandler.HandleGetCapture)
					cr.Get("/{captureId}/audio", aiHandler.HandleGetCaptureAudio)
					cr.Get("/{captureId}/image", aiHandler.HandleGetCaptureImage)
					cr.Post("/{captureId}/confirm", aiHandler.HandleConfirmCapture)
					cr.Post("/{captureId}/confirm-update", aiHandler.HandleConfirmUpdateCapture)
					cr.Post("/{captureId}/discard", aiHandler.HandleDiscardCapture)
				})
				authed.Route("/ical/tokens", func(icr chi.Router) {
					icr.Get("/", phase3Handler.HandleListICalTokens)
					icr.Post("/", phase3Handler.HandleCreateICalToken)
					icr.Delete("/{tokenId}", phase3Handler.HandleRevokeICalToken)
				})
				authed.Route("/brief", func(br chi.Router) {
					br.Get("/settings", phase3Handler.HandleGetBriefSettings)
					br.Put("/settings", phase3Handler.HandleUpdateBriefSettings)
					br.Post("/preview", phase3Handler.HandlePreviewBrief)
					br.Post("/send-test", phase3Handler.HandleSendTestBrief)
				})
				authed.Route("/review", func(rr chi.Router) {
					rr.Get("/summary", phase3Handler.HandleGetReviewSummary)
					rr.Post("/ai-insight", phase3Handler.HandleReviewAIInsight)
				})
			})
		})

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
