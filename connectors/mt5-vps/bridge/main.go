// ila-mt5-bridge is a minimal Linux HTTPS bridge implementing the
// FILE_COMMON\rekavia_bridge protocol already supported by ILAConnector.ex5.
// Using native Go TLS avoids Wine WinHTTP/GnuTLS quirks with Cloudflare and
// eliminates binary common.ini WebRequest URL whitelisting.
package main

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

const (
	defaultBridgeDir      = "/wine/drive_c/users/ila/AppData/Roaming/MetaQuotes/Terminal/Common/Files/rekavia_bridge"
	defaultAllowedBaseURL = "https://api.ilatrading.com"
	clientVersion         = "1.28-vps"
	maxTimeoutMS          = 35000
	defaultTimeoutMS      = 10000
	maxResponseBytes      = 2 << 20 // 2 MiB
)

type bridgeConfig struct {
	bridgeDir     string
	allowedHosts  map[string]struct{}
	httpClient    *http.Client
	pollInterval  time.Duration
	aliveInterval time.Duration
}

type bridgeRequest struct {
	Method     string
	BaseURL    string
	Path       string
	Token      string
	DeviceID   string
	DeviceName string
	TimeoutMS  int
	Body       string
}

func parseBridgeRequest(raw string) (bridgeRequest, error) {
	parts := strings.SplitN(raw, "\n", 8)
	if len(parts) < 7 {
		return bridgeRequest{}, fmt.Errorf("malformed bridge request: expected >=7 lines, got %d", len(parts))
	}
	trim := func(s string) string {
		return strings.TrimSpace(strings.TrimRight(s, "\r"))
	}
	timeoutMS, err := strconv.Atoi(trim(parts[6]))
	if err != nil || timeoutMS <= 0 {
		timeoutMS = defaultTimeoutMS
	}
	if timeoutMS > maxTimeoutMS {
		timeoutMS = maxTimeoutMS
	}
	if timeoutMS < 1000 {
		timeoutMS = 1000
	}
	body := ""
	if len(parts) == 8 {
		body = parts[7]
	}
	return bridgeRequest{
		Method:     strings.ToUpper(trim(parts[0])),
		BaseURL:    strings.TrimRight(trim(parts[1]), "/"),
		Path:       trim(parts[2]),
		Token:      trim(parts[3]),
		DeviceID:   trim(parts[4]),
		DeviceName: trim(parts[5]),
		TimeoutMS:  timeoutMS,
		Body:       body,
	}, nil
}

func parseAllowedHosts(raw string) map[string]struct{} {
	hosts := make(map[string]struct{})
	for _, entry := range strings.Split(raw, ",") {
		entry = strings.TrimSpace(entry)
		if entry == "" {
			continue
		}
		if !strings.Contains(entry, "://") {
			entry = "https://" + entry
		}
		if u, err := url.Parse(entry); err == nil && u.Host != "" {
			hosts[strings.ToLower(u.Host)] = struct{}{}
		}
	}
	return hosts
}

func (c *bridgeConfig) isAllowedURL(rawURL string) bool {
	u, err := url.Parse(rawURL)
	if err != nil {
		return false
	}
	if u.Scheme != "https" && u.Scheme != "http" {
		return false
	}
	_, ok := c.allowedHosts[strings.ToLower(u.Host)]
	return ok
}

func (c *bridgeConfig) writeAlive() error {
	if err := os.MkdirAll(c.bridgeDir, 0o750); err != nil {
		return err
	}
	tmp := filepath.Join(c.bridgeDir, "bridge_alive.tmp")
	dst := filepath.Join(c.bridgeDir, "bridge_alive.txt")
	ts := strconv.FormatInt(time.Now().UTC().Unix(), 10)
	if err := os.WriteFile(tmp, []byte(ts), 0o640); err != nil {
		return err
	}
	return os.Rename(tmp, dst)
}

func (c *bridgeConfig) executeOne(ctx context.Context, reqFile string) {
	base := filepath.Base(reqFile)
	if !strings.HasPrefix(base, "req_") || !strings.HasSuffix(base, ".req") {
		return
	}
	reqID := strings.TrimSuffix(strings.TrimPrefix(base, "req_"), ".req")
	respTmp := filepath.Join(c.bridgeDir, "resp_"+reqID+".tmp")
	respDst := filepath.Join(c.bridgeDir, "resp_"+reqID+".res")

	data, err := os.ReadFile(reqFile)
	_ = os.Remove(reqFile)
	if err != nil {
		return
	}

	writeResp := func(status int, body string) {
		payload := strconv.Itoa(status) + "\n" + body
		if wErr := os.WriteFile(respTmp, []byte(payload), 0o640); wErr != nil {
			return
		}
		_ = os.Rename(respTmp, respDst)
	}

	parsed, err := parseBridgeRequest(string(data))
	if err != nil {
		writeResp(400, err.Error())
		return
	}
	if parsed.Method != http.MethodGet && parsed.Method != http.MethodPost && parsed.Method != http.MethodPut && parsed.Method != http.MethodDelete && parsed.Method != http.MethodPatch {
		writeResp(405, "unsupported method")
		return
	}
	if !strings.HasPrefix(parsed.Path, "/") {
		writeResp(400, "invalid path")
		return
	}
	fullURL := parsed.BaseURL + parsed.Path
	if !c.isAllowedURL(fullURL) {
		writeResp(403, "target host not allowed")
		return
	}

	reqCtx, cancel := context.WithTimeout(ctx, time.Duration(parsed.TimeoutMS)*time.Millisecond)
	defer cancel()

	var bodyReader io.Reader
	if len(parsed.Body) > 0 {
		bodyReader = bytes.NewBufferString(parsed.Body)
	}
	httpReq, err := http.NewRequestWithContext(reqCtx, parsed.Method, fullURL, bodyReader)
	if err != nil {
		writeResp(400, err.Error())
		return
	}
	httpReq.Header.Set("Authorization", "Bearer "+parsed.Token)
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Accept", "application/json")
	httpReq.Header.Set("X-Device-Id", parsed.DeviceID)
	httpReq.Header.Set("X-Client-Type", "mt5_ea")
	httpReq.Header.Set("X-Client-Version", clientVersion)
	httpReq.Header.Set("X-Device-Name", parsed.DeviceName)
	httpReq.Header.Set("User-Agent", "ILA-MT5-VPS-Bridge/"+clientVersion)

	resp, err := c.httpClient.Do(httpReq)
	if err != nil {
		writeResp(502, err.Error())
		return
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes))
	if err != nil {
		writeResp(502, err.Error())
		return
	}
	writeResp(resp.StatusCode, string(respBytes))
}

func (c *bridgeConfig) scanOnce(ctx context.Context) {
	entries, err := os.ReadDir(c.bridgeDir)
	if err != nil {
		return
	}
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if !strings.HasPrefix(name, "req_") || !strings.HasSuffix(name, ".req") {
			continue
		}
		fullPath := filepath.Join(c.bridgeDir, name)
		// Run in goroutine so long-poll (/poll?wait=20) never blocks heartbeat/report requests.
		go c.executeOne(ctx, fullPath)
	}
}

func main() {
	bridgeDir := strings.TrimSpace(os.Getenv("ILA_BRIDGE_DIR"))
	if bridgeDir == "" {
		bridgeDir = defaultBridgeDir
	}
	allowedRaw := strings.TrimSpace(os.Getenv("ILA_ALLOWED_BASE_URLS"))
	if allowedRaw == "" {
		allowedRaw = defaultAllowedBaseURL
	}

	transport := &http.Transport{
		MaxIdleConns:        16,
		MaxIdleConnsPerHost: 8,
		IdleConnTimeout:     90 * time.Second,
		ForceAttemptHTTP2:   true,
	}
	cfg := &bridgeConfig{
		bridgeDir:     bridgeDir,
		allowedHosts:  parseAllowedHosts(allowedRaw),
		httpClient:    &http.Client{Transport: transport},
		pollInterval:  25 * time.Millisecond,
		aliveInterval: 3 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	if err := cfg.writeAlive(); err != nil {
		log.Fatalf("[ila-mt5-bridge] init bridge_alive failed: %v", err)
	}
	log.Printf("[ila-mt5-bridge] started dir=%s allowed_hosts=%d", cfg.bridgeDir, len(cfg.allowedHosts))

	aliveTicker := time.NewTicker(cfg.aliveInterval)
	defer aliveTicker.Stop()
	pollTicker := time.NewTicker(cfg.pollInterval)
	defer pollTicker.Stop()

	for {
		select {
		case <-ctx.Done():
			log.Printf("[ila-mt5-bridge] stopping")
			return
		case <-aliveTicker.C:
			if err := cfg.writeAlive(); err != nil {
				log.Printf("[ila-mt5-bridge] writeAlive error: %v", err)
			}
		case <-pollTicker.C:
			cfg.scanOnce(ctx)
		}
	}
}
