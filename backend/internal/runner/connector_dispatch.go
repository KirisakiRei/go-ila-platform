package runner

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"strings"
	"time"

	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/pkg/apperror"
)

const connectorCommandTTL = 45 * time.Second

type connectorProtectionPayload struct {
	BreakevenEnabled     bool                     `json:"breakeven_enabled"`
	BreakevenTriggerR    float64                  `json:"breakeven_trigger_r"`
	PartialCloseEnabled  bool                     `json:"partial_close_enabled"`
	PartialClosePercent  int                      `json:"partial_close_percent"`
	PartialCloseTriggerR float64                  `json:"partial_close_trigger_r"`
	SLRules              []model.SLMoveRule       `json:"sl_rules,omitempty"`
	PartialRules         []model.PartialCloseRule `json:"partial_rules,omitempty"`
}

type connectorOpenPayload struct {
	SignalID              string                     `json:"signal_id"`
	Symbol                string                     `json:"symbol"`
	Side                  string                     `json:"side"`
	StrategyVersion       string                     `json:"strategy_version"`
	RiskMode              string                     `json:"risk_mode"`
	RiskPercent           float64                    `json:"risk_percent"`
	RiskBasis             string                     `json:"risk_basis,omitempty"`
	RiskBaseEquity        float64                    `json:"risk_base_equity,omitempty"`
	FixedLot              float64                    `json:"fixed_lot"`
	EntryRef              float64                    `json:"entry_ref"`
	StopLoss              float64                    `json:"stop_loss"`
	TakeProfit            float64                    `json:"take_profit"`
	MaxSlippagePips       float64                    `json:"max_slippage_pips"`
	MaxSlippagePrice      float64                    `json:"max_slippage_price,omitempty"`
	MagicNumber           int64                      `json:"magic_number"`
	JitterMS              int                        `json:"jitter_ms"`
	Htf                   string                     `json:"htf,omitempty"`
	Ltf                   string                     `json:"ltf,omitempty"`
	EffectiveTargetRR     float64                    `json:"effective_target_rr,omitempty"`
	TradeMgmtHash         string                     `json:"trade_mgmt_hash,omitempty"`
	TradeMgmtSnapshotJSON string                     `json:"trade_mgmt_snapshot_json,omitempty"`
	Protection            connectorProtectionPayload `json:"protection"`
}

// connectorRouteMode menentukan bagaimana satu akun harus dieksekusi.
type connectorRouteMode int

const (
	routeCloud connectorRouteMode = iota
	routeConnector
	routeConnectorOffline
)

// resolveExecutionRoute memutuskan apakah eksekusi dikirim ke konektor lokal,
// fallback ke server cloud, atau ditolak karena konektor wajib sedang offline.
func (s *Service) resolveExecutionRoute(ctx context.Context, account *model.BrokerAccount) connectorRouteMode {
	return s.resolveExecutionRouteWithSnapshot(ctx, account, nil)
}

func (s *Service) resolveExecutionRouteWithSnapshot(ctx context.Context, account *model.BrokerAccount, snap *fanoutSnapshot) connectorRouteMode {
	if account == nil {
		return routeCloud
	}
	via := strings.TrimSpace(account.ExecutionVia)
	if model.IsMetaTraderBrokerType(account.BrokerType) {
		via = model.ExecutionViaConnector
	}
	if via == "" || via == model.ExecutionViaCloud {
		return routeCloud
	}

	online := s.isConnectorReachableWithSnapshot(ctx, account.ID, snap)
	if online {
		return routeConnector
	}
	if via == model.ExecutionViaConnectorFallbackCloud && !model.IsMetaTraderBrokerType(account.BrokerType) {
		return routeCloud
	}
	return routeConnectorOffline
}

// isConnectorReachable bernilai true bila sesi konektor punya heartbeat segar
// (< ConnectorLeaseTTL) atau merupakan Android APK yang sudah mendaftarkan FCM token.
func (s *Service) isConnectorReachable(ctx context.Context, accountID string) bool {
	return s.isConnectorReachableWithSnapshot(ctx, accountID, nil)
}

func (s *Service) isConnectorReachableWithSnapshot(ctx context.Context, accountID string, snap *fanoutSnapshot) bool {
	if s.opts.ConnectorRepo == nil {
		return false
	}
	var sess *model.ConnectorSession
	if snap != nil && snap.hasConnectorSessions {
		sess = snap.connectorSessions[accountID]
		if sess == nil {
			return false
		}
	} else {
		var err error
		sess, err = s.opts.ConnectorRepo.FindSessionByAccount(ctx, accountID)
		if err != nil {
			if !errors.Is(err, apperror.ErrNotFound) {
				s.logger.Warn("gagal memeriksa sesi konektor", "account_id", accountID, "error", err.Error())
			}
			return false
		}
	}
	if s.opts.Clock().Sub(sess.LastHeartbeatAt) <= model.ConnectorLeaseTTL {
		return true
	}
	return sess.ClientType == model.ConnectorTypeAndroid && strings.TrimSpace(sess.FCMToken) != ""
}

// dispatchConnectorOpen memasukkan perintah OPEN ke antrean konektor lokal
// dan membangunkan koneksi WebSocket / Long-Poll pada backend-api.
func (s *Service) dispatchConnectorOpen(
	ctx context.Context,
	user *model.User,
	account *model.BrokerAccount,
	signal *model.Signal,
	idempotencyKey string,
	snap *fanoutSnapshot,
) error {
	if s.opts.ConnectorRepo == nil {
		return errors.New("repositori konektor belum disiapkan")
	}

	jitterMS := 0
	if account.IsPropFirm {
		jitterMS = 1500
	}

	resolved := s.resolveSignalTradeManagementWithSnapshot(ctx, account, signal, snap)
	effectiveTP, effectiveRR := model.ResolveTakeProfit(
		signal.Direction,
		signal.EntryPrice,
		signal.StopLoss,
		signal.TakeProfit,
		resolved.TargetRR,
	)

	beEnabled := len(resolved.SLRules) > 0
	beTrigger := 0.0
	if beEnabled {
		beTrigger = resolved.SLRules[0].TriggerR
	}
	pcEnabled := len(resolved.PartialRules) > 0
	pcTrigger := 0.0
	pcPercent := 0
	if pcEnabled {
		pcTrigger = resolved.PartialRules[0].TriggerR
		pcPercent = resolved.PartialRules[0].Percent
	}

	var maxSlipPrice, maxSlipPips float64
	if s.opts.SlippageGuard {
		maxSlipPrice, maxSlipPips = connectorSlippageGuard(signal.Symbol, signal.EntryPrice, signal.StopLoss)
	}

	payload := connectorOpenPayload{
		SignalID:              signal.SignalID,
		Symbol:                signal.Symbol,
		Side:                  signal.Direction,
		StrategyVersion:       signal.StrategyVersion,
		RiskMode:              account.RiskMode,
		RiskPercent:           account.RiskPercent,
		RiskBasis:             account.EffectiveRiskBasis(),
		RiskBaseEquity:        account.RiskBaseEquity,
		FixedLot:              account.LotSize,
		EntryRef:              signal.EntryPrice,
		StopLoss:              signal.StopLoss,
		TakeProfit:            effectiveTP,
		MaxSlippagePips:       maxSlipPips,
		MaxSlippagePrice:      maxSlipPrice,
		MagicNumber:           account.ConnectorMagic,
		JitterMS:              jitterMS,
		Htf:                   repository.CanonTimeframe(signal.Htf),
		Ltf:                   repository.CanonTimeframe(signal.Ltf),
		EffectiveTargetRR:     effectiveRR,
		TradeMgmtHash:         resolved.Hash,
		TradeMgmtSnapshotJSON: resolved.CanonicalJSON,
		Protection: connectorProtectionPayload{
			BreakevenEnabled:     beEnabled,
			BreakevenTriggerR:    beTrigger,
			PartialCloseEnabled:  pcEnabled,
			PartialClosePercent:  pcPercent,
			PartialCloseTriggerR: pcTrigger,
			SLRules:              resolved.SLRules,
			PartialRules:         resolved.PartialRules,
		},
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}

	now := s.opts.Clock()
	cmd := &model.ConnectorCommand{
		BrokerAccountID: account.ID,
		UserID:          user.ID,
		SignalID:        signal.SignalID,
		IdempotencyKey:  idempotencyKey,
		Action:          model.ConnectorActionOpen,
		PayloadJSON:     string(raw),
		Status:          model.ConnectorCmdPending,
		ExpiresAt:       now.Add(connectorCommandTTL),
	}
	if _, err := s.opts.ConnectorRepo.EnqueueCommand(ctx, cmd); err != nil {
		return err
	}

	s.notifyConnector(ctx, account.ID)
	s.logger.Info("perintah eksekusi dikirim ke konektor lokal",
		"evt", "connector.dispatch",
		"account_id", account.ID,
		"signal_id", signal.SignalID,
		"symbol", signal.Symbol)
	return nil
}

// connectorSlippageGuard menghitung batas slippage dalam satuan harga asli
// instrumen (selaras dengan EffectiveSlippageLimit) sekaligus nilai
// max_slippage_pips kompatibel-mundur untuk EA MT5 v1.20/v1.21 yang memeriksa
// slipPips > max_slippage_pips * 3.0.
func connectorSlippageGuard(symbol string, entryPrice, stopLoss float64) (maxPrice, maxPips float64) {
	decision := EffectiveSlippageLimit(symbol, entryPrice, stopLoss, LimitOptions{})
	maxPrice = decision.Limit
	if maxPrice <= 0 {
		return 0, 3.0
	}
	pip := connectorPipSize(symbol)
	maxPips = math.Round((maxPrice/(pip*3.0))*100) / 100
	if maxPips < 3.0 {
		maxPips = 3.0
	}
	return maxPrice, maxPips
}

func connectorPipSize(symbol string) float64 {
	s := strings.ToUpper(strings.TrimSpace(symbol))
	switch s {
	case "EURUSD", "GBPUSD", "AUDUSD", "NZDUSD", "USDCAD", "USDCHF",
		"EURGBP", "EURAUD", "EURNZD", "EURCAD", "EURCHF",
		"GBPAUD", "GBPNZD", "GBPCAD", "GBPCHF",
		"AUDNZD", "AUDCAD", "AUDCHF", "NZDCAD", "NZDCHF", "CADCHF":
		return 0.0001
	default:
		return 0.01
	}
}

// notifyConnector membangunkan koneksi Long-Poll/WS di backend-api (<10ms).
// Pengiriman dijalankan non-blocking lewat pool terbatas dan HTTP keep-alive agar
// worker fan-out tidak tertahan round-trip HTTP saat membangunkan ratusan EA.
func (s *Service) notifyConnector(ctx context.Context, accountID string) {
	base := strings.TrimRight(strings.TrimSpace(s.opts.BackendBaseURL), "/")
	secret := strings.TrimSpace(s.opts.InternalSecret)
	if base == "" || secret == "" {
		return
	}
	send := func() {
		reqCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
		defer cancel()
		s.sendConnectorNotify(reqCtx, base, secret, accountID)
	}
	if s.notifySem == nil {
		send()
		return
	}
	select {
	case s.notifySem <- struct{}{}:
		s.bgWG.Add(1)
		go func() {
			defer s.bgWG.Done()
			defer func() { <-s.notifySem }()
			send()
		}()
	default:
		// Bila seluruh slot async sedang penuh, kirim inline agar notifikasi tidak pernah jatuh.
		send()
	}
}

func (s *Service) sendConnectorNotify(ctx context.Context, base, secret, accountID string) {
	body, _ := json.Marshal(map[string]string{"account_id": accountID})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/internal/connector/notify", bytes.NewReader(body))
	if err != nil {
		return
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Internal-Secret", secret)
	client := s.notifyClient
	if client == nil {
		client = http.DefaultClient
	}
	resp, err := client.Do(req)
	if err != nil {
		s.logger.Warn("gagal membangunkan hub konektor di backend-api", "account_id", accountID, "error", err.Error())
		return
	}
	_ = resp.Body.Close()
}

// reconcileExpiredConnectorCommands menangani perintah OPEN yang tidak sempat
// diambil konektor lokal sampai TTL habis (mis. perangkat mati mendadak < 45 detik).
// Jika akun mengaktifkan cadangan server (connector_fallback_cloud) dan bukan MT5,
// order dilanjutkan lewat server setelah memeriksa batas slippage.
func (s *Service) reconcileExpiredConnectorCommands(ctx context.Context) {
	if s.opts.ConnectorRepo == nil {
		return
	}
	expired, err := s.opts.ConnectorRepo.ExpireDuePendingCommands(ctx, s.opts.Clock())
	if err != nil {
		s.logger.Warn("gagal memeriksa perintah konektor kedaluwarsa", "error", err.Error())
		return
	}
	for _, cmd := range expired {
		if cmd.Action != model.ConnectorActionOpen {
			continue
		}
		account, accErr := s.store.FindBrokerAccount(ctx, cmd.BrokerAccountID, cmd.UserID)
		if accErr != nil || account == nil {
			s.failExecution(ctx, cmd.IdempotencyKey, errors.New("perintah konektor kedaluwarsa"))
			continue
		}
		canFallback := account.IsActive &&
			!model.IsMetaTraderBrokerType(account.BrokerType) &&
			strings.TrimSpace(account.ExecutionVia) == model.ExecutionViaConnectorFallbackCloud
		if !canFallback {
			s.failExecution(ctx, cmd.IdempotencyKey, errors.New("perintah konektor lokal kedaluwarsa"))
			_ = s.rejectAccount(ctx, cmd.UserID, cmd.BrokerAccountID, cmd.SignalID, RejectConnectorOffline)
			continue
		}

		user, uErr := s.store.FindUserByID(ctx, cmd.UserID)
		signal, sigErr := s.store.FindSignal(ctx, cmd.SignalID)
		if uErr != nil || sigErr != nil || user == nil || signal == nil || IsTerminal(signal.Status) {
			s.failExecution(ctx, cmd.IdempotencyKey, errors.New("sinyal tidak lagi aktif saat cadangan server dijalankan"))
			_ = s.rejectAccount(ctx, cmd.UserID, cmd.BrokerAccountID, cmd.SignalID, RejectConnectorOffline)
			continue
		}
		var guardReason RejectReason
		if s.opts.SlippageGuard {
			guardReason = s.checkSlippage(ctx, account, signal)
		} else {
			guardReason = s.checkPriceWithinBarriers(ctx, account, signal)
		}
		if guardReason != RejectNone {
			s.failExecution(ctx, cmd.IdempotencyKey, errors.New("cadangan server dibatalkan: "+string(guardReason)))
			_ = s.rejectAccount(ctx, cmd.UserID, cmd.BrokerAccountID, cmd.SignalID, guardReason)
			continue
		}

		s.logger.Info("mengalihkan perintah konektor kedaluwarsa ke cadangan server",
			"evt", "connector.fallback_cloud",
			"account_id", account.ID,
			"signal_id", signal.SignalID,
			"command_id", cmd.ID)
		if err := s.executeBrokerOrder(ctx, user, account, signal, cmd.IdempotencyKey, false, account.Mode == "auto"); err != nil {
			s.logger.Warn("cadangan server gagal mengeksekusi perintah kedaluwarsa",
				"account_id", account.ID, "signal_id", signal.SignalID, "error", err.Error())
		}
	}
}

// ConnectorRepoType adalah alias agar Options tetap ringkas dibaca.
type ConnectorRepoType = repository.ConnectorRepository
