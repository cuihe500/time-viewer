package realtime

import (
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestHubUserIsolationAndMultiTabFanout(t *testing.T) {
	hub := NewHub()
	alice := uuid.New()
	bob := uuid.New()
	charlie := uuid.New()

	aliceTab1, unsubA1 := hub.Subscribe(alice)
	defer unsubA1()
	aliceTab2, unsubA2 := hub.Subscribe(alice)
	defer unsubA2()
	bobCh, unsubB := hub.Subscribe(bob)
	defer unsubB()
	charlieCh, unsubC := hub.Subscribe(charlie)
	defer unsubC()

	if got := hub.ActiveConnections(); got != 4 {
		t.Fatalf("ActiveConnections = %d, want 4", got)
	}

	hub.PublishToUsers([]uuid.UUID{alice, bob, alice}, Event{
		Type:    EventItemUpdated,
		Summary: "更新了共同事项",
	})

	for name, ch := range map[string]<-chan Event{"aliceTab1": aliceTab1, "aliceTab2": aliceTab2, "bob": bobCh} {
		select {
		case ev := <-ch:
			if ev.Type != EventItemUpdated || ev.Summary != "更新了共同事项" || ev.ID == "" {
				t.Fatalf("%s received unexpected event: %#v", name, ev)
			}
		case <-time.After(time.Second):
			t.Fatalf("%s timed out waiting for event", name)
		}
	}

	select {
	case ev := <-charlieCh:
		t.Fatalf("charlie must not receive event, got %#v", ev)
	case <-time.After(80 * time.Millisecond):
	}

	// Ensure duplicate userID in PublishToUsers did not double-send to aliceTab1.
	select {
	case ev := <-aliceTab1:
		t.Fatalf("aliceTab1 should not receive duplicate event: %#v", ev)
	case <-time.After(50 * time.Millisecond):
	}

	unsubA1()
	unsubA1() // idempotent unsubscribe
	if got := hub.ActiveConnections(); got != 3 {
		t.Fatalf("ActiveConnections after unsub = %d, want 3", got)
	}
}

func TestHubSlowConsumerNeverBlocksAndRaceSafe(t *testing.T) {
	hub := NewHub()
	uid := uuid.New()
	_, unsub := hub.Subscribe(uid)
	defer unsub()

	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 25; j++ {
				hub.PublishToUsers([]uuid.UUID{uid}, Event{Type: EventItemCreated})
			}
		}()
	}
	done := make(chan struct{})
	go func() {
		wg.Wait()
		close(done)
	}()

	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("Hub.PublishToUsers blocked on slow consumer")
	}
}
