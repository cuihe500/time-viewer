package realtime

import (
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"github.com/cuihe500/time-viewer/server/internal/auth"
)

// Handler serves authenticated Server-Sent Events streams.
type Handler struct {
	hub               *Hub
	heartbeatInterval time.Duration
}

// NewHandler creates an SSE HTTP handler with a 25-second proxy-friendly heartbeat.
func NewHandler(hub *Hub) *Handler {
	return &Handler{
		hub:               hub,
		heartbeatInterval: 25 * time.Second,
	}
}

// HandleStream handles GET /api/v1/events/stream.
func (h *Handler) HandleStream(w http.ResponseWriter, r *http.Request) {
	if h.hub == nil {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusServiceUnavailable)
		_, _ = w.Write([]byte(`{"code":"REALTIME_UNAVAILABLE","message":"实时同步服务未启用"}`))
		return
	}
	user, ok := auth.UserFromContext(r.Context())
	if !ok {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"code":"UNAUTHORIZED","message":"未登录"}`))
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte(`{"code":"STREAM_UNSUPPORTED","message":"当前响应不支持 SSE 流式推送"}`))
		return
	}

	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)

	ch, unsubscribe := h.hub.Subscribe(user.ID)
	defer unsubscribe()

	// Emit initial connected handshake event immediately so client EventSource opens cleanly.
	initEv := Event{
		ID:         "init",
		Type:       EventConnected,
		ActorID:    &user.ID,
		ActorName:  user.DisplayName,
		OccurredAt: time.Now().UTC(),
	}
	writeSSEEvent(w, initEv)
	flusher.Flush()

	interval := h.heartbeatInterval
	if interval <= 0 {
		interval = 25 * time.Second
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-r.Context().Done():
			return
		case ev := <-ch:
			writeSSEEvent(w, ev)
			flusher.Flush()
		case <-ticker.C:
			_, _ = fmt.Fprint(w, ": ping\n\n")
			flusher.Flush()
		}
	}
}

func writeSSEEvent(w http.ResponseWriter, ev Event) {
	payload, err := json.Marshal(ev)
	if err != nil {
		return
	}
	if ev.ID != "" {
		_, _ = fmt.Fprintf(w, "id: %s\n", ev.ID)
	}
	_, _ = fmt.Fprintf(w, "event: %s\n", ev.Type)
	_, _ = fmt.Fprintf(w, "data: %s\n\n", payload)
}
