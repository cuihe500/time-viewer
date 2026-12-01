package httpx

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/fstest"

	"github.com/cuihe500/time-viewer/server/internal/webui"
)

type stubPinger struct {
	err error
}

func (s stubPinger) Ping(_ context.Context) error {
	return s.err
}

func TestHealthEndpoint(t *testing.T) {
	tests := []struct {
		name       string
		db         DBPinger
		wantStatus int
		wantDB     string
		wantCode   string
	}{
		{
			name:       "db not configured returns ok",
			db:         nil,
			wantStatus: http.StatusOK,
			wantDB:     "not_configured",
		},
		{
			name:       "db connected returns ok",
			db:         stubPinger{err: nil},
			wantStatus: http.StatusOK,
			wantDB:     "connected",
		},
		{
			name:       "db failure returns 503 error response",
			db:         stubPinger{err: errors.New("connection refused")},
			wantStatus: http.StatusServiceUnavailable,
			wantCode:   "DATABASE_UNAVAILABLE",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			router := NewRouter(RouterDeps{
				Version: "0.1.0-test",
				DB:      tc.db,
			})

			req := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)

			if rec.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d; body = %s", rec.Code, tc.wantStatus, rec.Body.String())
			}

			if tc.wantCode != "" {
				var errResp ErrorResponse
				if err := json.Unmarshal(rec.Body.Bytes(), &errResp); err != nil {
					t.Fatalf("decode error response: %v", err)
				}
				if errResp.Code != tc.wantCode {
					t.Errorf("code = %q, want %q", errResp.Code, tc.wantCode)
				}
				return
			}

			var resp HealthResponse
			if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
				t.Fatalf("decode health response: %v", err)
			}
			if resp.Status != "ok" {
				t.Errorf("status = %q, want ok", resp.Status)
			}
			if resp.Database != tc.wantDB {
				t.Errorf("database = %q, want %q", resp.Database, tc.wantDB)
			}
			if resp.Version != "0.1.0-test" {
				t.Errorf("version = %q, want 0.1.0-test", resp.Version)
			}
		})
	}
}

func TestAPINotFoundAndSPAFallback(t *testing.T) {
	mockFS := fstest.MapFS{
		"index.html": {Data: []byte("<!doctype html><html><body>time-viewer-spa</body></html>")},
		"assets/app.js": {
			Data: []byte("console.log('ok')"),
		},
	}

	router := NewRouter(RouterDeps{
		Version:    "0.1.0-test",
		WebHandler: webui.NewSPAHandler(mockFS),
	})

	t.Run("unknown API route returns standardized JSON 404", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/does-not-exist", nil)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)

		if rec.Code != http.StatusNotFound {
			t.Fatalf("status = %d, want 404", rec.Code)
		}
		var errResp ErrorResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &errResp); err != nil {
			t.Fatalf("decode error response: %v", err)
		}
		if errResp.Code != "NOT_FOUND" {
			t.Errorf("code = %q, want NOT_FOUND", errResp.Code)
		}
	})

	t.Run("static asset served directly", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/assets/app.js", nil)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if body := rec.Body.String(); body != "console.log('ok')" {
			t.Errorf("body = %q, want js asset", body)
		}
	})

	t.Run("client route falls back to index.html", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/gantt/hangzhou", nil)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if body := rec.Body.String(); body != "<!doctype html><html><body>time-viewer-spa</body></html>" {
			t.Errorf("body = %q, want index.html", body)
		}
	})
}
