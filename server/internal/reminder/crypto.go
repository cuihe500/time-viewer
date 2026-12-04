package reminder

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net/url"
	"strings"
)

const notifyKeyDomain = "time-viewer:notify-credentials:v1:"

// SecretBox encrypts and decrypts notification channel credentials using AES-256-GCM.
type SecretBox struct {
	key [32]byte
}

// NewSecretBox derives an AES-256 key from APP_SECRET using domain separation.
func NewSecretBox(appSecret string) *SecretBox {
	secret := strings.TrimSpace(appSecret)
	if secret == "" {
		secret = "time-viewer-dev-insecure-fallback-secret"
	}
	return &SecretBox{key: sha256.Sum256([]byte(notifyKeyDomain + secret))}
}

// Encrypt encrypts plaintext into base64(nonce || ciphertext).
func (b *SecretBox) Encrypt(plaintext string) (string, error) {
	if strings.TrimSpace(plaintext) == "" {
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
	sealed := gcm.Seal(nonce, nonce, []byte(plaintext), nil)
	return base64.StdEncoding.EncodeToString(sealed), nil
}

// Decrypt decrypts base64(nonce || ciphertext).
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
	nonce, ct := raw[:gcm.NonceSize()], raw[gcm.NonceSize():]
	plain, err := gcm.Open(nil, nonce, ct, nil)
	if err != nil {
		return "", fmt.Errorf("decrypt ciphertext: %w", err)
	}
	return string(plain), nil
}

// MaskSecret obscures sensitive tokens/keys for safe display.
func MaskSecret(raw string) string {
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

// MaskTargetURL hides sensitive path segments or query tokens in webhook URLs.
func MaskTargetURL(rawURL string) string {
	s := strings.TrimSpace(rawURL)
	if s == "" {
		return ""
	}
	parsed, err := url.Parse(s)
	if err != nil || parsed.Host == "" {
		return MaskSecret(s)
	}
	pathSegs := strings.Split(strings.Trim(parsed.Path, "/"), "/")
	maskedPath := ""
	if len(pathSegs) > 0 && pathSegs[0] != "" {
		if len(pathSegs) == 1 {
			maskedPath = "/" + MaskSecret(pathSegs[0])
		} else {
			maskedPath = "/" + pathSegs[0] + "/•••"
		}
	}
	querySuffix := ""
	if parsed.RawQuery != "" {
		querySuffix = "?•••"
	}
	return fmt.Sprintf("%s://%s%s%s", parsed.Scheme, parsed.Host, maskedPath, querySuffix)
}
