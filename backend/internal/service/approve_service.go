package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"

	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/runner"
	"ila/backend/pkg/apperror"
)

// ApprovalTokenTTL adalah masa berlaku token deep-link konfirmasi entry.
// Lebih pendek daripada TTL sinyal agar tidak ada tautan basi yang tersisa.
const ApprovalTokenTTL = 5 * time.Minute

// ApproveResult adalah jawaban halaman konfirmasi setelah tombol ditekan.
type ApproveResult struct {
	SignalID string `json:"signal_id"`
	Status   string `json:"status"`
	Message  string `json:"message"`
}

// ApproveService memvalidasi token konfirmasi lalu meneruskan eksekusi.
//
// Seluruh syarat trading diperiksa ulang di Runner, bukan di sini: keadaan
// bisa berubah antara halaman dirender dan tombol ditekan (plans/13 §4.6).
type ApproveService interface {
	// Resolve menampilkan detail sinyal untuk halaman konfirmasi.
	Resolve(ctx context.Context, userID, rawToken string) (*ApprovePreview, error)
	// Confirm memakai token lalu meminta Runner mengeksekusi.
	// Argumen opsional brokerAccountID menentukan akun target saat user memiliki lebih dari satu akun aktif.
	Confirm(ctx context.Context, userID, rawToken string, brokerAccountID ...string) (*ApproveResult, error)
	// Decline menandai sinyal dilewati user.
	Decline(ctx context.Context, userID, rawToken string) (*ApproveResult, error)
	// Issue menerbitkan token konfirmasi baru untuk tombol di dashboard.
	//
	// Tanpa ini, aksi konfirmasi hanya bisa dilakukan lewat tautan Telegram,
	// padahal user yang melihat peluang di dashboard butuh tombol yang sama.
	Issue(ctx context.Context, userID, signalID string, brokerAccountID ...string) (*ApproveIssue, error)
}

// ApproveIssue adalah token baru beserta ringkasan kelayakannya.
//
// CanConfirm ikut dikirim supaya UI bisa langsung menonaktifkan tombol beserta
// alasannya, tanpa perlu satu permintaan lagi.
type ApproveIssue struct {
	Token         string    `json:"token"`
	ExpiresAt     time.Time `json:"expires_at"`
	CanConfirm    bool      `json:"can_confirm"`
	BlockedReason string    `json:"blocked_reason,omitempty"`
}

// ApprovePreview adalah ringkasan yang ditampilkan sebelum konfirmasi.
type ApprovePreview struct {
	SignalID           string    `json:"signal_id"`
	Symbol             string    `json:"symbol"`
	Direction          string    `json:"direction"`
	StrategyVersion    string    `json:"strategy_version"`
	EntryPrice         float64   `json:"entry_price"`
	StopLoss           float64   `json:"stop_loss"`
	TakeProfit         float64   `json:"take_profit"`
	RiskReward         float64   `json:"risk_reward"`
	ExpiresAt          time.Time `json:"expires_at"`
	BrokerAccountID    string    `json:"broker_account_id"`
	EligibleAccountIDs []string  `json:"eligible_account_ids,omitempty"`
	CanConfirm         bool      `json:"can_confirm"`
	BlockedReason      string    `json:"blocked_reason,omitempty"`
}

// ApprovalRunner adalah operasi Runner yang dipanggil backend-api.
type ApprovalRunner interface {
	Approve(ctx context.Context, userID, signalID, accountID string) (string, error)
	Skip(ctx context.Context, userID, signalID string) error
}

// ApprovalTokenRepository mengelola token konfirmasi.
type ApprovalTokenStore interface {
	FindByHash(ctx context.Context, hash string) (*model.ApprovalToken, error)
	MarkUsed(ctx context.Context, id string, at time.Time) error
	// Create menyimpan token baru untuk konfirmasi dari dashboard.
	Create(ctx context.Context, token *model.ApprovalToken) error
}

// UserSignalStore membaca status sinyal per user.
type UserSignalStore interface {
	FindUserSignal(ctx context.Context, userID, signalID string) (*model.UserSignal, error)
}

type executionFinder interface {
	FindExecution(ctx context.Context, key string) (*model.ExecutionRecord, error)
}

// SignalStore membaca sinyal.
type SignalStore interface {
	FindSignal(ctx context.Context, signalID string) (*model.Signal, error)
}

// AuditRecorder mencatat keputusan user.
type AuditRecorder interface {
	Record(ctx context.Context, entry *model.AuditLog) error
}

type approveService struct {
	tokens     ApprovalTokenStore
	users      UserSignalStore
	signals    SignalStore
	audit      AuditRecorder
	runner     ApprovalRunner
	timeframes repository.AccountPairTimeframeRepository
	accounts   switchAccountReader
	clock      func() time.Time
}

// SetApproveAccountFallback menyuntikkan pembaca akun & timeframe agar konfirmasi
// manual tetap bisa menemukan akun broker aktif yang baru menyalakan cycle
// setelah sinyal terbit (baris user_signal belum ada).
func SetApproveAccountFallback(
	svc ApproveService,
	timeframes repository.AccountPairTimeframeRepository,
	accounts switchAccountReader,
) {
	if impl, ok := svc.(*approveService); ok && impl != nil {
		impl.timeframes = timeframes
		impl.accounts = accounts
	}
}

// NewApproveService merangkai layanan konfirmasi entry.
func NewApproveService(
	tokens ApprovalTokenStore,
	users UserSignalStore,
	signals SignalStore,
	audit AuditRecorder,
	runner ApprovalRunner,
) ApproveService {
	return &approveService{
		tokens:  tokens,
		users:   users,
		signals: signals,
		audit:   audit,
		runner:  runner,
		clock:   func() time.Time { return time.Now().UTC() },
	}
}

// HashApprovalToken menghasilkan hash yang disimpan untuk verifikasi.
func HashApprovalToken(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

func (s *approveService) Resolve(ctx context.Context, userID, rawToken string) (*ApprovePreview, error) {
	_, signal, err := s.validate(ctx, userID, rawToken)
	if err != nil {
		return nil, err
	}

	eligibleIDs := s.eligibleRemainingAccountIDs(ctx, userID, signal)
	preview := &ApprovePreview{
		SignalID:           signal.SignalID,
		Symbol:             signal.Symbol,
		Direction:          signal.Direction,
		StrategyVersion:    signal.StrategyVersion,
		EntryPrice:         signal.EntryPrice,
		StopLoss:           signal.StopLoss,
		TakeProfit:         signal.TakeProfit,
		RiskReward:         signal.RiskReward,
		ExpiresAt:          signal.ExpiresAt,
		BrokerAccountID:    s.resolveAccountID(ctx, userID, signal, ""),
		EligibleAccountIDs: eligibleIDs,
	}

	// Alasan penolakan non-aktif selalu ditampilkan, bukan dibiarkan kosong.
	if reason := s.blockedReason(ctx, userID, signal, preview.BrokerAccountID); reason != "" {
		preview.CanConfirm = false
		preview.BlockedReason = reason
	} else {
		preview.CanConfirm = true
	}

	return preview, nil
}

func (s *approveService) Confirm(ctx context.Context, userID, rawToken string, brokerAccountID ...string) (*ApproveResult, error) {
	token, signal, err := s.validate(ctx, userID, rawToken)
	if err != nil {
		return nil, err
	}

	preferred := firstNonBlank(brokerAccountID...)
	if preferred != "" {
		if err := s.verifyOwnedActiveAccount(ctx, userID, preferred); err != nil {
			return nil, errors.Join(apperror.ErrConflict, err)
		}
	}

	accountID := s.resolveAccountID(ctx, userID, signal, preferred)
	if reason := s.blockedReason(ctx, userID, signal, accountID); reason != "" {
		return nil, errors.Join(apperror.ErrConflict, errors.New(reason))
	}

	if accountID == "" {
		return nil, errors.Join(apperror.ErrConflict, errors.New("Akun broker belum terhubung atau kredensial tidak valid."))
	}

	// Token dipakai lebih dulu: bila eksekusi gagal, tautan tetap tidak bisa
	// dipakai ulang. Kegagalan dicatat, bukan diulang otomatis.
	if err := s.tokens.MarkUsed(ctx, token.ID, s.clock()); err != nil {
		return nil, err
	}

	reason, runErr := s.runner.Approve(ctx, userID, signal.SignalID, accountID)
	if runErr != nil {
		return nil, runErr
	}

	s.recordAudit(ctx, userID, signal.SignalID, "signal.approve", reason)

	if reason != "" {
		return &ApproveResult{
			SignalID: signal.SignalID,
			Status:   model.SignalStatusRejected,
			Message:  reason,
		}, nil
	}

	return &ApproveResult{
		SignalID: signal.SignalID,
		Status:   model.SignalStatusConsumed,
		Message:  "Eksekusi terkirim. Status akhir mengikuti broker.",
	}, nil
}

func (s *approveService) Decline(ctx context.Context, userID, rawToken string) (*ApproveResult, error) {
	token, signal, err := s.validate(ctx, userID, rawToken)
	if err != nil {
		return nil, err
	}

	if err := s.tokens.MarkUsed(ctx, token.ID, s.clock()); err != nil {
		return nil, err
	}

	if err := s.runner.Skip(ctx, userID, signal.SignalID); err != nil {
		return nil, err
	}

	s.recordAudit(ctx, userID, signal.SignalID, "signal.skip", "dilewati user")

	return &ApproveResult{
		SignalID: signal.SignalID,
		Status:   model.SignalStatusSkipped,
		Message:  "Sinyal dilewati. Kuota harian tidak terpakai.",
	}, nil
}

// Issue menerbitkan token konfirmasi untuk tombol dashboard.
//
// Token tetap dipakai sebagai satu-satunya jalan konfirmasi, sehingga tombol di
// dashboard dan tautan Telegram memakai alur yang sama — termasuk pemeriksaan
// ulang seluruh syarat trading saat tombol benar-benar ditekan.
//
// Token tidak diterbitkan bila syaratnya sudah pasti gugur (mis. sinyal
// kedaluwarsa): membiarkan UI menampilkan tombol yang pasti gagal hanya
// menyesatkan. Alasan penolakan dikembalikan agar bisa ditampilkan.
func (s *approveService) Issue(ctx context.Context, userID, signalID string, brokerAccountID ...string) (*ApproveIssue, error) {
	signal, err := s.signals.FindSignal(ctx, signalID)
	if err != nil {
		return nil, err
	}

	preferred := firstNonBlank(brokerAccountID...)
	if preferred != "" {
		if accErr := s.verifyOwnedActiveAccount(ctx, userID, preferred); accErr != nil {
			return &ApproveIssue{CanConfirm: false, BlockedReason: accErr.Error()}, nil
		}
	}

	targetAccountID := s.resolveAccountID(ctx, userID, signal, preferred)
	if reason := s.blockedReason(ctx, userID, signal, targetAccountID); reason != "" {
		// Tetap terbitkan token khusus untuk aksi Lewati (Decline) selama sinyal
		// masih aktif dan belum dilewati/dibatalkan; Confirm tetap memeriksa ulang
		// blockedReason sehingga eksekusi pada akun terblokir tetap ditolak.
		if !s.canSkipSignal(ctx, userID, signal) {
			return &ApproveIssue{CanConfirm: false, BlockedReason: reason}, nil
		}
		raw, hash, err := newApprovalTokenPair()
		if err != nil {
			return nil, err
		}
		expiresAt := s.clock().Add(ApprovalTokenTTL)
		record := &model.ApprovalToken{
			TokenHash: hash,
			UserID:    userID,
			SignalID:  signalID,
			Action:    "ENTRY",
			ExpiresAt: expiresAt,
		}
		if err := s.tokens.Create(ctx, record); err != nil {
			return nil, err
		}
		return &ApproveIssue{
			Token:         raw,
			ExpiresAt:     expiresAt,
			CanConfirm:    false,
			BlockedReason: reason,
		}, nil
	}

	raw, hash, err := newApprovalTokenPair()
	if err != nil {
		return nil, err
	}

	expiresAt := s.clock().Add(ApprovalTokenTTL)
	record := &model.ApprovalToken{
		TokenHash: hash,
		UserID:    userID,
		SignalID:  signalID,
		Action:    "ENTRY",
		ExpiresAt: expiresAt,
	}
	if err := s.tokens.Create(ctx, record); err != nil {
		return nil, err
	}

	return &ApproveIssue{Token: raw, ExpiresAt: expiresAt, CanConfirm: true}, nil
}

// validate memastikan token sah, milik user, dan belum kedaluwarsa.
func (s *approveService) validate(ctx context.Context, userID, rawToken string) (*model.ApprovalToken, *model.Signal, error) {
	if rawToken == "" {
		return nil, nil, apperror.ErrBadRequest
	}

	token, err := s.tokens.FindByHash(ctx, HashApprovalToken(rawToken))
	if err != nil {
		return nil, nil, err
	}

	// Token terikat ke user: token sah milik orang lain tidak boleh dipakai.
	if token.UserID != userID {
		return nil, nil, apperror.ErrForbidden
	}
	if token.UsedAt != nil {
		return nil, nil, errors.Join(apperror.ErrConflict, errors.New("Tautan konfirmasi sudah dipakai."))
	}
	if s.clock().After(token.ExpiresAt) {
		return nil, nil, errors.Join(apperror.ErrConflict, errors.New("Tautan konfirmasi kedaluwarsa. Buka dashboard untuk melihat sinyal."))
	}

	signal, err := s.signals.FindSignal(ctx, token.SignalID)
	if err != nil {
		return nil, nil, err
	}

	return token, signal, nil
}

// blockedReason mengembalikan alasan tombol konfirmasi harus nonaktif.
// maxManualTTLFactor adalah kelipatan masa berlaku yang masih boleh dicoba
// user lewat tombol konfirmasi.
//
// Nilainya harus sama dengan runner.MaxManualTTLFactor supaya UI dan eksekusi
// tidak berbeda pendapat: tombol yang tampak aktif lalu ditolak di belakang
// hanya membingungkan. Karena itu nilainya diambil langsung dari paket runner.
const maxManualTTLFactor = runner.MaxManualTTLFactor

// blockedReason mengembalikan alasan tombol konfirmasi harus nonaktif.
//
// Masa berlaku sinyal diperlakukan sebagai petunjuk, bukan dinding: user yang
// sudah melihat setup dan menekan tombol tidak boleh dibatalkan hanya karena
// jam berjalan, asalkan belum melewati batas keras. Kelayakan harga tetap
// diperiksa Runner saat tombol benar-benar ditekan, dan pesan penolakannya
// menyebut harga - bukan jam, yang tidak bisa dipakai memutuskan apa pun.
func (s *approveService) blockedReason(ctx context.Context, userID string, signal *model.Signal, targetAccountID string) string {
	now := s.clock()

	// Masa berlaku hanya menjadi penentu bila batas keras manual juga terlewat.
	// manualWindowOpen menolak sinyal tanpa rentang waktu yang sah, sehingga
	// baris rusak tidak mendapat perpanjangan.
	if !now.Before(signal.ExpiresAt) && !manualWindowOpen(signal, now) {
		return "Sinyal sudah terlalu lama untuk dieksekusi."
	}

	switch signal.Status {
	case model.SignalStatusCancelled:
		return "Setup ini tidak lagi valid sebelum entry."
	case model.SignalStatusSuperseded:
		return "Ada setup yang lebih baru untuk pair ini."
	case model.SignalStatusConsumed:
		return "Sinyal ini sudah dieksekusi sebelumnya."
	}

	if s.accountAlreadyExecuted(ctx, signal.SignalID, targetAccountID) {
		return "Sinyal ini sudah dieksekusi pada akun yang dipilih."
	}

	us, err := s.users.FindUserSignal(ctx, userID, signal.SignalID)
	if err != nil {
		return ""
	}
	switch us.Status {
	case model.SignalStatusConsumed:
		if targetAccountID != "" && us.BrokerAccountID != "" && us.BrokerAccountID != targetAccountID {
			return ""
		}
		return "Sinyal ini sudah dieksekusi sebelumnya."
	case model.SignalStatusSkipped:
		return "Sinyal ini sudah Anda lewati."
	case model.SignalStatusRejected:
		if targetAccountID != "" && us.BrokerAccountID != "" && us.BrokerAccountID != targetAccountID {
			// Alasan penolakan tercatat untuk akun lain; jangan blokir eksekusi manual di akun target yang dipilih.
			return ""
		}
		if runner.OverrideKuotaManual(runner.RejectReason(us.RejectReason)) {
			// Pagar kuota harian dan posisi terbuka hanya menghentikan auto-entry;
			// konfirmasi manual oleh pemilik akun tetap diperbolehkan.
			return ""
		}
		if us.RejectReason != "" {
			return us.RejectReason
		}
		return "Sinyal ini tertahan aturan harian."
	case model.SignalStatusCancelled, model.SignalStatusSuperseded:
		return "Setup ini tidak lagi berlaku."
	case model.SignalStatusExpired:
		if !manualWindowOpen(signal, now) {
			return "Setup ini sudah terlalu lama untuk dieksekusi."
		}
		return ""
	case model.SignalStatusOpportunity:
		// Peluang memang menunggu keputusan user: eksekusi otomatisnya mati,
		// bukan sinyalnya ditolak. Tanpa cabang eksplisit ini pesannya akan
		// terbaca sebagai alasan blokir dan tombol eksekusi jadi mustahil.
		return ""
	}

	return ""
}

// manualWindowOpen menandai sinyal yang sudah lewat masa berlaku tetapi masih
// di dalam batas keras eksekusi manual.
//
// Sinyal tanpa PublishedAt (nol) ditolak: selisihnya akan menjadi durasi
// raksasa dan membuka jendela eksekusi tanpa batas nyata.
func manualWindowOpen(signal *model.Signal, now time.Time) bool {
	if signal.PublishedAt.IsZero() || signal.ExpiresAt.IsZero() {
		return false
	}
	ttl := signal.ExpiresAt.Sub(signal.PublishedAt)
	if ttl <= 0 {
		return false
	}
	return now.Before(signal.ExpiresAt.Add(ttl * (maxManualTTLFactor - 1)))
}

func (s *approveService) recordAudit(ctx context.Context, userID, signalID, event, note string) {
	entry := &model.AuditLog{
		UserID:   userID,
		Event:    event,
		Entity:   "signal",
		EntityID: signalID,
		Metadata: fmt.Sprintf(`{"note":%q}`, note),
	}
	// Kegagalan audit tidak membatalkan aksi user, tetapi tidak boleh disembunyikan.
	_ = s.audit.Record(ctx, entry)
}

func (s *approveService) verifyOwnedActiveAccount(ctx context.Context, userID, accountID string) error {
	if s.accounts == nil {
		return nil
	}
	accounts, err := s.accounts.ListByUser(ctx, userID)
	if err != nil {
		return errors.New("Gagal memuat daftar akun broker.")
	}
	for _, acc := range accounts {
		if acc.ID == accountID {
			if !acc.IsActive || acc.IsFrozen {
				return errors.New("Akun broker yang dipilih sedang nonaktif atau dibekukan.")
			}
			return nil
		}
	}
	return errors.New("Akun broker tidak ditemukan.")
}

func firstNonBlank(vals ...string) string {
	for _, v := range vals {
		if trimmed := strings.TrimSpace(v); trimmed != "" {
			return trimmed
		}
	}
	return ""
}

func (s *approveService) accountAlreadyExecuted(ctx context.Context, signalID, accountID string) bool {
	if signalID == "" || accountID == "" {
		return false
	}
	finder, ok := s.users.(executionFinder)
	if !ok {
		return false
	}
	rec, err := finder.FindExecution(ctx, runner.IdempotencyKey(signalID, accountID))
	if err != nil || rec == nil {
		return false
	}
	switch rec.Status {
	case "COMPLETED", "FILLED", "CLAIMED":
		return true
	default:
		return false
	}
}

func (s *approveService) canSkipSignal(ctx context.Context, userID string, signal *model.Signal) bool {
	now := s.clock()
	if !now.Before(signal.ExpiresAt) && !manualWindowOpen(signal, now) {
		return false
	}
	switch signal.Status {
	case model.SignalStatusCancelled, model.SignalStatusSuperseded, model.SignalStatusConsumed:
		return false
	}
	us, err := s.users.FindUserSignal(ctx, userID, signal.SignalID)
	if err != nil || us == nil {
		return true
	}
	switch us.Status {
	case model.SignalStatusSkipped, model.SignalStatusCancelled, model.SignalStatusSuperseded, model.SignalStatusExpired:
		return false
	default:
		return true
	}
}

func (s *approveService) eligibleRemainingAccountIDs(ctx context.Context, userID string, signal *model.Signal) []string {
	if s.timeframes == nil || s.accounts == nil || signal == nil || signal.Htf == "" || signal.Ltf == "" {
		return nil
	}
	accounts, err := s.accounts.ListByUser(ctx, userID)
	if err != nil || len(accounts) == 0 {
		return nil
	}
	activeAccounts := make(map[string]bool, len(accounts))
	for _, acc := range accounts {
		if acc.IsActive && !acc.IsFrozen {
			activeAccounts[acc.ID] = true
		}
	}
	if len(activeAccounts) == 0 {
		return nil
	}
	rows, err := s.timeframes.ListByUser(ctx, userID)
	if err != nil || len(rows) == 0 {
		return nil
	}
	targetKey := cycleFilterKey(signal.Symbol, signal.StrategyVersion, signal.Htf, signal.Ltf)
	var out []string
	seen := make(map[string]bool)
	for _, row := range rows {
		if !row.IsWatch || !activeAccounts[row.BrokerAccountID] || seen[row.BrokerAccountID] {
			continue
		}
		if cycleFilterKey(row.Symbol, row.Strategy, row.Htf, row.Ltf) != targetKey {
			continue
		}
		if !model.MatchesCycleFilter(row.BiasFilter, row.HTFTypeFilter, signal.Direction, signal.HtfSweepJSON) {
			continue
		}
		if s.accountAlreadyExecuted(ctx, signal.SignalID, row.BrokerAccountID) {
			continue
		}
		seen[row.BrokerAccountID] = true
		out = append(out, row.BrokerAccountID)
	}
	return out
}

func (s *approveService) resolveAccountID(ctx context.Context, userID string, signal *model.Signal, preferredAccountID string) string {
	if preferredAccountID != "" {
		return preferredAccountID
	}
	var skipAccount string
	if us, err := s.users.FindUserSignal(ctx, userID, signal.SignalID); err == nil && us != nil && us.BrokerAccountID != "" {
		isBrokenReject := us.Status == model.SignalStatusRejected &&
			!runner.OverrideKuotaManual(runner.RejectReason(us.RejectReason))
		isAlreadyConsumed := us.Status == model.SignalStatusConsumed ||
			s.accountAlreadyExecuted(ctx, signal.SignalID, us.BrokerAccountID)
		if !isBrokenReject && !isAlreadyConsumed {
			return us.BrokerAccountID
		}
		skipAccount = us.BrokerAccountID
	}
	if s.timeframes == nil || s.accounts == nil || signal == nil || signal.Htf == "" || signal.Ltf == "" {
		return skipAccount
	}
	accounts, err := s.accounts.ListByUser(ctx, userID)
	if err != nil || len(accounts) == 0 {
		return skipAccount
	}
	activeAccounts := make(map[string]bool, len(accounts))
	for _, acc := range accounts {
		if acc.IsActive && !acc.IsFrozen {
			activeAccounts[acc.ID] = true
		}
	}
	if len(activeAccounts) == 0 {
		return skipAccount
	}
	rows, err := s.timeframes.ListByUser(ctx, userID)
	if err != nil || len(rows) == 0 {
		return skipAccount
	}
	targetKey := cycleFilterKey(signal.Symbol, signal.StrategyVersion, signal.Htf, signal.Ltf)
	var fallback string
	for _, row := range rows {
		if !row.IsWatch || !activeAccounts[row.BrokerAccountID] {
			continue
		}
		if row.BrokerAccountID == skipAccount || s.accountAlreadyExecuted(ctx, signal.SignalID, row.BrokerAccountID) {
			continue
		}
		if cycleFilterKey(row.Symbol, row.Strategy, row.Htf, row.Ltf) != targetKey {
			continue
		}
		if !model.MatchesCycleFilter(row.BiasFilter, row.HTFTypeFilter, signal.Direction, signal.HtfSweepJSON) {
			continue
		}
		if row.IsAuto {
			return row.BrokerAccountID
		}
		if fallback == "" {
			fallback = row.BrokerAccountID
		}
	}
	if fallback != "" {
		return fallback
	}
	return skipAccount
}
