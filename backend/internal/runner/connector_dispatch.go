package runner

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/pkg/apperror"
)

const connectorCommandTTL = 45 * time.Second

type connectorProtectionPayload struct {
	BreakevenEnabled     bool    `json:"breakeven_enabled"`
	BreakevenTriggerR    float64 `json:"breakeven_trigger_r"`
	PartialCloseEnabled  bool    `json:"partial_close_enabled"`
	PartialClosePercent  int     `json:"partial_close_percent"`
	PartialCloseTriggerR float64 `json:"partial_close_trigger_r"`
}

type connectorOpenPayload struct {
	SignalID        string                     `json:"signal_id"`
	Symbol          string                     `json:"symbol"`
	Side            string                     `json:"side"`
	StrategyVersion string                     `json:"strategy_version"`
	RiskMode        string                     `json:"risk_mode"`
	RiskPercent     float64                    `json:"risk_percent"`
	FixedLot        float64                    `json:"fixed_lot"`
	EntryRef        float64                    `json:"entry_ref"`
	StopLoss        float64                    `json:"stop_loss"`
	TakeProfit      float64                    `json:"take_profit"`
	MaxSlippagePips float64                    `json:"max_slippage_pips"`
	MagicNumber     int64                      `json:"magic_number"`
	JitterMS        int                        `json:"jitter_ms"`
	Protection      connectorProtectionPayload `json:"protection"`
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
	if account == nil {
		return routeCloud
	}
	via := strings.TrimSpace(account.ExecutionVia)
	if account.BrokerType == model.BrokerTypeMT5 {
		via = model.ExecutionViaConnector
	}
	if via == "" || via == model.ExecutionViaCloud {
		return routeCloud
	}

	online := s.isConnectorReachable(ctx, account.ID)
	if online {
		return routeConnector
	}
	if via == model.ExecutionViaConnectorFallbackCloud && account.BrokerType != model.BrokerTypeMT5 {
		return routeCloud
	}
	return routeConnectorOffline
}

// isConnectorReachable bernilai true bila sesi konektor punya heartbeat segar
// (< 45 detik) atau merupakan Android APK yang sudah mendaftarkan FCM token.
func (s *Service) isConnectorReachable(ctx context.Context, accountID string) bool {
	if s.opts.ConnectorRepo == nil {
		return false
	}
	sess, err := s.opts.ConnectorRepo.FindSessionByAccount(ctx, accountID)
	if err != nil {
		if !errors.Is(err, apperror.ErrNotFound) {
			s.logger.Warn("gagal memeriksa sesi konektor", "account_id", accountID, "error", err.Error())
		}
		return false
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
) error {
	if s.opts.ConnectorRepo == nil {
		return errors.New("repositori konektor belum disiapkan")
	}

	jitterMS := 0
	if account.IsPropFirm {
		jitterMS = 1500
	}

	payload := connectorOpenPayload{
		SignalID:        signal.SignalID,
		Symbol:          signal.Symbol,
		Side:            signal.Direction,
		StrategyVersion: signal.StrategyVersion,
		RiskMode:        account.RiskMode,
		RiskPercent:     account.RiskPercent,
		FixedLot:        account.LotSize,
		EntryRef:        signal.EntryPrice,
		StopLoss:        signal.StopLoss,
		TakeProfit:      signal.TakeProfit,
		MaxSlippagePips: 3.0,
		MagicNumber:     account.ConnectorMagic,
		JitterMS:        jitterMS,
		Protection: connectorProtectionPayload{
			BreakevenEnabled:     account.BreakevenEnabled,
			BreakevenTriggerR:    account.BreakevenTriggerR,
			PartialCloseEnabled:  account.PartialCloseEnabled,
			PartialClosePercent:  account.PartialClosePercent,
			PartialCloseTriggerR: account.PartialCloseTriggerR,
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

// notifyConnector membangunkan koneksi Long-Poll/WS di backend-api (<10ms).
func (s *Service) notifyConnector(ctx context.Context, accountID string) {
	base := strings.TrimRight(strings.TrimSpace(s.opts.BackendBaseURL), "/")
	secret := strings.TrimSpace(s.opts.InternalSecret)
	if base == "" || secret == "" {
		return
	}
	body, _ := json.Marshal(map[string]string{"account_id": accountID})
	reqCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, base+"/internal/connector/notify", bytes.NewReader(body))
	if err != nil {
		return
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Internal-Secret", secret)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		s.logger.Warn("gagal membangunkan hub konektor di backend-api", "account_id", accountID, "error", err.Error())
		return
	}
	_ = resp.Body.Close()
}

// ConnectorRepoType adalah alias agar Options tetap ringkas dibaca.
type ConnectorRepoType = repository.ConnectorRepository
