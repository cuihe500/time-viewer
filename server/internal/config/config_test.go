package config

import (
	"testing"
	"time"
)

func mapLookup(values map[string]string) func(string) (string, bool) {
	return func(key string) (string, bool) {
		v, ok := values[key]
		return v, ok
	}
}

func TestLoadFromLookup(t *testing.T) {
	tests := []struct {
		name    string
		env     map[string]string
		wantErr bool
		check   func(t *testing.T, cfg Config)
	}{
		{
			name: "defaults in development",
			env:  map[string]string{},
			check: func(t *testing.T, cfg Config) {
				if cfg.Env != EnvDevelopment {
					t.Errorf("Env = %q, want %q", cfg.Env, EnvDevelopment)
				}
				if cfg.Port != 8080 {
					t.Errorf("Port = %d, want 8080", cfg.Port)
				}
				if cfg.Addr() != ":8080" {
					t.Errorf("Addr = %q, want :8080", cfg.Addr())
				}
				if cfg.StorageDir != "./data/uploads" {
					t.Errorf("StorageDir = %q, want ./data/uploads", cfg.StorageDir)
				}
				if cfg.AllowOpenRegister {
					t.Errorf("AllowOpenRegister = true, want false")
				}
				if cfg.SessionTTL != 720*time.Hour {
					t.Errorf("SessionTTL = %v, want 720h", cfg.SessionTTL)
				}
				if cfg.CookieSecure {
					t.Errorf("CookieSecure = true, want false in development")
				}
			},
		},
		{
			name: "production requires DATABASE_URL",
			env: map[string]string{
				"APP_ENV":    "production",
				"APP_SECRET": "0123456789abcdef0123456789abcdef",
			},
			wantErr: true,
		},
		{
			name: "production requires strong APP_SECRET",
			env: map[string]string{
				"APP_ENV":      "production",
				"DATABASE_URL": "postgres://user:pass@localhost:5432/timeviewer",
				"APP_SECRET":   "too-short",
			},
			wantErr: true,
		},
		{
			name: "valid production config",
			env: map[string]string{
				"APP_ENV":             "production",
				"APP_PORT":            "9090",
				"DATABASE_URL":        "postgres://user:pass@localhost:5432/timeviewer",
				"APP_SECRET":          "0123456789abcdef0123456789abcdef",
				"STORAGE_DIR":         "/data/uploads",
				"ALLOW_OPEN_REGISTER": "true",
				"SESSION_TTL_HOURS":   "168",
				"AI_VLM_BASE_URL":     "https://api.example.invalid/v1",
				"AI_VLM_MODEL":        "qwen3-vl",
				"AI_VLM_API_KEY":      "vlm-test-key",
			},
			check: func(t *testing.T, cfg Config) {
				if cfg.Port != 9090 {
					t.Errorf("Port = %d, want 9090", cfg.Port)
				}
				if cfg.StorageDir != "/data/uploads" {
					t.Errorf("StorageDir = %q, want /data/uploads", cfg.StorageDir)
				}
				if !cfg.AllowOpenRegister {
					t.Errorf("AllowOpenRegister = false, want true")
				}
				if cfg.SessionTTL != 168*time.Hour {
					t.Errorf("SessionTTL = %v, want 168h", cfg.SessionTTL)
				}
				if !cfg.CookieSecure {
					t.Errorf("CookieSecure = false, want true by default in production")
				}
				if cfg.DefaultVLM.Model != "qwen3-vl" || cfg.DefaultVLM.BaseURL != "https://api.example.invalid/v1" {
					t.Errorf("unexpected DefaultVLM: %#v", cfg.DefaultVLM)
				}
			},
		},
		{
			name: "invalid port rejected",
			env: map[string]string{
				"APP_PORT": "99999",
			},
			wantErr: true,
		},
		{
			name: "invalid env rejected",
			env: map[string]string{
				"APP_ENV": "staging",
			},
			wantErr: true,
		},
		{
			name: "invalid session ttl rejected",
			env: map[string]string{
				"SESSION_TTL_HOURS": "0",
			},
			wantErr: true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			cfg, err := LoadFromLookup(mapLookup(tc.env), "test-version")
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error, got nil")
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if tc.check != nil {
				tc.check(t, cfg)
			}
		})
	}
}
