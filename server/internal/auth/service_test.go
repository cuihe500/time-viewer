package auth

import (
	"strings"
	"testing"
)

func TestValidateUsername(t *testing.T) {
	tests := []struct {
		raw     string
		wantOK  bool
		wantOut string
	}{
		{raw: "Alex_01", wantOK: true, wantOut: "alex_01"},
		{raw: "  my-partner ", wantOK: true, wantOut: "my-partner"},
		{raw: "ab", wantOK: false},
		{raw: "_leading", wantOK: false},
		{raw: "bad space", wantOK: false},
		{raw: "中文名", wantOK: false},
	}

	for _, tc := range tests {
		norm := NormalizeUsername(tc.raw)
		err := ValidateUsername(norm)
		if tc.wantOK {
			if err != nil {
				t.Errorf("ValidateUsername(%q) unexpected err: %v", tc.raw, err)
			}
			if norm != tc.wantOut {
				t.Errorf("NormalizeUsername(%q) = %q, want %q", tc.raw, norm, tc.wantOut)
			}
		} else if err == nil {
			t.Errorf("ValidateUsername(%q) expected error, got nil", tc.raw)
		}
	}
}

func TestGenerateReadableCode(t *testing.T) {
	code, err := GenerateReadableCode("TV")
	if err != nil {
		t.Fatalf("GenerateReadableCode error: %v", err)
	}
	if !strings.HasPrefix(code, "TV-") || len(code) != 17 {
		t.Fatalf("unexpected code format: %q", code)
	}
	code2, err := GenerateReadableCode("TV")
	if err != nil {
		t.Fatalf("second GenerateReadableCode error: %v", err)
	}
	if code == code2 {
		t.Fatalf("expected unique codes, got duplicate %q", code)
	}
}
