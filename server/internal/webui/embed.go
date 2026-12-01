package webui

import (
	"embed"
	"io/fs"
	"net/http"
	"path"
	"strings"
)

//go:embed all:dist
var embeddedDist embed.FS

// Handler serves the embedded Vite SPA bundle with client-side history fallback.
// If the frontend bundle has not been built into dist/ yet (e.g. local dev mode
// with Vite running separately), it returns a helpful plain-text hint.
func Handler() http.Handler {
	sub, err := fs.Sub(embeddedDist, "dist")
	if err != nil {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			http.Error(w, "embedded web assets unavailable", http.StatusInternalServerError)
		})
	}
	return NewSPAHandler(sub)
}

// NewSPAHandler builds an HTTP handler serving static files from rootFS
// and falling back to index.html for client-side routes.
func NewSPAHandler(rootFS fs.FS) http.Handler {
	fileServer := http.FileServer(http.FS(rootFS))

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}

		cleanPath := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		if cleanPath != "" {
			if f, err := rootFS.Open(cleanPath); err == nil {
				stat, statErr := f.Stat()
				_ = f.Close()
				if statErr == nil && !stat.IsDir() {
					fileServer.ServeHTTP(w, r)
					return
				}
			}
		}

		indexBytes, err := fs.ReadFile(rootFS, "index.html")
		if err != nil {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte("time-viewer API server is running.\nFrontend bundle not embedded yet — run `make dev-web` for development or `make build` for single-binary production build.\n"))
			return
		}

		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(indexBytes)
	})
}
