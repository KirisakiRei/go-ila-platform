package okx

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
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
	DefaultBaseURL     = "https://www.okx.com"
	defaultHTTPTimeout = 10 * time.Second
)

// APIError merepresentasikan galat terstruktur dari OKX V5 REST API.
type APIError struct {
	HTTPStatus int
	Code       string `json:"code"`
	Msg        string `json:"msg"`
}

func (e *APIError) Error() string {
	return fmt.Sprintf("okx error (%s, http %d): %s", e.Code, e.HTTPStatus, e.Msg)
}

type apiEnvelope struct {
	Code string          `json:"code"`
	Msg  string          `json:"msg"`
	Data json.RawMessage `json:"data"`
}

type transport struct {
	baseURL      string
	httpClient   *http.Client
	apiKey       string
	apiSecret    string
	passphrase   string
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

func (t *transport) setCredentials(apiKey, apiSecret, passphrase string) {
	t.apiKey = strings.TrimSpace(apiKey)
	t.apiSecret = strings.TrimSpace(apiSecret)
	t.passphrase = strings.TrimSpace(passphrase)
}

func (t *transport) clearCredentials() {
	t.apiKey = ""
	t.apiSecret = ""
	t.passphrase = ""
}

func (t *transport) sign(prehash string) string {
	mac := hmac.New(sha256.New, []byte(t.apiSecret))
	_, _ = mac.Write([]byte(prehash))
	return base64.StdEncoding.EncodeToString(mac.Sum(nil))
}

func (t *transport) timestampISO() string {
	ms := t.now().UnixMilli() + t.timeOffsetMs.Load()
	return time.UnixMilli(ms).UTC().Format("2006-01-02T15:04:05.000Z")
}

// syncTime menyelaraskan offset jam lokal terhadap server OKX agar request
// bertanda tangan tidak ditolak dengan kode 50102.
func (t *transport) syncTime(ctx context.Context) error {
	var data []struct {
		TS string `json:"ts"`
	}
	before := t.now().UnixMilli()
	if err := t.doPublic(ctx, http.MethodGet, "/api/v5/public/time", nil, &data); err != nil {
		return err
	}
	if len(data) > 0 {
		if serverMs, err := strconv.ParseInt(strings.TrimSpace(data[0].TS), 10, 64); err == nil && serverMs > 0 {
			after := t.now().UnixMilli()
			localMid := (before + after) / 2
			t.timeOffsetMs.Store(serverMs - localMid)
		}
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
	// 50102: Timestamp request expired -> sinkronkan jam lalu ulang sekali.
	if errors.As(err, &apiErr) && apiErr.Code == "50102" {
		if syncErr := t.syncTime(ctx); syncErr == nil {
			return t.doSignedOnce(ctx, method, path, params, body, out)
		}
	}
	return err
}

func (t *transport) doSignedOnce(ctx context.Context, method, path string, params url.Values, body any, out any) error {
	if t.apiKey == "" || t.apiSecret == "" || t.passphrase == "" {
		return broker.ErrNotConnected
	}

	ts := t.timestampISO()
	requestPath := path
	var rawBody string
	var reqBody io.Reader

	if method == http.MethodGet {
		if len(params) > 0 {
			requestPath += "?" + params.Encode()
		}
	} else {
		if body != nil {
			b, err := json.Marshal(body)
			if err != nil {
				return fmt.Errorf("serialisasi body okx: %w", err)
			}
			rawBody = string(b)
		} else {
			rawBody = "{}"
		}
		reqBody = bytes.NewBufferString(rawBody)
	}

	prehash := ts + method + requestPath + rawBody
	req, err := http.NewRequestWithContext(ctx, method, t.baseURL+requestPath, reqBody)
	if err != nil {
		return err
	}
	req.Header.Set("OK-ACCESS-KEY", t.apiKey)
	req.Header.Set("OK-ACCESS-SIGN", t.sign(prehash))
	req.Header.Set("OK-ACCESS-TIMESTAMP", ts)
	req.Header.Set("OK-ACCESS-PASSPHRASE", t.passphrase)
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
			Code:       env.Code,
			Msg:        env.Msg,
		}
		if unmarshalErr != nil || apiErr.Msg == "" {
			apiErr.Msg = strings.TrimSpace(string(body))
		}
		return translateAPIError(apiErr)
	}
	if unmarshalErr != nil {
		return fmt.Errorf("membaca respons okx: %w", unmarshalErr)
	}
	if env.Code != "0" {
		// Beberapa endpoint order OKX mengembalikan code "1" dengan rincian sCode/sMsg di data[0].
		code, msg := env.Code, env.Msg
		if subCode, subMsg := extractSubError(env.Data); subCode != "" {
			code = subCode
			if subMsg != "" {
				msg = subMsg
			}
		}
		return translateAPIError(&APIError{
			HTTPStatus: resp.StatusCode,
			Code:       code,
			Msg:        msg,
		})
	}
	if out == nil || len(env.Data) == 0 || string(env.Data) == "null" {
		return nil
	}
	if err := json.Unmarshal(env.Data, out); err != nil {
		return fmt.Errorf("membaca data okx: %w", err)
	}
	return nil
}

func extractSubError(raw json.RawMessage) (string, string) {
	if len(raw) == 0 {
		return "", ""
	}
	var items []struct {
		SCode string `json:"sCode"`
		SMsg  string `json:"sMsg"`
	}
	if err := json.Unmarshal(raw, &items); err != nil || len(items) == 0 {
		return "", ""
	}
	if items[0].SCode != "" && items[0].SCode != "0" {
		return items[0].SCode, items[0].SMsg
	}
	return "", ""
}

func translateAPIError(apiErr *APIError) error {
	switch apiErr.Code {
	case "50101", "50103", "50104", "50105", "50106", "50107", "50110", "50111", "50113", "50119", "50120":
		return fmt.Errorf("%w: %w", broker.ErrInvalidCredentials, apiErr)
	case "51008", "51009", "51119", "51120":
		return fmt.Errorf("%w: %w", broker.ErrInsufficientMargin, apiErr)
	case "51400", "51401", "51603", "51169":
		return fmt.Errorf("%w: %w", broker.ErrPositionNotFound, apiErr)
	case "51001":
		return fmt.Errorf("%w: %w", broker.ErrUnsupported, apiErr)
	default:
		if apiErr.HTTPStatus == http.StatusUnauthorized || apiErr.HTTPStatus == http.StatusForbidden {
			return fmt.Errorf("%w: %w", broker.ErrInvalidCredentials, apiErr)
		}
		return apiErr
	}
}
