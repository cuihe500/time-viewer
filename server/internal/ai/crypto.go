package ai

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"strings"
)

const secretKeyDomain = "time-viewer:ai-credentials:v1:"

// SecretBox encrypts and decrypts third-party AI credentials using AES-256-GCM
// with a key derived from APP_SECRET.
type SecretBox struct {
	key [32]byte
}

// NewSecretBox creates a SecretBox derived from appSecret.
// Callers must pass a strong secret in production (enforced by config.Validate).
func NewSecretBox(appSecret string) *SecretBox {
	secret := strings.TrimSpace(appSecret)
	if secret == "" {
		secret = "time-viewer-dev-insecure-fallback-secret"
	}
	sum := sha256.Sum256([]byte(secretKeyDomain + secret))
	return &SecretBox{key: sum}
}

// Encrypt encrypts plaintext into a base64-encoded nonce||ciphertext blob.
// Empty plaintext returns empty string so optional credentials remain unset.
func (b *SecretBox) Encrypt(plaintext string) (string, error) {
	trimmed := strings.TrimSpace(plaintext)
	if trimmed == "" {
		return "", nil
	}
	block, err := aes.NewCipher(b.key[:])
	if err != nil {
		return "", fmt.Errorf("create aes cipher: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", fmt.Errorf("create aes-gcm: %w", err)
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", fmt.Errorf("generate nonce: %w", err)
	}
	sealed := gcm.Seal(nonce, nonce, []byte(trimmed), nil)
	return base64.StdEncoding.EncodeToString(sealed), nil
}

// Decrypt decrypts a base64-encoded nonce||ciphertext blob produced by Encrypt.
func (b *SecretBox) Decrypt(encoded string) (string, error) {
	trimmed := strings.TrimSpace(encoded)
	if trimmed == "" {
		return "", nil
	}
	raw, err := base64.StdEncoding.DecodeString(trimmed)
	if err != nil {
		return "", fmt.Errorf("decode ciphertext: %w", err)
	}
	block, err := aes.NewCipher(b.key[:])
	if err != nil {
		return "", fmt.Errorf("create aes cipher: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", fmt.Errorf("create aes-gcm: %w", err)
	}
	if len(raw) < gcm.NonceSize()+1 {
		return "", errors.New("ciphertext too short")
	}
	nonce, ciphertext := raw[:gcm.NonceSize()], raw[gcm.NonceSize():]
	plaintext, err := gcm.Open(nil, nonce, ciphertext, nil)
	if err != nil {
		return "", fmt.Errorf("decrypt ciphertext: %w", err)
	}
	return string(plaintext), nil
}

// MaskAPIKey returns a safe display mask for an API key without leaking the secret.
func MaskAPIKey(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	runes := []rune(s)
	n := len(runes)
	if n <= 6 {
		return "••••"
	}
	if n <= 10 {
		return string(runes[:2]) + "••••" + string(runes[n-2:])
	}
	return string(runes[:4]) + "••••" + string(runes[n-4:])
}
