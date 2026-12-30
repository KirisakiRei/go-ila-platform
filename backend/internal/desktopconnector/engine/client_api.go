package engine

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"ila/backend/internal/dto"
)

const (
	desktopClientVersion = "1.0.0"
	maxRetryItems        = 128
)

type retryJob struct {
	method string
	path   string
	body   []byte
}

// apiClient adalah 1 singleton HTTP client ber-keep-alive ke server Rekavia.
type apiClient struct {
	baseURL       string
	token         string
	deviceID      string
	devName       string
	clientType    string
	clientVersion string
	http          *http.Client

	retryMu sync.Mutex
	retries []retryJob
}

func newAPIClient(baseURL, token, deviceID, devName, clientType string) *apiClient {
	if strings.TrimSpace(clientType) == "" {
		clientType = "desktop"
	}
	transport := &http.Transport{
		MaxIdleConns:        16,
		MaxIdleConnsPerHost: 4,
		IdleConnTimeout:     90 * time.Second,
		TLSHandshakeTimeout: 5 * time.Second,
	}
	return &apiClient{
		baseURL:       strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		token:         strings.TrimSpace(token),
		deviceID:      strings.TrimSpace(deviceID),
		devName:       strings.TrimSpace(devName),
		clientType:    strings.TrimSpace(clientType),
		clientVersion: desktopClientVersion,
		http: &http.Client{
			Timeout:   10 * time.Second,
			Transport: transport,
		},
	}
}

func (c *apiClient) resetConnections() {
	if tr, ok := c.http.Transport.(*http.Transport); ok {
		tr.CloseIdleConnections()
	}
}

func (c *apiClient) wsURL() string {
	u := c.baseURL
	switch {
	case strings.HasPrefix(u, "https://"):
		u = "wss://" + strings.TrimPrefix(u, "https://")
	case strings.HasPrefix(u, "http://"):
		u = "ws://" + strings.TrimPrefix(u, "http://")
	}
	return u + "/api/v1/connector/ws"
}

func (c *apiClient) headers() http.Header {
	h := make(http.Header)
	h.Set("Authorization", "Bearer "+c.token)
	h.Set("Content-Type", "application/json")
	h.Set("Accept", "application/json")
	h.Set("X-Device-Id", c.deviceID)
	h.Set("X-Client-Type", c.clientType)
	ver := c.clientVersion
	if ver == "" {
		ver = desktopClientVersion
	}
	h.Set("X-Client-Version", ver)
	if c.devName != "" {
		h.Set("X-Device-Name", c.devName)
	}
	return h
}

func (c *apiClient) doJSON(ctx context.Context, method, path string, payload any, out any) (int, int, error) {
	var bodyBytes []byte
	var err error
	if payload != nil {
		bodyBytes, err = json.Marshal(payload)
		if err != nil {
			return 0, 0, err
		}
	}
	return c.doRaw(ctx, method, path, bodyBytes, out)
}

func (c *apiClient) doRaw(ctx context.Context, method, path string, bodyBytes []byte, out any) (int, int, error) {
	var reader io.Reader
	if len(bodyBytes) > 0 {
		reader = bytes.NewReader(bodyBytes)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, reader)
	if err != nil {
		return 0, 0, err
	}
	req.Header = c.headers()

	t0 := time.Now()
	resp, err := c.http.Do(req)
	latency := int(time.Since(t0).Milliseconds())
	if err != nil {
		return 0, latency, err
	}
	defer resp.Body.Close()

	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode >= 400 {
		return resp.StatusCode, latency, fmt.Errorf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	if out != nil && len(raw) > 0 {
		var envelope struct {
			Data json.RawMessage `json:"data"`
		}
		if err := json.Unmarshal(raw, &envelope); err == nil && len(envelope.Data) > 0 {
			_ = json.Unmarshal(envelope.Data, out)
		}
	}
	return resp.StatusCode, latency, nil
}

func (c *apiClient) enqueueRetry(method, path string, payload any) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return
	}
	c.retryMu.Lock()
	defer c.retryMu.Unlock()
	if len(c.retries) >= maxRetryItems {
		c.retries = c.retries[1:]
	}
	c.retries = append(c.retries, retryJob{method: method, path: path, body: raw})
}

func (c *apiClient) flushRetries(ctx context.Context) {
	c.retryMu.Lock()
	if len(c.retries) == 0 {
		c.retryMu.Unlock()
		return
	}
	pending := append([]retryJob(nil), c.retries...)
	c.retries = c.retries[:0]
	c.retryMu.Unlock()

	for i, job := range pending {
		if _, _, err := c.doRaw(ctx, job.method, job.path, job.body, nil); err != nil {
			c.retryMu.Lock()
			c.retries = append(pending[i:], c.retries...)
			if len(c.retries) > maxRetryItems {
				c.retries = c.retries[len(c.retries)-maxRetryItems:]
			}
			c.retryMu.Unlock()
			return
		}
	}
}

func (c *apiClient) Heartbeat(ctx context.Context, req dto.ConnectorHeartbeatRequest) (*dto.ConnectorHeartbeatResponse, int, error) {
	var out dto.ConnectorHeartbeatResponse
	_, lat, err := c.doJSON(ctx, http.MethodPost, "/api/v1/connector/heartbeat", req, &out)
	if err != nil {
		return nil, lat, err
	}
	return &out, lat, nil
}

func (c *apiClient) Ack(ctx context.Context, cmdID string) error {
	_, _, err := c.doJSON(ctx, http.MethodPost, "/api/v1/connector/commands/"+cmdID+"/ack", map[string]any{}, nil)
	return err
}

func (c *apiClient) Report(ctx context.Context, cmdID string, req dto.ConnectorCommandReportRequest) {
	path := "/api/v1/connector/commands/" + cmdID + "/report"
	if _, _, err := c.doJSON(ctx, http.MethodPost, path, req, nil); err != nil {
		c.enqueueRetry(http.MethodPost, path, req)
	}
}

func (c *apiClient) SendEvent(ctx context.Context, req dto.ConnectorEventRequest) {
	path := "/api/v1/connector/events"
	if _, _, err := c.doJSON(ctx, http.MethodPost, path, req, nil); err != nil {
		c.enqueueRetry(http.MethodPost, path, req)
	}
}

func (c *apiClient) SyncPositions(ctx context.Context, req dto.ConnectorPositionsSyncRequest) error {
	_, _, err := c.doJSON(ctx, http.MethodPost, "/api/v1/connector/positions/sync", req, nil)
	return err
}
