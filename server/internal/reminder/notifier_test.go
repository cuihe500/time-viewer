package reminder

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestSecretBoxEncryptDecryptAndMasking(t *testing.T) {
	box := NewSecretBox("super-secret-app-key-for-testing-1234567890")
	otherBox := NewSecretBox("completely-different-secret-key-0987654321")

	plain := `{"url":"https://api.day.app/mySecretDeviceKey123","secret":"top-secret"}`
	enc1, err := box.Encrypt(plain)
	if err != nil {
		t.Fatalf("Encrypt #1 failed: %v", err)
	}
	enc2, err := box.Encrypt(plain)
	if err != nil {
		t.Fatalf("Encrypt #2 failed: %v", err)
	}
	if enc1 == enc2 {
		t.Fatalf("expected random AES-GCM nonce to produce distinct ciphertexts")
	}
	dec, err := box.Decrypt(enc1)
	if err != nil || dec != plain {
		t.Fatalf("Decrypt = (%q, %v), want (%q, nil)", dec, err, plain)
	}
	if _, err := otherBox.Decrypt(enc1); err == nil {
		t.Fatalf("expected decryption with wrong key to fail")
	}

	if got := MaskSecret("abc"); got != "••••" {
		t.Fatalf("MaskSecret short = %q", got)
	}
	if got := MaskSecret("sk-1234567890abcdef"); !strings.HasPrefix(got, "sk-1") || !strings.HasSuffix(got, "cdef") || strings.Contains(got, "5678") {
		t.Fatalf("MaskSecret long = %q", got)
	}
	if got := MaskTargetURL("https://oapi.dingtalk.com/robot/send?access_token=secret123"); strings.Contains(got, "secret123") {
		t.Fatalf("MaskTargetURL leaked query token: %q", got)
	}
}

func TestBuildHTTPRequestAllSevenChannels(t *testing.T) {
	fixedTime := time.Date(2026, 12, 4, 10, 0, 0, 0, time.UTC)
	payload := NotificationPayload{
		Title:       `会议提醒 "评审"`,
		Body:        "下午 3 点产品评审\n地点：302 会议室",
		ItemID:      "item-123",
		ItemType:    "event",
		ProjectName: "个人日常",
		TriggerType: TriggerScheduled,
		ClickURL:    "https://example.com/#item-123",
		Timestamp:   fixedTime,
	}

	tests := []struct {
		name        string
		channelType string
		cfg         ChannelConfig
		assertReq   func(t *testing.T, req *http.Request, body []byte)
	}{
		{
			name:        "bark push payload with group and device_key",
			channelType: ChannelBark,
			cfg:         ChannelConfig{DeviceKey: "dev-key-1", Group: "日常"},
			assertReq: func(t *testing.T, req *http.Request, body []byte) {
				if req.URL.String() != "https://api.day.app/push" {
					t.Fatalf("unexpected url %s", req.URL)
				}
				var m map[string]any
				if err := json.Unmarshal(body, &m); err != nil {
					t.Fatalf("invalid json: %v", err)
				}
				if m["device_key"] != "dev-key-1" || m["group"] != "日常" {
					t.Fatalf("unexpected bark body: %+v", m)
				}
			},
		},
		{
			name:        "wecom markdown message",
			channelType: ChannelWeCom,
			cfg:         ChannelConfig{URL: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=abc"},
			assertReq: func(t *testing.T, req *http.Request, body []byte) {
				var m map[string]any
				_ = json.Unmarshal(body, &m)
				if m["msgtype"] != "markdown" {
					t.Fatalf("expected markdown msgtype, got %+v", m)
				}
			},
		},
		{
			name:        "feishu signed webhook",
			channelType: ChannelFeishu,
			cfg:         ChannelConfig{URL: "https://open.feishu.cn/open-apis/bot/v2/hook/xxx", Secret: "sec-feishu"},
			assertReq: func(t *testing.T, req *http.Request, body []byte) {
				var m map[string]any
				_ = json.Unmarshal(body, &m)
				if m["sign"] == "" || m["timestamp"] == "" {
					t.Fatalf("expected feishu HMAC signature fields, got %+v", m)
				}
			},
		},
		{
			name:        "dingtalk signed webhook appends timestamp & sign query",
			channelType: ChannelDingTalk,
			cfg:         ChannelConfig{URL: "https://oapi.dingtalk.com/robot/send?access_token=tok", Secret: "SEC123"},
			assertReq: func(t *testing.T, req *http.Request, body []byte) {
				q := req.URL.Query()
				if q.Get("timestamp") == "" || q.Get("sign") == "" {
					t.Fatalf("missing dingtalk sign query params: %s", req.URL)
				}
			},
		},
		{
			name:        "serverchan token url",
			channelType: ChannelServerChan,
			cfg:         ChannelConfig{Token: "SCT999"},
			assertReq: func(t *testing.T, req *http.Request, body []byte) {
				if req.URL.String() != "https://sctapi.ftqq.com/SCT999.send" {
					t.Fatalf("unexpected serverchan url: %s", req.URL)
				}
			},
		},
		{
			name:        "pushplus markdown token",
			channelType: ChannelPushPlus,
			cfg:         ChannelConfig{Token: "pp-token"},
			assertReq: func(t *testing.T, req *http.Request, body []byte) {
				var m map[string]string
				_ = json.Unmarshal(body, &m)
				if m["token"] != "pp-token" || m["template"] != "markdown" {
					t.Fatalf("unexpected pushplus body: %+v", m)
				}
			},
		},
		{
			name:        "custom webhook escapes quotes in template and sets custom headers",
			channelType: ChannelWebhook,
			cfg: ChannelConfig{
				URL:          "https://hooks.example.org/notify",
				Headers:      map[string]string{"X-Custom-Token": "my-tok"},
				BodyTemplate: `{"msg":"{{title}}","detail":"{{body}}","id":"{{item_id}}"}`,
			},
			assertReq: func(t *testing.T, req *http.Request, body []byte) {
				if req.Header.Get("X-Custom-Token") != "my-tok" {
					t.Fatalf("missing custom header")
				}
				var m map[string]string
				if err := json.Unmarshal(body, &m); err != nil {
					t.Fatalf("template produced invalid JSON (%s): %v", string(body), err)
				}
				if m["msg"] != payload.Title || m["id"] != "item-123" {
					t.Fatalf("unexpected rendered template: %+v", m)
				}
			},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			req, err := BuildHTTPRequest(context.Background(), tc.channelType, tc.cfg, payload)
			if err != nil {
				t.Fatalf("BuildHTTPRequest failed: %v", err)
			}
			raw, _ := io.ReadAll(req.Body)
			tc.assertReq(t, req, raw)
		})
	}
}

func TestDispatchAndBackoff(t *testing.T) {
	if ComputeBackoff(1) != time.Minute || ComputeBackoff(2) != 5*time.Minute || ComputeBackoff(3) != 15*time.Minute {
		t.Fatalf("unexpected backoff schedule")
	}

	okSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer okSrv.Close()

	res := Dispatch(context.Background(), okSrv.Client(), ChannelWebhook, ChannelConfig{URL: okSrv.URL}, NotificationPayload{
		Title: "Test",
		Body:  "Hello",
	})
	if !res.OK || res.HTTPStatus != http.StatusOK {
		t.Fatalf("expected ok dispatch, got %+v", res)
	}

	failSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
		_, _ = w.Write([]byte("upstream down"))
	}))
	defer failSrv.Close()

	failRes := Dispatch(context.Background(), failSrv.Client(), ChannelWebhook, ChannelConfig{URL: failSrv.URL}, NotificationPayload{
		Title: "Test",
		Body:  "Hello",
	})
	if failRes.OK || failRes.HTTPStatus != http.StatusBadGateway {
		t.Fatalf("expected failed dispatch 502, got %+v", failRes)
	}
}
