package service

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"ila/backend/internal/broker"
	"ila/backend/internal/broker/binance"
	"ila/backend/internal/broker/bybit"
	"ila/backend/internal/broker/okx"
	"ila/backend/internal/broker/symmatch"
	"ila/backend/internal/ctraderapi"
	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
	"ila/backend/pkg/cryptox"
)

// Batas risiko per trade yang berlaku untuk semua tier (plans/14 §6).
const (
	MinRiskPercent = 0.10
	// MaxRiskPercent adalah pagar per-trade. Nilai di atas 1% tetap diizinkan
	// tetapi wajib dikonfirmasi user di UI; 5% adalah batas paling agresif yang
	// masih masuk akal untuk akun retail.
	MaxRiskPercent = 5.00
)

// Batas jumlah simbol yang dipantau per user, menjaga beban engine.
const MaxSubscriptionsPerUser = 8

// Sealer mengenkripsi kredensial sebelum disimpan.
// Layer service hanya melihat antarmuka ini; kunci tidak pernah menyentuhnya.
type Sealer interface {
	Seal(plaintext, associatedData []byte) (cryptox.Envelope, error)
	ActiveVersion() int
}

// AccountStrategyLister membaca saklar metode per akun milik satu pengguna.
// Dipersempit agar AccountService tidak bergantung pada seluruh kontrak
// repository saklar.
type AccountStrategyLister interface {
	ListByUser(ctx context.Context, userID string) ([]model.AccountPairStrategy, error)
}

// AccountTimeframeAutoDisabler mematikan toggle auto-eksekusi di Signal & Radar
// untuk pair yang tidak lagi diizinkan pada Filter Pair Eksekusi akun, tanpa
// menyentuh setelan pantau (is_watch).
type AccountTimeframeAutoDisabler interface {
	DisableAutoExcept(ctx context.Context, accountID string, allowedSymbols []string) error
}

// AccountService mengelola akun broker user dan langganan simbol.
//
// Batas tier ditegakkan di sini (plans/14 §5.1), bukan di Runner, karena
// pemeriksaan terjadi saat user menambah akun.
type AccountService interface {
	List(ctx context.Context, userID string) ([]dto.AccountResponse, error)
	Create(ctx context.Context, userID string, req dto.CreateAccountRequest) (*dto.AccountResponse, error)
	Update(ctx context.Context, userID, accountID string, req dto.UpdateAccountRequest) (*dto.AccountResponse, error)
	Delete(ctx context.Context, userID, accountID string) error

	ListSubscriptions(ctx context.Context, userID string) ([]dto.SubscriptionResponse, error)
	Subscribe(ctx context.Context, userID string, req dto.CreateSubscriptionRequest) (*dto.SubscriptionResponse, error)
	SubscribeDefaults(ctx context.Context, userID string) error
	Unsubscribe(ctx context.Context, userID, subscriptionID string) error
	Strategies(ctx context.Context, userID string) ([]dto.StrategyResponse, error)

	// cTrader OAuth (mendukung client_id opsional untuk BYO Open API milik pengguna)
	GetCTraderAuthURL(ctx context.Context, clientIDOverride string) (dto.CTraderAuthURLResponse, error)
	ConnectCTrader(ctx context.Context, userID string, req dto.CTraderCallbackRequest) (*dto.CTraderCallbackResponse, error)

	// Konfigurasi onboarding Crypto Perpetual Futures (IP Whitelist + batas leverage).
	CryptoConfig(ctx context.Context) dto.CryptoConfigResponse

	// Checklist pair per akun (katalog dikelola admin).
	AccountPairs(ctx context.Context, userID, accountID string) (*dto.AccountPairSelectionResponse, error)
	UpdateAccountPairs(ctx context.Context, userID, accountID string, req dto.UpdateAccountPairsRequest) (*dto.AccountPairSelectionResponse, error)
}

type accountService struct {
	users      UserRepository
	accounts   BrokerAccountRepository
	creds      CredentialRepository
	subs       SubscriptionRepository
	states     BrokerAccountStateLister
	audit      AuditRepository
	sealer     Sealer
	strategies StrategyCatalog
	revoker    CredentialRevoker
	// legal memastikan disclaimer risiko disetujui sebelum akun broker nyata
	// dihubungkan (plans/09 §2.2).
	legal AccountLinkGuard
	// features membaca batas akun dan simbol per tier dari katalog paket.
	features TierFeatureReader
	// secret mengunci sidik jari token agar tidak bisa dibalik dari database.
	secret  string
	clock   func() time.Time
	ctrader CTraderOAuthClient
	// catalog menyajikan katalog pair aktif dan memvalidasi simbol pilihan user.
	catalog PairCatalogService
	// seeder menyiapkan saklar metode bawaan saat pair baru dipantau.
	seeder StrategySwitchService
	// switches membaca saklar metode per akun untuk laporan status strategi.
	switches AccountStrategyLister
	// timeframes mematikan auto-eksekusi untuk pair yang di-uncheck dari akun.
	timeframes AccountTimeframeAutoDisabler
	// connectorSessions menyajikan status kesehatan konektor lokal per akun.
	connectorSessions ConnectorSessionLister
	// egressIP adalah Static IP VPS 2 yang wajib di-whitelist pada API Key exchange.
	egressIP string
	// cryptoAuditor memverifikasi izin API Key exchange sebelum kredensial disimpan.
	cryptoAuditor CryptoKeyAuditor
	// ila3UnderDev mengembalikan true saat admin menyalakan mode Under Development ILA 3.0.
	ila3UnderDev func(ctx context.Context) bool
	// vpsCleaner menghentikan slot Managed VPS saat akun dihapus.
	vpsCleaner VPSSlotCleaner
	// vpsHealth opsional untuk mengisi connector_health.managed_vps pada List akun.
	vpsHealth VPSSlotHealthReader
	// promoPairs membaca pembatasan pair sementara dari klaim kupon promo.
	promoPairs PromoPairRestrictionReader
}

// PromoPairRestrictionReader membaca pembatasan watchlist sementara yang aktif
// dari klaim kupon promo milik satu pengguna.
type PromoPairRestrictionReader interface {
	ActivePromoPairRestriction(ctx context.Context, userID string, now time.Time) (*model.PromoPairRestriction, error)
}

// CryptoKeyAuditor memverifikasi keamanan izin API Key bursa Crypto Perpetual Futures
// sebelum kredensial disimpan ke database.
type CryptoKeyAuditor func(ctx context.Context, brokerType, apiKey, apiSecret, passphrase string) error

// ConnectorSessionLister membaca sesi konektor lokal milik satu user.
type ConnectorSessionLister interface {
	ListSessionsByUser(ctx context.Context, userID string) ([]model.ConnectorSession, error)
}

// CTraderOAuthClient mendefinisikan kontrak komunikasi ke REST API cTrader Spotware.
type CTraderOAuthClient interface {
	BuildAuthURL(scope string) string
	ExchangeToken(ctx context.Context, code string) (*ctraderapi.TokenResponse, error)
	GetAccounts(ctx context.Context, accessToken string) ([]ctraderapi.AccountInfo, error)
}

// AccountLinkGuard memeriksa syarat sebelum akun broker dihubungkan.
type AccountLinkGuard interface {
	RequireAccountLink(ctx context.Context, userID string) error
}

// ErrDuplicateCredential menandai token yang sudah dipakai akun broker lain.
//
// Satu token adalah satu akun broker. Bila token yang sama didaftarkan dua
// kali, Runner mengeksekusi sinyal yang sama dua kali ke akun yang sama,
// sehingga risiko user menjadi dua kali lipat (plans/12 §3.4).
var ErrDuplicateCredential = errors.New("token ini sudah dipakai akun broker lain")

// CredentialRevoker meminta Runner memutus sesi broker setelah kredensial
// dihapus, agar token lama tidak tetap hidup di memori (plans/12 par 3.4).
type CredentialRevoker interface {
	RevokeAccount(ctx context.Context, accountID string) error
}

// TierFeatureReader membaca batas paket dari database.
// Batas tier sengaja tidak ditulis di kode: admin harus bisa mengubahnya
// tanpa deploy (plans/19 C2).
type TierFeatureReader interface {
	Feature(ctx context.Context, tier, key, fallback string) string
}

// AccountServiceDeps mengumpulkan dependensi agar konstruktor tetap ringkas.
type AccountServiceDeps struct {
	Users         UserRepository
	Accounts      BrokerAccountRepository
	Credentials   CredentialRepository
	Subscriptions SubscriptionRepository
	States        BrokerAccountStateLister
	Audit         AuditRepository
	Sealer        Sealer
	Strategies    StrategyCatalog
	Revoker       CredentialRevoker
	Legal         AccountLinkGuard
	// Features membaca batas akun dan simbol per tier. Bila nil, dipakai
	// batas bawaan.
	Features TierFeatureReader
	// FingerprintSecret mengunci sidik jari token. Disarankan sama dengan
	// kunci internal; kosong membuat pemeriksaan duplikat dimatikan.
	FingerprintSecret string
	Clock             func() time.Time
	CTrader           CTraderOAuthClient
	// Catalog dipakai memvalidasi pilihan pair per akun. Bila nil, seluruh
	// simbol yang lolos normalisasi diterima (kompatibel dengan pemasangan lama).
	Catalog PairCatalogService
	// SwitchSeeder menyiapkan saklar metode bawaan saat pair baru dipantau,
	// sehingga tiap akun langsung punya pilihan metode yang bisa diubah.
	SwitchSeeder StrategySwitchService
	// Switches membaca saklar metode per akun untuk laporan status strategi.
	Switches AccountStrategyLister
	// Timeframes menyelaraskan toggle auto-eksekusi saat filter pair akun berubah.
	Timeframes AccountTimeframeAutoDisabler
	// ConnectorSessions menyajikan status kesehatan konektor lokal di daftar akun.
	ConnectorSessions ConnectorSessionLister
	// RunnerEgressIP adalah Static IP server untuk panduan IP Whitelist onboarding crypto.
	RunnerEgressIP string
	// CryptoAuditor opsional (override untuk pengujian); bila nil memakai auditor bawaan bursa.
	CryptoAuditor CryptoKeyAuditor
	// ILA3UnderDev opsional untuk membaca flag global ILA3_UNDER_DEVELOPMENT.
	ILA3UnderDev func(ctx context.Context) bool
	// VPSCleaner opsional untuk menghentikan container Managed VPS saat akun dihapus.
	VPSCleaner VPSSlotCleaner
}

// StrategyCatalog melaporkan ketersediaan strategi bagi user.
type StrategyCatalog interface {
	StrategyStatus(strategy string) string
	StrategySelectable(strategy string) bool
}

// NewAccountService membuat service akun broker.
func NewAccountService(deps AccountServiceDeps) AccountService {
	clock := deps.Clock
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &accountService{
		users:             deps.Users,
		accounts:          deps.Accounts,
		creds:             deps.Credentials,
		subs:              deps.Subscriptions,
		states:            deps.States,
		audit:             deps.Audit,
		sealer:            deps.Sealer,
		strategies:        deps.Strategies,
		revoker:           deps.Revoker,
		legal:             deps.Legal,
		features:          deps.Features,
		secret:            deps.FingerprintSecret,
		clock:             clock,
		ctrader:           deps.CTrader,
		catalog:           deps.Catalog,
		seeder:            deps.SwitchSeeder,
		switches:          deps.Switches,
		timeframes:        deps.Timeframes,
		connectorSessions: deps.ConnectorSessions,
		egressIP:          strings.TrimSpace(deps.RunnerEgressIP),
		cryptoAuditor:     deps.CryptoAuditor,
		ila3UnderDev:      deps.ILA3UnderDev,
		vpsCleaner:        deps.VPSCleaner,
	}
}

// SetAccountVPSCleaner memasang pembersih slot Managed VPS setelah konstruksi.
func SetAccountVPSCleaner(svc AccountService, cleaner VPSSlotCleaner) {
	if as, ok := svc.(*accountService); ok {
		as.vpsCleaner = cleaner
	}
}

// SetAccountVPSHealthReader memasang pembaca status Managed VPS pada AccountService.
func SetAccountVPSHealthReader(svc AccountService, reader VPSSlotHealthReader) {
	if as, ok := svc.(*accountService); ok {
		as.vpsHealth = reader
	}
}

// SetAccountPromoPairReader memasang pembaca pembatasan pair promo dari kupon aktif.
func SetAccountPromoPairReader(svc AccountService, reader PromoPairRestrictionReader) {
	if as, ok := svc.(*accountService); ok {
		as.promoPairs = reader
	}
}

func (s *accountService) activePromoRestriction(ctx context.Context, user *model.User) *model.PromoPairRestriction {
	if s.promoPairs == nil || user == nil {
		return nil
	}
	now := s.clock()
	tier := effectiveTier(user, now)
	if promoPairBypassed(user.Role, tier) {
		return nil
	}
	res, err := s.promoPairs.ActivePromoPairRestriction(ctx, user.ID, now)
	if err != nil || res == nil || len(res.Rules) == 0 {
		return nil
	}
	return res
}

func promoPairDeniedMessage(res *model.PromoPairRestriction) string {
	return fmt.Sprintf(
		"Promo kupon %s hanya mencakup pair %s selama masa promo; seluruh pair paket terbuka otomatis setelah masa promo berakhir",
		res.CouponCode,
		strings.Join(res.AllowedPairs, ", "),
	)
}

// CryptoConfig mengembalikan IP Whitelist server dan daftar exchange aktif
// agar onboarding UI selalu sinkron dengan konfigurasi server.
func (s *accountService) CryptoConfig(_ context.Context) dto.CryptoConfigResponse {
	return dto.CryptoConfigResponse{
		EgressIP:        s.egressIP,
		DefaultLeverage: model.DefaultCryptoLeverage,
		MinLeverage:     model.MinCryptoLeverage,
		MaxLeverage:     model.MaxCryptoLeverage,
		MarginModes:     []string{model.MarginModeIsolated, model.MarginModeCross},
		Exchanges: []dto.CryptoExchangeOption{
			{BrokerType: model.BrokerTypeBinanceFutures, Label: "Binance Futures", Enabled: true},
			{BrokerType: model.BrokerTypeBybitFutures, Label: "Bybit Futures", Enabled: true},
			{BrokerType: model.BrokerTypeOKXFutures, Label: "OKX Futures", Enabled: true},
		},
	}
}

func (s *accountService) auditCryptoKey(ctx context.Context, brokerType, apiKey, apiSecret, passphrase string) error {
	if s.cryptoAuditor != nil {
		return s.cryptoAuditor(ctx, brokerType, apiKey, apiSecret, passphrase)
	}
	switch brokerType {
	case model.BrokerTypeBinanceFutures:
		if _, err := binance.AuditAPIKey(ctx, apiKey, apiSecret, binance.AuditOptions{}); err != nil {
			return fmt.Errorf("%w: %s", apperror.ErrBadRequest, err.Error())
		}
		return nil
	case model.BrokerTypeBybitFutures:
		if _, err := bybit.AuditAPIKey(ctx, apiKey, apiSecret, bybit.AuditOptions{}); err != nil {
			return fmt.Errorf("%w: %s", apperror.ErrBadRequest, err.Error())
		}
		return nil
	case model.BrokerTypeOKXFutures:
		if _, err := okx.AuditAPIKey(ctx, apiKey, apiSecret, passphrase, okx.AuditOptions{}); err != nil {
			return fmt.Errorf("%w: %s", apperror.ErrBadRequest, err.Error())
		}
		return nil
	default:
		return fmt.Errorf("%w: bursa crypto %s belum tersedia", apperror.ErrBadRequest, brokerType)
	}
}

// SetStrategySwitchSeeder memasang penyiap saklar metode setelah service saklar
// jadi. Dipisah karena service saklar membaca hak tier lewat AccountService,
// sehingga keduanya saling butuh dan tidak bisa dirangkai dalam satu literal.
func SetStrategySwitchSeeder(target AccountService, seeder StrategySwitchService) {
	if svc, ok := target.(*accountService); ok {
		svc.seeder = seeder
	}
}

// SetAccountStrategyLister memasang pembaca saklar metode untuk laporan status
// strategi. Dipisah dengan alasan yang sama seperti SetStrategySwitchSeeder.
func SetAccountStrategyLister(target AccountService, lister AccountStrategyLister) {
	if svc, ok := target.(*accountService); ok {
		svc.switches = lister
	}
}

// List mengembalikan akun broker user beserta telemetry terakhir.
func (s *accountService) List(ctx context.Context, userID string) ([]dto.AccountResponse, error) {
	accounts, err := s.accounts.ListByUser(ctx, userID)
	if err != nil {
		return nil, err
	}

	states := make(map[string]model.BrokerAccountState)
	if s.states != nil {
		rows, stateErr := s.states.ListByUser(ctx, userID)
		if stateErr != nil {
			return nil, stateErr
		}
		for _, row := range rows {
			states[row.BrokerAccountID] = row
		}
	}

	sessions := make(map[string]*model.ConnectorSession)
	if s.connectorSessions != nil {
		if rows, sessErr := s.connectorSessions.ListSessionsByUser(ctx, userID); sessErr == nil {
			for i := range rows {
				row := rows[i]
				sessions[row.BrokerAccountID] = &row
			}
		}
	}

	slotExceededIDs := s.exceededAccountIDs(ctx, userID, accounts)

	out := make([]dto.AccountResponse, 0, len(accounts))
	for i := range accounts {
		resp := s.toResponse(ctx, &accounts[i], states[accounts[i].ID])
		resp.SlotExceeded = slotExceededIDs[accounts[i].ID]
		health := BuildConnectorHealth(&accounts[i], sessions[accounts[i].ID], s.clock())
		if s.vpsHealth != nil && accounts[i].BrokerType == model.BrokerTypeMT5 {
			if slotHealth, err := s.vpsHealth.GetSlotHealthByAccount(ctx, accounts[i].ID); err == nil && slotHealth != nil {
				health.ManagedVPS = slotHealth
			}
		}
		resp.ConnectorHealth = &health
		if health.Status == "online" {
			resp.Connected = true
			resp.LastError = ""
			if resp.Balance == 0 && health.Balance > 0 {
				resp.Balance = health.Balance
			}
			if resp.Equity == 0 && health.Equity > 0 {
				resp.Equity = health.Equity
			}
			if resp.FreeMargin == 0 && health.Equity > 0 {
				resp.FreeMargin = health.Equity
			}
			if cur := symmatch.NormalizeCurrency(health.Currency); cur != "" {
				resp.Currency = cur
			}
			if health.LastHeartbeatAt != nil && (resp.LastSyncedAt == nil || health.LastHeartbeatAt.After(*resp.LastSyncedAt)) {
				resp.LastSyncedAt = health.LastHeartbeatAt
			}
		} else {
			if cur := symmatch.NormalizeCurrency(health.Currency); cur != "" && (resp.Currency == "" || resp.Currency == "USD") {
				resp.Currency = cur
			}
			if model.IsMetaTraderBrokerType(accounts[i].BrokerType) || accounts[i].ExecutionVia == model.ExecutionViaConnector {
				resp.Connected = false
			}
		}
		out = append(out, resp)
	}
	return out, nil
}

// Create mendaftarkan akun baru, menegakkan batas tier, lalu menyimpan
// kredensial terenkripsi. Token asli tidak pernah disimpan atau dicatat.
func (s *accountService) Create(ctx context.Context, userID string, req dto.CreateAccountRequest) (*dto.AccountResponse, error) {
	user, err := s.users.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}

	// Alamat email wajib terbukti sebelum akun broker boleh dihubungkan.
	if user.EmailVerifiedAt == nil {
		return nil, ErrEmailNotVerified
	}

	// Disclaimer risiko wajib disetujui sebelum akun nyata dihubungkan:
	// sebelum ada akun, user belum menanggung risiko finansial apa pun.
	if s.legal != nil {
		if err := s.legal.RequireAccountLink(ctx, userID); err != nil {
			return nil, err
		}
	}

	tier := effectiveTier(user, s.clock())
	limit := s.tierAccountLimit(ctx, tier)
	if limit == 0 {
		return nil, fmt.Errorf("%w: tier %s tidak dapat menghubungkan akun broker", apperror.ErrForbidden, tier)
	}

	active, err := s.accounts.CountActiveByUser(ctx, userID)
	if err != nil {
		return nil, err
	}
	if int(active) >= limit {
		return nil, fmt.Errorf("%w: tier %s maksimal %d akun", apperror.ErrForbidden, tier, limit)
	}

	brokerType := strings.ToLower(strings.TrimSpace(req.BrokerType))
	isCrypto := model.IsCryptoBrokerType(brokerType)
	if err := validateCredential(brokerType, req); err != nil {
		return nil, err
	}

	// Token / API Key yang sudah dipakai akun lain ditolak agar tidak terjadi eksekusi ganda.
	dedupSecret := strings.TrimSpace(req.Token)
	if isCrypto {
		dedupSecret = strings.TrimSpace(req.APIKey)
	}
	if dedupSecret != "" {
		taken, err := s.tokenTaken(ctx, userID, dedupSecret, "")
		if err != nil {
			return nil, err
		}
		if taken {
			return nil, ErrDuplicateCredential
		}
	}

	defaultLeverage := model.DefaultCryptoLeverage
	marginMode := model.MarginModeIsolated
	if isCrypto {
		if strings.EqualFold(strings.TrimSpace(req.RiskMode), model.RiskModeLot) {
			return nil, fmt.Errorf("%w: akun Crypto Futures hanya mendukung mode risiko persen equity", apperror.ErrBadRequest)
		}
		if req.DefaultLeverage != 0 {
			if req.DefaultLeverage < model.MinCryptoLeverage || req.DefaultLeverage > model.MaxCryptoLeverage {
				return nil, fmt.Errorf("%w: leverage harus antara %dx sampai %dx",
					apperror.ErrBadRequest, model.MinCryptoLeverage, model.MaxCryptoLeverage)
			}
			defaultLeverage = req.DefaultLeverage
		}
		if mm := strings.ToLower(strings.TrimSpace(req.MarginMode)); mm != "" {
			if mm != model.MarginModeIsolated && mm != model.MarginModeCross {
				return nil, fmt.Errorf("%w: margin mode harus isolated atau cross", apperror.ErrBadRequest)
			}
			marginMode = mm
		}
		// Auto-audit Lapis 2 sebelum kredensial disimpan: tolak Withdraw/Transfer/non-IP/Hedge Mode.
		if err := s.auditCryptoKey(ctx, brokerType, req.APIKey, req.APISecret, req.Passphrase); err != nil {
			return nil, err
		}
	}

	mode := req.Mode
	if mode == "" {
		mode = "manual"
	}
	if mode == "auto" && !model.TierAllowsAutoExecute(tier) {
		return nil, fmt.Errorf("%w: eksekusi otomatis hanya untuk tier Plus ke atas", apperror.ErrForbidden)
	}

	riskPercent, err := s.validateRiskForTier(ctx, tier, req.RiskPercent)
	if err != nil {
		return nil, err
	}

	riskMode, lotSize, err := s.resolveRiskSettings(req.RiskMode, req.LotSize, riskPercent, "")
	if err != nil {
		return nil, err
	}
	riskBasis, riskBaseEquity, err := resolveRiskBasis(req.RiskBasis, req.RiskBaseEquity)
	if err != nil {
		return nil, err
	}

	tierMaxDaily := s.tierMaxDailyTrades(ctx, tier)
	maxDailyTrades := req.MaxDailyTrades
	if maxDailyTrades == 0 {
		if tierMaxDaily < 0 {
			maxDailyTrades = model.UnlimitedMaxDailyTrades
		} else if tierMaxDaily > 0 {
			maxDailyTrades = min(model.DefaultMaxDailyTrades, tierMaxDaily)
		} else {
			maxDailyTrades = model.DefaultMaxDailyTrades
		}
	}
	if maxDailyTrades != model.UnlimitedMaxDailyTrades && (maxDailyTrades < model.MinMaxDailyTrades || maxDailyTrades > model.MaxMaxDailyTrades) {
		return nil, fmt.Errorf("%w: batas trade per hari harus %d sampai %d atau -1 (tanpa batas)",
			apperror.ErrBadRequest, model.MinMaxDailyTrades, model.MaxMaxDailyTrades)
	}
	if maxDailyTrades == model.UnlimitedMaxDailyTrades && tierMaxDaily >= 0 {
		return nil, fmt.Errorf("%w: tier %s maksimal %d trade per hari per akun",
			apperror.ErrForbidden, tier, tierMaxDaily)
	}
	if tierMaxDaily > 0 && maxDailyTrades > tierMaxDaily {
		return nil, fmt.Errorf("%w: tier %s maksimal %d trade per hari per akun",
			apperror.ErrForbidden, tier, tierMaxDaily)
	}

	effectiveWinCap := maxDailyTrades
	if tierMaxDaily == 0 {
		effectiveWinCap = 0
	} else if maxDailyTrades == model.UnlimitedMaxDailyTrades {
		effectiveWinCap = model.MaxMaxDailyTrades
	} else if tierMaxDaily > 0 && tierMaxDaily < effectiveWinCap {
		effectiveWinCap = tierMaxDaily
	}
	maxWinStop, err := resolveMaxWinStop(req.MaxWinStop, user, effectiveWinCap)
	if err != nil {
		return nil, err
	}

	execVia := strings.TrimSpace(req.ExecutionVia)
	isPropFirm := req.IsPropFirm
	if isCrypto {
		execVia = model.ExecutionViaCloud
		isPropFirm = false
	} else if execVia == "" {
		if isPropFirm {
			execVia = model.ExecutionViaConnectorFallbackCloud
		} else {
			execVia = model.ExecutionViaCloud
		}
	}

	account := &model.BrokerAccount{
		UserID:               userID,
		BrokerType:           brokerType,
		Label:                strings.TrimSpace(req.Label),
		Mode:                 mode,
		RiskMode:             riskMode,
		RiskPercent:          riskPercent,
		RiskBasis:            riskBasis,
		RiskBaseEquity:       riskBaseEquity,
		LotSize:              lotSize,
		MaxDailyTrades:       maxDailyTrades,
		MaxWinStop:           &maxWinStop,
		BreakevenEnabled:     false,
		BreakevenTriggerR:    model.DefaultBreakevenTriggerR,
		PartialCloseEnabled:  false,
		PartialClosePercent:  model.DefaultPartialClosePercent,
		PartialCloseTriggerR: model.DefaultPartialCloseTriggerR,
		IsActive:             true,
		// Opsi dry-run per akun ditiadakan: akun terhubung langsung mengeksekusi ke broker.
		IsDryRun:        false,
		ExecutionVia:    execVia,
		IsPropFirm:      isPropFirm,
		DefaultLeverage: defaultLeverage,
		MarginMode:      marginMode,
	}

	if account.Label == "" {
		switch brokerType {
		case model.BrokerTypeBinanceFutures:
			account.Label = "Binance Futures"
		case model.BrokerTypeBybitFutures:
			account.Label = "Bybit Futures"
		case model.BrokerTypeOKXFutures:
			account.Label = "OKX Futures"
		default:
			account.Label = strings.ToUpper(brokerType)
		}
	}

	if err := s.accounts.Create(ctx, account); err != nil {
		return nil, err
	}

	if err := s.storeCredential(ctx, userID, account.ID, brokerType, req); err != nil {
		// Akun tanpa kredensial sah tidak boleh tertinggal setengah jadi.
		account.IsActive = false
		account.LastError = "kredensial gagal disimpan"
		_ = s.accounts.Update(ctx, account)
		return nil, err
	}

	s.recordAudit(ctx, userID, account, "account.create", "")

	// Pair yang sudah dipantau sebelum akun ini ada belum punya saklar untuknya.
	// Siapkan sekarang agar metode langsung bisa dipilih di halaman Sinyal.
	s.seedSaklarUntukLangganan(ctx, userID)

	return ptr(s.toResponse(ctx, account, model.BrokerAccountState{})), nil
}

// seedSaklarUntukLangganan menyiapkan saklar bawaan untuk semua pair yang sudah
// dipantau user. Dipanggil setelah akun baru lahir, karena saklar bermakna per
// akun sehingga pair lama belum punya baris untuk akun yang baru ditambahkan.
func (s *accountService) seedSaklarUntukLangganan(ctx context.Context, userID string) {
	if s.seeder == nil {
		return
	}
	subs, err := s.subs.ListActiveByUser(ctx, userID)
	if err != nil {
		return
	}
	seen := make(map[string]bool, len(subs))
	for _, sub := range subs {
		if sub.Symbol == "" || seen[sub.Symbol] {
			continue
		}
		seen[sub.Symbol] = true
		_ = s.seeder.EnsureDefaults(ctx, userID, sub.Symbol)
	}
}

// Update mengubah pengaturan akun; kredensial tidak ikut berubah.
func (s *accountService) Update(ctx context.Context, userID, accountID string, req dto.UpdateAccountRequest) (*dto.AccountResponse, error) {
	account, err := s.accounts.FindByID(ctx, accountID)
	if err != nil {
		return nil, err
	}
	if account.UserID != userID {
		return nil, apperror.ErrNotFound
	}

	user, err := s.users.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	tier := effectiveTier(user, s.clock())

	if req.Mode != nil {
		if *req.Mode == "auto" && !model.TierAllowsAutoExecute(tier) {
			return nil, fmt.Errorf("%w: eksekusi otomatis hanya untuk tier Plus ke atas", apperror.ErrForbidden)
		}
		account.Mode = *req.Mode
	}
	if req.Label != nil {
		account.Label = strings.TrimSpace(*req.Label)
	}
	if req.RiskPercent != nil {
		riskPercent, riskErr := s.validateRiskForTier(ctx, tier, *req.RiskPercent)
		if riskErr != nil {
			return nil, riskErr
		}
		account.RiskPercent = riskPercent
	}
	if req.IsActive != nil {
		account.IsActive = *req.IsActive
	}
	// Opsi dry-run per akun ditiadakan; abaikan permintaan is_dry_run=true dari klien.
	account.IsDryRun = false

	// Mode risiko dan ukuran lot dapat diubah terpisah dari persentase. Bila
	// hanya salah satu dikirim, nilai lama dipakai sebagai pasangan.
	if req.RiskMode != nil || req.LotSize != nil {
		if model.IsCryptoBrokerType(account.BrokerType) && req.RiskMode != nil && strings.EqualFold(strings.TrimSpace(*req.RiskMode), model.RiskModeLot) {
			return nil, fmt.Errorf("%w: akun Crypto Futures hanya mendukung mode risiko persen equity", apperror.ErrBadRequest)
		}
		modeDiminta := account.RiskMode
		if req.RiskMode != nil {
			modeDiminta = *req.RiskMode
		}
		lotDiminta := account.LotSize
		if req.LotSize != nil {
			lotDiminta = *req.LotSize
		}
		riskMode, lotSize, riskErr := s.resolveRiskSettings(modeDiminta, lotDiminta, account.RiskPercent, account.ID)
		if riskErr != nil {
			return nil, riskErr
		}
		account.RiskMode = riskMode
		account.LotSize = lotSize
	}

	if req.RiskBasis != nil || req.RiskBaseEquity != nil {
		basisDiminta := account.EffectiveRiskBasis()
		if req.RiskBasis != nil {
			basisDiminta = *req.RiskBasis
		}
		baseEqDiminta := account.RiskBaseEquity
		if req.RiskBaseEquity != nil {
			baseEqDiminta = *req.RiskBaseEquity
		}
		riskBasis, riskBaseEquity, basisErr := resolveRiskBasis(basisDiminta, baseEqDiminta)
		if basisErr != nil {
			return nil, basisErr
		}
		account.RiskBasis = riskBasis
		account.RiskBaseEquity = riskBaseEquity
	}

	if model.IsCryptoBrokerType(account.BrokerType) {
		if req.DefaultLeverage != nil {
			v := *req.DefaultLeverage
			if v < model.MinCryptoLeverage || v > model.MaxCryptoLeverage {
				return nil, fmt.Errorf("%w: leverage harus antara %dx sampai %dx",
					apperror.ErrBadRequest, model.MinCryptoLeverage, model.MaxCryptoLeverage)
			}
			account.DefaultLeverage = v
		}
		if req.MarginMode != nil {
			mm := strings.ToLower(strings.TrimSpace(*req.MarginMode))
			if mm != model.MarginModeIsolated && mm != model.MarginModeCross {
				return nil, fmt.Errorf("%w: margin mode harus isolated atau cross", apperror.ErrBadRequest)
			}
			account.MarginMode = mm
		}
	}

	tierMaxDaily := s.tierMaxDailyTrades(ctx, tier)
	if req.MaxDailyTrades != nil {
		v := *req.MaxDailyTrades
		if v != model.UnlimitedMaxDailyTrades && (v < model.MinMaxDailyTrades || v > model.MaxMaxDailyTrades) {
			return nil, fmt.Errorf("%w: batas trade per hari harus %d sampai %d atau -1 (tanpa batas)",
				apperror.ErrBadRequest, model.MinMaxDailyTrades, model.MaxMaxDailyTrades)
		}
		if v == model.UnlimitedMaxDailyTrades && tierMaxDaily >= 0 {
			return nil, fmt.Errorf("%w: tier %s maksimal %d trade per hari per akun",
				apperror.ErrForbidden, tier, tierMaxDaily)
		}
		if tierMaxDaily > 0 && v > tierMaxDaily {
			return nil, fmt.Errorf("%w: tier %s maksimal %d trade per hari per akun",
				apperror.ErrForbidden, tier, tierMaxDaily)
		}
		account.MaxDailyTrades = v
	} else if account.MaxDailyTrades == 0 {
		if tierMaxDaily < 0 {
			account.MaxDailyTrades = model.UnlimitedMaxDailyTrades
		} else if tierMaxDaily > 0 {
			account.MaxDailyTrades = min(model.DefaultMaxDailyTrades, tierMaxDaily)
		} else {
			account.MaxDailyTrades = model.DefaultMaxDailyTrades
		}
	}

	effectiveWinCap := account.MaxDailyTrades
	if tierMaxDaily == 0 {
		effectiveWinCap = 0
	} else if account.MaxDailyTrades == model.UnlimitedMaxDailyTrades {
		effectiveWinCap = model.MaxMaxDailyTrades
	} else if tierMaxDaily > 0 && tierMaxDaily < effectiveWinCap {
		effectiveWinCap = tierMaxDaily
	}
	if req.MaxWinStop != nil {
		v, winErr := validateMaxWinStop(*req.MaxWinStop, effectiveWinCap)
		if winErr != nil {
			return nil, winErr
		}
		account.MaxWinStop = &v
	} else if effectiveWinCap > 0 && account.EffectiveMaxWinStop() > effectiveWinCap {
		clamped := effectiveWinCap
		account.MaxWinStop = &clamped
	}

	if req.TargetRR != nil {
		v := *req.TargetRR
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return nil, fmt.Errorf("%w: target reward tidak valid", apperror.ErrBadRequest)
		}
		if v <= 0 {
			account.TargetRR = nil
		} else {
			if v < model.MinTargetRR || v > model.MaxTargetRR {
				return nil, fmt.Errorf("%w: target reward harus antara %.1fR sampai %.1fR",
					apperror.ErrBadRequest, model.MinTargetRR, model.MaxTargetRR)
			}
			rounded := math.Round(v*100) / 100
			account.TargetRR = &rounded
		}
	}

	if req.SLRules != nil {
		normalized, err := validateSLMoveRules(*req.SLRules, account.TargetRR)
		if err != nil {
			return nil, err
		}
		account.SetSLRules(normalized)
	} else {
		legacySLChanged := false
		if req.BreakevenEnabled != nil {
			account.BreakevenEnabled = *req.BreakevenEnabled
			legacySLChanged = true
		}
		if req.BreakevenTriggerR != nil {
			triggerR, triggerErr := normalizeProtectionTriggerR(*req.BreakevenTriggerR, "trigger break even")
			if triggerErr != nil {
				return nil, triggerErr
			}
			account.BreakevenTriggerR = triggerR
			legacySLChanged = true
		} else if account.BreakevenTriggerR <= 0 {
			account.BreakevenTriggerR = model.DefaultBreakevenTriggerR
		}
		if legacySLChanged {
			// Reset JSON agar perubahan lewat field legacy langsung jadi sumber kebenaran.
			if account.BreakevenEnabled {
				account.SetSLRules([]model.SLMoveRule{{TriggerR: account.BreakevenTriggerR, MoveSLToR: 0}})
			} else {
				account.SetSLRules(nil)
			}
		}
		// Bila TargetRR diubah tanpa mengirim ulang SLRules, pastikan aturan SL lama
		// tetap berada di bawah target TP yang baru.
		if req.TargetRR != nil {
			maxTrigger := maxAllowedTriggerR(account.TargetRR)
			for _, r := range account.EffectiveSLRules() {
				if r.TriggerR > maxTrigger+1e-9 {
					return nil, fmt.Errorf("%w: trigger SL (%.2fR) harus minimal %.2fR di bawah target TP", apperror.ErrBadRequest, r.TriggerR, model.MinSLMoveGapR)
				}
			}
		}
	}

	if req.PartialRules != nil {
		normalized, err := validatePartialCloseRules(*req.PartialRules, account.TargetRR)
		if err != nil {
			return nil, err
		}
		account.SetPartialRules(normalized)
	} else {
		legacyPartialChanged := false
		if req.PartialCloseEnabled != nil {
			account.PartialCloseEnabled = *req.PartialCloseEnabled
			legacyPartialChanged = true
		}
		if req.PartialClosePercent != nil {
			pct := *req.PartialClosePercent
			if pct < model.MinPartialClosePercent || pct > model.MaxPartialClosePercent {
				return nil, fmt.Errorf("%w: persentase partial close harus %d%% sampai %d%%",
					apperror.ErrBadRequest, model.MinPartialClosePercent, model.MaxPartialClosePercent)
			}
			account.PartialClosePercent = pct
			legacyPartialChanged = true
		} else if account.PartialClosePercent <= 0 {
			account.PartialClosePercent = model.DefaultPartialClosePercent
		}
		if req.PartialCloseTriggerR != nil {
			triggerR, triggerErr := normalizeProtectionTriggerR(*req.PartialCloseTriggerR, "trigger partial close")
			if triggerErr != nil {
				return nil, triggerErr
			}
			account.PartialCloseTriggerR = triggerR
			legacyPartialChanged = true
		} else if account.PartialCloseTriggerR <= 0 {
			account.PartialCloseTriggerR = model.DefaultPartialCloseTriggerR
		}
		if legacyPartialChanged {
			if account.PartialCloseEnabled {
				account.SetPartialRules([]model.PartialCloseRule{{
					TriggerR: account.PartialCloseTriggerR,
					Percent:  account.PartialClosePercent,
				}})
			} else {
				account.SetPartialRules(nil)
			}
		}
		// Bila TargetRR diubah tanpa mengirim ulang PartialRules, pastikan aturan
		// partial lama tetap berada di bawah target TP yang baru.
		if req.TargetRR != nil {
			maxTrigger := maxAllowedTriggerR(account.TargetRR)
			for _, r := range account.EffectivePartialRules() {
				if r.TriggerR > maxTrigger+1e-9 {
					return nil, fmt.Errorf("%w: trigger partial close (%.2fR) harus minimal %.2fR di bawah target TP", apperror.ErrBadRequest, r.TriggerR, model.MinSLMoveGapR)
				}
			}
		}
	}

	// Pastikan perubahan TargetRR tidak meninggalkan rule yang trigger-nya melewati TP baru.
	if req.TargetRR != nil && account.TargetRR != nil {
		if existingSL := account.EffectiveSLRules(); len(existingSL) > 0 {
			if _, err := validateSLMoveRules(existingSL, account.TargetRR); err != nil {
				return nil, err
			}
		}
		if existingPartial := account.EffectivePartialRules(); len(existingPartial) > 0 {
			if _, err := validatePartialCloseRules(existingPartial, account.TargetRR); err != nil {
				return nil, err
			}
		}
	}

	// Rotasi kredensial: token / API Key baru ditulis lalu sesi lama di Runner diputus,
	// sehingga login berikutnya memakai kredensial terbaru (plans/12 §3.4).
	credentialRotated := false
	if model.IsCryptoBrokerType(account.BrokerType) && req.APIKey != nil && strings.TrimSpace(*req.APIKey) != "" {
		rotate := dto.CreateAccountRequest{
			BrokerType: account.BrokerType,
			APIKey:     *req.APIKey,
		}
		if req.APISecret != nil {
			rotate.APISecret = *req.APISecret
		}
		if req.Passphrase != nil {
			rotate.Passphrase = *req.Passphrase
		}
		if err := validateCredential(account.BrokerType, rotate); err != nil {
			return nil, err
		}
		taken, err := s.tokenTaken(ctx, userID, rotate.APIKey, account.ID)
		if err != nil {
			return nil, err
		}
		if taken {
			return nil, ErrDuplicateCredential
		}
		if err := s.auditCryptoKey(ctx, account.BrokerType, rotate.APIKey, rotate.APISecret, rotate.Passphrase); err != nil {
			return nil, err
		}
		if err := s.storeCredential(ctx, userID, account.ID, account.BrokerType, rotate); err != nil {
			return nil, err
		}
		credentialRotated = true
	} else if req.Token != nil && strings.TrimSpace(*req.Token) != "" {
		rotate := dto.CreateAccountRequest{
			BrokerType: account.BrokerType,
			Token:      *req.Token,
		}
		if req.BaseURL != nil {
			rotate.BaseURL = *req.BaseURL
		}
		if err := validateCredential(account.BrokerType, rotate); err != nil {
			return nil, err
		}
		taken, err := s.tokenTaken(ctx, userID, rotate.Token, account.ID)
		if err != nil {
			return nil, err
		}
		if taken {
			return nil, ErrDuplicateCredential
		}
		if err := s.storeCredential(ctx, userID, account.ID, account.BrokerType, rotate); err != nil {
			return nil, err
		}
		credentialRotated = true
	}

	if req.IsPropFirm != nil && !model.IsCryptoBrokerType(account.BrokerType) {
		account.IsPropFirm = *req.IsPropFirm
	}
	if req.ExecutionVia != nil {
		via := strings.TrimSpace(*req.ExecutionVia)
		if model.IsMetaTraderBrokerType(account.BrokerType) && via != model.ExecutionViaConnector {
			return nil, fmt.Errorf("%w: akun MetaTrader wajib menggunakan jalur konektor EA", apperror.ErrBadRequest)
		}
		if model.IsCryptoBrokerType(account.BrokerType) && via != model.ExecutionViaCloud {
			return nil, fmt.Errorf("%w: akun Crypto Futures hanya menggunakan jalur eksekusi cloud", apperror.ErrBadRequest)
		}
		account.ExecutionVia = via
	}

	if err := s.accounts.Update(ctx, account); err != nil {
		return nil, err
	}

	// Opsi global: simpan preferensi bawaan di profil user dan sinkronkan
	// max_win_stop ke seluruh akun broker milik user agar runner tetap membaca
	// satu sumber kebenaran per akun.
	if req.ApplyMaxWinStopGlobal && req.MaxWinStop != nil {
		val := account.EffectiveMaxWinStop()
		if updater, ok := s.users.(interface {
			Update(context.Context, *model.User) error
		}); ok {
			user.DefaultMaxWinStop = &val
			if err := updater.Update(ctx, user); err != nil {
				return nil, err
			}
		}
		allAccounts, listErr := s.accounts.ListByUser(ctx, userID)
		if listErr != nil {
			return nil, listErr
		}
		for i := range allAccounts {
			if allAccounts[i].ID == account.ID {
				continue
			}
			copied := val
			if allAccounts[i].MaxDailyTrades > 0 && copied > allAccounts[i].MaxDailyTrades {
				copied = allAccounts[i].MaxDailyTrades
			}
			allAccounts[i].MaxWinStop = &copied
			if err := s.accounts.Update(ctx, &allAccounts[i]); err != nil {
				return nil, err
			}
		}
	}

	if credentialRotated && s.revoker != nil {
		// Kegagalan tidak membatalkan penyimpanan: Runner akan gagal login
		// dan mencoba ulang, bukan memakai sesi mati selamanya.
		revokeCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		_ = s.revoker.RevokeAccount(revokeCtx, account.ID)
	}

	s.recordAudit(ctx, userID, account, "account.update", "")

	return ptr(s.toResponse(ctx, account, model.BrokerAccountState{})), nil
}

// Delete menghapus akun beserta kredensialnya secara permanen.
// Posisi yang masih hidup di broker tidak disentuh (plans/14 §5.3).
func (s *accountService) Delete(ctx context.Context, userID, accountID string) error {
	account, err := s.accounts.FindByID(ctx, accountID)
	if err != nil {
		return err
	}
	if account.UserID != userID {
		return apperror.ErrNotFound
	}

	if err := s.creds.DeleteByAccount(ctx, accountID); err != nil {
		return err
	}

	// Kredensial sudah hilang dari database; sesi di memori Runner juga harus
	// berakhir. Kegagalan di sini tidak membatalkan pencabutan.
	if s.revoker != nil {
		revokeCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		_ = s.revoker.RevokeAccount(revokeCtx, accountID)
	}
	if s.vpsCleaner != nil {
		cleanCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		_ = s.vpsCleaner.DestroySlotIfExists(cleanCtx, accountID)
	}

	if err := s.accounts.Delete(ctx, accountID); err != nil {
		return err
	}

	s.recordAudit(ctx, userID, account, "account.disconnect", "")
	return nil
}

// DefaultWatchlistSymbols adalah daftar simbol bawaan yang dipantau saat akun baru dibuat.
var DefaultWatchlistSymbols = []string{"XAUUSD", "EURUSD", "USTEC"}

// SubscribeDefaults mengaktifkan pair bawaan untuk pengguna baru.
func (s *accountService) SubscribeDefaults(ctx context.Context, userID string) error {
	for _, sym := range DefaultWatchlistSymbols {
		feed := defaultFeedForSymbol(sym)
		if s.catalog != nil {
			if _, resolvedFeed, err := s.catalog.ResolvePair(ctx, sym, ""); err == nil && resolvedFeed != "" {
				feed = resolvedFeed
			}
		}
		sub := &model.Subscription{
			UserID:     userID,
			Symbol:     sym,
			FeedSource: feed,
			IsActive:   true,
		}
		if err := s.subs.Create(ctx, sub); err != nil {
			continue
		}
		s.recordStrategyAudit(ctx, userID, "ila-2.0", "subscription.enable", sym)
		if s.seeder != nil {
			_ = s.seeder.EnsureDefaults(ctx, userID, sym)
		}
	}
	return nil
}

// ListSubscriptions mengembalikan seluruh langganan simbol aktif user, dideduplikasi per (symbol, feed_source).
func (s *accountService) ListSubscriptions(ctx context.Context, userID string) ([]dto.SubscriptionResponse, error) {
	rows, err := s.subs.ListActiveByUser(ctx, userID)
	if err != nil {
		return nil, err
	}

	var restriction *model.PromoPairRestriction
	if s.promoPairs != nil && s.users != nil {
		if user, uErr := s.users.FindByID(ctx, userID); uErr == nil && user != nil {
			restriction = s.activePromoRestriction(ctx, user)
		}
	}

	// Saat user sedang dalam pembatasan kupon promo, pastikan pair promo sudah
	// terpasang di watchlist agar langsung tampil tanpa perlu buka Kelola Watchlist.
	if restriction != nil {
		changed := false
		for _, rule := range restriction.Rules {
			hasRule := false
			for _, row := range rows {
				if !strings.EqualFold(strings.TrimSpace(row.Symbol), rule.Symbol) {
					continue
				}
				rowFeed := strings.ToUpper(strings.TrimSpace(row.FeedSource))
				if rule.FeedSource == "" || rowFeed == "" || strings.EqualFold(rowFeed, rule.FeedSource) {
					hasRule = true
					break
				}
			}
			if hasRule {
				continue
			}
			feed := rule.FeedSource
			if feed == "" {
				feed = defaultFeedForSymbol(rule.Symbol)
				if s.catalog != nil {
					if _, resolvedFeed, cErr := s.catalog.ResolvePair(ctx, rule.Symbol, ""); cErr == nil && resolvedFeed != "" {
						feed = resolvedFeed
					}
				}
			}
			sub := &model.Subscription{
				UserID:     userID,
				Symbol:     rule.Symbol,
				FeedSource: feed,
				IsActive:   true,
			}
			if cErr := s.subs.Create(ctx, sub); cErr == nil {
				changed = true
				if s.seeder != nil {
					_ = s.seeder.EnsureDefaults(ctx, userID, rule.Symbol)
				}
			}
		}
		if changed {
			if reloaded, rErr := s.subs.ListActiveByUser(ctx, userID); rErr == nil {
				rows = reloaded
			}
		}
	}

	seen := make(map[string]bool, len(rows))
	out := make([]dto.SubscriptionResponse, 0, len(rows))
	for _, row := range rows {
		sym := strings.ToUpper(strings.TrimSpace(row.Symbol))
		feed := strings.ToUpper(strings.TrimSpace(row.FeedSource))
		if restriction != nil && !restriction.Matches(sym, feed) {
			continue
		}
		key := sym + "|" + feed
		if !seen[key] {
			seen[key] = true
			out = append(out, toSubscriptionResponse(row))
		}
	}
	return out, nil
}

// Subscribe mengaktifkan simbol (dan server candle opsional) pada watchlist user.
func (s *accountService) Subscribe(ctx context.Context, userID string, req dto.CreateSubscriptionRequest) (*dto.SubscriptionResponse, error) {
	user, err := s.users.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	tier := effectiveTier(user, s.clock())

	symbol := normalizeSymbol(req.Symbol)
	if symbol == "" {
		return nil, fmt.Errorf("%w: simbol tidak sah", apperror.ErrBadRequest)
	}
	feedSource := strings.ToUpper(strings.TrimSpace(req.FeedSource))
	// Bila katalog terpasang, simbol (+ feed bila dikirim) wajib terdaftar dan aktif.
	resolved, resolvedFeed, resolveErr := s.validatePairAgainstCatalog(ctx, symbol, feedSource)
	if resolveErr != nil {
		return nil, resolveErr
	}
	symbol = resolved
	if resolvedFeed != "" {
		feedSource = resolvedFeed
	}

	if restriction := s.activePromoRestriction(ctx, user); restriction != nil && !restriction.Matches(symbol, feedSource) {
		return nil, fmt.Errorf("%w: %s", apperror.ErrForbidden, promoPairDeniedMessage(restriction))
	}

	// Metode tidak lagi ditentukan saat memantau pair. Satu pair dipantau
	// seluruh metode; yang memilih metode adalah saklar per akun. Field
	// req.Strategy tetap diterima (klien lama) tetapi hanya dipakai untuk
	// memvalidasi hak, tidak disimpan.
	if req.Strategy != "" && !knownStrategy(req.Strategy) {
		return nil, fmt.Errorf("%w: strategi tidak dikenal", apperror.ErrBadRequest)
	}
	if req.Strategy == "ila-3.0" {
		isAdmin := user.Role == "admin" || user.Role == "superadmin"
		if !isAdmin && !model.TierAllowsILA3(tier) {
			return nil, fmt.Errorf("%w: ILA 3.0 tersedia mulai paket Plus", apperror.ErrForbidden)
		}
		if s.ila3UnderDev != nil && s.ila3UnderDev(ctx) && !model.UserCanBypassILA3UnderDev(user.Role, user.ILA3BetaAllowed) {
			return nil, fmt.Errorf("%w: ILA 3.0 sedang dalam tahap pengembangan", apperror.ErrForbidden)
		}
		if !isAdmin && !s.strategies.StrategySelectable("ila-3.0") {
			return nil, fmt.Errorf("%w: ILA 3.0 belum tersedia", apperror.ErrForbidden)
		}
	}

	existing, findErr := s.subs.ListByUser(ctx, userID)
	if findErr != nil {
		return nil, findErr
	}
	activeCount := 0
	seenKey := make(map[string]bool)
	var foundSame *model.Subscription
	for i := range existing {
		row := &existing[i]
		sameScope := (req.BrokerAccountID == "" && row.BrokerAccountID == nil) ||
			(req.BrokerAccountID != "" && row.BrokerAccountID != nil && *row.BrokerAccountID == req.BrokerAccountID)
		rowFeed := strings.ToUpper(strings.TrimSpace(row.FeedSource))
		sameFeed := strings.EqualFold(rowFeed, feedSource)
		if sameScope && strings.EqualFold(row.Symbol, symbol) && sameFeed {
			foundSame = row
		}
		key := strings.ToUpper(strings.TrimSpace(row.Symbol)) + "|" + rowFeed
		if row.IsActive && !seenKey[key] {
			seenKey[key] = true
			activeCount++
		}
	}

	// Jika pasangan (simbol, server) ini sudah aktif, kembalikan barisnya langsung agar tidak pernah double
	if foundSame != nil && foundSame.IsActive {
		return ptr(toSubscriptionResponse(*foundSame)), nil
	}

	// Batas simbol mengikuti tier dan bisa diubah admin tanpa deploy (-1 = unlimited).
	limit := s.tierSymbolLimit(ctx, tier)
	if limit >= 0 && activeCount >= limit {
		return nil, fmt.Errorf("%w: tier %s maksimal %d simbol dipantau", apperror.ErrForbidden, tier, limit)
	}

	if foundSame != nil {
		// Reaktivasi baris lama yang pernah dinonaktifkan alih-alih membuat baris baru
		foundSame.IsActive = true
		if req.BrokerAccountID != "" {
			foundSame.BrokerAccountID = &req.BrokerAccountID
		}
		_ = s.subs.Reactivate(ctx, foundSame.ID, userID)
		s.recordStrategyAudit(ctx, userID, "ila-2.0", "subscription.enable", symbol)
		if s.seeder != nil {
			_ = s.seeder.EnsureDefaults(ctx, userID, symbol)
		}
		return ptr(toSubscriptionResponse(*foundSame)), nil
	}

	sub := &model.Subscription{
		UserID:     userID,
		Symbol:     symbol,
		FeedSource: feedSource,
		IsActive:   true,
	}
	if req.BrokerAccountID != "" {
		account, accErr := s.accounts.FindByID(ctx, req.BrokerAccountID)
		if accErr != nil || account.UserID != userID {
			return nil, apperror.ErrNotFound
		}
		sub.BrokerAccountID = &req.BrokerAccountID
	}

	if err := s.subs.Create(ctx, sub); err != nil {
		return nil, err
	}

	// Audit mencatat bahwa pair mulai dipantau. Metodenya tidak lagi dipilih di
	// sini, jadi dicatat sebagai ILA 2.0 (metode dasar) agar riwayat tetap terbaca.
	s.recordStrategyAudit(ctx, userID, "ila-2.0", "subscription.enable", symbol)

	// Siapkan saklar metode bawaan: ILA 2.0 menyala, ILA 3.0 hanya bila
	// pengguna berhak. Kegagalan di sini tidak membatalkan langganan karena
	// saklar bisa disusun belakangan saat dibuka di halaman Sinyal.
	if s.seeder != nil {
		_ = s.seeder.EnsureDefaults(ctx, userID, symbol)
	}

	return ptr(toSubscriptionResponse(*sub)), nil
}

// Unsubscribe menghapus langganan (simbol + server) dari watchlist.
func (s *accountService) Unsubscribe(ctx context.Context, userID, subscriptionID string) error {
	sub, err := s.subs.FindByID(ctx, subscriptionID, userID)
	if err == nil && sub != nil {
		if delErr := s.subs.DeleteBySymbolAndFeed(ctx, userID, sub.Symbol, sub.FeedSource); delErr != nil {
			return delErr
		}
		s.recordStrategyAudit(ctx, userID, "", "subscription.delete", subscriptionID)
		return nil
	}
	if err := s.subs.Delete(ctx, subscriptionID, userID); err != nil {
		return err
	}
	s.recordStrategyAudit(ctx, userID, "", "subscription.delete", subscriptionID)
	return nil
}

// Strategies melaporkan status setiap strategi bagi user.
func (s *accountService) Strategies(ctx context.Context, userID string) ([]dto.StrategyResponse, error) {
	user, err := s.users.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	tier := effectiveTier(user, s.clock())

	// `selected` kini berarti: ada minimal satu akun yang menyalakan metode ini.
	// Sebelumnya diturunkan dari kolom langganan, yang sudah dihapus.
	selected := make(map[string]bool, 2)
	if s.switches != nil {
		if rows, listErr := s.switches.ListByUser(ctx, userID); listErr == nil {
			for _, row := range rows {
				if row.IsEnabled {
					selected[row.Strategy] = true
				}
			}
		}
	}

	definitions := []struct {
		version string
		name    string
		desc    string
	}{
		{"ila-2.0", "ILA 2.0", "Strategi stabil untuk semua tier."},
		{"ila-3.0", "ILA 3.0", "Strategi lanjutan (1 pair di Basic, penuh mulai Plus)."},
	}

	isAdmin := strings.EqualFold(user.Role, "admin") || strings.EqualFold(user.Role, "superadmin")
	out := make([]dto.StrategyResponse, 0, len(definitions))
	for _, def := range definitions {
		allowed := isAdmin || strategyAllowedForTier(tier, def.version)
		available := s.strategies.StrategySelectable(def.version)
		status := s.strategies.StrategyStatus(def.version)
		if def.version == "ila-3.0" && s.ila3UnderDev != nil && s.ila3UnderDev(ctx) && !model.UserCanBypassILA3UnderDev(user.Role, user.ILA3BetaAllowed) {
			status = "under_development"
			available = false
		}

		out = append(out, dto.StrategyResponse{
			Version:     def.version,
			Name:        def.name,
			Description: def.desc,
			Status:      status,
			Available:   available,
			Allowed:     allowed,
			Selected:    selected[def.version],
		})
	}
	return out, nil
}

// ---------------------------------------------------------------------------
// Bantuan internal
// ---------------------------------------------------------------------------

func (s *accountService) tokenTaken(ctx context.Context, userID, token, exceptAccountID string) (bool, error) {
	if s.secret == "" {
		// Tanpa kunci sidik jari, duplikat tidak bisa dibuktikan. Menolak lebih
		// aman daripada membiarkan dua akun mengeksekusi sinyal yang sama.
		return false, fmt.Errorf("%w: pemeriksaan token belum dikonfigurasi", apperror.ErrForbidden)
	}

	wanted := tokenFingerprint(s.secret, token)
	accounts, err := s.accounts.ListByUser(ctx, userID)
	if err != nil {
		return false, err
	}

	for _, account := range accounts {
		if account.ID == exceptAccountID {
			continue
		}
		blob, findErr := s.creds.FindByAccount(ctx, account.ID)
		if findErr != nil {
			if errors.Is(findErr, apperror.ErrNotFound) {
				continue
			}
			return false, findErr
		}
		if blob.TokenFingerprint == wanted && wanted != "" {
			return true, nil
		}
	}
	return false, nil
}

func (s *accountService) storeCredential(ctx context.Context, userID, accountID, brokerType string, req dto.CreateAccountRequest) error {
	if s.sealer == nil {
		return errors.New("enkripsi kredensial belum disiapkan")
	}

	creds := broker.Credentials{
		Platform:  brokerType,
		AccountID: accountID,
		Token:     strings.TrimSpace(req.Token),
	}
	if model.IsCryptoBrokerType(brokerType) {
		creds.Token = strings.TrimSpace(req.APIKey)
		creds.Password = strings.TrimSpace(req.APISecret)
		if pass := strings.TrimSpace(req.Passphrase); pass != "" {
			creds.Extra = map[string]string{"passphrase": pass}
		}
	} else if req.BaseURL != "" {
		creds.Extra = map[string]string{"base_url": strings.TrimSpace(req.BaseURL)}
	}

	plaintext, err := encodeCredentials(creds)
	if err != nil {
		return err
	}

	envelope, err := s.sealer.Seal(plaintext, []byte(accountID))
	if err != nil {
		return fmt.Errorf("mengenkripsi kredensial: %w", err)
	}

	// Sidik jari disimpan terpisah dari ciphertext agar duplikat bisa dikenali
	// tanpa membuka enkripsi setiap akun.
	fingerprint := ""
	if s.secret != "" && creds.Token != "" {
		fingerprint = tokenFingerprint(s.secret, creds.Token)
	}

	return s.creds.Upsert(ctx, &model.Credential{
		BrokerAccountID:  accountID,
		UserID:           userID,
		UserKeyWrapped:   envelope.UserKeyWrapped,
		UserKeyNonce:     envelope.UserKeyNonce,
		Ciphertext:       envelope.Ciphertext,
		Nonce:            envelope.Nonce,
		KeyVersion:       envelope.KeyVersion,
		TokenFingerprint: fingerprint,
		RotatedAt:        s.clock(),
	})
}

func (s *accountService) toResponse(ctx context.Context, account *model.BrokerAccount, state model.BrokerAccountState) dto.AccountResponse {
	hasCredential := false
	if _, err := s.creds.FindByAccount(ctx, account.ID); err == nil {
		hasCredential = true
	}

	breakevenTriggerR := account.BreakevenTriggerR
	if breakevenTriggerR <= 0 {
		breakevenTriggerR = model.DefaultBreakevenTriggerR
	}
	partialClosePercent := account.PartialClosePercent
	if partialClosePercent <= 0 {
		partialClosePercent = model.DefaultPartialClosePercent
	}
	partialCloseTriggerR := account.PartialCloseTriggerR
	if partialCloseTriggerR <= 0 {
		partialCloseTriggerR = model.DefaultPartialCloseTriggerR
	}

	maxDailyTrades := account.MaxDailyTrades
	if maxDailyTrades == 0 {
		maxDailyTrades = model.DefaultMaxDailyTrades
	}

	slRules := account.EffectiveSLRules()
	if slRules == nil {
		slRules = []model.SLMoveRule{}
	}
	partialRules := account.EffectivePartialRules()
	if partialRules == nil {
		partialRules = []model.PartialCloseRule{}
	}
	var targetRRPtr *float64
	if rr := account.EffectiveTargetRR(); rr > 0 {
		v := rr
		targetRRPtr = &v
	}

	currency := symmatch.NormalizeCurrency(state.Currency)
	if currency == "" {
		if model.IsCryptoBrokerType(account.BrokerType) {
			currency = "USDT"
		} else {
			currency = "USD"
		}
	}
	resp := dto.AccountResponse{
		ID:                   account.ID,
		BrokerType:           account.BrokerType,
		Label:                account.Label,
		ExternalAccountID:    account.ExternalAccountID,
		Mode:                 account.Mode,
		RiskMode:             account.RiskMode,
		RiskPercent:          account.RiskPercent,
		RiskBasis:            account.EffectiveRiskBasis(),
		RiskBaseEquity:       account.RiskBaseEquity,
		LotSize:              account.LotSize,
		MaxDailyTrades:       maxDailyTrades,
		MaxWinStop:           account.EffectiveMaxWinStop(),
		BreakevenEnabled:     account.BreakevenEnabled,
		BreakevenTriggerR:    breakevenTriggerR,
		PartialCloseEnabled:  account.PartialCloseEnabled,
		PartialClosePercent:  partialClosePercent,
		PartialCloseTriggerR: partialCloseTriggerR,
		TargetRR:             targetRRPtr,
		SLRules:              slRules,
		PartialRules:         partialRules,
		IsActive:             account.IsActive,
		IsFrozen:             account.IsFrozen,
		IsDryRun:             account.IsDryRun,
		HasCredential:        hasCredential,
		LastVerifiedAt:       account.LastVerifiedAt,
		LastError:            account.LastError,
		Connected:            state.Connected,
		Balance:              state.Balance,
		Equity:               state.Equity,
		FreeMargin:           state.FreeMargin,
		Currency:             currency,
		LastSyncedAt:         state.LastSyncedAt,
		ExecutionVia:         account.ExecutionVia,
		IsPropFirm:           account.IsPropFirm,
		ConnectorType:        account.ConnectorType,
		ConnectorMagic:       account.ConnectorMagic,
		ConnectorHealth:      ptr(BuildConnectorHealth(account, nil, s.clock())),
	}
	if model.IsCryptoBrokerType(account.BrokerType) {
		lev := account.DefaultLeverage
		if lev <= 0 {
			lev = model.DefaultCryptoLeverage
		}
		mm := strings.TrimSpace(account.MarginMode)
		if mm == "" {
			mm = model.MarginModeIsolated
		}
		resp.DefaultLeverage = lev
		resp.MarginMode = mm
	}
	return resp
}

func (s *accountService) recordAudit(ctx context.Context, userID string, account *model.BrokerAccount, event, note string) {
	entry := &model.AuditLog{
		UserID:   userID,
		Event:    event,
		Entity:   "broker_account",
		EntityID: account.ID,
		Metadata: fmt.Sprintf(`{"broker_type":%q,"dry_run":%t,"note":%q}`, account.BrokerType, account.IsDryRun, note),
	}
	_ = s.audit.Record(ctx, entry)
}

func (s *accountService) recordStrategyAudit(ctx context.Context, userID, strategy, event, target string) {
	entry := &model.AuditLog{
		UserID:   userID,
		Event:    event,
		Entity:   "subscription",
		EntityID: target,
		Metadata: fmt.Sprintf(`{"strategy":%q}`, strategy),
	}
	_ = s.audit.Record(ctx, entry)
}

// resolveRiskBasis menormalkan dan memvalidasi acuan risiko persen ("dynamic" / "initial_equity").
func resolveRiskBasis(basis string, baseEquity float64) (string, float64, error) {
	b := strings.ToLower(strings.TrimSpace(basis))
	if b == "" {
		b = model.RiskBasisDynamic
	}
	if b != model.RiskBasisDynamic && b != model.RiskBasisInitialEquity {
		return "", 0, fmt.Errorf("%w: acuan risiko harus dynamic atau initial_equity", apperror.ErrBadRequest)
	}
	if math.IsNaN(baseEquity) || math.IsInf(baseEquity, 0) || baseEquity < 0 {
		return "", 0, fmt.Errorf("%w: angka equity awal tidak valid", apperror.ErrBadRequest)
	}
	if b == model.RiskBasisInitialEquity && baseEquity <= 0 {
		return "", 0, fmt.Errorf("%w: equity awal wajib lebih besar dari 0 saat acuan Equity Awal dipilih", apperror.ErrBadRequest)
	}
	return b, math.Round(baseEquity*100) / 100, nil
}

// validateCredential memastikan bentuk kredensial sesuai platform.
func validateCredential(brokerType string, req dto.CreateAccountRequest) error {
	switch brokerType {
	case "matchtrader":
		token := strings.TrimSpace(req.Token)
		if token == "" {
			return fmt.Errorf("%w: token Match-Trader wajib diisi", apperror.ErrBadRequest)
		}
		// Token disimpan apa adanya, tetapi bentuknya diperiksa agar salah tempel
		// langsung ketahuan sebelum sampai Runner.
		if len(token) < 20 {
			return fmt.Errorf("%w: token Match-Trader tampak tidak lengkap", apperror.ErrBadRequest)
		}
		if err := validateExternalBrokerURL(req.BaseURL); err != nil {
			return err
		}
	case "ctrader":
		token := strings.TrimSpace(req.Token)
		if token == "" {
			return fmt.Errorf("%w: token cTrader wajib diisi", apperror.ErrBadRequest)
		}
		if len(token) < 10 {
			return fmt.Errorf("%w: token cTrader tampak tidak lengkap", apperror.ErrBadRequest)
		}
	case model.BrokerTypeBinanceFutures, model.BrokerTypeBybitFutures:
		apiKey := strings.TrimSpace(req.APIKey)
		apiSecret := strings.TrimSpace(req.APISecret)
		if apiKey == "" || apiSecret == "" {
			return fmt.Errorf("%w: API Key dan API Secret wajib diisi", apperror.ErrBadRequest)
		}
		if len(apiKey) < 16 || len(apiSecret) < 16 {
			return fmt.Errorf("%w: API Key atau API Secret tampak tidak lengkap", apperror.ErrBadRequest)
		}
	case model.BrokerTypeOKXFutures:
		apiKey := strings.TrimSpace(req.APIKey)
		apiSecret := strings.TrimSpace(req.APISecret)
		passphrase := strings.TrimSpace(req.Passphrase)
		if apiKey == "" || apiSecret == "" || passphrase == "" {
			return fmt.Errorf("%w: API Key, API Secret, dan Passphrase OKX wajib diisi", apperror.ErrBadRequest)
		}
		if len(apiKey) < 16 || len(apiSecret) < 16 {
			return fmt.Errorf("%w: API Key atau API Secret OKX tampak tidak lengkap", apperror.ErrBadRequest)
		}
	default:
		return fmt.Errorf("%w: platform tidak dikenal", apperror.ErrBadRequest)
	}
	return nil
}

// lookupBrokerIPs dipisahkan agar pengujian SSRF tidak bergantung pada DNS publik.
var lookupBrokerIPs = func(ctx context.Context, host string) ([]net.IP, error) {
	return net.DefaultResolver.LookupIP(ctx, "ip", host)
}

func isDisallowedBrokerIP(ip net.IP) bool {
	return ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() ||
		ip.IsLinkLocalMulticast() || ip.IsUnspecified() || ip.IsMulticast()
}

// validateExternalBrokerURL menolak skema non-HTTPS dan alamat jaringan
// internal/loopback (termasuk hasil resolusi DNS) agar BaseURL kiriman user
// tidak dapat dipakai untuk SSRF.
func validateExternalBrokerURL(raw string) error {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed.Host == "" {
		return fmt.Errorf("%w: alamat server broker tidak sah", apperror.ErrBadRequest)
	}
	if !strings.EqualFold(parsed.Scheme, "https") {
		return fmt.Errorf("%w: alamat server broker wajib memakai https://", apperror.ErrBadRequest)
	}
	if parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
		return fmt.Errorf("%w: alamat server broker tidak boleh memuat kredensial atau query", apperror.ErrBadRequest)
	}
	host := strings.ToLower(parsed.Hostname())
	if host == "" || host == "localhost" || strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".internal") || !strings.Contains(host, ".") {
		return fmt.Errorf("%w: host server broker tidak diizinkan", apperror.ErrBadRequest)
	}
	if ip := net.ParseIP(host); ip != nil {
		if isDisallowedBrokerIP(ip) {
			return fmt.Errorf("%w: alamat IP privat atau lokal tidak diizinkan", apperror.ErrBadRequest)
		}
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	ips, err := lookupBrokerIPs(ctx, host)
	if err != nil || len(ips) == 0 {
		return fmt.Errorf("%w: host server broker tidak dapat dijangkau", apperror.ErrBadRequest)
	}
	for _, ip := range ips {
		if isDisallowedBrokerIP(ip) {
			return fmt.Errorf("%w: host server broker mengarah ke alamat internal", apperror.ErrBadRequest)
		}
	}
	return nil
}

// clampRisk menerapkan pagar risiko global (plans/14 §6).
func clampRisk(value float64) (float64, error) {
	if value == 0 {
		return 0.5, nil
	}
	if value < MinRiskPercent || value > MaxRiskPercent {
		return 0, fmt.Errorf("%w: risiko per trade harus %.2f%% sampai %.2f%%",
			apperror.ErrBadRequest, MinRiskPercent, MaxRiskPercent)
	}
	return value, nil
}

// allowedProtectionTriggerR adalah pilihan R yang didukung untuk Break Even dan Partial Close.
var allowedProtectionTriggerR = []float64{0.25, 0.5, 1.0, 1.5}

func normalizeProtectionTriggerR(value float64, label string) (float64, error) {
	for _, allowed := range allowedProtectionTriggerR {
		diff := value - allowed
		if diff < 0 {
			diff = -diff
		}
		if diff < 1e-9 {
			return allowed, nil
		}
	}
	return 0, fmt.Errorf("%w: %s hanya mendukung 0.25R, 0.5R, 1R, atau 1.5R", apperror.ErrBadRequest, label)
}

func maxAllowedTriggerR(targetRR *float64) float64 {
	if targetRR != nil && *targetRR > 0 {
		return *targetRR - model.MinSLMoveGapR
	}
	return model.MaxTargetRR - model.MinSLMoveGapR
}

func validateSLMoveRules(rules []model.SLMoveRule, targetRR *float64) ([]model.SLMoveRule, error) {
	if len(rules) == 0 {
		return nil, nil
	}
	if len(rules) > model.MaxProtectionSteps {
		return nil, fmt.Errorf("%w: aturan Auto Move SL maksimal %d tahap", apperror.ErrBadRequest, model.MaxProtectionSteps)
	}
	maxTrigger := maxAllowedTriggerR(targetRR)
	out := make([]model.SLMoveRule, 0, len(rules))
	for _, r := range rules {
		if math.IsNaN(r.TriggerR) || math.IsInf(r.TriggerR, 0) || math.IsNaN(r.MoveSLToR) || math.IsInf(r.MoveSLToR, 0) {
			return nil, fmt.Errorf("%w: nilai R pada aturan SL tidak valid", apperror.ErrBadRequest)
		}
		tr := math.Round(r.TriggerR*100) / 100
		to := math.Round(r.MoveSLToR*100) / 100
		if tr < model.MinProtectionTriggerR {
			return nil, fmt.Errorf("%w: trigger SL minimal %.2fR", apperror.ErrBadRequest, model.MinProtectionTriggerR)
		}
		if tr > maxTrigger+1e-9 {
			return nil, fmt.Errorf("%w: trigger SL (%.2fR) harus minimal %.2fR di bawah target TP", apperror.ErrBadRequest, tr, model.MinSLMoveGapR)
		}
		if to < 0 {
			return nil, fmt.Errorf("%w: target geser SL minimal 0R (Break Even)", apperror.ErrBadRequest)
		}
		if to > tr-model.MinSLMoveGapR+1e-9 {
			return nil, fmt.Errorf("%w: target geser SL (%.2fR) harus minimal %.2fR di bawah trigger (%.2fR)", apperror.ErrBadRequest, to, model.MinSLMoveGapR, tr)
		}
		out = append(out, model.SLMoveRule{TriggerR: tr, MoveSLToR: to})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].TriggerR < out[j].TriggerR })
	for i := 1; i < len(out); i++ {
		if math.Abs(out[i].TriggerR-out[i-1].TriggerR) < 1e-6 {
			return nil, fmt.Errorf("%w: trigger SL %.2fR tidak boleh duplikat", apperror.ErrBadRequest, out[i].TriggerR)
		}
		if out[i].MoveSLToR <= out[i-1].MoveSLToR+1e-6 {
			return nil, fmt.Errorf("%w: target geser SL harus naik berurutan di tiap tahap", apperror.ErrBadRequest)
		}
	}
	return out, nil
}

func validatePartialCloseRules(rules []model.PartialCloseRule, targetRR *float64) ([]model.PartialCloseRule, error) {
	if len(rules) == 0 {
		return nil, nil
	}
	if len(rules) > model.MaxProtectionSteps {
		return nil, fmt.Errorf("%w: aturan Partial Close maksimal %d tahap", apperror.ErrBadRequest, model.MaxProtectionSteps)
	}
	maxTrigger := maxAllowedTriggerR(targetRR)
	out := make([]model.PartialCloseRule, 0, len(rules))
	totalPct := 0
	for _, r := range rules {
		if math.IsNaN(r.TriggerR) || math.IsInf(r.TriggerR, 0) {
			return nil, fmt.Errorf("%w: nilai trigger R pada partial close tidak valid", apperror.ErrBadRequest)
		}
		tr := math.Round(r.TriggerR*100) / 100
		if tr < model.MinProtectionTriggerR {
			return nil, fmt.Errorf("%w: trigger partial close minimal %.2fR", apperror.ErrBadRequest, model.MinProtectionTriggerR)
		}
		if tr > maxTrigger+1e-9 {
			return nil, fmt.Errorf("%w: trigger partial close (%.2fR) harus minimal %.2fR di bawah target TP", apperror.ErrBadRequest, tr, model.MinSLMoveGapR)
		}
		if r.Percent < model.MinPartialClosePercent || r.Percent > model.MaxTotalPartialClosePercent {
			return nil, fmt.Errorf("%w: persentase tiap tahap partial close harus %d%% sampai %d%%",
				apperror.ErrBadRequest, model.MinPartialClosePercent, model.MaxTotalPartialClosePercent)
		}
		totalPct += r.Percent
		out = append(out, model.PartialCloseRule{TriggerR: tr, Percent: r.Percent})
	}
	if totalPct > model.MaxTotalPartialClosePercent {
		return nil, fmt.Errorf("%w: total partial close (%d%%) maksimal %d%% dari lot awal agar tersisa volume menuju TP",
			apperror.ErrBadRequest, totalPct, model.MaxTotalPartialClosePercent)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].TriggerR < out[j].TriggerR })
	for i := 1; i < len(out); i++ {
		if math.Abs(out[i].TriggerR-out[i-1].TriggerR) < 1e-6 {
			return nil, fmt.Errorf("%w: trigger partial close %.2fR tidak boleh duplikat", apperror.ErrBadRequest, out[i].TriggerR)
		}
	}
	return out, nil
}

// tierAccountLimit membaca batas akun broker dari katalog paket.
// Nilai kode hanya cadangan bila baris fitur tidak ada.
func (s *accountService) tierAccountLimit(ctx context.Context, tier string) int {
	fallback := defaultAccountLimit(tier)
	if s.features == nil {
		return fallback
	}
	raw := s.features.Feature(ctx, tier, model.FeatureAccountLimit, strconv.Itoa(fallback))
	value, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil || value < 0 {
		return fallback
	}
	return value
}

// tierSymbolLimit membaca batas simbol yang dipantau per tier.
func (s *accountService) tierSymbolLimit(ctx context.Context, tier string) int {
	fallback := model.DefaultTierMaxSymbols(tier)
	if s.features == nil {
		return fallback
	}
	raw := s.features.Feature(ctx, tier, model.FeatureMaxSymbols, strconv.Itoa(fallback))
	value, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil || value < -1 || value == 0 {
		return fallback
	}
	return value
}

func (s *accountService) tierMaxDailyTrades(ctx context.Context, tier string) int {
	fallback := model.DefaultTierMaxDailyTrades(tier)
	if s.features == nil {
		return fallback
	}
	raw := s.features.Feature(ctx, tier, model.FeatureMaxDailyTrades, strconv.Itoa(fallback))
	value, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil || value < -1 {
		return fallback
	}
	return value
}

// exceededAccountIDs menandai akun aktif yang melampaui kapasitas slot tier
// saat ini (urut created_at ASC, id ASC) agar dashboard menampilkan info jeda.
func (s *accountService) exceededAccountIDs(ctx context.Context, userID string, accounts []model.BrokerAccount) map[string]bool {
	exceeded := make(map[string]bool)
	if s.users == nil || len(accounts) == 0 {
		return exceeded
	}
	user, err := s.users.FindByID(ctx, userID)
	if err != nil || user == nil {
		return exceeded
	}
	tier := effectiveTier(user, s.clock())
	limit := s.tierAccountLimit(ctx, tier)
	active := make([]model.BrokerAccount, 0, len(accounts))
	for _, a := range accounts {
		if a.IsActive {
			active = append(active, a)
		}
	}
	if len(active) <= limit {
		return exceeded
	}
	sort.Slice(active, func(i, j int) bool {
		if active[i].CreatedAt.Equal(active[j].CreatedAt) {
			return active[i].ID < active[j].ID
		}
		return active[i].CreatedAt.Before(active[j].CreatedAt)
	})
	for i := limit; i < len(active); i++ {
		if i >= 0 {
			exceeded[active[i].ID] = true
		}
	}
	return exceeded
}

func validateMaxWinStop(v, tierMaxDaily int) (int, error) {
	if v < 0 {
		return 0, fmt.Errorf("%w: max win stop tidak boleh negatif", apperror.ErrBadRequest)
	}
	if tierMaxDaily <= 0 {
		if v > 0 {
			return 0, fmt.Errorf("%w: tier Anda tidak mengizinkan eksekusi trade", apperror.ErrForbidden)
		}
		return 0, nil
	}
	if v > tierMaxDaily {
		return 0, fmt.Errorf("%w: max win stop (%d) tidak boleh melampaui batas trade harian tier (%d)",
			apperror.ErrBadRequest, v, tierMaxDaily)
	}
	return v, nil
}

func resolveMaxWinStop(req *int, user *model.User, tierMaxDaily int) (int, error) {
	if req != nil {
		return validateMaxWinStop(*req, tierMaxDaily)
	}
	if tierMaxDaily <= 0 {
		return 0, nil
	}
	if user != nil && user.DefaultMaxWinStop != nil {
		v := *user.DefaultMaxWinStop
		if v < 0 {
			v = 0
		}
		if v > tierMaxDaily {
			v = tierMaxDaily
		}
		return v, nil
	}
	return min(model.DefaultMaxWinStop, tierMaxDaily), nil
}

// defaultAccountLimit adalah cadangan bila katalog paket tidak terbaca.
func defaultAccountLimit(tier string) int {
	return model.DefaultTierAccountLimit(tier)
}

// effectiveTier menghitung tier yang berlaku saat ini.
func effectiveTier(user *model.User, now time.Time) string {
	if user.Tier == model.TierPioneer {
		return model.TierPioneer
	}
	if user.TierStartedAt != nil && now.Before(*user.TierStartedAt) {
		return "free"
	}
	if user.TierExpiresAt != nil && now.After(*user.TierExpiresAt) {
		return "free"
	}
	if user.Tier == "" {
		return "free"
	}
	return user.Tier
}

func strategyAllowedForTier(tier, strategy string) bool {
	if strategy == "ila-3.0" {
		return model.TierAllowsILA3(tier)
	}
	return true
}

func knownStrategy(strategy string) bool {
	return strategy == "ila-2.0" || strategy == "ila-3.0"
}

// normalizeSymbol membersihkan dan membakukan nama simbol.
func normalizeSymbol(symbol string) string {
	s := strings.ToUpper(strings.TrimSpace(symbol))
	s = strings.ReplaceAll(s, "/", "")
	if len(s) < 3 || len(s) > 20 {
		return ""
	}
	for _, r := range s {
		if (r < 'A' || r > 'Z') && (r < '0' || r > '9') {
			return ""
		}
	}
	return s
}

func toSubscriptionResponse(sub model.Subscription) dto.SubscriptionResponse {
	out := dto.SubscriptionResponse{
		ID:         sub.ID,
		Symbol:     sub.Symbol,
		FeedSource: sub.FeedSource,
		IsActive:   sub.IsActive,
	}
	if sub.BrokerAccountID != nil {
		out.BrokerAccountID = *sub.BrokerAccountID
	}
	return out
}

func ptr[T any](v T) *T {
	return &v
}

type ctraderBYOProvider interface {
	WithCredentials(clientID, clientSecret string) *ctraderapi.Client
	RedirectURI() string
}

func (s *accountService) GetCTraderAuthURL(ctx context.Context, clientIDOverride string) (dto.CTraderAuthURLResponse, error) {
	if s.ctrader == nil {
		return dto.CTraderAuthURLResponse{}, fmt.Errorf("%w: integrasi cTrader belum dikonfigurasi", apperror.ErrBadRequest)
	}
	client := s.ctrader
	redirectURI := ""
	if byo, ok := s.ctrader.(ctraderBYOProvider); ok {
		redirectURI = byo.RedirectURI()
		if trimmed := strings.TrimSpace(clientIDOverride); trimmed != "" {
			if len(trimmed) > 160 {
				return dto.CTraderAuthURLResponse{}, fmt.Errorf("%w: client_id cTrader terlalu panjang", apperror.ErrBadRequest)
			}
			client = byo.WithCredentials(trimmed, "")
		}
	}
	url := client.BuildAuthURL("trading")
	return dto.CTraderAuthURLResponse{
		AuthURL:     url,
		RedirectURI: redirectURI,
	}, nil
}

func (s *accountService) ConnectCTrader(ctx context.Context, userID string, req dto.CTraderCallbackRequest) (*dto.CTraderCallbackResponse, error) {
	if s.ctrader == nil {
		return nil, fmt.Errorf("%w: integrasi cTrader belum dikonfigurasi", apperror.ErrBadRequest)
	}

	customClientID := strings.TrimSpace(req.ClientID)
	customClientSecret := strings.TrimSpace(req.ClientSecret)
	if (customClientID == "") != (customClientSecret == "") {
		return nil, fmt.Errorf("%w: Client ID dan Client Secret cTrader Open API wajib diisi keduanya", apperror.ErrBadRequest)
	}

	oauthClient := s.ctrader
	redirectURI := "https://app.ilatrading.com/akun"
	if customClientID != "" {
		byo, ok := s.ctrader.(ctraderBYOProvider)
		if !ok {
			return nil, fmt.Errorf("%w: koneksi BYO cTrader Open API belum tersedia pada konfigurasi server ini", apperror.ErrBadRequest)
		}
		if uri := strings.TrimSpace(byo.RedirectURI()); uri != "" {
			redirectURI = uri
		}
		oauthClient = byo.WithCredentials(customClientID, customClientSecret)
	}

	user, err := s.users.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}

	if user.EmailVerifiedAt == nil {
		return nil, ErrEmailNotVerified
	}

	if s.legal != nil {
		if err := s.legal.RequireAccountLink(ctx, userID); err != nil {
			return nil, err
		}
	}

	tier := effectiveTier(user, s.clock())
	limit := s.tierAccountLimit(ctx, tier)
	if limit == 0 {
		return nil, fmt.Errorf("%w: tier %s tidak dapat menghubungkan akun broker", apperror.ErrForbidden, tier)
	}

	active, err := s.accounts.CountActiveByUser(ctx, userID)
	if err != nil {
		return nil, err
	}
	if int(active) >= limit {
		return nil, fmt.Errorf("%w: tier %s maksimal %d akun (sudah terhubung %d)", apperror.ErrForbidden, tier, limit, active)
	}

	tokenResp, err := oauthClient.ExchangeToken(ctx, req.Code)
	if err != nil {
		if customClientID != "" {
			return nil, fmt.Errorf("%w: otorisasi BYO cTrader gagal — pastikan Client ID, Client Secret, dan Redirect URI (%s) di portal openapi.ctrader.com sama persis serta status aplikasi sudah Active/Approved", apperror.ErrBadRequest, redirectURI)
		}
		return nil, fmt.Errorf("%w: kode otorisasi cTrader tidak sah atau sudah kedaluwarsa", apperror.ErrBadRequest)
	}

	accounts, err := oauthClient.GetAccounts(ctx, tokenResp.AccessToken)
	if err != nil {
		if customClientID != "" {
			return nil, fmt.Errorf("%w: gagal mengambil daftar akun cTrader lewat Open API Anda — pastikan aplikasi di openapi.ctrader.com sudah berstatus Active/Approved dan Client ID/Secret sesuai", apperror.ErrBadRequest)
		}
		return nil, fmt.Errorf("%w: gagal mengambil daftar akun dari cTrader", apperror.ErrBadRequest)
	}
	if len(accounts) == 0 {
		return nil, fmt.Errorf("%w: tidak ada akun cTrader yang ditemukan di profil ini", apperror.ErrNotFound)
	}

	mode := req.Mode
	if mode == "" {
		mode = "manual"
	}
	if mode == "auto" && !model.TierAllowsAutoExecute(tier) {
		return nil, fmt.Errorf("%w: eksekusi otomatis hanya untuk tier Plus ke atas", apperror.ErrForbidden)
	}

	riskPercent, err := s.validateRiskForTier(ctx, tier, req.RiskPercent)
	if err != nil {
		return nil, err
	}

	riskMode, lotSize, err := s.resolveRiskSettings(req.RiskMode, req.LotSize, riskPercent, "")
	if err != nil {
		return nil, err
	}

	// Ambil akun yang sudah ada untuk mendeteksi duplikat
	existingAccounts, err := s.accounts.ListByUser(ctx, userID)
	if err != nil {
		return nil, err
	}
	existingMap := make(map[string]*model.BrokerAccount)
	for i := range existingAccounts {
		if existingAccounts[i].BrokerType == "ctrader" {
			existingMap[existingAccounts[i].ExternalAccountID] = &existingAccounts[i]
		}
	}

	var connectedResponses []dto.AccountResponse

	for _, acc := range accounts {
		extID := strconv.FormatInt(acc.AccountID, 10)
		loginStr := strconv.FormatInt(acc.TraderLogin, 10)

		typeStr := "Live"
		if !acc.Live {
			typeStr = "Demo"
		}
		label := fmt.Sprintf("cTrader %s (%s)", loginStr, typeStr)
		if acc.BrokerTitle != "" {
			label = fmt.Sprintf("%s %s (%s)", acc.BrokerTitle, loginStr, typeStr)
		}

		extra := map[string]string{
			"ctid_trader_account_id": extID,
			"refresh_token":          tokenResp.RefreshToken,
			"live":                   strconv.FormatBool(acc.Live),
		}
		if customClientID != "" {
			extra["client_id"] = customClientID
			extra["client_secret"] = customClientSecret
		}

		if existing, ok := existingMap[extID]; ok {
			creds := broker.Credentials{
				Platform:  "ctrader",
				AccountID: existing.ID,
				Login:     loginStr,
				Token:     tokenResp.AccessToken,
				Extra:     extra,
			}
			plaintext, encErr := encodeCredentials(creds)
			if encErr != nil {
				return nil, encErr
			}
			envelope, sealErr := s.sealer.Seal(plaintext, []byte(existing.ID))
			if sealErr != nil {
				return nil, sealErr
			}
			_ = s.creds.Upsert(ctx, &model.Credential{
				BrokerAccountID: existing.ID,
				UserID:          userID,
				UserKeyWrapped:  envelope.UserKeyWrapped,
				UserKeyNonce:    envelope.UserKeyNonce,
				Ciphertext:      envelope.Ciphertext,
				Nonce:           envelope.Nonce,
				KeyVersion:      envelope.KeyVersion,
				RotatedAt:       s.clock(),
			})
			existing.IsActive = true
			existing.LastError = ""
			_ = s.accounts.Update(ctx, existing)
			connectedResponses = append(connectedResponses, s.toResponse(ctx, existing, model.BrokerAccountState{}))
			continue
		}

		if int(active) >= limit {
			break
		}

		tierMaxDaily := s.tierMaxDailyTrades(ctx, tier)
		defaultDaily := model.DefaultMaxDailyTrades
		if tierMaxDaily < 0 {
			defaultDaily = model.UnlimitedMaxDailyTrades
		} else if tierMaxDaily > 0 {
			defaultDaily = min(defaultDaily, tierMaxDaily)
		}
		winCap := tierMaxDaily
		if tierMaxDaily < 0 {
			winCap = model.MaxMaxDailyTrades
		}
		defaultWinStop, _ := resolveMaxWinStop(nil, user, winCap)
		newAcc := &model.BrokerAccount{
			UserID:               userID,
			BrokerType:           "ctrader",
			Label:                label,
			ExternalAccountID:    extID,
			Mode:                 mode,
			RiskMode:             riskMode,
			RiskPercent:          riskPercent,
			LotSize:              lotSize,
			MaxDailyTrades:       defaultDaily,
			MaxWinStop:           &defaultWinStop,
			BreakevenEnabled:     false,
			BreakevenTriggerR:    model.DefaultBreakevenTriggerR,
			PartialCloseEnabled:  false,
			PartialClosePercent:  model.DefaultPartialClosePercent,
			PartialCloseTriggerR: model.DefaultPartialCloseTriggerR,
			IsActive:             true,
			IsDryRun:             false,
		}

		if err := s.accounts.Create(ctx, newAcc); err != nil {
			return nil, err
		}

		creds := broker.Credentials{
			Platform:  "ctrader",
			AccountID: newAcc.ID,
			Login:     loginStr,
			Token:     tokenResp.AccessToken,
			Extra:     extra,
		}
		plaintext, encErr := encodeCredentials(creds)
		if encErr != nil {
			newAcc.IsActive = false
			newAcc.LastError = "kredensial gagal disandikan"
			_ = s.accounts.Update(ctx, newAcc)
			return nil, encErr
		}
		envelope, sealErr := s.sealer.Seal(plaintext, []byte(newAcc.ID))
		if sealErr != nil {
			newAcc.IsActive = false
			newAcc.LastError = "kredensial gagal dienkripsi"
			_ = s.accounts.Update(ctx, newAcc)
			return nil, sealErr
		}

		if err := s.creds.Upsert(ctx, &model.Credential{
			BrokerAccountID: newAcc.ID,
			UserID:          userID,
			UserKeyWrapped:  envelope.UserKeyWrapped,
			UserKeyNonce:    envelope.UserKeyNonce,
			Ciphertext:      envelope.Ciphertext,
			Nonce:           envelope.Nonce,
			KeyVersion:      envelope.KeyVersion,
			RotatedAt:       s.clock(),
		}); err != nil {
			newAcc.IsActive = false
			newAcc.LastError = "kredensial gagal disimpan"
			_ = s.accounts.Update(ctx, newAcc)
			return nil, err
		}

		active++
		s.recordAudit(ctx, userID, newAcc, "account.create", "")
		connectedResponses = append(connectedResponses, s.toResponse(ctx, newAcc, model.BrokerAccountState{}))
	}

	if len(connectedResponses) > 0 {
		// Akun cTrader juga butuh saklar untuk pair yang sudah dipantau.
		s.seedSaklarUntukLangganan(ctx, userID)
	}

	return &dto.CTraderCallbackResponse{
		TotalConnected: len(connectedResponses),
		Accounts:       connectedResponses,
	}, nil
}

// catalogSnapshot mengambil katalog pair aktif. Bila layanan katalog tidak
// terpasang (pemasangan lama atau pengujian tanpa katalog), hasilnya kosong dan
// validasi simbol jatuh ke perilaku lama.
func (s *accountService) catalogSnapshot(ctx context.Context) (dto.PairCatalogResponse, error) {
	if s.catalog == nil {
		return dto.PairCatalogResponse{}, nil
	}
	return s.catalog.Catalog(ctx)
}

// validateSymbolAgainstCatalog memastikan simbol benar-benar ada di katalog dan
// aktif. Simbol yang tidak dikenal ditolak agar user tidak memilih pair asal.
func (s *accountService) validateSymbolAgainstCatalog(ctx context.Context, raw string) (string, error) {
	sym, _, err := s.validatePairAgainstCatalog(ctx, raw, "")
	return sym, err
}

func (s *accountService) validatePairAgainstCatalog(ctx context.Context, raw, feedSource string) (string, string, error) {
	symbol := normalizeSymbol(raw)
	if symbol == "" {
		return "", "", fmt.Errorf("%w: simbol tidak sah", apperror.ErrBadRequest)
	}
	feed := strings.ToUpper(strings.TrimSpace(feedSource))
	if s.catalog == nil {
		return symbol, feed, nil
	}
	canonical, resolvedFeed, err := s.catalog.ResolvePair(ctx, symbol, feed)
	if err != nil {
		return "", "", err
	}
	if resolvedFeed == "" {
		resolvedFeed = feed
	}
	return canonical, resolvedFeed, nil
}

func defaultFeedForSymbol(symbol string) string {
	sym := strings.ToUpper(strings.TrimSpace(symbol))
	if len(sym) > 4 && strings.HasSuffix(sym, "USDT") {
		return "BINANCE_FUTURES"
	}
	switch sym {
	case "BTCUSD", "ETHUSD", "BNBUSD", "SOLUSD", "XRPUSD", "ADAUSD", "DOGEUSD", "PAXGUSD":
		return "BINANCE"
	default:
		return "FOREXCOM"
	}
}

// AccountPairs menampilkan checklist pair satu akun beserta katalog aktif.
func (s *accountService) AccountPairs(ctx context.Context, userID, accountID string) (*dto.AccountPairSelectionResponse, error) {
	account, err := s.accounts.FindByID(ctx, accountID)
	if err != nil {
		return nil, err
	}
	if account.UserID != userID {
		return nil, apperror.ErrNotFound
	}

	subs, err := s.subs.ListActiveByAccount(ctx, userID, accountID)
	if err != nil {
		return nil, err
	}
	selected := make([]string, 0, len(subs))
	seen := make(map[string]bool, len(subs))
	for _, sub := range subs {
		if seen[sub.Symbol] {
			continue
		}
		seen[sub.Symbol] = true
		selected = append(selected, sub.Symbol)
	}

	catalog, err := s.catalogSnapshot(ctx)
	if err != nil {
		return nil, err
	}

	return &dto.AccountPairSelectionResponse{
		AccountID:   account.ID,
		RiskPercent: account.RiskPercent,
		Selected:    selected,
		Catalog:     catalog,
	}, nil
}

// UpdateAccountPairs mengganti seluruh pilihan pair satu akun.
//
// Seluruh simbol divalidasi lebih dulu terhadap katalog; bila satu saja tidak
// sah, tidak ada perubahan yang disimpan (all-or-nothing).
func (s *accountService) UpdateAccountPairs(ctx context.Context, userID, accountID string, req dto.UpdateAccountPairsRequest) (*dto.AccountPairSelectionResponse, error) {
	account, err := s.accounts.FindByID(ctx, accountID)
	if err != nil {
		return nil, err
	}
	if account.UserID != userID {
		return nil, apperror.ErrNotFound
	}

	user, err := s.users.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	tier := effectiveTier(user, s.clock())
	limit := s.tierSymbolLimit(ctx, tier)
	restriction := s.activePromoRestriction(ctx, user)

	canonical := make([]string, 0, len(req.Symbols))
	seen := make(map[string]bool, len(req.Symbols))
	for _, raw := range req.Symbols {
		symbol, err := s.validateSymbolAgainstCatalog(ctx, raw)
		if err != nil {
			return nil, err
		}
		if restriction != nil && !restriction.Matches(symbol, "") {
			return nil, fmt.Errorf("%w: %s", apperror.ErrForbidden, promoPairDeniedMessage(restriction))
		}
		if seen[symbol] {
			continue
		}
		seen[symbol] = true
		canonical = append(canonical, symbol)
	}

	if limit >= 0 && len(canonical) > limit {
		return nil, fmt.Errorf("%w: tier %s maksimal %d simbol per akun", apperror.ErrForbidden, tier, limit)
	}

	if err := s.subs.ReplaceAccountPairs(ctx, userID, accountID, canonical); err != nil {
		return nil, err
	}
	if s.timeframes != nil {
		if err := s.timeframes.DisableAutoExcept(ctx, accountID, canonical); err != nil {
			return nil, err
		}
	}

	s.recordStrategyAudit(ctx, userID, "", "subscription.account.update", accountID)
	return s.AccountPairs(ctx, userID, accountID)
}
