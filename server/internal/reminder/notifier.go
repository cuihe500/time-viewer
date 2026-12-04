package reminder

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

func isValidChannelType(t string) bool {
	switch t {
	case ChannelBark, ChannelWeCom, ChannelFeishu, ChannelDingTalk, ChannelServerChan, ChannelPushPlus, ChannelWebhook:
		return true
	default:
		return false
	}
}

func isValidTriggerType(t string) bool {
	switch t {
	case TriggerScheduled, TriggerFollowupNudge, TriggerRecurring, TriggerCollabChange:
		return true
	default:
		return false
	}
}

// ComputeBackoff returns exponential retry backoff for the given failed attempt number (1-indexed).
func ComputeBackoff(attempt int) time.Duration {
	switch attempt {
	case 1:
		return 1 * time.Minute
	case 2:
		return 5 * time.Minute
	default:
		return 15 * time.Minute
	}
}

// ValidateChannelConfig verifies required fields and URL format for each channel type.
func ValidateChannelConfig(channelType string, cfg ChannelConfig) error {
	if !isValidChannelType(channelType) {
		return fmt.Errorf("%w: 不支持的推送通道类型 %q", ErrInvalidInput, channelType)
	}
	checkHTTPURL := func(raw, label string) error {
		u, err := url.Parse(strings.TrimSpace(raw))
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return fmt.Errorf("%w: %s 必须为有效的 http(s) 地址", ErrInvalidInput, label)
		}
		return nil
	}

	switch channelType {
	case ChannelBark:
		if strings.TrimSpace(cfg.URL) != "" {
			if err := checkHTTPURL(cfg.URL, "Bark 服务地址"); err != nil {
				return err
			}
		} else if strings.TrimSpace(cfg.DeviceKey) == "" {
			return fmt.Errorf("%w: Bark 需填写完整推送 URL 或 Device Key", ErrInvalidInput)
		}
	case ChannelWeCom, ChannelFeishu, ChannelDingTalk, ChannelWebhook:
		if err := checkHTTPURL(cfg.URL, "Webhook URL"); err != nil {
			return err
		}
	case ChannelServerChan:
		if strings.TrimSpace(cfg.Token) == "" && strings.TrimSpace(cfg.URL) == "" {
			return fmt.Errorf("%w: Server酱 需填写 SendKey 或完整推送 URL", ErrInvalidInput)
		}
		if strings.TrimSpace(cfg.URL) != "" {
			if err := checkHTTPURL(cfg.URL, "Server酱 URL"); err != nil {
				return err
			}
		}
	case ChannelPushPlus:
		if strings.TrimSpace(cfg.Token) == "" {
			return fmt.Errorf("%w: PushPlus 需填写 Token", ErrInvalidInput)
		}
		if strings.TrimSpace(cfg.URL) != "" {
			if err := checkHTTPURL(cfg.URL, "PushPlus URL"); err != nil {
				return err
			}
		}
	}
	return nil
}

// MaskChannelTarget produces a safe display string representing the destination without leaking credentials.
func MaskChannelTarget(channelType string, cfg ChannelConfig) string {
	switch channelType {
	case ChannelBark:
		if strings.TrimSpace(cfg.URL) != "" {
			return MaskTargetURL(cfg.URL)
		}
		return "api.day.app/" + MaskSecret(cfg.DeviceKey)
	case ChannelServerChan:
		if strings.TrimSpace(cfg.URL) != "" {
			return MaskTargetURL(cfg.URL)
		}
		return "sctapi.ftqq.com/" + MaskSecret(cfg.Token)
	case ChannelPushPlus:
		return "pushplus.plus (" + MaskSecret(cfg.Token) + ")"
	default:
		return MaskTargetURL(cfg.URL)
	}
}

func jsonEscapeString(s string) string {
	b, _ := json.Marshal(s)
	// strip surrounding quotes so template "{{title}}" remains valid JSON
	if len(b) >= 2 {
		return string(b[1 : len(b)-1])
	}
	return s
}

func computeFeishuSign(secret string, ts int64) string {
	stringToSign := fmt.Sprintf("%d\n%s", ts, secret)
	mac := hmac.New(sha256.New, []byte(stringToSign))
	return base64.StdEncoding.EncodeToString(mac.Sum(nil))
}

func computeDingTalkSign(secret string, tsMillis int64) string {
	stringToSign := fmt.Sprintf("%d\n%s", tsMillis, secret)
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(stringToSign))
	return base64.StdEncoding.EncodeToString(mac.Sum(nil))
}

// BuildHTTPRequest constructs the outbound HTTP request for any of the 7 supported channels.
func BuildHTTPRequest(ctx context.Context, channelType string, cfg ChannelConfig, payload NotificationPayload) (*http.Request, error) {
	now := payload.Timestamp
	if now.IsZero() {
		now = time.Now().UTC()
	}

	var (
		targetURL string
		bodyBytes []byte
		headers   = map[string]string{"Content-Type": "application/json; charset=utf-8"}
		err       error
	)

	switch channelType {
	case ChannelBark:
		targetURL = strings.TrimSpace(cfg.URL)
		if targetURL == "" {
			targetURL = "https://api.day.app/push"
		}
		group := strings.TrimSpace(cfg.Group)
		if group == "" {
			group = "time-viewer"
		}
		body := map[string]any{
			"title": payload.Title,
			"body":  payload.Body,
			"group": group,
		}
		if strings.TrimSpace(cfg.DeviceKey) != "" {
			body["device_key"] = strings.TrimSpace(cfg.DeviceKey)
		}
		if strings.TrimSpace(payload.ClickURL) != "" {
			body["url"] = payload.ClickURL
		}
		bodyBytes, err = json.Marshal(body)

	case ChannelWeCom:
		targetURL = strings.TrimSpace(cfg.URL)
		content := fmt.Sprintf("### %s\n%s", payload.Title, payload.Body)
		bodyBytes, err = json.Marshal(map[string]any{
			"msgtype": "markdown",
			"markdown": map[string]string{
				"content": content,
			},
		})

	case ChannelFeishu:
		targetURL = strings.TrimSpace(cfg.URL)
		body := map[string]any{
			"msg_type": "text",
			"content": map[string]string{
				"text": fmt.Sprintf("【%s】\n%s", payload.Title, payload.Body),
			},
		}
		if strings.TrimSpace(cfg.Secret) != "" {
			ts := now.Unix()
			body["timestamp"] = strconv.FormatInt(ts, 10)
			body["sign"] = computeFeishuSign(strings.TrimSpace(cfg.Secret), ts)
		}
		bodyBytes, err = json.Marshal(body)

	case ChannelDingTalk:
		targetURL = strings.TrimSpace(cfg.URL)
		if strings.TrimSpace(cfg.Secret) != "" {
			tsMs := now.UnixMilli()
			sign := computeDingTalkSign(strings.TrimSpace(cfg.Secret), tsMs)
			u, uErr := url.Parse(targetURL)
			if uErr != nil {
				return nil, fmt.Errorf("parse dingtalk url: %w", uErr)
			}
			q := u.Query()
			q.Set("timestamp", strconv.FormatInt(tsMs, 10))
			q.Set("sign", sign)
			u.RawQuery = q.Encode()
			targetURL = u.String()
		}
		bodyBytes, err = json.Marshal(map[string]any{
			"msgtype": "markdown",
			"markdown": map[string]string{
				"title": payload.Title,
				"text":  fmt.Sprintf("### %s\n\n%s", payload.Title, payload.Body),
			},
		})

	case ChannelServerChan:
		targetURL = strings.TrimSpace(cfg.URL)
		if targetURL == "" {
			targetURL = fmt.Sprintf("https://sctapi.ftqq.com/%s.send", url.PathEscape(strings.TrimSpace(cfg.Token)))
		}
		bodyBytes, err = json.Marshal(map[string]string{
			"title": payload.Title,
			"desp":  payload.Body,
		})

	case ChannelPushPlus:
		targetURL = strings.TrimSpace(cfg.URL)
		if targetURL == "" {
			targetURL = "https://www.pushplus.plus/send"
		}
		bodyBytes, err = json.Marshal(map[string]string{
			"token":    strings.TrimSpace(cfg.Token),
			"title":    payload.Title,
			"content":  payload.Body,
			"template": "markdown",
		})

	case ChannelWebhook:
		targetURL = strings.TrimSpace(cfg.URL)
		if strings.TrimSpace(cfg.BodyTemplate) != "" {
			rendered := cfg.BodyTemplate
			replacer := strings.NewReplacer(
				"{{title}}", jsonEscapeString(payload.Title),
				"{{body}}", jsonEscapeString(payload.Body),
				"{{item_id}}", jsonEscapeString(payload.ItemID),
				"{{item_type}}", jsonEscapeString(payload.ItemType),
				"{{project_name}}", jsonEscapeString(payload.ProjectName),
				"{{trigger_type}}", jsonEscapeString(payload.TriggerType),
				"{{timestamp}}", jsonEscapeString(now.Format(time.RFC3339)),
			)
			bodyBytes = []byte(replacer.Replace(rendered))
		} else {
			bodyBytes, err = json.Marshal(map[string]any{
				"source":       "time-viewer",
				"title":        payload.Title,
				"body":         payload.Body,
				"item_id":      payload.ItemID,
				"item_type":    payload.ItemType,
				"project_name": payload.ProjectName,
				"trigger_type": payload.TriggerType,
				"timestamp":    now.Format(time.RFC3339),
			})
		}
		for k, v := range cfg.Headers {
			if strings.TrimSpace(k) != "" {
				headers[strings.TrimSpace(k)] = v
			}
		}

	default:
		return nil, fmt.Errorf("%w: 不支持的推送通道类型 %q", ErrInvalidInput, channelType)
	}

	if err != nil {
		return nil, fmt.Errorf("marshal %s payload: %w", channelType, err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, targetURL, bytes.NewReader(bodyBytes))
	if err != nil {
		return nil, fmt.Errorf("create %s http request: %w", channelType, err)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	return req, nil
}

// Dispatch sends payload through a single channel using client and returns a structured outcome.
func Dispatch(ctx context.Context, client *http.Client, channelType string, cfg ChannelConfig, payload NotificationPayload) DeliveryOutcome {
	if client == nil {
		client = &http.Client{Timeout: DefaultHTTPTimeout}
	}
	start := time.Now()
	req, err := BuildHTTPRequest(ctx, channelType, cfg, payload)
	if err != nil {
		return DeliveryOutcome{
			OK:        false,
			LatencyMS: time.Since(start).Milliseconds(),
			Error:     err.Error(),
		}
	}

	resp, err := client.Do(req)
	latency := time.Since(start).Milliseconds()
	if err != nil {
		return DeliveryOutcome{
			OK:        false,
			LatencyMS: latency,
			Error:     fmt.Sprintf("网络请求失败: %v", err),
		}
	}
	defer resp.Body.Close()
	respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		snippet := strings.TrimSpace(string(respBody))
		if len(snippet) > 160 {
			snippet = snippet[:160] + "..."
		}
		return DeliveryOutcome{
			OK:         false,
			HTTPStatus: resp.StatusCode,
			LatencyMS:  latency,
			Error:      fmt.Sprintf("HTTP %d: %s", resp.StatusCode, snippet),
		}
	}

	return DeliveryOutcome{
		OK:         true,
		HTTPStatus: resp.StatusCode,
		LatencyMS:  latency,
	}
}
