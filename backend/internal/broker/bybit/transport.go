package bybit

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"ila/backend/internal/broker"
)

const (
	DefaultBaseURL     = "https://api.bybit.com"
	defaultRecvWindow  = "5000"
	defaultHTTPTimeout = 10 * time.Second
)

// APIError merepresentasikan galat terstruktur dari Bybit V5 REST API.
type APIError struct {
	HTTPStatus int
	RetCode    int    `json:"retCode"`
	RetMsg     string `json:"retMsg"`
}

func (e *APIError) Error() string {
	return fmt.Sprintf("bybit error (%d, http %d): %s", e.RetCode, e.HTTPStatus, e.RetMsg)
}

type apiEnvelope struct {
	RetCode int             `json:"retCode"`
	RetMsg  string          `json:"retMsg"`
	Result  json.RawMessage `json:"result"`
	Time    int64           `json:"time"`
}

type transport struct {
	baseURL      string
	httpClient   *http.Client
	apiKey       string
	apiSecret    string
	timeOffsetMs atomic.Int64
	now          func() time.Time
}

func newTransport(baseURL string, httpClient *http.Client) *transport {
	if strings.TrimSpace(baseURL) == "" {
		baseURL = DefaultBaseURL
	}
	if httpClient == nil {
		httpClient = &http.Client{Timeout: defaultHTTPTimeout}
	}
	return &transport{
		baseURL:    strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		httpClient: httpClient,
		now:        time.Now,
	}
}

func (t *transport) setCredentials(apiKey, apiSecret string) {
	t.apiKey = strings.TrimSpace(apiKey)
	t.apiSecret = strings.TrimSpace(apiSecret)
}

func (t *transport) clearCredentials() {
	t.apiKey = ""
	t.apiSecret = ""
}

func (t *transport) sign(payload string) string {
	mac := hmac.New(sha256.New, []byte(t.apiSecret))
	_, _ = mac.Write([]byte(payload))
	return hex.EncodeToString(mac.Sum(nil))
}

func (t *transport) timestampMs() int64 {
	return t.now().UnixMilli() + t.timeOffsetMs.Load()
}

// syncTime menyelaraskan offset jam lokal terhadap server Bybit agar request
// bertanda tangan tidak ditolak dengan retCode 10002.
func (t *transport) syncTime(ctx context.Context) error {
	var resp struct {
		TimeSecond string `json:"timeSecond"`
		TimeNano   string `json:"timeNano"`
	}
	before := t.now().UnixMilli()
	if err := t.doPublic(ctx, http.MethodGet, "/v5/market/time", nil, &resp); err != nil {
		return err
	}
	var serverMs int64
	if nano, err := strconv.ParseInt(strings.TrimSpace(resp.TimeNano), 10, 64); err == nil && nano > 0 {
		serverMs = nano / 1_000_000
	} else if sec, err := strconv.ParseInt(strings.TrimSpace(resp.TimeSecond), 10, 64); err == nil && sec > 0 {
		serverMs = sec * 1000
	}
	if serverMs > 0 {
		after := t.now().UnixMilli()
		localMid := (before + after) / 2
		t.timeOffsetMs.Store(serverMs - localMid)
	}
	return nil
}

func (t *transport) doPublic(ctx context.Context, method, path string, params url.Values, out any) error {
	endpoint := t.baseURL + path
	if len(params) > 0 {
		endpoint += "?" + params.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint, nil)
	if err != nil {
		return err
	}
	return t.execute(req, out)
}

func (t *transport) doSignedGet(ctx context.Context, path string, params url.Values, out any) error {
	return t.doSigned(ctx, http.MethodGet, path, params, nil, out)
}

func (t *transport) doSignedPost(ctx context.Context, path string, body any, out any) error {
	return t.doSigned(ctx, http.MethodPost, path, nil, body, out)
}

func (t *transport) doSigned(ctx context.Context, method, path string, params url.Values, body any, out any) error {
	err := t.doSignedOnce(ctx, method, path, params, body, out)
	var apiErr *APIError
	// 10002: request expired / timestamp di luar recvWindow -> sinkronkan jam lalu ulang sekali.
	if errors.As(err, &apiErr) && apiErr.RetCode == 10002 {
		if syncErr := t.syncTime(ctx); syncErr == nil {
			return t.doSignedOnce(ctx, method, path, params, body, out)
		}
	}
	return err
}

func (t *transport) doSignedOnce(ctx context.Context, method, path string, params url.Values, body any, out any) error {
	if t.apiKey == "" || t.apiSecret == "" {
		return broker.ErrNotConnected
	}

	ts := strconv.FormatInt(t.timestampMs(), 10)
	endpoint := t.baseURL + path
	var payloadToSign string
	var reqBody io.Reader

	if method == http.MethodGet {
		query := ""
		if len(params) > 0 {
			query = params.Encode()
			endpoint += "?" + query
		}
		payloadToSign = ts + t.apiKey + defaultRecvWindow + query
	} else {
		rawBody := []byte("{}")
		if body != nil {
			var err error
			rawBody, err = json.Marshal(body)
			if err != nil {
				return fmt.Errorf("serialisasi body bybit: %w", err)
			}
		}
		payloadToSign = ts + t.apiKey + defaultRecvWindow + string(rawBody)
		reqBody = bytes.NewReader(rawBody)
	}

	req, err := http.NewRequestWithContext(ctx, method, endpoint, reqBody)
	if err != nil {
		return err
	}
	req.Header.Set("X-BAPI-API-KEY", t.apiKey)
	req.Header.Set("X-BAPI-TIMESTAMP", ts)
	req.Header.Set("X-BAPI-RECV-WINDOW", defaultRecvWindow)
	req.Header.Set("X-BAPI-SIGN", t.sign(payloadToSign))
	req.Header.Set("X-BAPI-SIGN-TYPE", "2")
	if method != http.MethodGet {
		req.Header.Set("Content-Type", "application/json")
	}

	return t.execute(req, out)
}

func (t *transport) execute(req *http.Request, out any) error {
	resp, err := t.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return err
	}

	var env apiEnvelope
	unmarshalErr := json.Unmarshal(body, &env)

	if resp.StatusCode >= 400 {
		apiErr := &APIError{
			HTTPStatus: resp.StatusCode,
			RetCode:    env.RetCode,
			RetMsg:     env.RetMsg,
		}
		if unmarshalErr != nil || apiErr.RetMsg == "" {
			apiErr.RetMsg = strings.TrimSpace(string(body))
		}
		return translateAPIError(apiErr)
	}
	if unmarshalErr != nil {
		return fmt.Errorf("membaca respons bybit: %w", unmarshalErr)
	}
	if env.RetCode != 0 {
		return translateAPIError(&APIError{
			HTTPStatus: resp.StatusCode,
			RetCode:    env.RetCode,
			RetMsg:     env.RetMsg,
		})
	}
	if out == nil || len(env.Result) == 0 || string(env.Result) == "null" {
		return nil
	}
	if err := json.Unmarshal(env.Result, out); err != nil {
		return fmt.Errorf("membaca result bybit: %w", err)
	}
	return nil
}

func translateAPIError(apiErr *APIError) error {
	switch apiErr.RetCode {
	case 10003, 10004, 10005, 10010, 33004:
		return fmt.Errorf("%w: %w", broker.ErrInvalidCredentials, apiErr)
	case 110004, 110007, 110012:
		return fmt.Errorf("%w: %w", broker.ErrInsufficientMargin, apiErr)
	case 110001, 110017:
		return fmt.Errorf("%w: %w", broker.ErrPositionNotFound, apiErr)
	default:
		if apiErr.HTTPStatus == http.StatusUnauthorized || apiErr.HTTPStatus == http.StatusForbidden {
			return fmt.Errorf("%w: %w", broker.ErrInvalidCredentials, apiErr)
		}
		return apiErr
	}
}
