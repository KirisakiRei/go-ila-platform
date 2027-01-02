package service

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"ila/backend/internal/broker"
	"ila/backend/internal/broker/symmatch"
	"ila/backend/internal/connector"
	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/snapshot"
	"ila/backend/internal/telegram"
	"ila/backend/internal/timezone"
	"ila/backend/pkg/apperror"
	"ila/backend/pkg/cryptox"
)

const (
	// ConnectorLeaseTTL adalah batas waktu sesi konektor dianggap aktif.
	ConnectorLeaseTTL = model.ConnectorLeaseTTL
	// ConnectorMaxPollSeconds adalah batas waktu maksimum HTTPS long-polling MT5.
	ConnectorMaxPollSeconds = 25
	// DefaultConnectorAuthCacheTTL adalah umur cache in-memory untuk autentikasi
	// token konektor & cek hak paket agar ratusan EA idle tidak membanjiri Postgres.
	DefaultConnectorAuthCacheTTL = 30 * time.Second
)

// ErrConnectorLeaseConflict menandakan akun sedang dikunci perangkat lain.
var ErrConnectorLeaseConflict = fmt.Errorf("%w: akun ini sedang terhubung di perangkat lain", apperror.ErrAlreadyExists)

// ErrConnectorLoginMismatch menandakan token dipakai pada akun broker berbeda.
var ErrConnectorLoginMismatch = fmt.Errorf("%w: token ini sudah terikat ke akun broker lain", apperror.ErrForbidden)

// ConnectorService menangani komunikasi mesin-ke-mesin konektor lokal
// (MT5 EA, Desktop Windows, Android APK) serta pengelolaannya dari dashboard user.
type ConnectorService interface {
	// Jalur konektor (auth: Bearer <connector_token>).
	Authenticate(ctx context.Context, rawToken string) (*model.BrokerAccount, error)
	Heartbeat(ctx context.Context, account *model.BrokerAccount, deviceID, clientType, clientVersion, deviceName string, req dto.ConnectorHeartbeatRequest) (*dto.ConnectorHeartbeatResponse, error)
	PollCommands(ctx context.Context, account *model.BrokerAccount, waitSeconds int) ([]dto.ConnectorCommandResponse, error)
	PendingCommands(ctx context.Context, accountID string) ([]dto.ConnectorCommandResponse, error)
	AckCommand(ctx context.Context, account *model.BrokerAccount, cmdID, deviceID string) (*dto.ConnectorCommandResponse, error)
	ReportCommand(ctx context.Context, account *model.BrokerAccount, cmdID string, req dto.ConnectorCommandReportRequest) error
	IngestEvent(ctx context.Context, account *model.BrokerAccount, req dto.ConnectorEventRequest) (bool, error)
	SyncPositions(ctx context.Context, account *model.BrokerAccount, req dto.ConnectorPositionsSyncRequest) (int, error)
	UpdateFCMToken(ctx context.Context, account *model.BrokerAccount, fcmToken string) error

	// Jalur user dashboard (auth: JWT user).
	RequireLocalConnector(ctx context.Context, userID string) error
	CreateMT5Account(ctx context.Context, userID string, req dto.CreateMT5AccountRequest) (*dto.ConnectorTokenResponse, error)
	RotateConnectorToken(ctx context.Context, userID, accountID string) (*dto.ConnectorTokenResponse, error)
	BootstrapAccount(ctx context.Context, userID, accountID string) (*dto.ConnectorBootstrapResponse, error)
	DisconnectSession(ctx context.Context, userID, accountID string) error
	UpdateExecutionMode(ctx context.Context, userID, accountID string, req dto.UpdateExecutionModeRequest) (*dto.ConnectorHealthResponse, error)
	GetHealth(ctx context.Context, userID, accountID string) (*dto.ConnectorHealthResponse, error)
	BuildMT5SetContent(ctx context.Context, userID, accountID, rawToken, serverURL string) (string, string, error)

	// Jalur internal (dipanggil Runner via backend-api).
	Notify(accountID string)
	Subscribe(accountID string) (<-chan struct{}, func())
	BroadcastAlert(userID string, ev connector.AlertEvent)
	SubscribeAlerts(userID string) (<-chan connector.AlertEvent, func())
}

// CredentialOpener membuka amplop kredensial terenkripsi milik akun broker.
type CredentialOpener interface {
	Open(envelope cryptox.Envelope, aad []byte) ([]byte, error)
}

// ConnectorServiceDeps mengumpulkan dependensi ConnectorService.
type ConnectorServiceDeps struct {
	Repo                repository.ConnectorRepository
	Users               UserRepository
	Accounts            BrokerAccountRepository
	Credentials         CredentialRepository
	Subscriptions       SubscriptionRepository
	Keyring             CredentialOpener
	CTraderClientID     string
	CTraderClientSecret string
	Legal               AccountLinkGuard
	Features            TierFeatureReader
	Audit               AuditRepository
	Hub                 *connector.Hub
	Clock               func() time.Time
	// AuthCacheTTL mengaktifkan cache pendek in-memory (positive-only) untuk
	// Authenticate & RequireLocalConnector. Nilai <= 0 menonaktifkan cache.
	AuthCacheTTL time.Duration
}

type cachedConnectorAccount struct {
	account model.BrokerAccount
	expires time.Time
}

type cachedConnectorAccess struct {
	expires time.Time
}

type zeroOpenObservation struct {
	firstSeen time.Time
	count     int
}

type connectorStateSnapshot struct {
	balance   float64
	equity    float64
	currency  string
	openCount int
	writtenAt time.Time
}

const (
	authCacheSweepInterval      = 2 * time.Minute
	authCacheSweepThreshold     = 512
	heartbeatStateWriteInterval = 60 * time.Second
	heartbeatAccountVerifyStep  = 5 * time.Minute
)

type connectorManifestEntry struct {
	Version string `json:"version"`
	Notes   string `json:"notes"`
}

// ConnectorUpdateNotifierDeps menyediakan dependensi opsional untuk memberi tahu
// user (via Desktop Toast & Telegram) ketika EA MT5 atau Desktop App mereka usang.
type ConnectorUpdateNotifierDeps struct {
	DownloadsDir string
	NotifRepo    repository.NotificationRepository
	Telegram     *telegram.Client
	AppURL       string
}

type connectorService struct {
	repo                repository.ConnectorRepository
	users               UserRepository
	accounts            BrokerAccountRepository
	credentials         CredentialRepository
	subs                SubscriptionRepository
	seeder              StrategySwitchService
	keyring             CredentialOpener
	ctraderClientID     string
	ctraderClientSecret string
	legal               AccountLinkGuard
	features            TierFeatureReader
	audit               AuditRepository
	hub                 *connector.Hub
	snapshots           snapshot.Store
	showcase            ShowcasePositionObserver
	vpsHealth           VPSSlotHealthReader
	signalLookup        func(ctx context.Context, signalID string) (*model.Signal, error)
	candleFetcher       snapshot.CandleFetcher
	updateDownloadsDir  string
	updateNotifRepo     repository.NotificationRepository
	updateTelegram      *telegram.Client
	updateAppURL        string
	clock               func() time.Time
	authCacheTTL        time.Duration
	authCacheMu         sync.RWMutex
	accountCache        map[string]cachedConnectorAccount
	accessCache         map[string]cachedConnectorAccess
	lastAccountSweep    time.Time
	lastAccessSweep     time.Time
	streakMu            sync.Mutex
	zeroOpenStreak      map[string]zeroOpenObservation
	lastAccountState    map[string]connectorStateSnapshot
	lastAccountFieldAt  map[string]time.Time
	manifestMu          sync.RWMutex
	manifestCache       map[string]connectorManifestEntry
	manifestCacheUntil  time.Time
	updateAlerted       map[string]bool
}

func NewConnectorService(deps ConnectorServiceDeps) ConnectorService {
	clock := deps.Clock
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	hub := deps.Hub
	if hub == nil {
		hub = connector.NewHub()
	}
	return &connectorService{
		repo:                deps.Repo,
		users:               deps.Users,
		accounts:            deps.Accounts,
		credentials:         deps.Credentials,
		subs:                deps.Subscriptions,
		keyring:             deps.Keyring,
		ctraderClientID:     strings.TrimSpace(deps.CTraderClientID),
		ctraderClientSecret: strings.TrimSpace(deps.CTraderClientSecret),
		legal:               deps.Legal,
		features:            deps.Features,
		audit:               deps.Audit,
		hub:                 hub,
		clock:               clock,
		authCacheTTL:        deps.AuthCacheTTL,
		accountCache:        make(map[string]cachedConnectorAccount),
		accessCache:         make(map[string]cachedConnectorAccess),
		zeroOpenStreak:      make(map[string]zeroOpenObservation),
		lastAccountState:    make(map[string]connectorStateSnapshot),
		lastAccountFieldAt:  make(map[string]time.Time),
		updateAlerted:       make(map[string]bool),
	}
}

// SetConnectorStrategySeeder memasang penyiap saklar metode bawaan saat akun MT5
// baru dibuat sehingga ILA 2.0/3.0 langsung siap di halaman Sinyal & Detail Akun.
func SetConnectorStrategySeeder(target ConnectorService, seeder StrategySwitchService) {
	if svc, ok := target.(*connectorService); ok {
		svc.seeder = seeder
	}
}

// SetConnectorSnapshotter memasang perekam arsip candle HTF+LTF saat posisi
// konektor MT5 ditutup agar chart riwayat selalu lengkap sampai TP/SL.
func SetConnectorSnapshotter(
	target ConnectorService,
	store snapshot.Store,
	signalLookup func(ctx context.Context, signalID string) (*model.Signal, error),
	fetcher snapshot.CandleFetcher,
) {
	if svc, ok := target.(*connectorService); ok {
		svc.snapshots = store
		svc.signalLookup = signalLookup
		svc.candleFetcher = fetcher
	}
}

// SetConnectorShowcaseObserver memasang penerima event posisi live (OPEN/BE/Partial/CLOSE)
// untuk pembaruan Live Showcase dan siaran Discord khusus showcase.
func SetConnectorShowcaseObserver(target ConnectorService, observer ShowcasePositionObserver) {
	if svc, ok := target.(*connectorService); ok {
		svc.showcase = observer
	}
}

// SetConnectorUpdateNotifier mengaktifkan deteksi versi konektor usang (EA MT5 & Desktop App)
// berdasarkan manifest.json dan mengirim pengingat update (1× per versi terbaru per user).
func SetConnectorUpdateNotifier(target ConnectorService, deps ConnectorUpdateNotifierDeps) {
	if svc, ok := target.(*connectorService); ok {
		svc.updateDownloadsDir = strings.TrimSpace(deps.DownloadsDir)
		svc.updateNotifRepo = deps.NotifRepo
		svc.updateTelegram = deps.Telegram
		svc.updateAppURL = strings.TrimRight(strings.TrimSpace(deps.AppURL), "/")
	}
}

func (s *connectorService) seedSaklarUntukLangganan(ctx context.Context, userID string) {
	if s.seeder == nil || s.subs == nil {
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

// HashConnectorToken menghasilkan SHA-256 hex untuk disimpan di database.
func HashConnectorToken(raw string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(raw)))
	return hex.EncodeToString(sum[:])
}

func generateConnectorToken() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("membuat token konektor: %w", err)
	}
	return "rkv_" + hex.EncodeToString(buf), nil
}

func generateUniqueMagic() int64 {
	var buf [4]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return 100000 + (time.Now().UnixNano() % 899999999)
	}
	n := binary.BigEndian.Uint32(buf[:])
	return 100000 + int64(n%899900000)
}

// BuildConnectorHealth menyusun ringkasan status kesehatan konektor untuk UI.
func BuildConnectorHealth(account *model.BrokerAccount, sess *model.ConnectorSession, now time.Time) dto.ConnectorHealthResponse {
	execVia := strings.TrimSpace(account.ExecutionVia)
	if execVia == "" {
		if model.IsMetaTraderBrokerType(account.BrokerType) {
			execVia = model.ExecutionViaConnector
		} else {
			execVia = model.ExecutionViaCloud
		}
	}

	out := dto.ConnectorHealthResponse{
		Status:       "unconfigured",
		ExecutionVia: execVia,
		IsPropFirm:   account.IsPropFirm,
		HasToken:     strings.TrimSpace(account.ConnectorTokenHash) != "",
		ClientType:   account.ConnectorType,
	}
	if sess == nil {
		if out.HasToken {
			out.Status = "offline"
		}
		return out
	}

	lastHB := sess.LastHeartbeatAt
	out.ClientType = sess.ClientType
	out.DeviceName = sess.DeviceName
	out.ClientVersion = sess.ClientVersion
	out.BrokerLoginBound = sess.BrokerLoginBound
	out.BrokerServer = sess.BrokerServer
	out.LatencyMS = sess.LatencyMS
	out.Balance = sess.Balance
	out.Equity = sess.Equity
	out.Currency = sess.Currency
	out.OpenPositionsCount = sess.OpenPositionsCount
	out.LastHeartbeatAt = &lastHB
	out.HasFCM = strings.TrimSpace(sess.FCMToken) != ""

	if !lastHB.IsZero() && now.Sub(lastHB) <= ConnectorLeaseTTL {
		out.Status = "online"
	} else if sess.ClientType == model.ConnectorTypeAndroid && out.HasFCM {
		out.Status = "standby"
	} else {
		out.Status = "offline"
	}
	return out
}

func (s *connectorService) cachedAccount(tokenHash string) (*model.BrokerAccount, bool) {
	if s.authCacheTTL <= 0 {
		return nil, false
	}
	now := s.clock()
	s.authCacheMu.RLock()
	entry, ok := s.accountCache[tokenHash]
	s.authCacheMu.RUnlock()
	if !ok {
		return nil, false
	}
	if !now.Before(entry.expires) {
		s.authCacheMu.Lock()
		if cur, exists := s.accountCache[tokenHash]; exists && !now.Before(cur.expires) {
			delete(s.accountCache, tokenHash)
		}
		s.authCacheMu.Unlock()
		return nil, false
	}
	copied := entry.account
	return &copied, true
}

func (s *connectorService) storeCachedAccount(tokenHash string, account *model.BrokerAccount) {
	if s.authCacheTTL <= 0 || account == nil {
		return
	}
	now := s.clock()
	s.authCacheMu.Lock()
	defer s.authCacheMu.Unlock()
	if len(s.accountCache) >= authCacheSweepThreshold || (!s.lastAccountSweep.IsZero() && now.Sub(s.lastAccountSweep) >= authCacheSweepInterval) {
		for k, v := range s.accountCache {
			if !now.Before(v.expires) {
				delete(s.accountCache, k)
			}
		}
		s.lastAccountSweep = now
	} else if s.lastAccountSweep.IsZero() {
		s.lastAccountSweep = now
	}
	s.accountCache[tokenHash] = cachedConnectorAccount{
		account: *account,
		expires: now.Add(s.authCacheTTL),
	}
}

func (s *connectorService) hasCachedAccess(userID string) bool {
	if s.authCacheTTL <= 0 {
		return false
	}
	now := s.clock()
	s.authCacheMu.RLock()
	entry, ok := s.accessCache[userID]
	s.authCacheMu.RUnlock()
	if !ok {
		return false
	}
	if !now.Before(entry.expires) {
		s.authCacheMu.Lock()
		if cur, exists := s.accessCache[userID]; exists && !now.Before(cur.expires) {
			delete(s.accessCache, userID)
		}
		s.authCacheMu.Unlock()
		return false
	}
	return true
}

func (s *connectorService) storeCachedAccess(userID string) {
	if s.authCacheTTL <= 0 || userID == "" {
		return
	}
	now := s.clock()
	s.authCacheMu.Lock()
	defer s.authCacheMu.Unlock()
	if len(s.accessCache) >= authCacheSweepThreshold || (!s.lastAccessSweep.IsZero() && now.Sub(s.lastAccessSweep) >= authCacheSweepInterval) {
		for k, v := range s.accessCache {
			if !now.Before(v.expires) {
				delete(s.accessCache, k)
			}
		}
		s.lastAccessSweep = now
	} else if s.lastAccessSweep.IsZero() {
		s.lastAccessSweep = now
	}
	s.accessCache[userID] = cachedConnectorAccess{
		expires: now.Add(s.authCacheTTL),
	}
}

func (s *connectorService) invalidateAccountCache(accountID string) {
	if s.authCacheTTL <= 0 || accountID == "" {
		return
	}
	s.authCacheMu.Lock()
	defer s.authCacheMu.Unlock()
	for k, v := range s.accountCache {
		if v.account.ID == accountID {
			delete(s.accountCache, k)
		}
	}
}

func (s *connectorService) RequireLocalConnector(ctx context.Context, userID string) error {
	if s.users == nil {
		return nil
	}
	if s.hasCachedAccess(userID) {
		return nil
	}
	user, err := s.users.FindByID(ctx, userID)
	if err != nil {
		return err
	}
	if user == nil {
		return apperror.ErrNotFound
	}
	if user.Role == "admin" || user.Role == "superadmin" {
		s.storeCachedAccess(userID)
		return nil
	}
	tier := effectiveTier(user, s.clock())
	allowed := model.DefaultTierLocalConnector(tier)
	if s.features != nil {
		fallback := "false"
		if allowed {
			fallback = "true"
		}
		raw := strings.ToLower(strings.TrimSpace(s.features.Feature(ctx, tier, model.FeatureLocalConnector, fallback)))
		allowed = raw == "true" || raw == "1"
	}
	if !allowed {
		return fmt.Errorf("%w: konektor lokal (MT5 EA, Desktop, dan Android APK) hanya tersedia mulai paket Basic. Silakan upgrade paket Anda", apperror.ErrForbidden)
	}
	s.storeCachedAccess(userID)
	return nil
}

func (s *connectorService) Authenticate(ctx context.Context, rawToken string) (*model.BrokerAccount, error) {
	token := strings.TrimSpace(rawToken)
	if token == "" {
		return nil, apperror.ErrUnauthorized
	}
	tokenHash := HashConnectorToken(token)
	account, ok := s.cachedAccount(tokenHash)
	if !ok {
		var err error
		account, err = s.repo.FindAccountByTokenHash(ctx, tokenHash)
		if err != nil {
			return nil, err
		}
		s.storeCachedAccount(tokenHash, account)
	}
	if err := s.RequireLocalConnector(ctx, account.UserID); err != nil {
		return nil, err
	}
	return account, nil
}

func (s *connectorService) Heartbeat(
	ctx context.Context,
	account *model.BrokerAccount,
	deviceID, clientType, clientVersion, deviceName string,
	req dto.ConnectorHeartbeatRequest,
) (*dto.ConnectorHeartbeatResponse, error) {
	if err := s.RequireLocalConnector(ctx, account.UserID); err != nil {
		return nil, err
	}
	now := s.clock()
	deviceID = strings.TrimSpace(deviceID)
	if deviceID == "" {
		return nil, fmt.Errorf("%w: header X-Device-Id wajib diisi", apperror.ErrBadRequest)
	}
	clientType = normalizeConnectorClientType(clientType, account.BrokerType)
	if req.DeviceName != "" {
		deviceName = strings.TrimSpace(req.DeviceName)
	}

	existing, err := s.repo.FindSessionByAccount(ctx, account.ID)
	if err != nil && !errors.Is(err, apperror.ErrNotFound) {
		return nil, err
	}

	brokerLogin := strings.TrimSpace(req.BrokerLogin)
	// Saat MT5 baru menyala sebelum autentikasi broker selesai, AccountInfoInteger(ACCOUNT_LOGIN)
	// bernilai "0". Jangan perlakukan "0" sebagai nomor akun lain (HTTP 403 TOKEN TERIKAT)
	// yang memicu backoff 300 detik di EA; kembalikan 503 agar EA menunggu dan retry ringan.
	if brokerLogin == "0" {
		return nil, fmt.Errorf("%w: terminal MT5 belum login ke akun broker (login=0); menunggu koneksi broker", apperror.ErrServiceUnavailable)
	}
	// Tolak heartbeat "hantu" saat MT5 headless berjalan dengan startup.ini tetapi
	// belum tersambung ke server broker (TERMINAL_CONNECTED=false, atau pola sentinel
	// EA versi lama: currency kosong, saldo & ekuitas 0, ping sentinel >= 9999 ms).
	if req.TerminalConnected != nil && !*req.TerminalConnected {
		return nil, fmt.Errorf("%w: terminal MT5 belum tersambung ke server broker (offline); menunggu koneksi broker", apperror.ErrServiceUnavailable)
	}
	if strings.TrimSpace(req.Currency) == "" && req.Balance == 0 && req.Equity == 0 && req.LatencyMS >= 9999 {
		return nil, fmt.Errorf("%w: terminal MT5 belum tersambung ke server broker (ping sentinel offline); menunggu koneksi broker", apperror.ErrServiceUnavailable)
	}
	if existing != nil {
		// Tolak bila ada perangkat berbeda yang lease-nya masih aktif.
		if existing.DeviceID != "" && existing.DeviceID != deviceID && now.Sub(existing.LastHeartbeatAt) <= ConnectorLeaseTTL {
			return nil, ErrConnectorLeaseConflict
		}
		// Tolak bila token sudah terkunci ke nomor akun broker lain.
		if existing.BrokerLoginBound != "" && brokerLogin != "" && existing.BrokerLoginBound != brokerLogin {
			return nil, ErrConnectorLoginMismatch
		}
		if brokerLogin == "" {
			brokerLogin = existing.BrokerLoginBound
		}
	}

	symbolsJSON := "[]"
	if len(req.Symbols) > 0 {
		if encoded, mErr := json.Marshal(req.Symbols); mErr == nil {
			symbolsJSON = string(encoded)
		}
	}

	effectiveVersion := strings.TrimSpace(req.ClientVersion)
	if effectiveVersion == "" {
		effectiveVersion = strings.TrimSpace(clientVersion)
	}

	currency := symmatch.NormalizeCurrency(req.Currency)
	session := &model.ConnectorSession{
		BrokerAccountID:    account.ID,
		UserID:             account.UserID,
		DeviceID:           deviceID,
		DeviceName:         deviceName,
		ClientType:         clientType,
		ClientVersion:      effectiveVersion,
		BrokerLoginBound:   brokerLogin,
		BrokerServer:       strings.TrimSpace(req.BrokerServer),
		LastHeartbeatAt:    now,
		LatencyMS:          req.LatencyMS,
		Balance:            req.Balance,
		Equity:             req.Equity,
		Currency:           currency,
		OpenPositionsCount: req.OpenPositionsCount,
		SymbolsJSON:        symbolsJSON,
	}
	if err := s.repo.UpsertSession(ctx, session); err != nil {
		return nil, err
	}

	// Sinkronkan saldo & status koneksi ke BrokerAccount & BrokerAccountState
	// agar tampilan Dashboard langsung menampilkan saldo terbaru konektor, namun
	// hindari write DB berulang tiap 20 detik bila field akun & saldo tidak berubah.
	prevClientType := account.ConnectorType
	prevExternalID := account.ExternalAccountID
	prevLastError := account.LastError
	account.ConnectorType = clientType
	if brokerLogin != "" && account.ExternalAccountID == "" {
		account.ExternalAccountID = brokerLogin
	}
	account.LastVerifiedAt = &now
	account.LastError = ""
	accountChanged := account.ConnectorType != prevClientType ||
		account.ExternalAccountID != prevExternalID ||
		prevLastError != ""
	shouldWriteAccountFields := accountChanged
	shouldWriteAccountState := false
	s.streakMu.Lock()
	if !shouldWriteAccountFields {
		lastFieldAt, seen := s.lastAccountFieldAt[account.ID]
		if !seen || now.Sub(lastFieldAt) >= heartbeatAccountVerifyStep {
			shouldWriteAccountFields = true
		}
	}
	prevState, hasPrevState := s.lastAccountState[account.ID]
	if !hasPrevState ||
		math.Abs(req.Balance-prevState.balance) >= 0.01 ||
		math.Abs(req.Equity-prevState.equity) >= 0.01 ||
		currency != prevState.currency ||
		req.OpenPositionsCount != prevState.openCount ||
		now.Sub(prevState.writtenAt) >= heartbeatStateWriteInterval {
		shouldWriteAccountState = true
	}
	s.streakMu.Unlock()

	if shouldWriteAccountFields {
		if uErr := s.repo.UpdateAccountConnectorFields(ctx, account); uErr == nil {
			s.streakMu.Lock()
			s.lastAccountFieldAt[account.ID] = now
			s.streakMu.Unlock()
		}
	}
	if account.ConnectorType != prevClientType || account.ExternalAccountID != prevExternalID {
		s.invalidateAccountCache(account.ID)
	}

	if shouldWriteAccountState {
		if sErr := s.repo.UpsertBrokerAccountState(ctx, &model.BrokerAccountState{
			BrokerAccountID: account.ID,
			UserID:          account.UserID,
			Connected:       true,
			Balance:         req.Balance,
			Equity:          req.Equity,
			FreeMargin:      req.Equity,
			Currency:        currency,
			LastSyncedAt:    &now,
			UpdatedAt:       now,
		}); sErr == nil {
			s.streakMu.Lock()
			s.lastAccountState[account.ID] = connectorStateSnapshot{
				balance:   req.Balance,
				equity:    req.Equity,
				currency:  currency,
				openCount: req.OpenPositionsCount,
				writtenAt: now,
			}
			s.streakMu.Unlock()
		}
	}

	var openTracked []dto.ConnectorTrackedPosition
	if openRows, listErr := s.repo.ListOpenPositionsByAccount(ctx, account.ID); listErr == nil {
		// Jaring pengaman anti-false-positive (5 lapis guard):
		// 1) open_positions_count == 0
		// 2) saldo & ekuitas terbaca valid (> 0) DAN tanpa floating P/L (|equity - balance| < 0.01)
		//    sehingga error/timeout ListPositions saat masih ada posisi floating tidak pernah memicu close palsu
		// 3) konsisten >= 4 heartbeat berturut-turut DAN >= 3 menit (memberi ruang lega 3x siklus SyncPositions 60s)
		// 4) posisi OPEN sudah berumur >= 10 menit (tidak menyentuh posisi yang baru saja dibuka)
		const (
			minZeroOpenHeartbeats = 4
			minZeroOpenWindow     = 3 * time.Minute
			minStalePositionAge   = 10 * time.Minute
		)
		shouldReconcileZero := false
		hasStaleOpen := false
		for i := range openRows {
			if !openRows[i].OpenedAt.IsZero() && now.Sub(openRows[i].OpenedAt) >= minStalePositionAge {
				hasStaleOpen = true
				break
			}
		}
		brokerFlat := req.Balance > 0 && req.Equity > 0 && math.Abs(req.Equity-req.Balance) < 0.01
		s.streakMu.Lock()
		if len(openRows) > 0 && req.OpenPositionsCount == 0 && hasStaleOpen && brokerFlat {
			obs := s.zeroOpenStreak[account.ID]
			if obs.count == 0 {
				obs.firstSeen = now
			}
			obs.count++
			if obs.count >= minZeroOpenHeartbeats && now.Sub(obs.firstSeen) >= minZeroOpenWindow {
				shouldReconcileZero = true
				delete(s.zeroOpenStreak, account.ID)
			} else {
				s.zeroOpenStreak[account.ID] = obs
			}
		} else {
			delete(s.zeroOpenStreak, account.ID)
		}
		s.streakMu.Unlock()

		if len(openRows) > 0 {
			openTracked = make([]dto.ConnectorTrackedPosition, 0, len(openRows))
			for i := range openRows {
				pos := &openRows[i]
				if shouldReconcileZero && !pos.OpenedAt.IsZero() && now.Sub(pos.OpenedAt) >= minStalePositionAge {
					if closedNow, cErr := s.finalizeConnectorClose(ctx, account, pos, model.PositionStatusClosedManual, 0, 0, now); cErr == nil && closedNow {
						continue
					}
				}
				if strings.TrimSpace(pos.TicketNumber) == "" {
					continue
				}
				slRules := account.EffectiveSLRules()
				partialRules := account.EffectivePartialRules()
				if snap, ok := model.ParseTradeManagementSnapshot(pos.TradeMgmtSnapshotJSON); ok {
					slRules = snap.SLRules
					partialRules = snap.PartialRules
				}
				initialSL := pos.InitialStopLoss
				if initialSL <= 0 {
					initialSL = pos.StopLoss
				}
				initialLots := pos.InitialLotSize
				if initialLots <= 0 {
					initialLots = pos.LotSize
				}
				slDone := pos.SLRuleStepDone
				if slDone == 0 && pos.BreakevenMovedAt != nil {
					slDone = 1
				}
				partialDone := pos.PartialRuleStepDone
				if partialDone == 0 && pos.PartialClosedAt != nil {
					partialDone = 1
				}
				openTracked = append(openTracked, dto.ConnectorTrackedPosition{
					Ticket:           pos.TicketNumber,
					Symbol:           pos.Symbol,
					Side:             strings.ToUpper(strings.TrimSpace(pos.Direction)),
					OpenPrice:        pos.OpenPrice,
					SignalEntryPrice: pos.SignalEntryPrice,
					InitialSL:        initialSL,
					InitialLots:      initialLots,
					CurrentLots:      pos.LotSize,
					SLStepDone:       slDone,
					PartialStepDone:  partialDone,
					SLRules:          slRules,
					PartialRules:     partialRules,
				})
			}
		}
	}

	s.checkConnectorUpdateNotification(account, clientType, effectiveVersion)

	return &dto.ConnectorHeartbeatResponse{
		ServerTime: now,
		LeaseTTL:   int(ConnectorLeaseTTL.Seconds()),
		Config: dto.ConnectorAccountConfig{
			AccountID:            account.ID,
			BrokerType:           account.BrokerType,
			Mode:                 account.Mode,
			RiskMode:             account.RiskMode,
			RiskPercent:          account.RiskPercent,
			RiskBasis:            account.EffectiveRiskBasis(),
			RiskBaseEquity:       account.RiskBaseEquity,
			LotSize:              account.LotSize,
			MaxDailyTrades:       account.MaxDailyTrades,
			MagicNumber:          account.ConnectorMagic,
			BreakevenEnabled:     account.BreakevenEnabled,
			BreakevenTriggerR:    account.BreakevenTriggerR,
			PartialCloseEnabled:  account.PartialCloseEnabled,
			PartialClosePercent:  account.PartialClosePercent,
			PartialCloseTriggerR: account.PartialCloseTriggerR,
			TargetRR:             account.TargetRR,
			SLRules:              account.EffectiveSLRules(),
			PartialRules:         account.EffectivePartialRules(),
			IsActive:             account.IsActive,
			IsFrozen:             account.IsFrozen,
		},
		OpenPositions: openTracked,
	}, nil
}

func (s *connectorService) PendingCommands(ctx context.Context, accountID string) ([]dto.ConnectorCommandResponse, error) {
	rows, err := s.repo.ListPendingCommands(ctx, accountID, s.clock())
	if err != nil {
		return nil, err
	}
	out := make([]dto.ConnectorCommandResponse, 0, len(rows))
	for i := range rows {
		out = append(out, toCommandResponse(&rows[i]))
	}
	return out, nil
}

func (s *connectorService) PollCommands(ctx context.Context, account *model.BrokerAccount, waitSeconds int) ([]dto.ConnectorCommandResponse, error) {
	if waitSeconds < 0 {
		waitSeconds = 0
	}
	if waitSeconds > ConnectorMaxPollSeconds {
		waitSeconds = ConnectorMaxPollSeconds
	}
	if waitSeconds == 0 {
		return s.PendingCommands(ctx, account.ID)
	}

	// Subscribe lebih dulu sebelum membaca antrean pending agar tidak ada celah
	// notifikasi sekaligus memangkas query DB per poll idle dari 2x menjadi 1x.
	ch, unsub := s.hub.Subscribe(account.ID)
	defer unsub()

	cmds, err := s.PendingCommands(ctx, account.ID)
	if err != nil || len(cmds) > 0 {
		return cmds, err
	}

	timer := time.NewTimer(time.Duration(waitSeconds) * time.Second)
	defer timer.Stop()

	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-timer.C:
		return []dto.ConnectorCommandResponse{}, nil
	case <-ch:
		return s.PendingCommands(ctx, account.ID)
	}
}

func (s *connectorService) AckCommand(ctx context.Context, account *model.BrokerAccount, cmdID, deviceID string) (*dto.ConnectorCommandResponse, error) {
	if err := s.RequireLocalConnector(ctx, account.UserID); err != nil {
		return nil, err
	}
	deviceID = strings.TrimSpace(deviceID)
	if deviceID == "" {
		return nil, fmt.Errorf("%w: header X-Device-Id wajib diisi", apperror.ErrBadRequest)
	}
	cmd, ok, err := s.repo.ClaimCommand(ctx, cmdID, account.ID, deviceID, s.clock())
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, fmt.Errorf("%w: perintah sudah diklaim atau kedaluwarsa", apperror.ErrAlreadyExists)
	}
	resp := toCommandResponse(cmd)
	return &resp, nil
}

func (s *connectorService) ReportCommand(ctx context.Context, account *model.BrokerAccount, cmdID string, req dto.ConnectorCommandReportRequest) error {
	cmd, err := s.repo.FindCommand(ctx, cmdID, account.ID)
	if err != nil {
		return err
	}

	rawResult, _ := json.Marshal(req)
	if err := s.repo.CompleteCommand(ctx, cmd.ID, account.ID, req.Status, string(rawResult)); err != nil {
		return err
	}

	if req.Status == model.ConnectorCmdRejected {
		reason := strings.TrimSpace(req.ErrorMessage)
		if reason == "" {
			reason = strings.TrimSpace(req.ErrorCode)
		}
		if reason == "" {
			reason = "order ditolak oleh broker lokal"
		}
		_ = s.repo.FailExecution(ctx, cmd.IdempotencyKey, reason)
		_ = s.repo.UpdateUserSignalRejected(ctx, cmd.UserID, cmd.SignalID, reason)
		return nil
	}

	// Status == EXECUTED untuk perintah OPEN: catat posisi resmi di tabel position.
	if cmd.Action != model.ConnectorActionOpen {
		return nil
	}

	var payload dto.ConnectorOpenPayload
	_ = json.Unmarshal([]byte(cmd.PayloadJSON), &payload)

	ticket := strings.TrimSpace(req.Ticket)
	if ticket == "" {
		return fmt.Errorf("%w: ticket broker wajib diisi saat status EXECUTED", apperror.ErrBadRequest)
	}

	// Idempoten: bila posisi untuk ticket ini sudah ada, jangan buat duplikat.
	if existing, findErr := s.repo.FindOpenPositionByTicket(ctx, account.ID, ticket); findErr == nil && existing != nil {
		return nil
	}

	openedAt := s.clock()
	if req.OpenedAt > 0 {
		openedAt = time.Unix(req.OpenedAt, 0).UTC()
	}
	sl := req.StopLoss
	if sl <= 0 {
		sl = payload.StopLoss
	}
	tp := req.TakeProfit
	if tp <= 0 {
		tp = payload.TakeProfit
	}
	openPrice := req.ExecutedPrice
	if openPrice <= 0 {
		openPrice = payload.EntryRef
	}
	lots := req.Lots
	if lots <= 0 {
		lots = payload.FixedLot
	}
	riskPct := req.RiskPercent
	if riskPct <= 0 {
		riskPct = payload.RiskPercent
	}

	effectiveRR := payload.EffectiveTargetRR
	if effectiveRR <= 0 {
		effectiveRR = account.EffectiveTargetRR()
	}
	if effectiveRR <= 0 && openPrice > 0 && sl > 0 && tp > 0 {
		if riskDist := math.Abs(openPrice - sl); riskDist > 0 {
			effectiveRR = math.Round((math.Abs(tp-openPrice)/riskDist)*100) / 100
		}
	}
	tmHash := strings.TrimSpace(payload.TradeMgmtHash)
	tmSnapshot := strings.TrimSpace(payload.TradeMgmtSnapshotJSON)
	if tmHash == "" || tmSnapshot == "" {
		resolved := model.ResolveAccountTradeManagement(account, nil)
		tmHash = resolved.Hash
		tmSnapshot = resolved.CanonicalJSON
	}

	posCurrency := ""
	if sess, sessErr := s.repo.FindSessionByAccount(ctx, account.ID); sessErr == nil && sess != nil {
		posCurrency = symmatch.NormalizeCurrency(sess.Currency)
	}
	if posCurrency == "" {
		if model.IsCryptoBrokerType(account.BrokerType) {
			posCurrency = "USDT"
		} else {
			posCurrency = "USD"
		}
	}

	pos := &model.Position{
		UserID:                account.UserID,
		BrokerAccountID:       account.ID,
		SourceSignalID:        cmd.SignalID,
		Symbol:                payload.Symbol,
		StrategyVersion:       payload.StrategyVersion,
		Htf:                   strings.ToUpper(strings.TrimSpace(payload.Htf)),
		Ltf:                   strings.ToUpper(strings.TrimSpace(payload.Ltf)),
		Direction:             payload.Side,
		TicketNumber:          ticket,
		LotSize:               lots,
		OpenPrice:             openPrice,
		SignalEntryPrice:      payload.EntryRef,
		StopLoss:              sl,
		TakeProfit:            tp,
		InitialStopLoss:       sl,
		InitialLotSize:        lots,
		EffectiveTargetRR:     effectiveRR,
		TradeMgmtHash:         tmHash,
		TradeMgmtSnapshotJSON: tmSnapshot,
		Currency:              posCurrency,
		RiskPercent:           riskPct,
		Status:                model.PositionStatusOpen,
		IsDryRun:              account.IsDryRun,
		OpenedAt:              openedAt,
	}
	if err := s.repo.CreatePosition(ctx, pos); err != nil {
		return err
	}

	dayKey := timezone.TradingDayKey(openedAt)
	_ = s.repo.IncrementAccountDailyTrade(ctx, account.UserID, account.ID, dayKey)
	_ = s.repo.UpdateUserSignalPosition(ctx, account.UserID, cmd.SignalID, pos.ID, account.ID)
	_ = s.repo.CompleteExecution(ctx, cmd.IdempotencyKey, pos.ID)
	if s.showcase != nil {
		s.showcase.OnPositionOpened(pos)
	}
	return nil
}

func (s *connectorService) IngestEvent(ctx context.Context, account *model.BrokerAccount, req dto.ConnectorEventRequest) (bool, error) {
	raw, _ := json.Marshal(req)
	inserted, err := s.repo.RecordEventIfNew(ctx, &model.ConnectorEventLog{
		BrokerAccountID: account.ID,
		EventKey:        strings.TrimSpace(req.EventKey),
		EventType:       req.EventType,
		PayloadJSON:     string(raw),
	})
	if err != nil {
		return false, err
	}
	if !inserted {
		// Duplikat retry dari konektor: balas sukses tanpa memproses ulang.
		return false, nil
	}

	pos, err := s.repo.FindOpenPositionByTicket(ctx, account.ID, strings.TrimSpace(req.Ticket))
	if err != nil {
		if errors.Is(err, apperror.ErrNotFound) {
			return true, nil
		}
		return false, err
	}

	occurredAt := s.clock()
	if req.OccurredAt > 0 {
		occurredAt = time.Unix(req.OccurredAt, 0).UTC()
	}

	switch req.EventType {
	case model.ConnectorEventBreakeven:
		if req.StopLoss > 0 {
			pos.StopLoss = req.StopLoss
		} else {
			pos.StopLoss = pos.OpenPrice
		}
		if pos.BreakevenMovedAt == nil {
			pos.BreakevenMovedAt = &occurredAt
		}
		pos.SLRuleStepDone++
		if err := s.repo.UpdatePosition(ctx, pos); err != nil {
			return true, err
		}
		if s.showcase != nil {
			s.showcase.OnPositionUpdated(pos, model.ConnectorEventBreakeven)
		}
		return true, nil

	case model.ConnectorEventPartialClose:
		// EA MT5 v1.22 mengirim PARTIAL_CLOSE dua kali untuk satu eksekusi parsial:
		// pertama dari EvaluateLocalProtection (tanpa profit) dan kedua dari OnTradeTransaction
		// (dengan DEAL_PROFIT). Jika lot sisa sudah cocok dengan state posisi saat ini, gabungkan
		// sebagai konfirmasi profit tanpa menggandakan PartialClosedLot & PartialRuleStepDone.
		isDuplicateDealConfirm := pos.PartialClosedAt != nil &&
			req.RemainingLots > 0 &&
			math.Abs(pos.LotSize-req.RemainingLots) < 1e-4

		if !isDuplicateDealConfirm {
			pos.PartialClosedAt = &occurredAt
			pos.PartialRuleStepDone++
			if req.PartialLot > 0 {
				pos.PartialClosedLot = math.Round((pos.PartialClosedLot+req.PartialLot)*10000) / 10000
			}
			if req.RemainingLots > 0 {
				pos.LotSize = req.RemainingLots
			} else if req.PartialLot > 0 && pos.LotSize > req.PartialLot {
				pos.LotSize = math.Round((pos.LotSize-req.PartialLot)*10000) / 10000
			}
		}
		if req.PartialPrice > 0 {
			pos.PartialClosePrice = req.PartialPrice
		}
		if req.PartialProfit != nil {
			prev := 0.0
			if pos.PartialClosedProfit != nil {
				prev = *pos.PartialClosedProfit
			}
			total := math.Round((prev+*req.PartialProfit)*100) / 100
			pos.PartialClosedProfit = &total
		}
		// MT4 menutup tiket lama dan menerbitkan tiket baru untuk sisa lot saat partial close.
		if nextTicket := strings.TrimSpace(req.NewTicket); nextTicket != "" && nextTicket != pos.TicketNumber {
			pos.TicketNumber = nextTicket
		}
		if err := s.repo.UpdatePosition(ctx, pos); err != nil {
			return true, err
		}
		if s.showcase != nil {
			s.showcase.OnPositionUpdated(pos, model.ConnectorEventPartialClose)
		}
		return true, nil

	case model.ConnectorEventClosedTP, model.ConnectorEventClosedSL, model.ConnectorEventClosedManual:
		_, closeErr := s.finalizeConnectorClose(ctx, account, pos, req.EventType, req.ExitPrice, req.ProfitLoss, occurredAt)
		return true, closeErr
	}

	return true, nil
}

func (s *connectorService) SyncPositions(ctx context.Context, account *model.BrokerAccount, req dto.ConnectorPositionsSyncRequest) (int, error) {
	openRows, err := s.repo.ListOpenPositionsByAccount(ctx, account.ID)
	if err != nil {
		return 0, err
	}
	if len(openRows) == 0 {
		return 0, nil
	}

	stillOpen := make(map[string]bool, len(req.OpenTickets))
	for _, t := range req.OpenTickets {
		stillOpen[strings.TrimSpace(t)] = true
	}
	closedSlicesByTicket := make(map[string][]dto.ConnectorClosedPositionItem, len(req.Closed))
	for _, item := range req.Closed {
		ticket := strings.TrimSpace(item.Ticket)
		if ticket == "" {
			continue
		}
		closedSlicesByTicket[ticket] = append(closedSlicesByTicket[ticket], item)
	}

	synced := 0
	serverNow := s.clock()
	for i := range openRows {
		pos := &openRows[i]
		if stillOpen[pos.TicketNumber] {
			continue
		}
		slices := closedSlicesByTicket[pos.TicketNumber]
		if len(slices) == 0 {
			// Jika posisi sudah tidak ada di daftar live broker dan berumur >= 5 menit
			// namun juga tidak muncul di jendela riwayat closed terbaru, tutup rekonsiliasi
			// sebagai CLOSED_MANUAL tanpa PnL agar tidak nyangkut OPEN selamanya maupun
			// merusak kuota win/loss harian.
			if !pos.OpenedAt.IsZero() && serverNow.Sub(pos.OpenedAt) >= 5*time.Minute {
				if closedNow, err := s.finalizeConnectorClose(ctx, account, pos, model.PositionStatusClosedManual, 0, 0, serverNow); err == nil && closedNow {
					synced++
				}
			}
			continue
		}
		// Urutkan slice berdasarkan waktu tutup agar deal penutup terakhir (bukan
		// partial close lebih awal) yang menentukan status akhir & exit_price.
		if len(slices) >= 2 {
			sort.SliceStable(slices, func(a, b int) bool {
				if slices[a].ClosedAt != slices[b].ClosedAt {
					return slices[a].ClosedAt < slices[b].ClosedAt
				}
				return syncCloseReasonPriority(slices[a].Reason) < syncCloseReasonPriority(slices[b].Reason)
			})
		}
		item := slices[len(slices)-1]
		profitLoss := item.ProfitLoss
		// Bila konektor sebelumnya offline sehingga event PARTIAL_CLOSE belum tercatat,
		// jumlahkan profit seluruh slice agar total PnL tidak kehilangan bagian partial.
		if len(slices) >= 2 && pos.PartialClosedProfit == nil {
			var total float64
			for _, sl := range slices {
				total += sl.ProfitLoss
			}
			profitLoss = math.Round(total*100) / 100
		}
		reason := item.Reason
		if reason == "" {
			reason = inferCloseStatus(pos, item.ExitPrice)
		}
		var closedAt time.Time
		if item.ClosedAt > 0 {
			closedAt = time.Unix(item.ClosedAt, 0).UTC()
		}
		if closedNow, err := s.finalizeConnectorClose(ctx, account, pos, reason, item.ExitPrice, profitLoss, closedAt); err == nil && closedNow {
			synced++
		}
	}
	return synced, nil
}

// finalizeConnectorClose menutup posisi konektor secara atomik lalu memperbarui
// kuota harian (win_count/loss_count) serta mengunci sisa hari WIB bila mencapai max_win_stop.
func (s *connectorService) finalizeConnectorClose(
	ctx context.Context,
	account *model.BrokerAccount,
	pos *model.Position,
	status string,
	exitPrice float64,
	profitLoss float64,
	reportedClosedAt time.Time,
) (bool, error) {
	serverNow := s.clock()
	closedAt := sanitizeConnectorCloseTime(reportedClosedAt, pos.OpenedAt, serverNow)
	applyConnectorClose(pos, status, exitPrice, profitLoss, closedAt)

	closedNow, err := s.repo.ClosePositionIfOpen(ctx, pos)
	if err != nil {
		return false, err
	}
	if !closedNow {
		return false, nil
	}

	if s.showcase != nil {
		s.showcase.OnPositionClosed(pos)
	}

	if s.snapshots != nil && s.candleFetcher != nil && pos.SourceSignalID != "" && pos.ClosedAt != nil {
		posCopy := *pos
		closedCopy := *pos.ClosedAt
		posCopy.ClosedAt = &closedCopy
		go s.recordClosedPositionSnapshot(posCopy)
	}

	pnlKnown := pos.ExitPrice != 0 || pos.ProfitLoss != 0
	if !pnlKnown {
		return true, nil
	}

	won := pos.ProfitLoss > 0 || (pos.ProfitLoss == 0 && pos.Status == model.PositionStatusClosedTP && pos.OutcomeR > 0)
	dayKey := timezone.TradingDayKey(serverNow)
	summary, err := s.repo.RecordAccountDailyOutcome(ctx, account.UserID, account.ID, dayKey, won)
	if err != nil {
		return true, nil
	}

	winLimit := account.EffectiveMaxWinStop()
	if account.MaxDailyTrades > 0 && winLimit > account.MaxDailyTrades {
		winLimit = account.MaxDailyTrades
	}
	if won && winLimit > 0 && summary != nil && summary.WinCount >= winLimit {
		reason := fmt.Sprintf("Target harian tercapai (%d win). Trading dihentikan hari ini.", winLimit)
		_ = s.repo.LockAccountDaily(ctx, account.UserID, account.ID, dayKey, reason)
	}
	return true, nil
}

func (s *connectorService) recordClosedPositionSnapshot(pos model.Position) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	htf := strings.TrimSpace(pos.Htf)
	ltf := strings.TrimSpace(pos.Ltf)
	var feed, canonical string
	if s.signalLookup != nil {
		if sig, err := s.signalLookup(ctx, pos.SourceSignalID); err == nil && sig != nil {
			if htf == "" {
				htf = strings.TrimSpace(sig.Htf)
			}
			if ltf == "" {
				ltf = strings.TrimSpace(sig.Ltf)
			}
			feed = sig.FeedSource
			canonical = sig.SetupCanonicalID
		}
	}
	_ = snapshot.EnsurePositionSnapshot(ctx, s.snapshots, s.candleFetcher, snapshot.PositionInput{
		SignalID:         pos.SourceSignalID,
		SetupCanonicalID: canonical,
		Symbol:           pos.Symbol,
		FeedSource:       feed,
		HTF:              htf,
		LTF:              ltf,
		OutcomeStatus:    pos.Status,
		OpenedAt:         pos.OpenedAt,
		ClosedAt:         *pos.ClosedAt,
	})
}

// sanitizeConnectorCloseTime menetralisir timestamp jam server broker (mis. MT5 UTC+2/+3)
// agar closed_at tidak melampaui waktu server maupun mendahului waktu buka posisi.
func sanitizeConnectorCloseTime(reported, openedAt, serverNow time.Time) time.Time {
	if reported.IsZero() {
		return serverNow
	}
	if reported.After(serverNow.Add(2 * time.Minute)) {
		return serverNow
	}
	if !openedAt.IsZero() && reported.Before(openedAt.Add(-time.Minute)) {
		return serverNow
	}
	return reported
}

func (s *connectorService) UpdateFCMToken(ctx context.Context, account *model.BrokerAccount, fcmToken string) error {
	return s.repo.UpdateSessionFCMToken(ctx, account.ID, strings.TrimSpace(fcmToken))
}

func (s *connectorService) CreateMT5Account(ctx context.Context, userID string, req dto.CreateMT5AccountRequest) (*dto.ConnectorTokenResponse, error) {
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
	if err := s.RequireLocalConnector(ctx, userID); err != nil {
		return nil, err
	}

	tier := effectiveTier(user, s.clock())
	limit := defaultAccountLimit(tier)
	if s.features != nil {
		raw := s.features.Feature(ctx, tier, model.FeatureAccountLimit, fmt.Sprintf("%d", limit))
		var parsed int
		if _, scanErr := fmt.Sscanf(strings.TrimSpace(raw), "%d", &parsed); scanErr == nil && parsed >= 0 {
			limit = parsed
		}
	}
	existingAccounts, err := s.accounts.ListByUser(ctx, userID)
	if err != nil {
		return nil, err
	}
	if len(existingAccounts) >= limit {
		return nil, fmt.Errorf("%w: batas akun untuk tier %s adalah %d", apperror.ErrForbidden, tier, limit)
	}

	mode := strings.TrimSpace(req.Mode)
	if mode == "" {
		if model.TierAllowsAutoExecute(tier) {
			mode = "auto"
		} else {
			mode = "manual"
		}
	}
	if mode == "auto" && !model.TierAllowsAutoExecute(tier) {
		return nil, fmt.Errorf("%w: mode otomatis hanya tersedia pada tier Plus ke atas", apperror.ErrForbidden)
	}

	riskMode := strings.TrimSpace(req.RiskMode)
	if riskMode == "" {
		riskMode = model.RiskModePercent
	}
	riskPercent := req.RiskPercent
	if riskPercent <= 0 {
		riskPercent = 0.5
	}
	lotSize := req.LotSize
	if lotSize <= 0 {
		lotSize = 0.01
	}
	riskBasis, riskBaseEquity, err := resolveRiskBasis(req.RiskBasis, req.RiskBaseEquity)
	if err != nil {
		return nil, err
	}
	tierMaxDaily := model.DefaultTierMaxDailyTrades(tier)
	if s.features != nil {
		raw := s.features.Feature(ctx, tier, model.FeatureMaxDailyTrades, fmt.Sprintf("%d", tierMaxDaily))
		var parsed int
		if _, scanErr := fmt.Sscanf(strings.TrimSpace(raw), "%d", &parsed); scanErr == nil && parsed >= -1 {
			tierMaxDaily = parsed
		}
	}
	maxDaily := req.MaxDailyTrades
	if maxDaily == 0 {
		if tierMaxDaily < 0 {
			maxDaily = model.UnlimitedMaxDailyTrades
		} else if tierMaxDaily > 0 {
			maxDaily = min(model.DefaultMaxDailyTrades, tierMaxDaily)
		} else {
			maxDaily = model.DefaultMaxDailyTrades
		}
	}
	if maxDaily != model.UnlimitedMaxDailyTrades && (maxDaily < model.MinMaxDailyTrades || maxDaily > model.MaxMaxDailyTrades) {
		return nil, fmt.Errorf("%w: batas trade per hari harus %d sampai %d atau -1 (tanpa batas)",
			apperror.ErrBadRequest, model.MinMaxDailyTrades, model.MaxMaxDailyTrades)
	}
	if maxDaily == model.UnlimitedMaxDailyTrades && tierMaxDaily >= 0 {
		return nil, fmt.Errorf("%w: tier %s maksimal %d trade per hari per akun",
			apperror.ErrForbidden, tier, tierMaxDaily)
	}
	if tierMaxDaily > 0 && maxDaily > tierMaxDaily {
		return nil, fmt.Errorf("%w: tier %s maksimal %d trade per hari per akun",
			apperror.ErrForbidden, tier, tierMaxDaily)
	}
	effectiveWinCap := maxDaily
	if tierMaxDaily == 0 {
		effectiveWinCap = 0
	} else if maxDaily == model.UnlimitedMaxDailyTrades {
		effectiveWinCap = model.MaxMaxDailyTrades
	} else if tierMaxDaily > 0 && tierMaxDaily < effectiveWinCap {
		effectiveWinCap = tierMaxDaily
	}
	maxWinStop, winErr := resolveMaxWinStop(req.MaxWinStop, user, effectiveWinCap)
	if winErr != nil {
		return nil, winErr
	}

	rawToken, err := generateConnectorToken()
	if err != nil {
		return nil, err
	}
	magic := generateUniqueMagic()
	isPropFirm := true
	if req.IsPropFirm != nil {
		isPropFirm = *req.IsPropFirm
	}

	brokerType := strings.ToLower(strings.TrimSpace(req.BrokerType))
	if brokerType == "" {
		brokerType = model.BrokerTypeMT5
	}
	if !model.IsMetaTraderBrokerType(brokerType) {
		return nil, fmt.Errorf("%w: tipe broker MetaTrader tidak sah", apperror.ErrBadRequest)
	}
	connectorType := model.ConnectorTypeMT5EA
	auditEvent := "account.create_mt5"
	if brokerType == model.BrokerTypeMT4 {
		connectorType = model.ConnectorTypeMT4EA
		auditEvent = "account.create_mt4"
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
		MaxDailyTrades:       maxDaily,
		MaxWinStop:           &maxWinStop,
		BreakevenTriggerR:    model.DefaultBreakevenTriggerR,
		PartialClosePercent:  model.DefaultPartialClosePercent,
		PartialCloseTriggerR: model.DefaultPartialCloseTriggerR,
		IsActive:             true,
		IsDryRun:             false,
		ExecutionVia:         model.ExecutionViaConnector,
		IsPropFirm:           isPropFirm,
		ConnectorType:        connectorType,
		ConnectorTokenHash:   HashConnectorToken(rawToken),
		ConnectorMagic:       magic,
	}
	if err := s.accounts.Create(ctx, account); err != nil {
		return nil, err
	}

	// Siapkan saklar metode (ILA 2.0 / 3.0) untuk seluruh pair watchlist yang sudah aktif.
	s.seedSaklarUntukLangganan(ctx, userID)

	if s.audit != nil {
		_ = s.audit.Record(ctx, &model.AuditLog{
			UserID:   userID,
			Event:    auditEvent,
			Entity:   "broker_account",
			EntityID: account.ID,
			Metadata: fmt.Sprintf(`{"broker_type":%q,"is_prop_firm":%t}`, brokerType, isPropFirm),
		})
	}

	health := BuildConnectorHealth(account, nil, s.clock())
	return &dto.ConnectorTokenResponse{
		Account: &dto.AccountResponse{
			ID:                   account.ID,
			BrokerType:           account.BrokerType,
			Label:                account.Label,
			Mode:                 account.Mode,
			RiskMode:             account.RiskMode,
			RiskPercent:          account.RiskPercent,
			RiskBasis:            account.EffectiveRiskBasis(),
			RiskBaseEquity:       account.RiskBaseEquity,
			LotSize:              account.LotSize,
			MaxDailyTrades:       account.MaxDailyTrades,
			BreakevenTriggerR:    account.BreakevenTriggerR,
			PartialClosePercent:  account.PartialClosePercent,
			PartialCloseTriggerR: account.PartialCloseTriggerR,
			IsActive:             account.IsActive,
			HasCredential:        true,
			ExecutionVia:         account.ExecutionVia,
			IsPropFirm:           account.IsPropFirm,
			ConnectorType:        account.ConnectorType,
			ConnectorMagic:       account.ConnectorMagic,
			ConnectorHealth:      &health,
		},
		AccountID:      account.ID,
		ConnectorToken: rawToken,
		MagicNumber:    magic,
	}, nil
}

func (s *connectorService) RotateConnectorToken(ctx context.Context, userID, accountID string) (*dto.ConnectorTokenResponse, error) {
	if err := s.RequireLocalConnector(ctx, userID); err != nil {
		return nil, err
	}
	account, err := s.repo.FindAccountByID(ctx, accountID)
	if err != nil {
		return nil, err
	}
	if account.UserID != userID {
		return nil, apperror.ErrNotFound
	}

	rawToken, err := generateConnectorToken()
	if err != nil {
		return nil, err
	}
	if account.ConnectorMagic == 0 && model.IsMetaTraderBrokerType(account.BrokerType) {
		account.ConnectorMagic = generateUniqueMagic()
	}
	account.ConnectorTokenHash = HashConnectorToken(rawToken)
	if err := s.repo.UpdateAccountConnectorFields(ctx, account); err != nil {
		return nil, err
	}
	// Hapus sesi lama agar perangkat lama tidak bisa memakai lease lama.
	_ = s.repo.DeleteSessionByAccount(ctx, account.ID)
	s.invalidateAccountCache(account.ID)

	return &dto.ConnectorTokenResponse{
		AccountID:      account.ID,
		ConnectorToken: rawToken,
		MagicNumber:    account.ConnectorMagic,
	}, nil
}

func (s *connectorService) BootstrapAccount(ctx context.Context, userID, accountID string) (*dto.ConnectorBootstrapResponse, error) {
	if err := s.RequireLocalConnector(ctx, userID); err != nil {
		return nil, err
	}
	account, err := s.repo.FindAccountByID(ctx, accountID)
	if err != nil {
		return nil, err
	}
	if account.UserID != userID {
		return nil, apperror.ErrNotFound
	}
	if account.BrokerType != "ctrader" && account.BrokerType != "matchtrader" {
		return nil, fmt.Errorf("%w: sinkronisasi otomatis hanya untuk akun cTrader dan Match-Trader", apperror.ErrBadRequest)
	}
	if s.credentials == nil || s.keyring == nil {
		return nil, fmt.Errorf("%w: layanan kredensial belum siap", apperror.ErrInternalServer)
	}

	blob, err := s.credentials.FindByAccount(ctx, account.ID)
	if err != nil {
		return nil, err
	}
	plaintext, err := s.keyring.Open(cryptox.Envelope{
		UserKeyWrapped: blob.UserKeyWrapped,
		UserKeyNonce:   blob.UserKeyNonce,
		Ciphertext:     blob.Ciphertext,
		Nonce:          blob.Nonce,
		KeyVersion:     blob.KeyVersion,
	}, []byte(blob.BrokerAccountID))
	if err != nil {
		return nil, fmt.Errorf("membuka kredensial akun: %w", err)
	}

	var creds broker.Credentials
	if err := json.Unmarshal(plaintext, &creds); err != nil {
		return nil, fmt.Errorf("format kredensial akun tidak sah: %w", err)
	}

	rawToken, err := generateConnectorToken()
	if err != nil {
		return nil, err
	}
	account.ConnectorTokenHash = HashConnectorToken(rawToken)
	// Otomatis alihkan akun yang masih mode cloud ke jalur konektor lokal:
	// akun biasa memakai cadangan server otomatis, sedangkan akun Prop Firm
	// default ketat (tanpa cadangan server) agar IP tidak loncat saat perangkat offline.
	if account.ExecutionVia == "" || account.ExecutionVia == model.ExecutionViaCloud {
		if account.IsPropFirm {
			account.ExecutionVia = model.ExecutionViaConnector
		} else {
			account.ExecutionVia = model.ExecutionViaConnectorFallbackCloud
		}
	}
	if err := s.repo.UpdateAccountConnectorFields(ctx, account); err != nil {
		return nil, err
	}
	_ = s.repo.DeleteSessionByAccount(ctx, account.ID)
	s.invalidateAccountCache(account.ID)

	if s.audit != nil {
		_ = s.audit.Record(ctx, &model.AuditLog{
			UserID:   userID,
			Event:    "connector.bootstrap",
			Entity:   "broker_account",
			EntityID: account.ID,
			Metadata: fmt.Sprintf(`{"broker_type":%q}`, account.BrokerType),
		})
	}

	resp := &dto.ConnectorBootstrapResponse{
		AccountID:      account.ID,
		Label:          account.Label,
		BrokerType:     account.BrokerType,
		ConnectorToken: rawToken,
	}

	switch account.BrokerType {
	case "matchtrader":
		resp.MatchTraderToken = creds.Token
		resp.MatchTraderBaseURL = creds.Server
	case "ctrader":
		var ctID string
		if creds.Extra != nil {
			ctID = strings.TrimSpace(creds.Extra["ctid_trader_account_id"])
		}
		if ctID == "" {
			ctID = strings.TrimSpace(account.ExternalAccountID)
		}
		if ctID == "" {
			ctID = strings.TrimSpace(creds.Login)
		}
		resp.CTraderAccountID = ctID
		resp.CTraderAccessToken = creds.Token
		if creds.Extra != nil {
			resp.CTraderRefreshToken = strings.TrimSpace(creds.Extra["refresh_token"])
			resp.CTraderLive = strings.EqualFold(strings.TrimSpace(creds.Extra["live"]), "true")
			resp.CTraderClientID = strings.TrimSpace(creds.Extra["client_id"])
			resp.CTraderClientSecret = strings.TrimSpace(creds.Extra["client_secret"])
		}
		if resp.CTraderClientID == "" {
			resp.CTraderClientID = s.ctraderClientID
		}
		if resp.CTraderClientSecret == "" {
			resp.CTraderClientSecret = s.ctraderClientSecret
		}
	}

	return resp, nil
}

func (s *connectorService) DisconnectSession(ctx context.Context, userID, accountID string) error {
	account, err := s.repo.FindAccountByID(ctx, accountID)
	if err != nil {
		return err
	}
	if account.UserID != userID {
		return apperror.ErrNotFound
	}
	s.invalidateAccountCache(account.ID)
	return s.repo.DeleteSessionByAccount(ctx, account.ID)
}

func (s *connectorService) UpdateExecutionMode(ctx context.Context, userID, accountID string, req dto.UpdateExecutionModeRequest) (*dto.ConnectorHealthResponse, error) {
	account, err := s.repo.FindAccountByID(ctx, accountID)
	if err != nil {
		return nil, err
	}
	if account.UserID != userID {
		return nil, apperror.ErrNotFound
	}

	if req.ExecutionVia != nil {
		via := strings.TrimSpace(*req.ExecutionVia)
		if via != model.ExecutionViaCloud {
			if err := s.RequireLocalConnector(ctx, userID); err != nil {
				return nil, err
			}
		}
		if model.IsMetaTraderBrokerType(account.BrokerType) && via != model.ExecutionViaConnector {
			return nil, fmt.Errorf("%w: akun MetaTrader wajib menggunakan jalur konektor EA", apperror.ErrBadRequest)
		}
		account.ExecutionVia = via
	}
	if req.IsPropFirm != nil {
		account.IsPropFirm = *req.IsPropFirm
		// Saat akun baru ditandai Prop Firm tanpa memilih jalur eksplisit,
		// matikan cadangan server otomatis agar IP eksekusi tidak berubah tiba-tiba.
		if req.ExecutionVia == nil && account.IsPropFirm && account.ExecutionVia == model.ExecutionViaConnectorFallbackCloud {
			account.ExecutionVia = model.ExecutionViaConnector
		}
	}
	if err := s.repo.UpdateAccountConnectorFields(ctx, account); err != nil {
		return nil, err
	}
	s.invalidateAccountCache(account.ID)

	sess, _ := s.repo.FindSessionByAccount(ctx, account.ID)
	health := BuildConnectorHealth(account, sess, s.clock())
	return &health, nil
}

func (s *connectorService) GetHealth(ctx context.Context, userID, accountID string) (*dto.ConnectorHealthResponse, error) {
	account, err := s.repo.FindAccountByID(ctx, accountID)
	if err != nil {
		return nil, err
	}
	if account.UserID != userID {
		return nil, apperror.ErrNotFound
	}
	sess, err := s.repo.FindSessionByAccount(ctx, account.ID)
	if err != nil && !errors.Is(err, apperror.ErrNotFound) {
		return nil, err
	}
	health := BuildConnectorHealth(account, sess, s.clock())
	if s.vpsHealth != nil {
		if slotHealth, err := s.vpsHealth.GetSlotHealthByAccount(ctx, account.ID); err == nil && slotHealth != nil {
			health.ManagedVPS = slotHealth
		}
	}
	if entry, ok := s.latestConnectorManifestEntry(health.ClientType); ok && entry.Version != "" {
		health.LatestVersion = entry.Version
		if health.ManagedVPS == nil && isConnectorVersionOutdated(health.ClientVersion, entry.Version) {
			health.UpdateAvailable = true
		}
	}
	return &health, nil
}

func manifestKeyForClientType(clientType string) string {
	switch strings.ToLower(strings.TrimSpace(clientType)) {
	case "desktop":
		return "desktop_win"
	case "mt5_ea":
		return "mt5_ea"
	case "mt4_ea":
		return "mt4_ea"
	case "android":
		return "android_apk"
	default:
		return ""
	}
}

func parseConnectorSemver(raw string) [3]int {
	s := strings.TrimSpace(strings.TrimPrefix(strings.ToLower(raw), "v"))
	if idx := strings.IndexAny(s, "-+"); idx >= 0 {
		s = s[:idx]
	}
	parts := strings.Split(s, ".")
	var out [3]int
	for i := 0; i < len(parts) && i < 3; i++ {
		if n, err := strconv.Atoi(strings.TrimSpace(parts[i])); err == nil && n > 0 {
			out[i] = n
		}
	}
	return out
}

func isConnectorVersionOutdated(current, latest string) bool {
	latest = strings.TrimSpace(latest)
	if latest == "" {
		return false
	}
	curLower := strings.ToLower(strings.TrimSpace(current))
	// Terminal Managed VPS diperbarui otomatis oleh server, bukan oleh user.
	if strings.Contains(curLower, "-vps") {
		return false
	}
	if curLower == "" {
		return true
	}
	pc := parseConnectorSemver(curLower)
	pl := parseConnectorSemver(latest)
	for i := 0; i < 3; i++ {
		if pc[i] != pl[i] {
			return pc[i] < pl[i]
		}
	}
	return false
}

func (s *connectorService) latestConnectorManifestEntry(clientType string) (connectorManifestEntry, bool) {
	key := manifestKeyForClientType(clientType)
	if key == "" || s.updateDownloadsDir == "" {
		return connectorManifestEntry{}, false
	}
	now := s.clock()
	s.manifestMu.RLock()
	if s.manifestCache != nil && now.Before(s.manifestCacheUntil) {
		entry, ok := s.manifestCache[key]
		s.manifestMu.RUnlock()
		return entry, ok
	}
	s.manifestMu.RUnlock()

	raw, err := os.ReadFile(filepath.Join(s.updateDownloadsDir, "manifest.json"))
	if err != nil {
		return connectorManifestEntry{}, false
	}
	var parsed map[string]connectorManifestEntry
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return connectorManifestEntry{}, false
	}

	s.manifestMu.Lock()
	s.manifestCache = parsed
	s.manifestCacheUntil = now.Add(60 * time.Second)
	entry, ok := parsed[key]
	s.manifestMu.Unlock()
	return entry, ok
}

func (s *connectorService) checkConnectorUpdateNotification(account *model.BrokerAccount, clientType, currentVersion string) {
	if account == nil || s.updateDownloadsDir == "" {
		return
	}
	entry, ok := s.latestConnectorManifestEntry(clientType)
	if !ok || !isConnectorVersionOutdated(currentVersion, entry.Version) {
		return
	}

	dedupKey := fmt.Sprintf("connector-update:%s:%s:%s", account.UserID, clientType, entry.Version)
	s.manifestMu.Lock()
	if s.updateAlerted[dedupKey] {
		s.manifestMu.Unlock()
		return
	}
	s.updateAlerted[dedupKey] = true
	s.manifestMu.Unlock()

	userID := account.UserID
	label := strings.TrimSpace(account.Label)
	latestVer := strings.TrimSpace(entry.Version)
	notes := strings.TrimSpace(entry.Notes)

	go s.deliverConnectorUpdateNotification(userID, label, clientType, currentVersion, latestVer, notes, dedupKey)
}

func (s *connectorService) deliverConnectorUpdateNotification(userID, accountLabel, clientType, currentVer, latestVer, notes, dedupKey string) {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	if s.updateNotifRepo != nil {
		claimed, err := s.updateNotifRepo.ClaimMessage(ctx, userID, "connector_update", dedupKey)
		if err != nil || !claimed {
			return
		}
	}

	productName := "ILA Platform Desktop"
	actionHint := "Buka aplikasi Desktop lalu klik Pasang Update (atau unduh versi terbaru di halaman Akun) agar sinkronisasi posisi tutup tetap akurat."
	if clientType == "mt5_ea" {
		productName = "EA MT5 (ILAConnector.ex5)"
		actionHint = "Buka ILA Desktop untuk auto-update EA MT5, atau unduh ulang ILAConnector.ex5 di halaman Akun lalu pasang ulang di MetaTrader 5."
	}

	title := fmt.Sprintf("Update %s v%s Tersedia", productName, latestVer)
	body := fmt.Sprintf("Akun %s masih memakai versi lama (v%s). %s", accountLabel, currentVer, actionHint)
	if accountLabel == "" {
		body = fmt.Sprintf("Konektor Anda masih memakai versi lama (v%s). %s", currentVer, actionHint)
	}

	// 1. Kirim notifikasi langsung ke aplikasi Desktop / Android via WebSocket konektor.
	s.BroadcastAlert(userID, connector.AlertEvent{
		Title: title,
		Body:  body,
		Level: "info",
		URL:   "/app/akun",
		Tag:   "update:" + clientType + ":" + latestVer,
	})

	// 2. Kirim pengingat ke Telegram user bila sudah terhubung.
	var tgErr error
	if s.updateTelegram != nil && s.users != nil {
		if user, uErr := s.users.FindByID(ctx, userID); uErr == nil && user != nil && user.TelegramChatID != nil && strings.TrimSpace(*user.TelegramChatID) != "" {
			chatID := strings.TrimSpace(*user.TelegramChatID)
			var lines []string
			lines = append(lines, fmt.Sprintf("🔄 <b>%s</b>", html.EscapeString(title)))
			if accountLabel != "" {
				lines = append(lines, fmt.Sprintf("Akun: <b>%s</b> (versi saat ini: v%s)", html.EscapeString(accountLabel), html.EscapeString(currentVer)))
			} else {
				lines = append(lines, fmt.Sprintf("Versi saat ini: v%s", html.EscapeString(currentVer)))
			}
			if notes != "" {
				lines = append(lines, fmt.Sprintf("Perubahan: %s", html.EscapeString(notes)))
			}
			lines = append(lines, html.EscapeString(actionHint))

			msg := telegram.Message{
				Text: strings.Join(lines, "\n"),
				Key:  dedupKey,
			}
			if s.updateAppURL != "" {
				msg.Buttons = [][]telegram.InlineButton{{
					{Text: "Buka Halaman Akun", URL: s.updateAppURL + "/app/akun"},
				}}
			}
			tgErr = s.updateTelegram.SendMessage(ctx, chatID, msg)
		}
	}

	if s.updateNotifRepo != nil {
		if tgErr != nil {
			_ = s.updateNotifRepo.MarkMessageFailed(ctx, dedupKey, tgErr.Error())
		} else {
			_ = s.updateNotifRepo.MarkMessageSent(ctx, dedupKey)
		}
	}
}

// SetConnectorVPSHealthReader memasang pembaca status Managed VPS pada ConnectorService.
func SetConnectorVPSHealthReader(svc ConnectorService, reader VPSSlotHealthReader) {
	if cs, ok := svc.(*connectorService); ok {
		cs.vpsHealth = reader
	}
}

func (s *connectorService) BuildMT5SetContent(ctx context.Context, userID, accountID, rawToken, serverURL string) (string, string, error) {
	if err := s.RequireLocalConnector(ctx, userID); err != nil {
		return "", "", err
	}
	account, err := s.repo.FindAccountByID(ctx, accountID)
	if err != nil {
		return "", "", err
	}
	if account.UserID != userID {
		return "", "", apperror.ErrNotFound
	}
	if strings.TrimSpace(serverURL) == "" {
		serverURL = "https://api.ilatrading.com"
	}
	if strings.TrimSpace(rawToken) == "" {
		rawToken = "TEMPEL_TOKEN_KONEKTOR_ANDA"
	}
	safeLabel := sanitizeFilename(account.Label)
	platformTag := "MT5"
	if account.BrokerType == model.BrokerTypeMT4 {
		platformTag = "MT4"
	}
	if safeLabel == "" {
		safeLabel = strings.ToLower(platformTag)
	}
	content := fmt.Sprintf(
		"; ILA Platform %s Connector Config (%s)\r\nInpConnectorToken=%s\r\nInpServerURL=%s\r\nInpMagicNumber=%d\r\nInpMaxJitterMs=1500\r\nInpAllowCustomPrefixSuffix=true\r\nInpAutoLocalBridge=true\r\n",
		platformTag,
		account.Label,
		strings.TrimSpace(rawToken),
		strings.TrimRight(strings.TrimSpace(serverURL), "/"),
		account.ConnectorMagic,
	)
	return fmt.Sprintf("ila-%s.set", safeLabel), content, nil
}

func (s *connectorService) Notify(accountID string) {
	s.hub.Notify(accountID)
}

func (s *connectorService) Subscribe(accountID string) (<-chan struct{}, func()) {
	return s.hub.Subscribe(accountID)
}

func (s *connectorService) BroadcastAlert(userID string, ev connector.AlertEvent) {
	s.hub.BroadcastAlert(userID, ev)
}

func (s *connectorService) SubscribeAlerts(userID string) (<-chan connector.AlertEvent, func()) {
	return s.hub.SubscribeAlerts(userID)
}

func toCommandResponse(cmd *model.ConnectorCommand) dto.ConnectorCommandResponse {
	var payload any
	if err := json.Unmarshal([]byte(cmd.PayloadJSON), &payload); err != nil {
		payload = cmd.PayloadJSON
	}
	return dto.ConnectorCommandResponse{
		CommandID:      cmd.ID,
		IdempotencyKey: cmd.IdempotencyKey,
		SignalID:       cmd.SignalID,
		Action:         cmd.Action,
		Payload:        payload,
		ExpiresAt:      cmd.ExpiresAt,
		CreatedAt:      cmd.CreatedAt,
	}
}

func normalizeConnectorClientType(clientType, brokerType string) string {
	switch strings.ToLower(strings.TrimSpace(clientType)) {
	case model.ConnectorTypeMT5EA:
		return model.ConnectorTypeMT5EA
	case model.ConnectorTypeMT4EA:
		return model.ConnectorTypeMT4EA
	case model.ConnectorTypeDesktop:
		return model.ConnectorTypeDesktop
	case model.ConnectorTypeAndroid:
		return model.ConnectorTypeAndroid
	default:
		if brokerType == model.BrokerTypeMT4 {
			return model.ConnectorTypeMT4EA
		}
		if brokerType == model.BrokerTypeMT5 {
			return model.ConnectorTypeMT5EA
		}
		return model.ConnectorTypeDesktop
	}
}

func applyConnectorClose(pos *model.Position, status string, exitPrice, profitLoss float64, closedAt time.Time) {
	pos.Status = status
	if exitPrice > 0 {
		pos.ExitPrice = exitPrice
	}
	// Total PnL menggabungkan profit partial close bila sebelumnya sudah terpisah.
	if pos.PartialClosedProfit != nil && math.Abs(profitLoss) > 0 {
		pos.ProfitLoss = math.Round((*pos.PartialClosedProfit+profitLoss)*100) / 100
	} else {
		pos.ProfitLoss = math.Round(profitLoss*100) / 100
	}
	pos.ClosedAt = &closedAt

	slRef := pos.InitialStopLoss
	if slRef <= 0 {
		slRef = pos.StopLoss
	}
	riskDist := math.Abs(pos.OpenPrice - slRef)
	if riskDist > 0 && pos.ExitPrice > 0 {
		dir := 1.0
		if strings.EqualFold(pos.Direction, "SELL") {
			dir = -1.0
		}
		// Bila pernah terjadi partial close, gabungkan jarak harga partial dan sisa lot
		// secara tertimbang terhadap lot awal agar OutcomeR mencerminkan hasil total.
		initLot := pos.InitialLotSize
		if initLot <= 0 {
			initLot = pos.PartialClosedLot + pos.LotSize
		}
		if pos.PartialClosedLot > 0 && pos.PartialClosePrice > 0 && initLot > 0 {
			remLot := initLot - pos.PartialClosedLot
			if remLot < 0 {
				remLot = 0
			}
			weightedMove := (pos.PartialClosedLot*(pos.PartialClosePrice-pos.OpenPrice)*dir +
				remLot*(pos.ExitPrice-pos.OpenPrice)*dir) / initLot
			pos.OutcomeR = math.Round((weightedMove/riskDist)*100) / 100
		} else {
			pos.OutcomeR = math.Round(((pos.ExitPrice-pos.OpenPrice)*dir/riskDist)*100) / 100
		}
	}
}

func syncCloseReasonPriority(reason string) int {
	switch reason {
	case model.PositionStatusClosedTP, model.PositionStatusClosedSL:
		return 2
	case model.PositionStatusClosedManual:
		return 1
	default:
		return 0
	}
}

func inferCloseStatus(pos *model.Position, exitPrice float64) string {
	if exitPrice <= 0 {
		return model.PositionStatusClosedManual
	}
	tol := math.Abs(pos.OpenPrice-pos.StopLoss) * 0.15
	if tol <= 0 {
		tol = 0.0005 * exitPrice
	}
	if pos.TakeProfit > 0 && math.Abs(exitPrice-pos.TakeProfit) <= tol {
		return model.PositionStatusClosedTP
	}
	if pos.StopLoss > 0 && math.Abs(exitPrice-pos.StopLoss) <= tol {
		return model.PositionStatusClosedSL
	}
	return model.PositionStatusClosedManual
}

func sanitizeFilename(raw string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(strings.TrimSpace(raw)) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		} else if r == ' ' || r == '-' || r == '_' {
			b.WriteRune('-')
		}
	}
	return strings.Trim(b.String(), "-")
}
