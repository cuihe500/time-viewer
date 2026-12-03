package ai

import (
	"strings"
	"testing"
)

func TestSecretBoxRoundTripAndTamperDetection(t *testing.T) {
	box := NewSecretBox("super-secret-app-key-32-bytes-minimum-12345")

	plaintext := "sk-proj-1234567890abcdefXYZ"
	enc1, err := box.Encrypt(plaintext)
	if err != nil {
		t.Fatalf("Encrypt failed: %v", err)
	}
	if enc1 == "" || strings.Contains(enc1, plaintext) {
		t.Fatalf("ciphertext must be non-empty and not contain plaintext")
	}

	// Random nonce must produce distinct ciphertexts for identical plaintext.
	enc2, err := box.Encrypt(plaintext)
	if err != nil {
		t.Fatalf("second Encrypt failed: %v", err)
	}
	if enc1 == enc2 {
		t.Fatalf("expected distinct ciphertexts due to random nonce")
	}

	got, err := box.Decrypt(enc1)
	if err != nil {
		t.Fatalf("Decrypt failed: %v", err)
	}
	if got != plaintext {
		t.Fatalf("Decrypt = %q, want %q", got, plaintext)
	}

	// Empty plaintext round-trips to empty string without failing.
	emptyEnc, err := box.Encrypt("")
	if err != nil {
		t.Fatalf("Encrypt empty failed: %v", err)
	}
	if emptyEnc != "" {
		t.Fatalf("expected empty ciphertext for empty input, got %q", emptyEnc)
	}
	emptyDec, err := box.Decrypt("")
	if err != nil || emptyDec != "" {
		t.Fatalf("Decrypt empty = (%q, %v), want (\"\", nil)", emptyDec, err)
	}

	// Different secret must fail decryption.
	otherBox := NewSecretBox("another-secret-app-key-32-bytes-minimum-99999")
	if _, err := otherBox.Decrypt(enc1); err == nil {
		t.Fatalf("expected error decrypting with wrong key")
	}

	// Tampered ciphertext must fail authentication.
	tampered := enc1[:len(enc1)-2] + "AA"
	if tampered == enc1 {
		tampered = enc1[:len(enc1)-2] + "BB"
	}
	if _, err := box.Decrypt(tampered); err == nil {
		t.Fatalf("expected error decrypting tampered ciphertext")
	}
}

func TestMaskAPIKey(t *testing.T) {
	cases := []struct {
		name string
		raw  string
		want string
	}{
		{name: "empty", raw: "", want: ""},
		{name: "whitespace", raw: "   ", want: ""},
		{name: "short", raw: "abc", want: "••••"},
		{name: "medium", raw: "12345678", want: "12••••78"},
		{name: "openai_key", raw: "sk-proj-1234567890abcd", want: "sk-p••••abcd"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := MaskAPIKey(tc.raw)
			if got != tc.want {
				t.Fatalf("MaskAPIKey(%q) = %q, want %q", tc.raw, got, tc.want)
			}
			if tc.raw != "" && len(strings.TrimSpace(tc.raw)) > 6 && strings.Contains(got, strings.TrimSpace(tc.raw)) {
				t.Fatalf("masked key leaked raw secret: %q", got)
			}
		})
	}
}
