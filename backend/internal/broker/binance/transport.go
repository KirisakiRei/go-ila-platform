package binance

import (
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
	DefaultFAPIBaseURL = "https://fapi.binance.com"
	DefaultSpotBaseURL = "https://api.binance.com"
	defaultRecvWindow  = "5000"
	defaultHTTPTimeout = 10 * time.Second
)

// APIError merepresentasikan galat terstruktur dari Binance REST API.
type APIError struct {
	HTTPStatus int
	Code       int    `json:"code"`
	Msg        string `json:"msg"`
}

func (e *APIError) Error() string {
	return fmt.Sprintf("binance error (%d, http %d): %s", e.Code, e.HTTPStatus, e.Msg)
}

type transport struct {
	fapiBaseURL  string
	spotBaseURL  string
	httpClient   *http.Client
	apiKey       string
	apiSecret    string
	timeOffsetMs atomic.Int64
	now          func() time.Time
}

func newTransport(fapiBaseURL, spotBaseURL string, httpClient *http.Client) *transport {
	if strings.TrimSpace(fapiBaseURL) == "" {
		fapiBaseURL = DefaultFAPIBaseURL
	}
	if strings.TrimSpace(spotBaseURL) == "" {
		spotBaseURL = DefaultSpotBaseURL
	}
	if httpClient == nil {
		httpClient = &http.Client{Timeout: defaultHTTPTimeout}
	}
	return &transport{
		fapiBaseURL: strings.TrimRight(strings.TrimSpace(fapiBaseURL), "/"),
		spotBaseURL: strings.TrimRight(strings.TrimSpace(spotBaseURL), "/"),
		httpClient:  httpClient,
		now:         time.Now,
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

func (t *transport) sign(query string) string {
	mac := hmac.New(sha256.New, []byte(t.apiSecret))
	_, _ = mac.Write([]byte(query))
	return hex.EncodeToString(mac.Sum(nil))
}

func (t *transport) timestampMs() int64 {
	return t.now().UnixMilli() + t.timeOffsetMs.Load()
}

// syncTime menyelaraskan offset jam lokal terhadap server Binance agar request
// bertanda tangan tidak ditolak dengan -1021.
func (t *transport) syncTime(ctx context.Context) error {
	var resp struct {
		ServerTime int64 `json:"serverTime"`
	}
	before := t.now().UnixMilli()
	if err := t.doPublic(ctx, t.fapiBaseURL, http.MethodGet, "/fapi/v1/time", nil, &resp); err != nil {
		return err
	}
	if resp.ServerTime > 0 {
		after := t.now().UnixMilli()
		localMid := (before + after) / 2
		t.timeOffsetMs.Store(resp.ServerTime - localMid)
	}
	return nil
}

func (t *transport) doPublic(ctx context.Context, baseURL, method, path string, params url.Values, out any) error {
	endpoint := baseURL + path
	if len(params) > 0 {
		endpoint += "?" + params.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint, nil)
	if err != nil {
		return err
	}
	return t.execute(req, out)
}

func (t *transport) doSigned(ctx context.Context, baseURL, method, path string, params url.Values, out any) error {
	err := t.doSignedOnce(ctx, baseURL, method, path, params, out)
	var apiErr *APIError
	// -1021: timestamp di luar recvWindow -> sinkronkan jam lalu ulang sekali.
	if errors.As(err, &apiErr) && apiErr.Code == -1021 {
		if syncErr := t.syncTime(ctx); syncErr == nil {
			return t.doSignedOnce(ctx, baseURL, method, path, params, out)
		}
	}
	return err
}

func (t *transport) doSignedOnce(ctx context.Context, baseURL, method, path string, params url.Values, out any) error {
	if t.apiKey == "" || t.apiSecret == "" {
		return broker.ErrNotConnected
	}
	q := url.Values{}
	for k, vals := range params {
		for _, v := range vals {
			q.Add(k, v)
		}
	}
	q.Set("recvWindow", defaultRecvWindow)
	q.Set("timestamp", strconv.FormatInt(t.timestampMs(), 10))
	encoded := q.Encode()
	sig := t.sign(encoded)
	endpoint := baseURL + path + "?" + encoded + "&signature=" + sig

	req, err := http.NewRequestWithContext(ctx, method, endpoint, nil)
	if err != nil {
		return err
	}
	req.Header.Set("X-MBX-APIKEY", t.apiKey)
	return t.execute(req, out)
}

func (t *transport) execute(req *http.Request, out any) error {
	resp, err := t.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()

	// Batasi baca body hingga 8 MB (exchangeInfo bisa beberapa MB).
	body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return err
	}
	if resp.StatusCode >= 400 {
		apiErr := &APIError{HTTPStatus: resp.StatusCode}
		if json.Unmarshal(body, apiErr) != nil || apiErr.Msg == "" {
			apiErr.Msg = strings.TrimSpace(string(body))
		}
		return translateAPIError(apiErr)
	}
	if out == nil || len(body) == 0 {
		return nil
	}
	if err := json.Unmarshal(body, out); err != nil {
		return fmt.Errorf("membaca respons binance: %w", err)
	}
	return nil
}

func translateAPIError(apiErr *APIError) error {
	switch apiErr.Code {
	case -2014, -2015, -1022:
		return fmt.Errorf("%w: %w", broker.ErrInvalidCredentials, apiErr)
	case -2019, -2018:
		return fmt.Errorf("%w: %w", broker.ErrInsufficientMargin, apiErr)
	case -2011, -2013:
		return fmt.Errorf("%w: %w", broker.ErrPositionNotFound, apiErr)
	case -1121:
		return fmt.Errorf("%w: %w", broker.ErrUnsupported, apiErr)
	default:
		if apiErr.HTTPStatus == http.StatusUnauthorized || apiErr.HTTPStatus == http.StatusForbidden {
			return fmt.Errorf("%w: %w", broker.ErrInvalidCredentials, apiErr)
		}
		return apiErr
	}
}
