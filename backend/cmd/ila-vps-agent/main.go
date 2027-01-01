package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unicode/utf16"
)

const (
	agentVersion   = "1.2.0"
	isolatedNet    = "ila-mt5-isolated"
	containerUID   = 1001
	containerGID   = 1001
	maxJobRespSize = 2 << 20
	eaSyncInterval = 15 * time.Minute
)

type agentConfig struct {
	APIBaseURL string
	NodeToken  string
	MT5Image   string
	SlotMemMB  int
	SlotSwapMB int
	DataDir    string
	RunDir     string
	LogWaitSec int
}

type apiEnvelope struct {
	Success bool            `json:"success"`
	Message string          `json:"message"`
	Data    json.RawMessage `json:"data"`
	Error   string          `json:"error"`
}

type jobPayload struct {
	SlotID         string `json:"slot_id"`
	ContainerName  string `json:"container_name"`
	AccountID      string `json:"account_id"`
	BrokerServer   string `json:"broker_server,omitempty"`
	BrokerLogin    string `json:"broker_login,omitempty"`
	BrokerPassword string `json:"broker_password,omitempty"`
	ConnectorToken string `json:"connector_token,omitempty"`
	ServerURL      string `json:"server_url,omitempty"`
	MagicNumber    int64  `json:"magic_number,omitempty"`
}

type polledJob struct {
	JobID     string      `json:"job_id"`
	SlotID    string      `json:"slot_id"`
	Action    string      `json:"action"`
	Payload   *jobPayload `json:"payload,omitempty"`
	ExpiresAt time.Time   `json:"expires_at"`
}

type containerReport struct {
	SlotID        string `json:"slot_id"`
	ContainerName string `json:"container_name"`
	Running       bool   `json:"running"`
	RAMMB         int    `json:"ram_mb"`
	RestartCount  int    `json:"restart_count"`
	State         string `json:"state"`
}

type heartbeatPayload struct {
	AgentVersion string            `json:"agent_version"`
	RAMUsedMB    int               `json:"ram_used_mb"`
	RAMTotalMB   int               `json:"ram_total_mb"`
	CPUPct       float64           `json:"cpu_pct"`
	Containers   []containerReport `json:"containers"`
}

type jobReportPayload struct {
	Status       string `json:"status"`
	SlotStatus   string `json:"slot_status,omitempty"`
	ErrorCode    string `json:"error_code,omitempty"`
	ErrorMessage string `json:"error_message,omitempty"`
	RAMMB        int    `json:"ram_mb,omitempty"`
}

func loadConfig() (agentConfig, error) {
	token := strings.TrimSpace(os.Getenv("VPS_NODE_TOKEN"))
	if token == "" {
		return agentConfig{}, errors.New("VPS_NODE_TOKEN wajib diisi")
	}
	baseURL := strings.TrimRight(strings.TrimSpace(os.Getenv("ILA_API_BASE_URL")), "/")
	if baseURL == "" {
		baseURL = "https://api.ilatrading.com"
	}
	img := strings.TrimSpace(os.Getenv("MT5_IMAGE"))
	if img == "" {
		img = "ila-mt5:latest"
	}
	dataDir := strings.TrimSpace(os.Getenv("MT5_DATA_DIR"))
	if dataDir == "" {
		dataDir = "/var/lib/ila-mt5"
	}
	runDir := strings.TrimSpace(os.Getenv("MT5_RUN_DIR"))
	if runDir == "" {
		runDir = "/dev/shm/ila-slots"
	}
	memMB := envInt("MT5_SLOT_MEM_MB", 450)
	swapMB := envInt("MT5_SLOT_SWAP_MB", 640)
	if swapMB < memMB {
		swapMB = memMB
	}
	waitSec := envInt("MT5_BOOT_WAIT_SEC", 145)
	return agentConfig{
		APIBaseURL: baseURL,
		NodeToken:  token,
		MT5Image:   img,
		SlotMemMB:  memMB,
		SlotSwapMB: swapMB,
		DataDir:    dataDir,
		RunDir:     runDir,
		LogWaitSec: waitSec,
	}, nil
}

func envInt(key string, fallback int) int {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v <= 0 {
		return fallback
	}
	return v
}

func buildStartupINI(login, password, server string) string {
	lines := []string{
		"[Common]",
		"Login=" + sanitizeINIValue(login),
		"Password=" + sanitizeINIValue(password),
		"Server=" + sanitizeINIValue(server),
		// KeepPrivate=0 agar MT5 menyimpan sesi terenkripsi di accounts.dat untuk
		// auto-reconnect saat restart/reboot, sementara startup.ini plaintext tetap dihapus.
		"KeepPrivate=0",
		"NewsEnable=0",
		"CertInstall=0",
		"[StartUp]",
		"Expert=ILAConnector",
		"ExpertParameters=ila.set",
		"Symbol=EURUSD",
		"Period=M15",
	}
	return strings.Join(lines, "\r\n") + "\r\n"
}

func buildILASet(token, serverURL string, magic int64) string {
	lines := []string{
		"InpConnectorToken=" + sanitizeINIValue(token),
		"InpServerURL=" + sanitizeINIValue(serverURL),
		"InpMagicNumber=" + strconv.FormatInt(magic, 10),
		"InpMaxJitterMs=300",
		"InpAllowCustomPrefixSuffix=true",
		"InpAutoLocalBridge=true",
	}
	return strings.Join(lines, "\r\n") + "\r\n"
}

func sanitizeINIValue(v string) string {
	v = strings.ReplaceAll(v, "\r", "")
	v = strings.ReplaceAll(v, "\n", "")
	return strings.TrimSpace(v)
}

// decodeUTF16LE mengonversi log journal MT5 (UTF-16LE) menjadi UTF-8 biasa.
func decodeUTF16LE(raw []byte) string {
	if len(raw) < 2 {
		return string(raw)
	}
	start := 0
	isUTF16 := false
	if raw[0] == 0xFF && raw[1] == 0xFE {
		isUTF16 = true
		start = 2
	} else if len(raw) >= 4 && raw[1] == 0x00 && raw[3] == 0x00 {
		isUTF16 = true
	}
	if !isUTF16 {
		return string(raw)
	}
	n := (len(raw) - start) / 2
	u16 := make([]uint16, n)
	for i := 0; i < n; i++ {
		u16[i] = binary.LittleEndian.Uint16(raw[start+2*i:])
	}
	return string(utf16.Decode(u16))
}

// classifyMT5Log mendeteksi status autentikasi dari log container / journal MT5.
func classifyMT5Log(text string) string {
	lower := strings.ToLower(text)
	switch {
	case strings.Contains(lower, "[ila-mt5-status] auth_failed"),
		strings.Contains(lower, "authorization failed"),
		strings.Contains(lower, "invalid account"),
		strings.Contains(lower, "invalid password"),
		strings.Contains(lower, "account disabled"):
		return "AUTH_FAILED"
	case strings.Contains(lower, "[ila-mt5-status] invalid_server"),
		strings.Contains(lower, "server not found"),
		strings.Contains(lower, "no access points"),
		strings.Contains(lower, "invalid server"):
		return "INVALID_SERVER"
	case strings.Contains(lower, "[ila-mt5-status] connected"),
		strings.Contains(lower, "authorized on "):
		return "CONNECTED"
	default:
		return ""
	}
}

type agent struct {
	cfg    agentConfig
	http   *http.Client
	logger *slog.Logger
}

func (a *agent) doJSON(ctx context.Context, method, path string, reqBody any, out any) (int, error) {
	var bodyReader io.Reader
	if reqBody != nil {
		b, err := json.Marshal(reqBody)
		if err != nil {
			return 0, err
		}
		bodyReader = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, a.cfg.APIBaseURL+path, bodyReader)
	if err != nil {
		return 0, err
	}
	req.Header.Set("Authorization", "Bearer "+a.cfg.NodeToken)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "ILA-VPS-Agent/"+agentVersion)

	resp, err := a.http.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxJobRespSize))
	if err != nil {
		return resp.StatusCode, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return resp.StatusCode, fmt.Errorf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	if out != nil && len(raw) > 0 {
		var env apiEnvelope
		if err := json.Unmarshal(raw, &env); err != nil {
			return resp.StatusCode, err
		}
		if len(env.Data) > 0 && string(env.Data) != "null" {
			if err := json.Unmarshal(env.Data, out); err != nil {
				return resp.StatusCode, err
			}
		}
	}
	return resp.StatusCode, nil
}

func (a *agent) ensureIsolatedNetwork(ctx context.Context) error {
	if exec.CommandContext(ctx, "docker", "network", "inspect", isolatedNet).Run() == nil {
		return nil
	}
	cmd := exec.CommandContext(ctx, "docker", "network", "create",
		"--driver", "bridge",
		"-o", "com.docker.network.bridge.enable_icc=false",
		isolatedNet,
	)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("create network %s: %w (%s)", isolatedNet, err, strings.TrimSpace(string(out)))
	}
	return nil
}

func (a *agent) handleSpawn(ctx context.Context, p *jobPayload) jobReportPayload {
	if p == nil || p.SlotID == "" || p.ContainerName == "" {
		return jobReportPayload{Status: "FAILED", SlotStatus: "ERROR", ErrorCode: "BAD_PAYLOAD", ErrorMessage: "Payload SPAWN tidak lengkap"}
	}
	if err := a.ensureIsolatedNetwork(ctx); err != nil {
		return jobReportPayload{Status: "FAILED", SlotStatus: "ERROR", ErrorCode: "DOCKER_NET", ErrorMessage: err.Error()}
	}
	a.runEASyncOnce(ctx)

	slotRunDir := filepath.Join(a.cfg.RunDir, p.SlotID)
	slotDataDir := filepath.Join(a.cfg.DataDir, "slots", p.SlotID)
	baseDir := filepath.Join(a.cfg.DataDir, "base-mt5")
	eaDir := filepath.Join(a.cfg.DataDir, "ea")
	serversDir := filepath.Join(a.cfg.DataDir, "servers")

	for _, dir := range []string{slotRunDir, slotDataDir, serversDir} {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return jobReportPayload{Status: "FAILED", SlotStatus: "ERROR", ErrorCode: "FS_ERROR", ErrorMessage: err.Error()}
		}
	}

	startupPath := filepath.Join(slotRunDir, "startup.ini")
	setPath := filepath.Join(slotRunDir, "ila.set")
	defer func() {
		// Pastikan startup.ini yang berisi password tidak pernah tertinggal di RAM.
		_ = os.Remove(startupPath)
	}()

	if err := os.WriteFile(startupPath, []byte(buildStartupINI(p.BrokerLogin, p.BrokerPassword, p.BrokerServer)), 0o600); err != nil {
		return jobReportPayload{Status: "FAILED", SlotStatus: "ERROR", ErrorCode: "FS_ERROR", ErrorMessage: err.Error()}
	}
	if err := os.WriteFile(setPath, []byte(buildILASet(p.ConnectorToken, p.ServerURL, p.MagicNumber)), 0o600); err != nil {
		return jobReportPayload{Status: "FAILED", SlotStatus: "ERROR", ErrorCode: "FS_ERROR", ErrorMessage: err.Error()}
	}
	_ = chownRecursive(slotRunDir, containerUID, containerGID)
	_ = chownRecursive(slotDataDir, containerUID, containerGID)

	_ = exec.CommandContext(ctx, "docker", "rm", "-f", p.ContainerName).Run()
	archiveTodayLogs(slotDataDir, time.Now())

	args := []string{
		"run", "-d",
		"--name", p.ContainerName,
		"--network", isolatedNet,
		"--restart", "unless-stopped",
		"--memory", fmt.Sprintf("%dm", a.cfg.SlotMemMB),
		"--memory-swap", fmt.Sprintf("%dm", a.cfg.SlotSwapMB),
		"--pids-limit", "256",
		"--cap-drop=ALL",
		"--security-opt=no-new-privileges",
		"--label", "ila.managed=true",
		"--label", "ila.slot_id=" + p.SlotID,
		"-v", baseDir + ":/opt/mt5-base:ro",
		"-v", eaDir + ":/opt/ila-ea:ro",
		"-v", serversDir + ":/servers:ro",
		"-v", slotRunDir + ":/run/ila",
		"-v", slotDataDir + ":/opt/mt5",
		a.cfg.MT5Image,
	}
	startedAt := time.Now().UTC().Add(-1 * time.Second)
	out, err := exec.CommandContext(ctx, "docker", args...).CombinedOutput()
	if err != nil {
		return jobReportPayload{Status: "FAILED", SlotStatus: "ERROR", ErrorCode: "DOCKER_RUN", ErrorMessage: strings.TrimSpace(string(out))}
	}

	return a.waitMT5Boot(ctx, p.ContainerName, slotDataDir, startedAt, true)
}

func (a *agent) waitMT5Boot(ctx context.Context, containerName, slotDataDir string, since time.Time, removeOnAuthFail bool) jobReportPayload {
	deadline := time.Now().Add(time.Duration(a.cfg.LogWaitSec) * time.Second)
	for time.Now().Before(deadline) {
		select {
		case <-ctx.Done():
			return jobReportPayload{Status: "FAILED", SlotStatus: "ERROR", ErrorCode: "CANCELED", ErrorMessage: ctx.Err().Error()}
		case <-time.After(2 * time.Second):
		}
		combined := a.readSlotLogs(ctx, containerName, slotDataDir, since)
		switch classifyMT5Log(combined) {
		case "AUTH_FAILED":
			if removeOnAuthFail {
				_ = exec.CommandContext(ctx, "docker", "rm", "-f", containerName).Run()
			}
			return jobReportPayload{
				Status:       "FAILED",
				SlotStatus:   "AUTH_FAILED",
				ErrorCode:    "AUTH_FAILED",
				ErrorMessage: "Login atau password MT5 ditolak broker. Periksa kembali kredensial Anda.",
			}
		case "INVALID_SERVER":
			if removeOnAuthFail {
				_ = exec.CommandContext(ctx, "docker", "rm", "-f", containerName).Run()
			}
			return jobReportPayload{
				Status:       "FAILED",
				SlotStatus:   "INVALID_SERVER",
				ErrorCode:    "INVALID_SERVER",
				ErrorMessage: "Server broker tidak ditemukan atau gagal terhubung.",
			}
		case "CONNECTED":
			return jobReportPayload{Status: "DONE", SlotStatus: "RUNNING"}
		}
	}

	finalLogs := a.readSlotLogs(ctx, containerName, slotDataDir, since)
	report := classifyBootTimeout(finalLogs, a.isContainerRunning(ctx, containerName))
	if report.Status == "FAILED" && removeOnAuthFail {
		_ = exec.CommandContext(ctx, "docker", "rm", "-f", containerName).Run()
	}
	return report
}

// classifyBootTimeout menentukan hasil akhir saat waitMT5Boot mencapai batas waktu.
// Tidak boleh lagi menganggap container yang sekadar hidup sebagai RUNNING bila MT5
// belum pernah mencetak konfirmasi login broker (mencegah status online palsu).
func classifyBootTimeout(combined string, running bool) jobReportPayload {
	switch classifyMT5Log(combined) {
	case "CONNECTED":
		return jobReportPayload{Status: "DONE", SlotStatus: "RUNNING"}
	case "AUTH_FAILED":
		return jobReportPayload{
			Status:       "FAILED",
			SlotStatus:   "AUTH_FAILED",
			ErrorCode:    "AUTH_FAILED",
			ErrorMessage: "Login atau password MT5 ditolak broker. Periksa kembali kredensial Anda.",
		}
	case "INVALID_SERVER":
		return jobReportPayload{
			Status:       "FAILED",
			SlotStatus:   "INVALID_SERVER",
			ErrorCode:    "INVALID_SERVER",
			ErrorMessage: "Server broker tidak ditemukan atau gagal terhubung.",
		}
	}
	if !running {
		return jobReportPayload{
			Status:       "FAILED",
			SlotStatus:   "ERROR",
			ErrorCode:    "CONTAINER_EXITED",
			ErrorMessage: "Container MT5 berhenti sebelum berhasil terhubung.",
		}
	}
	if !logHasNetworkActivity(combined) {
		return jobReportPayload{
			Status:       "FAILED",
			SlotStatus:   "INVALID_SERVER",
			ErrorCode:    "INVALID_SERVER",
			ErrorMessage: "Server broker tidak ditemukan di MetaTrader 5. Periksa kembali ejaan nama server atau hubungi admin.",
		}
	}
	return jobReportPayload{
		Status:       "FAILED",
		SlotStatus:   "ERROR",
		ErrorCode:    "CONNECT_TIMEOUT",
		ErrorMessage: "Terminal MT5 tidak berhasil menyelesaikan koneksi ke server broker dalam batas waktu.",
	}
}

func logHasNetworkActivity(combined string) bool {
	for _, line := range strings.Split(strings.ToLower(combined), "\n") {
		if strings.HasPrefix(line, "network\t") ||
			strings.Contains(line, "\tnetwork\t") ||
			strings.Contains(line, " network ") {
			return true
		}
	}
	return false
}

// archiveTodayLogs memindahkan file journal MT5 hari ini sebelum spawn baru
// agar baris error (mis. AUTH_FAILED) dari percobaan sebelumnya tidak terbaca
// ulang oleh watch_journal maupun readSlotLogs.
func archiveTodayLogs(slotDataDir string, now time.Time) {
	dates := map[string]struct{}{
		now.UTC().Format("20060102"): {},
		now.Format("20060102"):       {},
	}
	suffix := fmt.Sprintf(".prev-%d.log", now.Unix())
	for day := range dates {
		name := day + ".log"
		for _, sub := range []string{"Logs", "logs"} {
			src := filepath.Join(slotDataDir, sub, name)
			if _, err := os.Stat(src); err == nil {
				_ = os.Rename(src, filepath.Join(slotDataDir, sub, day+suffix))
			}
		}
	}
}

func (a *agent) readSlotLogs(ctx context.Context, containerName, slotDataDir string, since time.Time) string {
	var sb strings.Builder
	args := []string{"logs", "--tail", "80"}
	if !since.IsZero() {
		args = append(args, "--since", since.UTC().Format(time.RFC3339))
	}
	args = append(args, containerName)
	if out, err := exec.CommandContext(ctx, "docker", args...).CombinedOutput(); err == nil {
		sb.Write(out)
		sb.WriteByte('\n')
	}
	today := time.Now().UTC().Format("20060102") + ".log"
	for _, sub := range []string{"Logs", "logs"} {
		raw, err := os.ReadFile(filepath.Join(slotDataDir, sub, today))
		if err == nil && len(raw) > 0 {
			sb.WriteString(decodeUTF16LE(raw))
			sb.WriteByte('\n')
		}
	}
	return sb.String()
}

func (a *agent) isContainerRunning(ctx context.Context, containerName string) bool {
	out, err := exec.CommandContext(ctx, "docker", "inspect", "-f", "{{.State.Running}}", containerName).Output()
	return err == nil && strings.TrimSpace(string(out)) == "true"
}

func (a *agent) handleRestart(ctx context.Context, p *jobPayload) jobReportPayload {
	if p == nil || p.ContainerName == "" {
		return jobReportPayload{Status: "FAILED", SlotStatus: "ERROR", ErrorCode: "BAD_PAYLOAD", ErrorMessage: "Container tidak ditentukan"}
	}
	a.runEASyncOnce(ctx)

	var slotDataDir string
	hasCreds := p.SlotID != "" && p.BrokerLogin != "" && p.BrokerPassword != "" && p.BrokerServer != ""
	if p.SlotID != "" {
		slotDataDir = filepath.Join(a.cfg.DataDir, "slots", p.SlotID)
		archiveTodayLogs(slotDataDir, time.Now())
	}

	if hasCreds {
		slotRunDir := filepath.Join(a.cfg.RunDir, p.SlotID)
		if err := os.MkdirAll(slotRunDir, 0o700); err != nil {
			return jobReportPayload{Status: "FAILED", SlotStatus: "ERROR", ErrorCode: "FS_ERROR", ErrorMessage: err.Error()}
		}
		startupPath := filepath.Join(slotRunDir, "startup.ini")
		defer func() {
			_ = os.Remove(startupPath)
		}()
		if err := os.WriteFile(startupPath, []byte(buildStartupINI(p.BrokerLogin, p.BrokerPassword, p.BrokerServer)), 0o600); err != nil {
			return jobReportPayload{Status: "FAILED", SlotStatus: "ERROR", ErrorCode: "FS_ERROR", ErrorMessage: err.Error()}
		}
		_ = chownRecursive(slotRunDir, containerUID, containerGID)
	}

	startedAt := time.Now().UTC().Add(-1 * time.Second)
	out, err := exec.CommandContext(ctx, "docker", "restart", "-t", "25", p.ContainerName).CombinedOutput()
	if err != nil {
		return jobReportPayload{Status: "FAILED", SlotStatus: "ERROR", ErrorCode: "DOCKER_RESTART", ErrorMessage: strings.TrimSpace(string(out))}
	}

	if hasCreds {
		return a.waitMT5Boot(ctx, p.ContainerName, slotDataDir, startedAt, false)
	}
	return jobReportPayload{Status: "DONE", SlotStatus: "RUNNING"}
}

func (a *agent) handleStop(ctx context.Context, p *jobPayload) jobReportPayload {
	if p == nil || p.ContainerName == "" {
		return jobReportPayload{Status: "FAILED", SlotStatus: "ERROR", ErrorCode: "BAD_PAYLOAD", ErrorMessage: "Container tidak ditentukan"}
	}
	_ = exec.CommandContext(ctx, "docker", "stop", "-t", "25", p.ContainerName).Run()
	return jobReportPayload{Status: "DONE", SlotStatus: "STOPPED"}
}

func (a *agent) handleDestroy(ctx context.Context, p *jobPayload) jobReportPayload {
	if p == nil || p.ContainerName == "" {
		return jobReportPayload{Status: "DONE"}
	}
	_ = exec.CommandContext(ctx, "docker", "rm", "-f", p.ContainerName).Run()
	if p.SlotID != "" {
		_ = os.RemoveAll(filepath.Join(a.cfg.RunDir, p.SlotID))
		_ = os.RemoveAll(filepath.Join(a.cfg.DataDir, "slots", p.SlotID))
	}
	return jobReportPayload{Status: "DONE", SlotStatus: "STOPPED"}
}

func (a *agent) handleSyncServers(ctx context.Context) jobReportPayload {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, a.cfg.APIBaseURL+"/api/v1/vps-agent/servers.dat", nil)
	if err != nil {
		return jobReportPayload{Status: "FAILED", ErrorCode: "REQ_ERR", ErrorMessage: err.Error()}
	}
	req.Header.Set("Authorization", "Bearer "+a.cfg.NodeToken)
	req.Header.Set("User-Agent", "ILA-VPS-Agent/"+agentVersion)

	resp, err := a.http.Do(req)
	if err != nil {
		return jobReportPayload{Status: "FAILED", ErrorCode: "HTTP_ERR", ErrorMessage: err.Error()}
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return jobReportPayload{Status: "FAILED", ErrorCode: "HTTP_STATUS", ErrorMessage: fmt.Sprintf("HTTP %d", resp.StatusCode)}
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if err != nil {
		return jobReportPayload{Status: "FAILED", ErrorCode: "READ_ERR", ErrorMessage: err.Error()}
	}
	serversDir := filepath.Join(a.cfg.DataDir, "servers")
	_ = os.MkdirAll(serversDir, 0o755)
	tmp := filepath.Join(serversDir, "servers.dat.tmp")
	dst := filepath.Join(serversDir, "servers.dat")
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return jobReportPayload{Status: "FAILED", ErrorCode: "FS_ERR", ErrorMessage: err.Error()}
	}
	if err := os.Rename(tmp, dst); err != nil {
		return jobReportPayload{Status: "FAILED", ErrorCode: "FS_ERR", ErrorMessage: err.Error()}
	}
	return jobReportPayload{Status: "DONE"}
}

type connectorManifestEnvelope struct {
	Data struct {
		MT5EA *struct {
			Version string `json:"version"`
			SHA256  string `json:"sha256"`
		} `json:"mt5_ea"`
	} `json:"data"`
}

func fileMatchesSHA256(path, expectedHex string) bool {
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return false
	}
	return strings.EqualFold(hex.EncodeToString(h.Sum(nil)), expectedHex)
}

func writeFileAtomicWithOwner(dst string, data []byte, perm os.FileMode, uid, gid int) error {
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	tmp := dst + ".tmp"
	if err := os.WriteFile(tmp, data, perm); err != nil {
		return err
	}
	if uid > 0 && gid > 0 {
		_ = os.Chown(tmp, uid, gid)
	}
	if err := os.Rename(tmp, dst); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

// syncMT5EA memeriksa manifest server dan menyinkronkan ILAConnector.ex5 secara otomatis
// ke direktori EA host serta seluruh slot aktif. MT5 akan melakukan hot-reload pada .ex5
// tanpa perlu menghentikan container; apabila terjadi mismatch di slot baru, container juga
// menyalin dari direktori EA host saat start/restart.
func (a *agent) syncMT5EA(ctx context.Context) (updatedHost bool, updatedSlots int, version string, err error) {
	reqCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, a.cfg.APIBaseURL+"/api/v1/connectors/latest", nil)
	if err != nil {
		return false, 0, "", err
	}
	req.Header.Set("User-Agent", "ILA-VPS-Agent/"+agentVersion)

	resp, err := a.http.Do(req)
	if err != nil {
		return false, 0, "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return false, 0, "", fmt.Errorf("manifest HTTP %d", resp.StatusCode)
	}
	var env connectorManifestEnvelope
	if err := json.NewDecoder(io.LimitReader(resp.Body, 64*1024)).Decode(&env); err != nil {
		return false, 0, "", err
	}
	if env.Data.MT5EA == nil {
		return false, 0, "", nil
	}
	expectedHash := strings.ToLower(strings.TrimSpace(env.Data.MT5EA.SHA256))
	version = strings.TrimSpace(env.Data.MT5EA.Version)
	if len(expectedHash) != 64 {
		return false, 0, version, nil
	}

	hostEA := filepath.Join(a.cfg.DataDir, "ea", "ILAConnector.ex5")
	var eaBytes []byte

	if !fileMatchesSHA256(hostEA, expectedHash) {
		dlCtx, dlCancel := context.WithTimeout(ctx, 45*time.Second)
		defer dlCancel()

		dlReq, err := http.NewRequestWithContext(dlCtx, http.MethodGet, a.cfg.APIBaseURL+"/api/v1/vps-agent/ea/mt5", nil)
		if err != nil {
			return false, 0, version, err
		}
		dlReq.Header.Set("Authorization", "Bearer "+a.cfg.NodeToken)
		dlReq.Header.Set("User-Agent", "ILA-VPS-Agent/"+agentVersion)

		dlResp, err := a.http.Do(dlReq)
		if err != nil {
			return false, 0, version, err
		}
		defer dlResp.Body.Close()
		if dlResp.StatusCode != http.StatusOK {
			return false, 0, version, fmt.Errorf("unduh EA HTTP %d", dlResp.StatusCode)
		}
		data, err := io.ReadAll(io.LimitReader(dlResp.Body, 4<<20))
		if err != nil {
			return false, 0, version, err
		}
		if len(data) < 4096 {
			return false, 0, version, errors.New("ukuran berkas EA terlalu kecil")
		}
		head := strings.TrimSpace(string(data[:min(len(data), 128)]))
		if strings.HasPrefix(head, "//+") || strings.HasPrefix(strings.ToLower(head), "<!doctype") || strings.HasPrefix(strings.ToLower(head), "<html") {
			return false, 0, version, errors.New("berkas EA bukan binary .ex5 terkompilasi")
		}
		sum := sha256.Sum256(data)
		if !strings.EqualFold(hex.EncodeToString(sum[:]), expectedHash) {
			return false, 0, version, errors.New("verifikasi SHA-256 ILAConnector.ex5 tidak cocok")
		}
		if err := writeFileAtomicWithOwner(hostEA, data, 0o644, 0, 0); err != nil {
			return false, 0, version, err
		}
		eaBytes = data
		updatedHost = true
	}

	slotsRoot := filepath.Join(a.cfg.DataDir, "slots")
	entries, readErr := os.ReadDir(slotsRoot)
	if readErr != nil {
		return updatedHost, 0, version, nil
	}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		expertsDir := filepath.Join(slotsRoot, entry.Name(), "MQL5", "Experts")
		if info, statErr := os.Stat(expertsDir); statErr != nil || !info.IsDir() {
			continue
		}
		slotEA := filepath.Join(expertsDir, "ILAConnector.ex5")
		if fileMatchesSHA256(slotEA, expectedHash) {
			continue
		}
		if len(eaBytes) == 0 {
			raw, rErr := os.ReadFile(hostEA)
			if rErr != nil {
				return updatedHost, updatedSlots, version, rErr
			}
			eaBytes = raw
		}
		if wErr := writeFileAtomicWithOwner(slotEA, eaBytes, 0o644, containerUID, containerGID); wErr != nil {
			a.logger.Warn("gagal menyalin EA ke slot", "slot_id", entry.Name(), "error", wErr.Error())
			continue
		}
		updatedSlots++
	}
	return updatedHost, updatedSlots, version, nil
}

func (a *agent) runEASyncOnce(ctx context.Context) {
	updatedHost, updatedSlots, ver, err := a.syncMT5EA(ctx)
	if err != nil {
		a.logger.Warn("auto-sync EA MT5 gagal", "error", err.Error())
		return
	}
	if updatedHost || updatedSlots > 0 {
		a.logger.Info("EA MT5 tersinkron otomatis", "version", ver, "host_updated", updatedHost, "slots_updated", updatedSlots)
	}
}

func (a *agent) handleSyncEA(ctx context.Context) jobReportPayload {
	updatedHost, updatedSlots, ver, err := a.syncMT5EA(ctx)
	if err != nil {
		return jobReportPayload{Status: "FAILED", ErrorCode: "EA_SYNC_ERR", ErrorMessage: err.Error()}
	}
	a.logger.Info("job SYNC_EA selesai", "version", ver, "host_updated", updatedHost, "slots_updated", updatedSlots)
	return jobReportPayload{Status: "DONE"}
}

func (a *agent) collectContainers(ctx context.Context) []containerReport {
	out, err := exec.CommandContext(ctx, "docker", "ps", "-a",
		"--filter", "label=ila.managed=true",
		"--format", `{{.Names}}|{{.Label "ila.slot_id"}}|{{.State}}`,
	).Output()
	if err != nil {
		return nil
	}
	var reports []containerReport
	for _, line := range strings.Split(strings.TrimSpace(string(out)), "\n") {
		if line == "" {
			continue
		}
		parts := strings.Split(line, "|")
		if len(parts) < 3 {
			continue
		}
		name, slotID, state := parts[0], parts[1], parts[2]
		if slotID == "" {
			continue
		}
		reports = append(reports, containerReport{
			SlotID:        slotID,
			ContainerName: name,
			Running:       state == "running",
			State:         state,
		})
	}
	return reports
}

func readLinuxMemMB() (usedMB, totalMB int) {
	raw, err := os.ReadFile("/proc/meminfo")
	if err != nil {
		return 0, 0
	}
	var totalKB, availKB int
	for _, line := range strings.Split(string(raw), "\n") {
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		v, _ := strconv.Atoi(fields[1])
		switch fields[0] {
		case "MemTotal:":
			totalKB = v
		case "MemAvailable:":
			availKB = v
		}
	}
	if totalKB > 0 {
		totalMB = totalKB / 1024
		usedMB = (totalKB - availKB) / 1024
	}
	return usedMB, totalMB
}

func chownRecursive(root string, uid, gid int) error {
	return filepath.Walk(root, func(path string, _ os.FileInfo, err error) error {
		if err != nil {
			return nil
		}
		_ = os.Chown(path, uid, gid)
		return nil
	})
}

func (a *agent) sendHeartbeat(ctx context.Context) {
	usedMB, totalMB := readLinuxMemMB()
	payload := heartbeatPayload{
		AgentVersion: agentVersion,
		RAMUsedMB:    usedMB,
		RAMTotalMB:   totalMB,
		Containers:   a.collectContainers(ctx),
	}
	hbCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if _, err := a.doJSON(hbCtx, http.MethodPost, "/api/v1/vps-agent/heartbeat", payload, nil); err != nil {
		a.logger.Warn("heartbeat gagal", "error", err.Error())
	}
}

func (a *agent) pollLoop(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		default:
		}
		pollCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
		var job polledJob
		_, err := a.doJSON(pollCtx, http.MethodGet, "/api/v1/vps-agent/jobs/poll?wait=20", nil, &job)
		cancel()
		if err != nil {
			a.logger.Warn("poll job gagal", "error", err.Error())
			select {
			case <-ctx.Done():
				return
			case <-time.After(3 * time.Second):
			}
			continue
		}
		if job.JobID == "" {
			continue
		}

		a.logger.Info("menjalankan job VPS", "job_id", job.JobID, "action", job.Action, "slot_id", job.SlotID)
		var report jobReportPayload
		switch job.Action {
		case "SPAWN":
			report = a.handleSpawn(ctx, job.Payload)
		case "RESTART":
			report = a.handleRestart(ctx, job.Payload)
		case "STOP":
			report = a.handleStop(ctx, job.Payload)
		case "DESTROY":
			report = a.handleDestroy(ctx, job.Payload)
		case "SYNC_SERVERS":
			report = a.handleSyncServers(ctx)
		case "SYNC_EA":
			report = a.handleSyncEA(ctx)
		default:
			report = jobReportPayload{Status: "FAILED", ErrorCode: "UNKNOWN_ACTION", ErrorMessage: "Aksi tidak dikenal: " + job.Action}
		}

		repCtx, repCancel := context.WithTimeout(ctx, 15*time.Second)
		if _, err := a.doJSON(repCtx, http.MethodPost, "/api/v1/vps-agent/jobs/"+job.JobID+"/report", report, nil); err != nil {
			a.logger.Error("gagal lapor hasil job", "job_id", job.JobID, "error", err.Error())
		}
		repCancel()
	}
}

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	cfg, err := loadConfig()
	if err != nil {
		logger.Error("konfigurasi agen tidak sah", "error", err.Error())
		os.Exit(1)
	}

	a := &agent{
		cfg: cfg,
		http: &http.Client{
			Transport: &http.Transport{
				MaxIdleConns:        8,
				MaxIdleConnsPerHost: 4,
				IdleConnTimeout:     90 * time.Second,
				ForceAttemptHTTP2:   true,
			},
		},
		logger: logger,
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	logger.Info("ila-vps-agent mulai", "version", agentVersion, "api", cfg.APIBaseURL, "image", cfg.MT5Image, "slot_mem_mb", cfg.SlotMemMB)
	a.sendHeartbeat(ctx)

	go func() {
		ticker := time.NewTicker(15 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				a.sendHeartbeat(ctx)
			}
		}
	}()

	go func() {
		select {
		case <-ctx.Done():
			return
		case <-time.After(10 * time.Second):
		}
		a.runEASyncOnce(ctx)

		ticker := time.NewTicker(eaSyncInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				a.runEASyncOnce(ctx)
			}
		}
	}()

	a.pollLoop(ctx)
	logger.Info("ila-vps-agent berhenti bersih")
}
