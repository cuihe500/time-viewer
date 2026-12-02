package auth

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"time"
)

const SessionCookieName = "tv_session"

type contextKey struct{}

// WithUser attaches the authenticated User to a request context.
func WithUser(ctx context.Context, user User) context.Context {
	return context.WithValue(ctx, contextKey{}, user)
}

// UserFromContext extracts the authenticated User from a request context.
func UserFromContext(ctx context.Context) (User, bool) {
	user, ok := ctx.Value(contextKey{}).(User)
	return user, ok
}

// SetSessionCookie writes the HttpOnly session cookie on the response.
func SetSessionCookie(w http.ResponseWriter, rawToken string, ttl time.Duration, secure bool) {
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    rawToken,
		Path:     "/",
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int(ttl.Seconds()),
		Expires:  time.Now().UTC().Add(ttl),
	})
}

// ClearSessionCookie expires the session cookie on the client.
func ClearSessionCookie(w http.ResponseWriter, secure bool) {
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
		Expires:  time.Unix(0, 0).UTC(),
	})
}

// RequireAuth verifies the session cookie and injects the authenticated User into context.
func RequireAuth(svc *Service) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if svc == nil {
				writeError(w, http.StatusServiceUnavailable, "DATABASE_UNAVAILABLE", "数据库未配置，无法验证身份")
				return
			}
			cookie, err := r.Cookie(SessionCookieName)
			if err != nil || cookie.Value == "" {
				writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "请先登录后再访问")
				return
			}

			user, err := svc.Authenticate(r.Context(), cookie.Value)
			if err != nil {
				if errors.Is(err, ErrUnauthorized) {
					ClearSessionCookie(w, svc.CookieSecure())
					writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "登录状态已过期，请重新登录")
					return
				}
				writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "身份验证失败")
				return
			}

			next.ServeHTTP(w, r.WithContext(WithUser(r.Context(), user)))
		})
	}
}

type apiError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, apiError{Code: code, Message: message})
}
