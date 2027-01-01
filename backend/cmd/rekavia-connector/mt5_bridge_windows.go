//go:build windows

package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"ila/backend/internal/desktopconnector/engine"
)

const (
	mt5BridgeMaxBodyBytes = 256 * 1024
	mt5BridgeMaxTimeoutMS = 35000
	mt5BridgeMinTimeoutMS = 1000
	mt5BridgeStaleAfter   = 60 * time.Second
)

type mt5BridgeReq struct {
	Method     string
	BaseURL    string
	Path       string
	Token      string
	DeviceID   string
	DeviceName string
	TimeoutMS  int
	Body       string
}

type mt5LivePeer struct {
	DeviceName string
	Platform   string // "mt5" | "mt4"
	Login      string
	Server     string
	LatencyMS  int
	Balance    float64
	Equity     float64
	OpenCount  int
	LastSeen   time.Time
}

// mt5Bridge melayani permintaan HTTP dari RekaviaConnector.ex5 melalui folder
// FILE_COMMON MetaTrader 5 (rekavia_bridge\) sehingga EA tidak membutuhkan
// DLL maupun pengaturan manual Allow WebRequest di MT5.
type mt5Bridge struct {
	dir         string
	allowedHost string
	logs        *engine.RingLog
	onAlert     func(engine.AlertEvent)
	client      *http.Client

	mu    sync.RWMutex
	peers map[string]*mt5LivePeer
}

func mt5CommonBridgeDir() string {
	appData := strings.TrimSpace(os.Getenv("APPDATA"))
	if appData == "" {
		home, _ := os.UserHomeDir()
		appData = filepath.Join(home, "AppData", "Roaming")
	}
	return filepath.Join(appData, "MetaQuotes", "Terminal", "Common", "Files", "rekavia_bridge")
}

func newMT5Bridge(allowedHost string, logs *engine.RingLog, onAlert func(engine.AlertEvent)) *mt5Bridge {
	return &mt5Bridge{
		dir:         mt5CommonBridgeDir(),
		allowedHost: strings.ToLower(strings.TrimSpace(allowedHost)),
		logs:        logs,
		onAlert:     onAlert,
		client: &http.Client{
			Transport: &http.Transport{
				MaxIdleConns:        16,
				MaxIdleConnsPerHost: 8,
				IdleConnTimeout:     90 * time.Second,
			},
		},
		peers: make(map[string]*mt5LivePeer),
	}
}

func (b *mt5Bridge) Run(ctx context.Context) {
	if err := os.MkdirAll(b.dir, 0o700); err != nil {
		if b.logs != nil {
			b.logs.Add("warn", "MT5 Bridge", "Gagal menyiapkan folder bridge: "+err.Error())
		}
		return
	}

	b.writeAlive()
	pollTicker := time.NewTicker(25 * time.Millisecond)
	aliveTicker := time.NewTicker(3 * time.Second)
	cleanTicker := time.NewTicker(15 * time.Second)
	defer func() {
		pollTicker.Stop()
		aliveTicker.Stop()
		cleanTicker.Stop()
		b.removeAlive()
	}()

	for {
		select {
		case <-ctx.Done():
			return
		case <-aliveTicker.C:
			b.writeAlive()
		case <-cleanTicker.C:
			b.cleanupStaleFiles()
			b.checkStalePeers()
		case <-pollTicker.C:
			b.scanRequests(ctx)
		}
	}
}

func (b *mt5Bridge) Stop() {
	b.removeAlive()
}

func (b *mt5Bridge) writeAlive() {
	_ = os.MkdirAll(b.dir, 0o700)
	tmp := filepath.Join(b.dir, "bridge_alive.tmp")
	dst := filepath.Join(b.dir, "bridge_alive.txt")
	data := []byte(strconv.FormatInt(time.Now().UTC().Unix(), 10))
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return
	}
	for i := 0; i < 3; i++ {
		if err := os.Rename(tmp, dst); err == nil {
			return
		}
		time.Sleep(30 * time.Millisecond)
	}
	// Cadangan jika rename bentrok handle baca EA di Windows.
	_ = os.WriteFile(dst, data, 0o600)
	_ = os.Remove(tmp)
}

func (b *mt5Bridge) removeAlive() {
	_ = os.Remove(filepath.Join(b.dir, "bridge_alive.txt"))
}

func (b *mt5Bridge) scanRequests(ctx context.Context) {
	entries, err := os.ReadDir(b.dir)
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
		reqID := strings.TrimSuffix(strings.TrimPrefix(name, "req_"), ".req")
		if reqID == "" || strings.ContainsAny(reqID, `/\..`) {
			continue
		}
		reqPath := filepath.Join(b.dir, name)
		procPath := filepath.Join(b.dir, "proc_"+reqID+".tmp")
		// Claim atomik agar tidak diproses dua goroutine sekaligus.
		if err := os.Rename(reqPath, procPath); err != nil {
			continue
		}
		go b.handleClaimedRequest(ctx, reqID, procPath)
	}
}

func (b *mt5Bridge) handleClaimedRequest(ctx context.Context, reqID, procPath string) {
	raw, err := os.ReadFile(procPath)
	// Hapus segera agar token tidak tersisa di disk.
	_ = os.Remove(procPath)
	if err != nil {
		b.writeResponse(reqID, 502, `{"success":false,"message":"gagal membaca permintaan bridge"}`)
		return
	}

	req, err := parseBridgeRequest(raw, b.allowedHost)
	if err != nil {
		b.writeResponse(reqID, 400, fmt.Sprintf(`{"success":false,"message":%q}`, err.Error()))
		return
	}

	reqCtx, cancel := context.WithTimeout(ctx, time.Duration(req.TimeoutMS)*time.Millisecond)
	defer cancel()

	var bodyReader io.Reader
	if req.Body != "" {
		bodyReader = strings.NewReader(req.Body)
	}
	targetURL := strings.TrimRight(req.BaseURL, "/") + req.Path
	httpReq, err := http.NewRequestWithContext(reqCtx, req.Method, targetURL, bodyReader)
	if err != nil {
		b.writeResponse(reqID, 400, `{"success":false,"message":"URL permintaan tidak valid"}`)
		return
	}
	httpReq.Header.Set("Authorization", "Bearer "+req.Token)
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Accept", "application/json")
	if req.DeviceID != "" {
		httpReq.Header.Set("X-Device-Id", req.DeviceID)
	}
	if isMT4BridgePeer(req.DeviceName, req.DeviceID) {
		httpReq.Header.Set("X-Client-Type", "mt4_ea")
		httpReq.Header.Set("X-Client-Version", "1.00")
	} else {
		httpReq.Header.Set("X-Client-Type", "mt5_ea")
		httpReq.Header.Set("X-Client-Version", "1.1.0")
	}
	if req.DeviceName != "" {
		httpReq.Header.Set("X-Device-Name", req.DeviceName)
	}

	resp, err := b.client.Do(httpReq)
	if err != nil {
		b.writeResponse(reqID, 502, fmt.Sprintf(`{"success":false,"message":%q}`, err.Error()))
		return
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 512*1024))
	if err != nil {
		b.writeResponse(reqID, 502, `{"success":false,"message":"gagal membaca respons server"}`)
		return
	}

	if resp.StatusCode == http.StatusOK && strings.HasPrefix(req.Path, "/api/v1/connector/heartbeat") {
		b.recordHeartbeat(req)
	}

	b.writeResponse(reqID, resp.StatusCode, string(respBytes))
}

func (b *mt5Bridge) writeResponse(reqID string, status int, body string) {
	tmp := filepath.Join(b.dir, "resp_"+reqID+".tmp")
	dst := filepath.Join(b.dir, "resp_"+reqID+".res")
	var buf bytes.Buffer
	buf.WriteString(strconv.Itoa(status))
	buf.WriteByte('\n')
	buf.WriteString(body)
	if err := os.WriteFile(tmp, buf.Bytes(), 0o600); err == nil {
		_ = os.Rename(tmp, dst)
	}
}

func (b *mt5Bridge) recordHeartbeat(req *mt5BridgeReq) {
	var hb struct {
		BrokerLogin        any     `json:"broker_login"`
		Login              any     `json:"login"`
		BrokerServer       string  `json:"broker_server"`
		Server             string  `json:"server"`
		LatencyMS          int     `json:"latency_ms"`
		Balance            float64 `json:"balance"`
		Equity             float64 `json:"equity"`
		OpenPositionsCount int     `json:"open_positions_count"`
		OpenCount          int     `json:"open_count"`
	}
	_ = json.Unmarshal([]byte(req.Body), &hb)

	key := req.DeviceName
	if key == "" {
		key = req.DeviceID
	}
	if key == "" {
		key = "MT5"
	}

	loginVal := hb.BrokerLogin
	if loginVal == nil {
		loginVal = hb.Login
	}
	loginStr := ""
	if loginVal != nil {
		loginStr = fmt.Sprint(loginVal)
	}
	serverStr := strings.TrimSpace(hb.BrokerServer)
	if serverStr == "" {
		serverStr = strings.TrimSpace(hb.Server)
	}
	openCount := hb.OpenPositionsCount
	if openCount == 0 && hb.OpenCount > 0 {
		openCount = hb.OpenCount
	}
	brokerPingMS := hb.LatencyMS
	if brokerPingMS < 0 {
		brokerPingMS = 0
	}

	platform := "mt5"
	if isMT4BridgePeer(req.DeviceName, req.DeviceID) {
		platform = "mt4"
	}
	platformUpper := strings.ToUpper(platform)

	b.mu.Lock()
	_, existed := b.peers[key]
	b.peers[key] = &mt5LivePeer{
		DeviceName: key,
		Platform:   platform,
		Login:      loginStr,
		Server:     serverStr,
		LatencyMS:  brokerPingMS,
		Balance:    hb.Balance,
		Equity:     hb.Equity,
		OpenCount:  openCount,
		LastSeen:   time.Now(),
	}
	b.mu.Unlock()

	if !existed {
		info := key
		if serverStr != "" {
			info += " (" + serverStr + ")"
		}
		if b.logs != nil {
			b.logs.Add("info", platformUpper+" Bridge", "Terhubung dengan "+info)
		}
		if b.onAlert != nil {
			go b.onAlert(engine.AlertEvent{
				Title: platformUpper + " Terhubung",
				Body:  info + " online dan siap eksekusi.",
				Level: "success",
				URL:   "/app/akun",
				Tag:   platform + ":" + key + ":up",
			})
		}
	}
}

func (b *mt5Bridge) checkStalePeers() {
	cutoff := time.Now().Add(-55 * time.Second)
	var dropped []*mt5LivePeer
	b.mu.Lock()
	for k, p := range b.peers {
		if p.LastSeen.Before(cutoff) {
			dropped = append(dropped, p)
			delete(b.peers, k)
		}
	}
	b.mu.Unlock()

	if b.onAlert == nil {
		return
	}
	for _, p := range dropped {
		plat := p.Platform
		if plat == "" {
			plat = "mt5"
		}
		platUpper := strings.ToUpper(plat)
		termName := "MetaTrader 5"
		if plat == "mt4" {
			termName = "MetaTrader 4"
		}
		info := p.DeviceName
		if p.Server != "" {
			info += " (" + p.Server + ")"
		}
		go b.onAlert(engine.AlertEvent{
			Title: platUpper + " Terputus",
			Body:  info + " tidak merespons — periksa terminal " + termName + ".",
			Level: "warning",
			URL:   "/app/akun",
			Tag:   plat + ":" + p.DeviceName + ":down",
		})
	}
}

// ActiveStatuses mengembalikan daftar MT5 EA yang sedang aktif lewat Local Bridge
// dalam 60 detik terakhir agar ikut tampil di System Tray popup.
func (b *mt5Bridge) ActiveStatuses() []engine.WorkerStatus {
	if b == nil {
		return nil
	}
	cutoff := time.Now().Add(-60 * time.Second)
	b.mu.RLock()
	defer b.mu.RUnlock()

	out := make([]engine.WorkerStatus, 0, len(b.peers))
	for _, p := range b.peers {
		if p.LastSeen.Before(cutoff) {
			continue
		}
		label := p.DeviceName
		if p.Server != "" {
			label = p.DeviceName + " · " + p.Server
		}
		plat := p.Platform
		if plat == "" {
			plat = "mt5"
		}
		out = append(out, engine.WorkerStatus{
			ID:              plat + ":" + p.DeviceName,
			Label:           label,
			BrokerType:      plat,
			Enabled:         true,
			ServerConnected: true,
			BrokerConnected: true,
			LatencyMS:       p.LatencyMS,
			Balance:         p.Balance,
			Equity:          p.Equity,
			OpenCount:       p.OpenCount,
		})
	}
	return out
}

func isMT4BridgePeer(deviceName, deviceID string) bool {
	dn := strings.ToUpper(strings.TrimSpace(deviceName))
	di := strings.ToUpper(strings.TrimSpace(deviceID))
	return strings.HasPrefix(dn, "MT4-") || dn == "MT4" || strings.HasPrefix(di, "MT4-")
}

func (b *mt5Bridge) cleanupStaleFiles() {
	entries, err := os.ReadDir(b.dir)
	if err != nil {
		return
	}
	cutoff := time.Now().Add(-mt5BridgeStaleAfter)
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if name == "bridge_alive.txt" {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		if info.ModTime().Before(cutoff) {
			_ = os.Remove(filepath.Join(b.dir, name))
		}
	}
}

func isTrustedConnectorHost(rawURL, allowedHost string) bool {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || u.Host == "" {
		return false
	}
	host := strings.ToLower(u.Hostname())
	scheme := strings.ToLower(u.Scheme)
	if host == "localhost" || host == "127.0.0.1" {
		return scheme == "http" || scheme == "https"
	}
	if scheme != "https" {
		return false
	}
	if host == "api.ilatrading.com" || host == "app.ilatrading.com" || host == "ilatrading.com" || host == "www.ilatrading.com" || host == "rekavia.com" || host == "www.rekavia.com" || (allowedHost != "" && host == strings.ToLower(allowedHost)) {
		return true
	}
	return false
}

func canonicalBridgeBaseURL(rawURL string) string {
	trimmed := strings.TrimRight(strings.TrimSpace(rawURL), "/")
	u, err := url.Parse(trimmed)
	if err != nil || u.Host == "" || !strings.EqualFold(u.Scheme, "https") || u.Port() != "" {
		return trimmed
	}
	switch strings.ToLower(u.Hostname()) {
	case "ilatrading.com", "www.ilatrading.com", "app.ilatrading.com", "rekavia.com", "www.rekavia.com":
		return "https://api.ilatrading.com"
	default:
		return trimmed
	}
}

func parseBridgeRequest(raw []byte, allowedHost string) (*mt5BridgeReq, error) {
	if len(raw) == 0 {
		return nil, errors.New("permintaan kosong")
	}
	if len(raw) > mt5BridgeMaxBodyBytes {
		return nil, errors.New("ukuran permintaan melebihi batas")
	}
	parts := strings.SplitN(string(raw), "\n", 8)
	if len(parts) < 7 {
		return nil, errors.New("format permintaan bridge tidak lengkap")
	}
	method := strings.ToUpper(strings.TrimSpace(parts[0]))
	if method != http.MethodGet && method != http.MethodPost {
		return nil, fmt.Errorf("metode HTTP tidak diizinkan: %s", method)
	}
	baseURL := strings.TrimSpace(parts[1])
	if !isTrustedConnectorHost(baseURL, allowedHost) {
		return nil, errors.New("tujuan server tidak tepercaya")
	}
	baseURL = canonicalBridgeBaseURL(baseURL)
	path := strings.TrimSpace(parts[2])
	if !strings.HasPrefix(path, "/api/v1/connector/") || strings.Contains(path, "..") {
		return nil, errors.New("path endpoint tidak diizinkan")
	}
	token := strings.TrimSpace(parts[3])
	if len(token) < 8 {
		return nil, errors.New("token konektor tidak valid")
	}
	deviceID := strings.TrimSpace(parts[4])
	deviceName := strings.TrimSpace(parts[5])
	timeoutMS, _ := strconv.Atoi(strings.TrimSpace(parts[6]))
	if timeoutMS < mt5BridgeMinTimeoutMS {
		timeoutMS = 5000
	}
	if timeoutMS > mt5BridgeMaxTimeoutMS {
		timeoutMS = mt5BridgeMaxTimeoutMS
	}
	body := ""
	if len(parts) == 8 {
		body = parts[7]
	}

	return &mt5BridgeReq{
		Method:     method,
		BaseURL:    baseURL,
		Path:       path,
		Token:      token,
		DeviceID:   deviceID,
		DeviceName: deviceName,
		TimeoutMS:  timeoutMS,
		Body:       body,
	}, nil
}
