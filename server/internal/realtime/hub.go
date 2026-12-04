package realtime

import (
	"context"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	EventConnected           = "connected"
	EventItemCreated         = "item.created"
	EventItemUpdated         = "item.updated"
	EventItemDeleted         = "item.deleted"
	EventItemRescheduled     = "item.rescheduled"
	EventCommentCreated      = "comment.created"
	EventDependencyChanged   = "dependency.changed"
	EventProjectUpdated      = "project.updated"
	EventProjectMemberJoined = "project.member_joined"
)

// Event represents a real-time workspace update delivered over SSE.
type Event struct {
	ID         string     `json:"id"`
	Type       string     `json:"type"`
	ProjectID  *uuid.UUID `json:"project_id,omitempty"`
	ItemID     *uuid.UUID `json:"item_id,omitempty"`
	ActorID    *uuid.UUID `json:"actor_id,omitempty"`
	ActorName  string     `json:"actor_name,omitempty"`
	Summary    string     `json:"summary,omitempty"`
	OccurredAt time.Time  `json:"occurred_at"`
}

// Hub is an in-memory, concurrency-safe pub/sub broker keyed by user ID.
// It keeps zero external dependencies (no Redis/MQ required for single-instance deployment).
type Hub struct {
	mu      sync.RWMutex
	clients map[uuid.UUID]map[chan Event]struct{}
	bufSize int
}

// NewHub constructs an SSE Hub.
func NewHub() *Hub {
	return &Hub{
		clients: make(map[uuid.UUID]map[chan Event]struct{}),
		bufSize: 32,
	}
}

// Subscribe registers a new SSE listener for userID and returns the event channel plus cleanup func.
func (h *Hub) Subscribe(userID uuid.UUID) (<-chan Event, func()) {
	ch := make(chan Event, h.bufSize)

	h.mu.Lock()
	if h.clients[userID] == nil {
		h.clients[userID] = make(map[chan Event]struct{})
	}
	h.clients[userID][ch] = struct{}{}
	h.mu.Unlock()

	var once sync.Once
	unsubscribe := func() {
		once.Do(func() {
			h.mu.Lock()
			if set, ok := h.clients[userID]; ok {
				delete(set, ch)
				if len(set) == 0 {
					delete(h.clients, userID)
				}
			}
			h.mu.Unlock()
		})
	}
	return ch, unsubscribe
}

// PublishToUsers non-blockingly delivers ev to all connected clients of the given userIDs.
func (h *Hub) PublishToUsers(userIDs []uuid.UUID, ev Event) {
	if len(userIDs) == 0 {
		return
	}
	if ev.ID == "" {
		ev.ID = uuid.NewString()
	}
	if ev.OccurredAt.IsZero() {
		ev.OccurredAt = time.Now().UTC()
	}

	seen := make(map[uuid.UUID]struct{}, len(userIDs))
	h.mu.RLock()
	defer h.mu.RUnlock()

	for _, uid := range userIDs {
		if _, dup := seen[uid]; dup {
			continue
		}
		seen[uid] = struct{}{}
		for ch := range h.clients[uid] {
			select {
			case ch <- ev:
			default:
				// Slow consumer: drop event rather than blocking publishers.
			}
		}
	}
}

// PublishProjectEvent resolves current project members from PostgreSQL and broadcasts strictly to them.
func (h *Hub) PublishProjectEvent(ctx context.Context, pool *pgxpool.Pool, projectID uuid.UUID, ev Event) {
	if h == nil || pool == nil || projectID == uuid.Nil {
		return
	}
	qCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()

	rows, err := pool.Query(qCtx, `SELECT user_id FROM project_members WHERE project_id = $1`, projectID)
	if err != nil {
		return
	}
	defer rows.Close()

	memberIDs := make([]uuid.UUID, 0, 4)
	for rows.Next() {
		var uid uuid.UUID
		if scanErr := rows.Scan(&uid); scanErr == nil {
			memberIDs = append(memberIDs, uid)
		}
	}
	if len(memberIDs) == 0 {
		return
	}
	pid := projectID
	ev.ProjectID = &pid
	h.PublishToUsers(memberIDs, ev)
}

// ActiveConnections returns the total number of live SSE client channels.
func (h *Hub) ActiveConnections() int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	total := 0
	for _, set := range h.clients {
		total += len(set)
	}
	return total
}
