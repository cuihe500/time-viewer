package config

import (
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

const (
	EnvDevelopment = "development"
	EnvProduction  = "production"
)

// Config holds application runtime configuration loaded from environment variables.
type Config struct {
	Env               string
	Port              int
	DatabaseURL       string
	AppSecret         string
	StorageDir        string
	Timezone          string
	Version           string
	AllowOpenRegister bool
	SessionTTL        time.Duration
	CookieSecure      bool
	DefaultLLM        AIProviderEnv
	DefaultVLM        AIProviderEnv
	DefaultSTT        AIProviderEnv
}

// AIProviderEnv holds optional server-wide default AI provider credentials from env.
type AIProviderEnv struct {
	BaseURL  string
	Model    string
	APIKey   string
	Language string
}

// Load reads configuration from environment variables and validates required fields.
func Load(version string) (Config, error) {
	return LoadFromLookup(os.LookupEnv, version)
}

// LoadFromLookup loads configuration using a custom lookup function (facilitating unit tests).
func LoadFromLookup(lookup func(string) (string, bool), version string) (Config, error) {
	get := func(key, fallback string) string {
		if v, ok := lookup(key); ok {
			trimmed := strings.TrimSpace(v)
			if trimmed != "" {
				return trimmed
			}
		}
		return fallback
	}

	env := strings.ToLower(get("APP_ENV", EnvDevelopment))
	if env != EnvDevelopment && env != EnvProduction {
		return Config{}, fmt.Errorf("invalid APP_ENV %q: must be %q or %q", env, EnvDevelopment, EnvProduction)
	}

	portStr := get("APP_PORT", "8080")
	port, err := strconv.Atoi(portStr)
	if err != nil || port <= 0 || port > 65535 {
		return Config{}, fmt.Errorf("invalid APP_PORT %q: must be an integer between 1 and 65535", portStr)
	}

	allowOpenRegister, err := parseBoolEnv(get("ALLOW_OPEN_REGISTER", "false"), "ALLOW_OPEN_REGISTER")
	if err != nil {
		return Config{}, err
	}

	sessionHoursStr := get("SESSION_TTL_HOURS", "720")
	sessionHours, err := strconv.Atoi(sessionHoursStr)
	if err != nil || sessionHours < 1 || sessionHours > 8760 {
		return Config{}, fmt.Errorf("invalid SESSION_TTL_HOURS %q: must be an integer between 1 and 8760", sessionHoursStr)
	}

	defaultCookieSecure := "false"
	if env == EnvProduction {
		defaultCookieSecure = "true"
	}
	cookieSecure, err := parseBoolEnv(get("COOKIE_SECURE", defaultCookieSecure), "COOKIE_SECURE")
	if err != nil {
		return Config{}, err
	}

	if version == "" {
		version = "0.1.0-dev"
	}

	cfg := Config{
		Env:               env,
		Port:              port,
		DatabaseURL:       get("DATABASE_URL", ""),
		AppSecret:         get("APP_SECRET", ""),
		StorageDir:        get("STORAGE_DIR", "./data/uploads"),
		Timezone:          get("TZ", "Asia/Shanghai"),
		Version:           version,
		AllowOpenRegister: allowOpenRegister,
		SessionTTL:        time.Duration(sessionHours) * time.Hour,
		CookieSecure:      cookieSecure,
		DefaultLLM: AIProviderEnv{
			BaseURL: get("AI_LLM_BASE_URL", ""),
			Model:   get("AI_LLM_MODEL", ""),
			APIKey:  get("AI_LLM_API_KEY", ""),
		},
		DefaultVLM: AIProviderEnv{
			BaseURL: get("AI_VLM_BASE_URL", ""),
			Model:   get("AI_VLM_MODEL", ""),
			APIKey:  get("AI_VLM_API_KEY", ""),
		},
		DefaultSTT: AIProviderEnv{
			BaseURL:  get("AI_STT_BASE_URL", ""),
			Model:    get("AI_STT_MODEL", ""),
			APIKey:   get("AI_STT_API_KEY", ""),
			Language: get("AI_STT_LANGUAGE", "zh"),
		},
	}

	if err := cfg.Validate(); err != nil {
		return Config{}, err
	}

	return cfg, nil
}

func parseBoolEnv(raw, name string) (bool, error) {
	v, err := strconv.ParseBool(strings.ToLower(raw))
	if err != nil {
		return false, fmt.Errorf("invalid %s %q: must be a boolean", name, raw)
	}
	return v, nil
}

// Validate checks environment-specific invariants.
func (c Config) Validate() error {
	if c.Env == EnvProduction {
		if c.DatabaseURL == "" {
			return errors.New("DATABASE_URL is required in production")
		}
		if len(c.AppSecret) < 32 {
			return errors.New("APP_SECRET must be at least 32 characters in production")
		}
	}
	return nil
}

// Addr returns the HTTP listen address.
func (c Config) Addr() string {
	return fmt.Sprintf(":%d", c.Port)
}
