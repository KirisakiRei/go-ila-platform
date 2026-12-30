package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"math/rand"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gorilla/websocket"

	"ila/backend/internal/broker"
	"ila/backend/internal/broker/ctrader"
	"ila/backend/internal/broker/matchtrader"
	"ila/backend/internal/desktopconnector/store"
	"ila/backend/internal/dto"
	"ila/backend/internal/model"
)

// BrokerFactory memungkinkan injeksi broker palsu saat unit test.
type BrokerFactory func(acc store.AccountConfig, onTokenRefresh func(accessToken, refreshToken string)) (broker.Client, broker.Credentials, error)

// DefaultBrokerFactory membangun klien Match-Trader atau cTrader langsung dari
// package broker backend yang sama (zero duplikasi logika).
func DefaultBrokerFactory(acc store.AccountConfig, onTokenRefresh func(accessToken, refreshToken string)) (broker.Client, broker.Credentials, error) {
	switch acc.BrokerType {
	case "matchtrader":
		c := matchtrader.New(acc.ID)
		creds := broker.Credentials{
			Platform: "matchtrader",
			Token:    acc.MatchTraderToken,
			Server:   acc.MatchTraderBaseURL,
		}
		return c, creds, nil

	case "ctrader":
		c := ctrader.New(acc.ID, acc.CTraderClientID, acc.CTraderClientSecret)
		if onTokenRefresh != nil {
			c.SetOnTokenRefreshed(func(_ context.Context, accessToken, refreshToken string) {
				onTokenRefresh(accessToken, refreshToken)
			})
		}
		extra := map[string]string{
			"ctid_trader_account_id": acc.CTraderAccountID,
			"live":                   fmt.Sprintf("%t", acc.CTraderLive),
		}
		if acc.CTraderRefreshToken != "" {
			extra["refresh_token"] = acc.CTraderRefreshToken
		}
		if acc.CTraderClientID != "" {
			extra["client_id"] = acc.CTraderClientID
		}
		if acc.CTraderClientSecret != "" {
			extra["client_secret"] = acc.CTraderClientSecret
		}
		creds := broker.Credentials{
			Platform: "ctrader",
			Login:    acc.CTraderAccountID,
			Token:    acc.CTraderAccessToken,
			Extra:    extra,
		}
		return c, creds, nil

	default:
		return nil, broker.Credentials{}, fmt.Errorf("broker tidak didukung: %s", acc.BrokerType)
	}
}

// WorkerStatus adalah ringkasan status real-time 1 akun untuk UI lokal.
type WorkerStatus struct {
	ID              string    `json:"id"`
	Label           string    `json:"label"`
	BrokerType      string    `json:"broker_type"`
	Enabled         bool      `json:"enabled"`
	ServerConnected bool      `json:"server_connected"`
	BrokerConnected bool      `json:"broker_connected"`
	LatencyMS       int       `json:"latency_ms"`
	Balance         float64   `json:"balance"`
	Equity          float64   `json:"equity"`
	OpenCount       int       `json:"open_count"`
	LastHeartbeat   time.Time `json:"last_heartbeat,omitempty"`
	LastError       string    `json:"last_error,omitempty"`
}

type trackedPosition struct {
	ticket          string
	symbol          string
	side            string
	openPrice       float64
	entryRef        float64
	initialSL       float64
	lots            float64
	initialLots     float64
	slRules         []model.SLMoveRule
	slStepDone      int
	partialRules    []model.PartialCloseRule
	partialStepDone int
	missingSince    time.Time
	lastSyncRetry   time.Time
}

func resolveConnectorProtection(p dto.ConnectorProtectionPayload) ([]model.SLMoveRule, []model.PartialCloseRule) {
	slRules := p.SLRules
	if len(slRules) == 0 && p.BreakevenEnabled {
		tr := p.BreakevenTriggerR
		if tr <= 0 {
			tr = 1.0
		}
		slRules = []model.SLMoveRule{{TriggerR: tr, MoveSLToR: 0}}
	}

	partialRules := p.PartialRules
	if len(partialRules) == 0 && p.PartialCloseEnabled {
		tr := p.PartialCloseTriggerR
		if tr <= 0 {
			tr = 1.0
		}
		pct := p.PartialClosePercent
		if pct <= 0 || pct >= 100 {
			pct = 50
		}
		partialRules = []model.PartialCloseRule{{TriggerR: tr, Percent: pct}}
	}
	return slRules, partialRules
}

var (
	// wsBackoffResetAfter: sesi WS yang bertahan sekurang-kurangnya selama ini dianggap sehat
	// sehingga backoff reconnect kembali ke 1 detik pada gangguan berikutnya.
	wsBackoffResetAfter = 20 * time.Second
	// disconnectGracePeriod: tahan notifikasi "Terputus" selama jeda ini agar blip jaringan
	// atau rotasi edge singkat tersambung ulang secara senyap tanpa spam notifikasi.
	disconnectGracePeriod = 20 * time.Second
	// brokerHeartbeatTimeout: batas waktu query saldo/posisi ke broker saat heartbeat
	// agar API broker yang lambat tidak pernah menunda pengiriman heartbeat ke server.
	brokerHeartbeatTimeout = 5 * time.Second
	// periodicSyncInterval: jaring pengaman rekonsiliasi posisi tutup berkala (serupa EA MT5).
	periodicSyncInterval = 60 * time.Second
	// missingSyncRetryInterval: jeda retry saat posisi hilang dari live broker tetapi
	// riwayat closed broker belum sempat mengindeks deal penutupannya.
	missingSyncRetryInterval = 12 * time.Second
)

type accountWorker struct {
	acc     store.AccountConfig
	api     *apiClient
	factory BrokerFactory
	logs    *RingLog
	paused  *atomic.Bool
	onToken func(id, accessToken, refreshToken string)
	onAlert func(AlertEvent)

	wsWakeCh chan struct{}

	mu              sync.Mutex
	brokerClient    broker.Client
	brokerCreds     broker.Credentials
	wsConn          *websocket.Conn
	status          WorkerStatus
	tracked         map[string]*trackedPosition
	hasServerOpen   bool
	lastClosedChk   int64
	connNotif       int // 0=initial, 1=online, 2=offline
	disconnectTimer *time.Timer
}

func newAccountWorker(
	serverURL, deviceID, devName, clientType string,
	acc store.AccountConfig,
	factory BrokerFactory,
	logs *RingLog,
	paused *atomic.Bool,
	onToken func(id, accessToken, refreshToken string),
	onAlert func(AlertEvent),
) *accountWorker {
	return &accountWorker{
		acc:      acc,
		api:      newAPIClient(serverURL, acc.ConnectorToken, deviceID, devName, clientType),
		factory:  factory,
		logs:     logs,
		paused:   paused,
		onToken:  onToken,
		onAlert:  onAlert,
		wsWakeCh: make(chan struct{}, 1),
		tracked:  make(map[string]*trackedPosition),
		status: WorkerStatus{
			ID:         acc.ID,
			Label:      acc.Label,
			BrokerType: acc.BrokerType,
			Enabled:    acc.Enabled,
		},
		// Mulai window riwayat 24 jam agar penutupan yang terjadi saat aplikasi
		// sedang tutup/tidur tetap terambil beserta harga tutup & PnL aslinya.
		lastClosedChk: time.Now().Add(-24 * time.Hour).Unix(),
	}
}

func (w *accountWorker) emitAlert(ev AlertEvent) {
	if w.onAlert != nil {
		w.onAlert(ev)
	}
}

func (w *accountWorker) friendlyBroker() string {
	switch strings.ToLower(w.acc.BrokerType) {
	case "matchtrader":
		return "Match-Trader"
	case "ctrader":
		return "cTrader"
	default:
		return w.acc.BrokerType
	}
}

func (w *accountWorker) cancelDisconnectTimerLocked() {
	if w.disconnectTimer != nil {
		w.disconnectTimer.Stop()
		w.disconnectTimer = nil
	}
}

func (w *accountWorker) notifyConnChangeLocked(ctx context.Context, online bool, reason string) {
	if ctx.Err() != nil {
		return
	}
	if online {
		w.cancelDisconnectTimerLocked()
		if w.connNotif == 1 {
			return
		}
		w.connNotif = 1
		label := w.acc.Label
		if label == "" {
			label = w.friendlyBroker()
		}
		w.emitAlert(AlertEvent{
			Title: label + " Terhubung",
			Body:  w.friendlyBroker() + " online dan siap auto-eksekusi.",
			Level: "success",
			URL:   "/app/akun",
			Tag:   "conn:" + w.acc.ID + ":up",
		})
		return
	}
	if w.connNotif != 1 || w.disconnectTimer != nil {
		return
	}
	label := w.acc.Label
	if label == "" {
		label = w.friendlyBroker()
	}
	body := "Koneksi terputus — mencoba menyambung ulang..."
	if reason != "" {
		body = reason
	}
	var timer *time.Timer
	timer = time.AfterFunc(disconnectGracePeriod, func() {
		w.mu.Lock()
		if ctx.Err() != nil || w.disconnectTimer != timer || w.status.ServerConnected || w.connNotif != 1 {
			w.mu.Unlock()
			return
		}
		w.disconnectTimer = nil
		w.connNotif = 2
		w.mu.Unlock()
		w.emitAlert(AlertEvent{
			Title: label + " Terputus",
			Body:  body,
			Level: "warning",
			URL:   "/app/akun",
			Tag:   "conn:" + w.acc.ID + ":down",
		})
	})
	w.disconnectTimer = timer
}

// triggerWSReconnect menutup soket WebSocket & koneksi HTTP idle agar worker segera
// menyambung lewat rute jaringan baru tanpa membongkar state worker.
func (w *accountWorker) triggerWSReconnect() {
	w.api.resetConnections()
	w.mu.Lock()
	conn := w.wsConn
	w.mu.Unlock()
	if conn != nil {
		_ = conn.Close()
	}
	select {
	case w.wsWakeCh <- struct{}{}:
	default:
	}
}

func (w *accountWorker) snapshot() WorkerStatus {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.status
}

func (w *accountWorker) setErr(msg string) {
	w.mu.Lock()
	w.status.LastError = msg
	w.mu.Unlock()
}

func (w *accountWorker) ensureBroker(ctx context.Context) (broker.Client, error) {
	w.mu.Lock()
	existing := w.brokerClient
	w.mu.Unlock()
	if existing != nil && existing.Connected() {
		return existing, nil
	}

	client, creds, err := w.factory(w.acc, func(accessToken, refreshToken string) {
		if w.onToken != nil {
			w.onToken(w.acc.ID, accessToken, refreshToken)
		}
	})
	if err != nil {
		w.setErr(err.Error())
		return nil, err
	}

	connectCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	if err := client.Connect(connectCtx, creds); err != nil {
		w.mu.Lock()
		w.status.BrokerConnected = false
		w.status.LastError = err.Error()
		w.mu.Unlock()
		return nil, err
	}

	w.mu.Lock()
	if w.brokerClient != nil && w.brokerClient != client {
		_ = w.brokerClient.Close()
	}
	w.brokerClient = client
	w.brokerCreds = creds
	w.status.BrokerConnected = true
	w.status.LastError = ""
	w.mu.Unlock()
	return client, nil
}

func (w *accountWorker) closeBroker() {
	w.mu.Lock()
	c := w.brokerClient
	w.brokerClient = nil
	w.status.BrokerConnected = false
	w.mu.Unlock()
	if c != nil {
		_ = c.Close()
	}
}

func (w *accountWorker) run(ctx context.Context) {
	defer func() {
		w.mu.Lock()
		w.cancelDisconnectTimerLocked()
		w.mu.Unlock()
		w.closeBroker()
	}()
	if !w.acc.Enabled {
		return
	}

	w.logs.Add("INFO", w.acc.Label, "Memulai konektor ("+w.acc.BrokerType+")")
	// Hangatkan sesi broker & kirim heartbeat awal.
	_, _ = w.ensureBroker(ctx)
	w.sendHeartbeat(ctx)
	w.syncClosedPositions(ctx)

	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		w.heartbeatAndMonitorLoop(ctx)
	}()
	go func() {
		defer wg.Done()
		w.wsLoop(ctx)
	}()
	wg.Wait()
	w.logs.Add("INFO", w.acc.Label, "Konektor berhenti bersih")
}

func (w *accountWorker) heartbeatAndMonitorLoop(ctx context.Context) {
	hbTicker := time.NewTicker(20 * time.Second)
	monTicker := time.NewTicker(4 * time.Second)
	syncTicker := time.NewTicker(periodicSyncInterval)
	defer hbTicker.Stop()
	defer monTicker.Stop()
	defer syncTicker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-hbTicker.C:
			w.api.flushRetries(ctx)
			w.sendHeartbeat(ctx)
		case <-monTicker.C:
			w.api.flushRetries(ctx)
			w.monitorOpenPositions(ctx)
		case <-syncTicker.C:
			w.mu.Lock()
			shouldSync := len(w.tracked) > 0 || w.hasServerOpen
			w.mu.Unlock()
			if shouldSync {
				w.syncClosedPositions(ctx)
			}
		}
	}
}

func (w *accountWorker) sendHeartbeat(ctx context.Context) {
	w.mu.Lock()
	bal := w.status.Balance
	eq := w.status.Equity
	openCount := w.status.OpenCount
	w.mu.Unlock()

	brokerPingMS := 0
	isCTrader := strings.EqualFold(strings.TrimSpace(w.acc.BrokerType), "ctrader")

	brokerCtx, cancel := context.WithTimeout(ctx, brokerHeartbeatTimeout)
	if c, err := w.ensureBroker(brokerCtx); err == nil {
		// Ukur ping broker 1-RTT asli:
		// - cTrader: ListPositions() adalah 1 RTT tunggal (Account() melakukan 2 RTT berurutan).
		// - Match-Trader / lainnya: Account() adalah 1 RTT tunggal.
		if isCTrader {
			if snap, snapErr := c.Account(brokerCtx); snapErr == nil {
				bal = snap.Balance
				eq = snap.Equity
			}
			pingStart := time.Now()
			if posList, posErr := c.ListPositions(brokerCtx); posErr == nil {
				brokerPingMS = max(1, int(time.Since(pingStart).Milliseconds()))
				openCount = len(posList)
			}
		} else {
			pingStart := time.Now()
			if snap, snapErr := c.Account(brokerCtx); snapErr == nil {
				brokerPingMS = max(1, int(time.Since(pingStart).Milliseconds()))
				bal = snap.Balance
				eq = snap.Equity
			}
			if posList, posErr := c.ListPositions(brokerCtx); posErr == nil {
				openCount = len(posList)
			}
		}
	}
	cancel()

	hbResp, _, err := w.api.Heartbeat(ctx, dto.ConnectorHeartbeatRequest{
		DeviceName:         w.api.devName,
		ClientVersion:      w.api.clientVersion,
		BrokerLogin:        w.acc.CTraderAccountID,
		BrokerServer:       w.acc.BrokerType,
		LatencyMS:          brokerPingMS,
		Balance:            bal,
		Equity:             eq,
		OpenPositionsCount: openCount,
	})
	w.mu.Lock()
	if err != nil {
		w.status.LastError = err.Error()
		w.status.LatencyMS = brokerPingMS
	} else {
		w.status.LatencyMS = brokerPingMS
		w.status.Balance = bal
		w.status.Equity = eq
		w.status.OpenCount = openCount
		w.status.LastHeartbeat = time.Now().UTC()
		w.status.LastError = ""
		if hbResp != nil {
			w.hasServerOpen = len(hbResp.OpenPositions) > 0
			w.rehydrateTrackedLocked(hbResp.OpenPositions)
		}
		if w.status.ServerConnected && w.status.BrokerConnected {
			w.notifyConnChangeLocked(ctx, true, "")
		}
	}
	w.mu.Unlock()
}

// rehydrateTrackedLocked memulihkan pemantauan penutupan posisi serta proteksi
// Auto Move SL & Partial Close untuk seluruh posisi OPEN yang masih hidup di server.
func (w *accountWorker) rehydrateTrackedLocked(items []dto.ConnectorTrackedPosition) {
	serverTickets := make(map[string]bool, len(items))
	for _, item := range items {
		ticket := strings.TrimSpace(item.Ticket)
		if ticket == "" {
			continue
		}
		serverTickets[ticket] = true
		if existing, ok := w.tracked[ticket]; ok {
			if existing.entryRef <= 0 && item.SignalEntryPrice > 0 {
				existing.entryRef = item.SignalEntryPrice
			}
			if item.SLStepDone > existing.slStepDone {
				existing.slStepDone = item.SLStepDone
			}
			if item.PartialStepDone > existing.partialStepDone {
				existing.partialStepDone = item.PartialStepDone
			}
			continue
		}
		curLots := item.CurrentLots
		if curLots <= 0 {
			curLots = item.InitialLots
		}
		w.tracked[ticket] = &trackedPosition{
			ticket:          ticket,
			symbol:          item.Symbol,
			side:            strings.ToUpper(strings.TrimSpace(item.Side)),
			openPrice:       item.OpenPrice,
			entryRef:        item.SignalEntryPrice,
			initialSL:       item.InitialSL,
			lots:            curLots,
			initialLots:     item.InitialLots,
			slRules:         append([]model.SLMoveRule(nil), item.SLRules...),
			slStepDone:      item.SLStepDone,
			partialRules:    append([]model.PartialCloseRule(nil), item.PartialRules...),
			partialStepDone: item.PartialStepDone,
		}
	}
	// Bersihkan tiket yang sudah hilang dari broker dan juga sudah ditutup di server.
	for ticket, tp := range w.tracked {
		if !tp.missingSince.IsZero() && !serverTickets[ticket] {
			delete(w.tracked, ticket)
		}
	}
}

func (w *accountWorker) wsLoop(ctx context.Context) {
	backoff := time.Second
	for {
		if ctx.Err() != nil {
			return
		}
		started := time.Now()
		err := w.connectWSOnce(ctx)
		if time.Since(started) >= wsBackoffResetAfter {
			backoff = time.Second
		}
		w.mu.Lock()
		w.status.ServerConnected = false
		if err != nil && ctx.Err() == nil {
			w.status.LastError = "WS putus: " + err.Error()
			w.notifyConnChangeLocked(ctx, false, "Koneksi ke server terputus — mencoba menyambung ulang...")
		}
		w.mu.Unlock()
		if ctx.Err() != nil {
			return
		}

		// Exponential backoff + jitter agar tidak menghantam server saat internet balik.
		// Bila jaringan baru terdeteksi (wsWakeCh), langsung coba ulang dengan backoff 1s.
		wait := backoff + time.Duration(rand.Intn(500))*time.Millisecond
		select {
		case <-ctx.Done():
			return
		case <-w.wsWakeCh:
			backoff = time.Second
			continue
		case <-time.After(wait):
		}
		if backoff < 30*time.Second {
			backoff *= 2
			if backoff > 30*time.Second {
				backoff = 30 * time.Second
			}
		}
	}
}

func (w *accountWorker) connectWSOnce(ctx context.Context) error {
	dialer := websocket.Dialer{HandshakeTimeout: 10 * time.Second}
	conn, _, err := dialer.DialContext(ctx, w.api.wsURL(), w.api.headers())
	if err != nil {
		return err
	}
	w.mu.Lock()
	w.wsConn = conn
	w.mu.Unlock()
	defer func() {
		w.mu.Lock()
		if w.wsConn == conn {
			w.wsConn = nil
		}
		w.mu.Unlock()
		_ = conn.Close()
	}()

	w.mu.Lock()
	w.status.ServerConnected = true
	w.status.LastError = ""
	if w.status.BrokerConnected {
		w.notifyConnChangeLocked(ctx, true, "")
	}
	w.mu.Unlock()
	w.logs.Add("INFO", w.acc.Label, "WebSocket terhubung real-time ke server ILA Platform")

	// Tutup koneksi segera saat ctx dibatalkan agar ReadMessage tidak tertahan.
	done := make(chan struct{})
	defer close(done)
	go func() {
		select {
		case <-ctx.Done():
			_ = conn.Close()
		case <-done:
		}
	}()

	_ = conn.SetReadDeadline(time.Now().Add(60 * time.Second))
	conn.SetPingHandler(func(appData string) error {
		_ = conn.SetReadDeadline(time.Now().Add(60 * time.Second))
		return conn.WriteControl(websocket.PongMessage, []byte(appData), time.Now().Add(5*time.Second))
	})

	for {
		_, msg, err := conn.ReadMessage()
		if err != nil {
			return err
		}
		_ = conn.SetReadDeadline(time.Now().Add(60 * time.Second))

		var env struct {
			Type string          `json:"type"`
			Data json.RawMessage `json:"data"`
		}
		if err := json.Unmarshal(msg, &env); err != nil {
			continue
		}
		switch env.Type {
		case "commands":
			var cmds []dto.ConnectorCommandResponse
			if err := json.Unmarshal(env.Data, &cmds); err == nil {
				for _, cmd := range cmds {
					w.handleCommand(ctx, cmd)
				}
			}
		case "alert":
			var ev AlertEvent
			if err := json.Unmarshal(env.Data, &ev); err == nil {
				w.emitAlert(ev)
			}
		}
	}
}

func (w *accountWorker) handleCommand(ctx context.Context, cmd dto.ConnectorCommandResponse) {
	if cmd.Action != model.ConnectorActionOpen {
		return
	}
	if w.paused.Load() {
		w.logs.Add("WARN", w.acc.Label, "Eksekusi dijeda — perintah "+cmd.CommandID+" dilewati")
		return
	}

	// 1. Atomic ACK ke server sebelum menyentuh broker.
	if err := w.api.Ack(ctx, cmd.CommandID); err != nil {
		w.logs.Add("WARN", w.acc.Label, "Perintah "+cmd.CommandID+" gagal diklaim: "+err.Error())
		return
	}

	rawPayload, _ := json.Marshal(cmd.Payload)
	var p dto.ConnectorOpenPayload
	if err := json.Unmarshal(rawPayload, &p); err != nil {
		w.api.Report(ctx, cmd.CommandID, dto.ConnectorCommandReportRequest{
			Status:       model.ConnectorCmdRejected,
			ErrorCode:    "BAD_PAYLOAD",
			ErrorMessage: "format perintah tidak sah",
		})
		return
	}

	// 2. Jitter acak ringan untuk akun prop firm.
	if p.JitterMS > 100 {
		maxJ := p.JitterMS
		if maxJ > 3000 {
			maxJ = 3000
		}
		delay := time.Duration(rand.Intn(maxJ)) * time.Millisecond
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
		}
	}

	client, err := w.ensureBroker(ctx)
	if err != nil {
		w.api.Report(ctx, cmd.CommandID, dto.ConnectorCommandReportRequest{
			Status:       model.ConnectorCmdRejected,
			ErrorCode:    "BROKER_DISCONNECTED",
			ErrorMessage: err.Error(),
		})
		return
	}

	lots := w.computeLots(ctx, client, p)
	res, err := client.OpenPosition(ctx, broker.OpenRequest{
		Symbol:     p.Symbol,
		Side:       p.Side,
		Lots:       lots,
		StopLoss:   p.StopLoss,
		TakeProfit: p.TakeProfit,
		ClientID:   cmd.IdempotencyKey,
	})
	if err != nil {
		w.logs.Add("ERROR", w.acc.Label, fmt.Sprintf("Order %s %s gagal: %v", p.Side, p.Symbol, err))
		w.api.Report(ctx, cmd.CommandID, dto.ConnectorCommandReportRequest{
			Status:       model.ConnectorCmdRejected,
			ErrorCode:    "BROKER_REJECTED",
			ErrorMessage: err.Error(),
		})
		return
	}

	slRules, partialRules := resolveConnectorProtection(p.Protection)
	w.mu.Lock()
	w.tracked[res.Ticket] = &trackedPosition{
		ticket:       res.Ticket,
		symbol:       p.Symbol,
		side:         strings.ToUpper(p.Side),
		openPrice:    res.ExecutedPrice,
		entryRef:     p.EntryRef,
		initialSL:    p.StopLoss,
		lots:         res.Lots,
		initialLots:  res.Lots,
		slRules:      slRules,
		partialRules: partialRules,
	}
	w.mu.Unlock()

	w.logs.Add("INFO", w.acc.Label, fmt.Sprintf("OPEN %s %s %.2f lot @ %.5f (#%s)", p.Side, p.Symbol, res.Lots, res.ExecutedPrice, res.Ticket))
	w.api.Report(ctx, cmd.CommandID, dto.ConnectorCommandReportRequest{
		Status:        model.ConnectorCmdExecuted,
		Ticket:        res.Ticket,
		ExecutedPrice: res.ExecutedPrice,
		Lots:          res.Lots,
		StopLoss:      p.StopLoss,
		TakeProfit:    p.TakeProfit,
		RiskPercent:   p.RiskPercent,
		OpenedAt:      time.Now().UTC().Unix(),
	})
}

func (w *accountWorker) computeLots(ctx context.Context, client broker.Client, p dto.ConnectorOpenPayload) float64 {
	if p.RiskMode == model.RiskModeLot && p.FixedLot > 0 {
		return p.FixedLot
	}
	snap, err := client.Account(ctx)
	if err != nil || snap.Equity <= 0 {
		if p.FixedLot > 0 {
			return p.FixedLot
		}
		return 0.01
	}
	spec, err := client.Symbol(ctx, p.Symbol)
	if err != nil || spec.ValuePerLot <= 0 {
		return 0.01
	}
	riskDist := math.Abs(p.EntryRef - p.StopLoss)
	if riskDist <= 0 {
		return 0.01
	}
	riskEquity := snap.Equity
	if strings.EqualFold(strings.TrimSpace(p.RiskBasis), model.RiskBasisInitialEquity) && p.RiskBaseEquity > 0 {
		riskEquity = p.RiskBaseEquity
	}
	riskAmount := riskEquity * (p.RiskPercent / 100.0)
	raw := riskAmount / (riskDist * spec.ValuePerLot)
	step := spec.LotStep
	if step <= 0 {
		step = 0.01
	}
	lots := math.Floor(raw/step+1e-9) * step
	if spec.MinLot > 0 && lots < spec.MinLot {
		lots = spec.MinLot
	}
	if spec.MaxLot > 0 && lots > spec.MaxLot {
		lots = spec.MaxLot
	}
	return math.Round(lots*10000) / 10000
}

func (w *accountWorker) monitorOpenPositions(ctx context.Context) {
	w.mu.Lock()
	hasTracked := len(w.tracked) > 0
	w.mu.Unlock()
	if !hasTracked {
		return
	}

	client, err := w.ensureBroker(ctx)
	if err != nil {
		return
	}
	liveList, err := client.ListPositions(ctx)
	if err != nil {
		return
	}
	liveByTicket := make(map[string]broker.PositionState, len(liveList))
	for _, p := range liveList {
		liveByTicket[p.Ticket] = p
	}

	w.mu.Lock()
	snapshot := make([]*trackedPosition, 0, len(w.tracked))
	for _, tp := range w.tracked {
		snapshot = append(snapshot, tp)
	}
	w.mu.Unlock()

	closedFound := false
	now := time.Now()
	for _, tp := range snapshot {
		live, stillOpen := liveByTicket[tp.ticket]
		if !stillOpen {
			w.mu.Lock()
			if tp.missingSince.IsZero() {
				tp.missingSince = now
				tp.lastSyncRetry = now
				closedFound = true
			} else if now.Sub(tp.lastSyncRetry) >= missingSyncRetryInterval {
				tp.lastSyncRetry = now
				closedFound = true
			}
			w.mu.Unlock()
			continue
		}
		w.mu.Lock()
		if !tp.missingSince.IsZero() {
			tp.missingSince = time.Time{}
			tp.lastSyncRetry = time.Time{}
		}
		w.mu.Unlock()
		refEntry := tp.entryRef
		if refEntry <= 0 {
			refEntry = tp.openPrice
		}
		riskDist := math.Abs(refEntry - tp.initialSL)
		if riskDist <= 0 {
			refEntry = tp.openPrice
			riskDist = math.Abs(tp.openPrice - tp.initialSL)
		}
		if riskDist <= 0 || live.CurrentPrice <= 0 {
			continue
		}
		dir := 1.0
		if tp.side == "SELL" {
			dir = -1.0
		}
		curR := ((live.CurrentPrice - refEntry) * dir) / riskDist

		// Multi-step Auto Move SL lokal (lompat ke tahap tertinggi yang tercapai dalam 1 call).
		if tp.slStepDone < len(tp.slRules) {
			targetIdx := -1
			for idx := tp.slStepDone; idx < len(tp.slRules); idx++ {
				if curR >= tp.slRules[idx].TriggerR {
					targetIdx = idx
				}
			}
			if targetIdx >= 0 {
				rule := tp.slRules[targetIdx]
				var targetSL float64
				if rule.MoveSLToR <= 0 {
					// Break Even wajib mengunci harga fill aktual broker.
					targetSL = math.Round(tp.openPrice*1e5) / 1e5
				} else {
					targetSL = math.Round((refEntry+dir*rule.MoveSLToR*riskDist)*1e5) / 1e5
					if tp.side == "BUY" && targetSL < tp.openPrice {
						targetSL = math.Round(tp.openPrice*1e5) / 1e5
					} else if tp.side == "SELL" && targetSL > tp.openPrice {
						targetSL = math.Round(tp.openPrice*1e5) / 1e5
					}
				}
				priceOnProfitSide := (tp.side == "BUY" && live.CurrentPrice > targetSL) ||
					(tp.side == "SELL" && live.CurrentPrice < targetSL)
				alreadyProtected := live.StopLoss > 0 && ((tp.side == "BUY" && live.StopLoss >= targetSL-1e-6) || (tp.side == "SELL" && live.StopLoss <= targetSL+1e-6))
				if alreadyProtected {
					tp.slStepDone = targetIdx + 1
				} else if priceOnProfitSide {
					if mod, ok := client.(broker.PositionManager); ok {
						curTP := live.TakeProfit
						var tpPtr *float64
						if curTP > 0 {
							tpPtr = &curTP
						}
						if err := mod.ModifyPositionSLTP(ctx, broker.ModifySLTPRequest{
							Ticket:     tp.ticket,
							Symbol:     tp.symbol,
							StopLoss:   &targetSL,
							TakeProfit: tpPtr,
						}); err == nil {
							tp.slStepDone = targetIdx + 1
							w.logs.Add("INFO", w.acc.Label, fmt.Sprintf("Auto Move SL tahap %d #%s SL -> %.5f (+%.2fR)", targetIdx+1, tp.ticket, targetSL, rule.MoveSLToR))
							w.api.SendEvent(ctx, dto.ConnectorEventRequest{
								EventKey:   fmt.Sprintf("%s:SL%d:%d", tp.ticket, targetIdx+1, time.Now().Unix()),
								EventType:  model.ConnectorEventBreakeven,
								Ticket:     tp.ticket,
								Symbol:     tp.symbol,
								StopLoss:   targetSL,
								OccurredAt: time.Now().UTC().Unix(),
							})
						}
					}
				}
			}
		}

		// Multi-step Partial Close lokal berbasis initialLots.
		baseLots := tp.initialLots
		if baseLots <= 0 {
			baseLots = tp.lots
		}
		curLots := live.Lots
		for tp.partialStepDone < len(tp.partialRules) {
			stepIdx := tp.partialStepDone
			rule := tp.partialRules[stepIdx]
			if curR < rule.TriggerR {
				break
			}
			mod, ok := client.(broker.PositionManager)
			if !ok {
				break
			}
			closeLots := math.Round(baseLots*(float64(rule.Percent)/100.0)*100) / 100
			if closeLots <= 0 || curLots-closeLots <= 0 {
				tp.partialStepDone = stepIdx + 1
				continue
			}
			res, err := mod.ClosePositionPartial(ctx, broker.PartialCloseRequest{
				Ticket:         tp.ticket,
				Symbol:         tp.symbol,
				Side:           tp.side,
				Lots:           closeLots,
				IdempotencyKey: fmt.Sprintf("pc-%s-s%d-%d", tp.ticket, stepIdx+1, time.Now().Unix()),
			})
			if err != nil {
				break
			}
			tp.partialStepDone = stepIdx + 1
			rem := math.Round((curLots-res.ClosedLots)*10000) / 10000
			curLots = rem
			tp.lots = rem
			w.logs.Add("INFO", w.acc.Label, fmt.Sprintf("Partial Close tahap %d #%s %.2f lot", stepIdx+1, tp.ticket, res.ClosedLots))
			w.api.SendEvent(ctx, dto.ConnectorEventRequest{
				EventKey:      fmt.Sprintf("%s:PARTIAL%d:%d", tp.ticket, stepIdx+1, time.Now().Unix()),
				EventType:     model.ConnectorEventPartialClose,
				Ticket:        tp.ticket,
				Symbol:        tp.symbol,
				PartialLot:    res.ClosedLots,
				RemainingLots: rem,
				PartialPrice:  live.CurrentPrice,
				OccurredAt:    time.Now().UTC().Unix(),
			})
		}
	}

	if closedFound {
		w.syncClosedPositions(ctx)
	}
}

func (w *accountWorker) syncClosedPositions(ctx context.Context) {
	client, err := w.ensureBroker(ctx)
	if err != nil {
		return
	}
	liveList, err := client.ListPositions(ctx)
	if err != nil {
		return
	}
	openTickets := make([]string, 0, len(liveList))
	openSet := make(map[string]bool, len(liveList))
	for _, p := range liveList {
		openTickets = append(openTickets, p.Ticket)
		openSet[p.Ticket] = true
	}

	w.mu.Lock()
	since := w.lastClosedChk
	w.mu.Unlock()
	// Batasi jendela maksimal 6 hari agar API broker berbatas 7 hari (mis. cTrader
	// ProtoOADealListReq) tidak menolak query setelah konektor lama idle.
	if minSince := time.Now().Add(-6 * 24 * time.Hour).Unix(); since < minSince {
		since = minSince
	}

	closedList, err := client.ClosedSince(ctx, since)
	if err != nil {
		return
	}
	items := make([]dto.ConnectorClosedPositionItem, 0, len(closedList))
	closedTicketSet := make(map[string]bool, len(closedList))
	for _, cl := range closedList {
		// Biarkan kosong untuk CloseReasonOther (mis. cTrader) agar backend dapat
		// menginfer TP/SL dari exit_price melalui inferCloseStatus.
		reason := ""
		switch cl.Reason {
		case broker.CloseReasonTP:
			reason = model.PositionStatusClosedTP
		case broker.CloseReasonSL:
			reason = model.PositionStatusClosedSL
		case broker.CloseReasonManual:
			reason = model.PositionStatusClosedManual
		}
		ticket := strings.TrimSpace(cl.Ticket)
		closedTicketSet[ticket] = true
		items = append(items, dto.ConnectorClosedPositionItem{
			Ticket:     ticket,
			Reason:     reason,
			ExitPrice:  cl.ExitPrice,
			ProfitLoss: cl.Profit,
			ClosedAt:   cl.ClosedAt,
		})
	}

	if err := w.api.SyncPositions(ctx, dto.ConnectorPositionsSyncRequest{
		OpenTickets: openTickets,
		Closed:      items,
	}); err == nil {
		now := time.Now()
		w.mu.Lock()
		unresolvedMissing := false
		for ticket, tp := range w.tracked {
			if openSet[ticket] {
				tp.missingSince = time.Time{}
				tp.lastSyncRetry = time.Time{}
				continue
			}
			if closedTicketSet[ticket] {
				delete(w.tracked, ticket)
				continue
			}
			// Riwayat broker belum mengindeks deal tutup tiket ini: pertahankan di w.tracked
			// dan tahan pergeseran lastClosedChk agar percobaan berikutnya tetap menangkapnya.
			if tp.missingSince.IsZero() {
				tp.missingSince = now
			}
			unresolvedMissing = true
		}
		if !unresolvedMissing {
			w.lastClosedChk = now.Add(-10 * time.Minute).Unix()
		}
		w.mu.Unlock()
	}
}
