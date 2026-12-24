package runner

import (
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"ila/backend/internal/model"
	"ila/backend/internal/timezone"
)

// Alasan penolakan eksekusi. Nilainya dipakai di telemetry dan kolom
// signal.reject_reason, jadi teks ini yang dibaca user di dashboard.
type RejectReason string

const (
	RejectNone RejectReason = ""
	// Dua alasan berbeda perlu dibedakan agar notifikasi bisa menjelaskan
	// keadaan sebenarnya: "lewat masa berlaku" hanya terjadi pada sinyal yang
	// sempat READY, sedangkan "menunggu setup berikutnya" terjadi pada sinyal
	// yang memang belum pernah siap sehingga wajar bila baris lamanya basi.
	RejectExpired      RejectReason = "Sinyal sudah kedaluwarsa (batas waktu habis)."
	RejectWaitingNext  RejectReason = "Setup belum siap dan sudah menunggu lewat satu lilin. Radar menunggu setup berikutnya."
	RejectNotReady     RejectReason = "Sinyal belum siap dieksekusi."
	RejectTerminal     RejectReason = "Sinyal sudah berada di status akhir."
	RejectOpenPosition RejectReason = "Masih ada posisi terbuka. Tunggu sampai ditutup."
	RejectDailyWin     RejectReason = "Target harian tercapai (1 win). Trading dihentikan hari ini."
	RejectDailyQuota   RejectReason = "Kuota trade hari ini sudah habis."
	RejectTwoStrike    RejectReason = "Batas kerugian harian tercapai (2x SL)."
	RejectSlippage     RejectReason = "Harga sudah bergerak terlalu jauh dari level entry."
	RejectEntitlement  RejectReason = "Mode eksekusi ini tidak tersedia pada tier Anda."
	RejectStrategyTier RejectReason = "Strategi ini belum tersedia untuk tier Anda."
	// Metode ini memang dimatikan pemilik akun, bukan soal tier.
	RejectStrategyDisabled RejectReason = "Metode analisis ini sedang dimatikan untuk akun tersebut. Nyalakan di halaman Sinyal bila ingin dipantau."
	// Pesan penolakan dibaca pengguna, jadi menyebut langkah berikutnya.
	RejectLegalPending     RejectReason = "Ada dokumen wajib yang belum Anda setujui. Buka dashboard untuk menyetujuinya; setup tetap dipantau."
	RejectAccountFrozen    RejectReason = "Eksekusi di akun broker Anda sedang dibekukan. Hubungi dukungan untuk membukanya; setup dan notifikasi tetap berjalan."
	RejectSuspended        RejectReason = "Akun sedang ditangguhkan karena pembayaran. Entry baru diblokir."
	RejectAccountBanned    RejectReason = "Akun diblokir. Hubungi dukungan untuk keterangan lebih lanjut."
	RejectConnectorOffline RejectReason = "Konektor lokal (MT5 EA / Desktop / APK) sedang offline. Nyalakan konektor di perangkat Anda agar sinyal dapat dieksekusi."
	RejectMarketClosed     RejectReason = "Pasar sedang tutup."
	// Mode platform menahan entry baru tanpa menyentuh posisi berjalan.
	RejectMaintenance RejectReason = "Sistem sedang dalam pemeliharaan. Setup tetap tampil, entry baru ditahan sementara."
	RejectReadOnly    RejectReason = "Mode hanya-baca aktif. Setup tetap tampil, entry baru ditahan sementara."
	RejectDuplicate   RejectReason = "Sinyal ini sudah pernah dieksekusi untuk akun ini."
	RejectBadSignal   RejectReason = "Data sinyal tidak lengkap atau tidak sah."
	RejectLotTooSmall RejectReason = "Ukuran lot minimum broker melampaui batas risiko aman untuk ekuitas akun Anda."
	// Alasan penolakan khusus eksekusi Crypto Perpetual Futures.
	RejectCryptoMinNotional      RejectReason = "Nilai order minimum bursa (MinNotional) melampaui batas risiko aman untuk ekuitas akun Anda."
	RejectInsufficientMargin     RejectReason = "Margin bebas di akun exchange tidak mencukupi untuk membuka posisi ini."
	RejectExistingSymbolPosition RejectReason = "Sudah ada posisi aktif pada simbol ini di akun exchange Anda."
	RejectCryptoSymbolOnly       RejectReason = "Akun Crypto Futures hanya dapat mengeksekusi pair kategori crypto."
	// RejectSlotLimitExceeded menahan eksekusi pada akun yang melebihi slot paket
	// aktif pasca downgrade/expired tanpa menghapus konfigurasi akun user.
	RejectSlotLimitExceeded RejectReason = "Jumlah akun broker aktif melebihi batas slot paket Anda saat ini. Nonaktifkan akun lain atau upgrade paket."
)

// Status sinyal dirujuk dari paket model agar hanya ada satu sumber nilai.
const (
	SignalReady      = model.SignalStatusReadyToEntry
	SignalAcked      = model.SignalStatusAcked
	SignalConsumed   = model.SignalStatusConsumed
	SignalExpired    = model.SignalStatusExpired
	SignalCancelled  = model.SignalStatusCancelled
	SignalSuperseded = model.SignalStatusSuperseded
	SignalRejected   = model.SignalStatusRejected
	SignalSkipped    = model.SignalStatusSkipped
)

// IsTerminal menandai sinyal yang sudah tidak bisa dieksekusi.
func IsTerminal(status string) bool {
	return model.IsTerminalSignal(status)
}

// Status posisi dirujuk dari paket model.
const (
	PositionOpen         = model.PositionStatusOpen
	PositionClosedTP     = model.PositionStatusClosedTP
	PositionClosedSL     = model.PositionStatusClosedSL
	PositionClosedManual = model.PositionStatusClosedManual
)

// ErrNoLot menandakan ukuran lot jatuh di bawah minimum broker.
var ErrNoLot = errors.New("ukuran lot di bawah minimum broker")

// ErrCryptoMinNotional menandakan ukuran minimum notional bursa membuat risiko aktual melampaui batas aman.
var ErrCryptoMinNotional = errors.New("nilai order minimum bursa melampaui batas risiko aman")

// ErrInsufficientCryptoMargin menandakan margin bebas akun crypto tidak mencukupi.
var ErrInsufficientCryptoMargin = errors.New("margin bebas tidak mencukupi")

// DailyStatus adalah ringkasan aktivitas trading satu user dalam satu hari WIB.
type DailyStatus struct {
	Day         string    `json:"day"`
	WinCount    int       `json:"win_count"`
	LossCount   int       `json:"loss_count"`
	TotalTrades int       `json:"total_trades"`
	OpenCount   int       `json:"open_count"`
	LockedAt    time.Time `json:"locked_at,omitempty"`
	LockReason  string    `json:"lock_reason,omitempty"`
}

// DailyPolicy adalah pagar aturan harian yang berlaku untuk satu akun broker.
type DailyPolicy struct {
	MaxTrades    int
	StopAfterWin bool
	// MaxWinStop menentukan jumlah win sebelum akun dikunci untuk sisa hari WIB.
	// 0 dengan StopAfterWin=false berarti tidak berhenti otomatis karena win.
	MaxWinStop int
	MaxLosses  int
}

// DefaultDailyPolicy mengembalikan kebijakan bawaan.
func DefaultDailyPolicy() DailyPolicy {
	return DailyPolicy{MaxTrades: 2, StopAfterWin: true, MaxWinStop: 1, MaxLosses: 2}
}

// EffectiveMaxWinStop mengembalikan batas win efektif (0 berarti nonaktif).
func (p DailyPolicy) EffectiveMaxWinStop() int {
	if !p.StopAfterWin {
		return 0
	}
	if p.MaxWinStop <= 0 {
		return 1
	}
	return p.MaxWinStop
}

// Clamp menahan nilai dari konfigurasi agar tidak melampaui pagar aman.
func (p DailyPolicy) Clamp() DailyPolicy {
	if p.MaxTrades < 1 {
		p.MaxTrades = 1
	}
	if p.MaxTrades > 5 {
		p.MaxTrades = 5
	}
	if p.MaxLosses < 1 {
		p.MaxLosses = 1
	}
	if p.MaxLosses > 5 {
		p.MaxLosses = 5
	}
	if p.MaxWinStop < 0 {
		p.MaxWinStop = 0
	}
	if p.MaxWinStop > p.MaxTrades {
		p.MaxWinStop = p.MaxTrades
	}
	if p.MaxWinStop > 0 {
		p.StopAfterWin = true
	}
	return p
}

// EvaluateDaily menentukan apakah akun boleh membuka posisi baru.
// Urutan pemeriksaan mengikuti plans/05 §3.2, dari yang paling murah.
// Nilai p.MaxTrades == 0 berarti eksekusi diblokir tier (Free);
// nilai p.MaxTrades < 0 berarti tanpa batas trade harian (tetap hormati OpenCount & MaxWinStop).
func EvaluateDaily(d DailyStatus, p DailyPolicy) RejectReason {
	if d.OpenCount > 0 {
		return RejectOpenPosition
	}
	if p.MaxTrades == 0 {
		return RejectDailyQuota
	}
	if winLimit := p.EffectiveMaxWinStop(); winLimit > 0 && d.WinCount >= winLimit {
		return RejectDailyWin
	}
	if p.MaxTrades > 0 && d.TotalTrades >= p.MaxTrades {
		return RejectDailyQuota
	}
	if p.MaxLosses > 0 && d.LossCount >= p.MaxLosses {
		return RejectTwoStrike
	}
	return RejectNone
}

// WIB dan NY diteruskan dari paket timezone agar pemakai lama tetap berjalan.
// Rumah sebenarnya ada di internal/timezone supaya lapisan lain bisa memakainya.
var WIB = timezone.WIB

// SetDailyTimezone mengganti zona hari akuntansi dari konfigurasi.
// Nama zona tak dikenal diabaikan agar Runner tetap memakai WIB.
func SetDailyTimezone(name string) {
	timezone.SetDaily(name)
	WIB = timezone.WIB
}

// DayKey mengubah waktu menjadi kunci hari trading YYYY-MM-DD (reset 18:00 NY,
// auto-DST, selaras dengan Daily Cycle ILA).
func DayKey(t time.Time) string {
	return timezone.TradingDayKey(t)
}

// DayStart mengembalikan 18:00 NY awal hari trading yang memuat t.
func DayStart(t time.Time) time.Time {
	return timezone.TradingDayStart(t)
}

// DayEnd mengembalikan 18:00 NY awal hari trading berikutnya.
func DayEnd(t time.Time) time.Time {
	return timezone.TradingDayEnd(t)
}

// slippageTolerance mengembalikan batas penyimpangan harga dasar per simbol.
//
// Nilai ini adalah toleransi MINIMUM. Batas efektif selalu dihitung ulang oleh
// EffectiveSlippageLimit, yang ikut mempertimbangkan spread akun dan jarak SL.
//
// Satuan mengikuti harga instrumen apa adanya (bukan pip), karena broker
// berbeda-beda menuliskan desimal. Contoh: EURUSD 10 pip ditulis 0.00100.
//
// Rujukan angka mengikuti data sinyal nyata (jarak SL rata-rata per pair):
//   - XAUUSD  SL ~$5.00  -> 0.75 (75 pips)  ~15% SL
//   - XAUEUR  SL ~EUR16  -> 1.50            ~9% SL
//   - XAGUSD  SL ~$0.28  -> 0.15            ~54% SL
//   - EURUSD  SL ~16 pip -> 10 pip          ~63% SL (dipilih: gagal entry
//     jauh lebih merugikan daripada meleset 10 pip pada RR 2.5)
//   - USTEC   SL ~110    -> 40              ~36% SL
func slippageTolerance(symbol string) (float64, bool) {
	switch strings.ToUpper(symbol) {
	case "XAUUSD":
		return 0.75, true
	case "XAUEUR":
		return 1.50, true
	case "XAGUSD":
		return 0.15, true
	case "EURUSD", "GBPUSD", "AUDUSD", "NZDUSD", "USDCAD", "USDCHF":
		return 0.00100, true
	case "USDJPY":
		return 0.10, true
	case "USTEC", "NAS100", "US100":
		return 40, true
	case "US30", "DJ30", "WS30":
		return 30, true
	case "US500", "SPX500", "US500.CASH":
		return 15, true
	case "BTCUSD":
		return 50, true
	default:
		return 0, false
	}
}

// slippageSLFraction adalah porsi jarak SL yang boleh termakan slippage.
//
// Dinaikkan dari 10% ke 15% karena data produksi menunjukkan harga sering
// bergerak 3-6% jarak SL hanya dalam hitungan detik antara sinyal terbit dan
// order terkirim. Dengan 15%, RR terencana 2.5 turun paling jauh ke ~2.15 -
// masih sehat, jauh lebih baik daripada kehilangan entry sama sekali.
const slippageSLFraction = 0.15

// SlippageDecision adalah hasil perhitungan batas slippage beserta asalnya.
//
// Basis dicatat agar keputusan bisa diaudit: ketika sebuah entry ditolak,
// operator bisa melihat sumber batas mana yang berlaku (tabel pair, spread
// akun, atau persentase SL) tanpa menebak.
type SlippageDecision struct {
	// Symbol adalah simbol yang diperiksa.
	Symbol string
	// Drift adalah besar pergerakan harga dari level entry ke harga sekarang.
	Drift float64
	// Limit adalah batas efektif yang berlaku.
	Limit float64
	// Basis menandai sumber batas yang dipakai: "pair", "spread", atau "sl".
	Basis string
	// Spread adalah spread akun saat pemeriksaan; nol bila tidak diketahui.
	Spread float64
	// SLDistance adalah jarak entry ke stop loss.
	SLDistance float64
}

// slippageEpsilon adalah kelonggaran relatif pada perbandingan drift.
//
// Aritmetika float64 membuat selisih harga yang "seharusnya" tepat sama dengan
// batas kadang sedikit lebih besar (mis. 1.08600-1.08500 = 0.001000000...09).
// Tanpa kelonggaran ini, harga yang persis di batas ditolak hanya karena galat
// representasi, sehingga pedagang melihat penolakan yang tidak bisa dijelaskan.
const slippageEpsilon = 1e-9

// OK menandai apakah drift masih dalam batas. Batas bersifat inklusif.
func (d SlippageDecision) OK() bool {
	if d.Limit <= 0 {
		// Tanpa batas yang masuk akal, jangan menebak: tolak.
		return false
	}
	return d.Drift <= d.Limit*(1+slippageEpsilon)
}

// LimitOptions adalah masukan opsional untuk EffectiveSlippageLimit.
//
// Zero value berarti "tanpa spread diketahui", sehingga perilakunya sama
// dengan sebelum fitur spread akun ada. Ini menjaga pemanggil lama tetap sah.
type LimitOptions struct {
	// Spread adalah spread aktual akun untuk simbol ini (ask - bid).
	Spread float64
}

// EffectiveSlippageLimit menghitung batas slippage yang berlaku.
//
//	batas = max(toleransi_pair, faktor_spread x spread_akun, 15% jarak SL)
//
// Setiap komponen menjawab masalah berbeda:
//   - toleransi_pair : perbedaan karakter instrumen (XAUUSD vs EURUSD).
//   - spread_akun    : akun dengan spread lebar wajar bergerak lebih jauh,
//     karena harga yang tersedia memang sudah lebih jauh dari level.
//   - 15% jarak SL   : adaptasi terhadap volatilitas setup itu sendiri.
//
// spreadFactor sengaja 2x spread: satu spread sudah termakan saat masuk, satu
// lagi memberi ruang untuk pergerakan selama order menempuh jaringan.
const spreadFactor = 2.0

func EffectiveSlippageLimit(symbol string, entryPrice, stopLoss float64, opts LimitOptions) SlippageDecision {
	tolerance, _ := slippageTolerance(symbol)

	slDistance := math.Abs(entryPrice - stopLoss)
	fromSL := slDistance * slippageSLFraction

	limit := tolerance
	basis := "pair"
	if tolerance == 0 {
		basis = "sl"
	}

	if fromSL > limit {
		limit = fromSL
		basis = "sl"
	}

	if spread := math.Abs(opts.Spread); spread > 0 {
		if fromSpread := spread * spreadFactor; fromSpread > limit {
			limit = fromSpread
			basis = "spread"
		}
	}

	return SlippageDecision{
		Symbol:     symbol,
		Limit:      limit,
		Basis:      basis,
		Spread:     math.Abs(opts.Spread),
		SLDistance: slDistance,
	}
}

// SlippageCheck memeriksa apakah harga saat ini masih layak dieksekusi.
//
// Dipertahankan dengan tanda tangan lama agar pemanggil dan pengujian yang
// sudah ada tetap sah. Implementasinya kini memakai EffectiveSlippageLimit
// dengan spread tidak diketahui; pemanggil yang punya data bid/ask sebaiknya
// memakai EffectiveSlippageLimit langsung agar spread akun ikut dihitung.
func SlippageCheck(symbol string, entryPrice, currentPrice, stopLoss float64) (bool, float64, float64) {
	decision := EffectiveSlippageLimit(symbol, entryPrice, stopLoss, LimitOptions{})
	decision.Drift = math.Abs(currentPrice - entryPrice)
	return decision.OK(), decision.Drift, decision.Limit
}

// LotCalculation adalah hasil perhitungan ukuran posisi.
type LotCalculation struct {
	Lots              float64 `json:"lots"`
	RiskPercent       float64 `json:"risk_percent"`
	RiskAmount        float64 `json:"risk_amount"`
	ActualRiskPercent float64 `json:"actual_risk_percent,omitempty"`
	StopDistance      float64 `json:"stop_distance"`
	ValuePerLot       float64 `json:"value_per_lot"`
	ClampedMin        bool    `json:"clamped_min"`
	ClampedMax        bool    `json:"clamped_max"`
	// EffectiveLeverage terisi khusus akun Crypto Perpetual Futures hasil auto-clamp anti-likuidasi.
	EffectiveLeverage int `json:"effective_leverage,omitempty"`
}

// LotSpec menampung parameter kontrak simbol yang dibutuhkan perhitungan lot.
type LotSpec struct {
	ValuePerLotPerPrice float64
	MinLot              float64
	MaxLot              float64
	LotStep             float64
	MinNotional         float64
}

// LotRequest adalah masukan perhitungan lot untuk satu eksekusi.
type LotRequest struct {
	Equity      float64
	RiskPercent float64
	EntryPrice  float64
	StopLoss    float64
	Spec        LotSpec
}

// Pagar risiko global; tidak ada tier yang boleh melampauinya.
const (
	MinRiskPercent = 0.10
	MaxRiskPercent = 1.00
)

// CalculateLot menghitung ukuran posisi dari risiko persen equity.
//
//	risiko($)   = equity * riskPercent / 100
//	nilai/lot   = jarak SL * valuePerLotPerPrice
//	lot         = risiko($) / nilai/lot
func CalculateLot(req LotRequest) (LotCalculation, error) {
	if req.Equity <= 0 {
		return LotCalculation{}, fmt.Errorf("%w: equity tidak tersedia", ErrNoLot)
	}
	if req.Spec.ValuePerLotPerPrice <= 0 {
		return LotCalculation{}, fmt.Errorf("%w: nilai per lot tidak diketahui", ErrNoLot)
	}

	riskPercent := req.RiskPercent
	if riskPercent < MinRiskPercent {
		riskPercent = MinRiskPercent
	}
	if riskPercent > MaxRiskPercent {
		riskPercent = MaxRiskPercent
	}

	stopDistance := math.Abs(req.EntryPrice - req.StopLoss)
	if stopDistance <= 0 {
		return LotCalculation{}, fmt.Errorf("%w: jarak stop loss nol", ErrNoLot)
	}

	riskAmount := req.Equity * riskPercent / 100
	valuePerLot := stopDistance * req.Spec.ValuePerLotPerPrice

	calc := LotCalculation{
		RiskPercent:  riskPercent,
		RiskAmount:   riskAmount,
		StopDistance: stopDistance,
		ValuePerLot:  valuePerLot,
	}

	lots := riskAmount / valuePerLot

	step := req.Spec.LotStep
	if step <= 0 {
		step = 0.01
	}
	// Bulatkan ke bawah agar risiko tidak pernah melebihi yang dipilih user,
	// dengan toleransi epsilon kecil untuk menghindari galat presisi IEEE 754
	// (mis. 5.0 / (0.20 - 0.19) = 499.99999999999955).
	lots = math.Floor(lots/step+1e-11) * step

	minEff := req.Spec.MinLot
	if req.Spec.MinNotional > 0 && req.EntryPrice > 0 {
		minByNotional := ceilLotToStep(req.Spec.MinNotional/req.EntryPrice, step)
		if minByNotional > minEff {
			minEff = minByNotional
		}
	}

	if minEff > 0 && lots < minEff {
		lots = minEff
		calc.ClampedMin = true
	}
	if req.Spec.MaxLot > 0 && lots > req.Spec.MaxLot {
		lots = req.Spec.MaxLot
		calc.ClampedMax = true
	}

	if lots <= 0 {
		return LotCalculation{}, ErrNoLot
	}

	calc.Lots = roundLotToStep(lots, step)
	if req.Equity > 0 && calc.ValuePerLot > 0 {
		calc.ActualRiskPercent = (calc.Lots * calc.ValuePerLot) / req.Equity * 100
	}
	return calc, nil
}

// lotStepDigits mengembalikan jumlah angka desimal yang dibutuhkan oleh step.
// Untuk step >= 1 (mis. DOGE/XRP), presisi adalah 0 desimal; untuk 0.01 → 2;
// untuk 0.001 → 3.
func lotStepDigits(step float64) int {
	if step <= 0 {
		return 2
	}
	if step >= 1 {
		return 0
	}
	digits := int(math.Ceil(-math.Log10(step) - 1e-12))
	if digits < 0 {
		return 0
	}
	if digits > 8 {
		return 8
	}
	return digits
}

// roundLotToStep membulatkan quantity ke presisi desimal LotStep tanpa hardcode
// 2 desimal, menjaga hasil identik untuk Forex (step 0.01) sekaligus akurat
// untuk Crypto (step 0.001, 0.0001, atau 1).
func roundLotToStep(lots, step float64) float64 {
	if lots <= 0 {
		return 0
	}
	return roundTo(lots, lotStepDigits(step))
}

// ceilLotToStep membulatkan quantity ke atas ke kelipatan terdekat dari step.
func ceilLotToStep(lots, step float64) float64 {
	if lots <= 0 {
		return 0
	}
	if step <= 0 {
		step = 0.01
	}
	steps := math.Ceil(lots/step - 1e-12)
	return roundLotToStep(steps*step, step)
}

// CalcSafeCryptoLeverage menghitung leverage efektif aman untuk Isolated Margin
// agar SL selalu terpicu jauh sebelum harga likuidasi (faktor aman 0,75).
func CalcSafeCryptoLeverage(defaultLev, maxExchangeLev int, entry, stopLoss float64) int {
	if defaultLev < model.MinCryptoLeverage {
		defaultLev = model.DefaultCryptoLeverage
	}
	if defaultLev > model.MaxCryptoLeverage {
		defaultLev = model.MaxCryptoLeverage
	}
	eff := defaultLev
	if maxExchangeLev > 0 && maxExchangeLev < eff {
		eff = maxExchangeLev
	}
	if entry > 0 {
		slPct := math.Abs(entry-stopLoss) / entry
		if slPct > 0 {
			safeLev := int(math.Floor(0.75 / slPct))
			if safeLev < 1 {
				safeLev = 1
			}
			if safeLev < eff {
				eff = safeLev
			}
		}
	}
	if eff < 1 {
		return 1
	}
	return eff
}

// HasSufficientCryptoMargin memeriksa kecukupan margin bebas akun exchange
// dengan bantalan 5% untuk fee dan slippage awal.
func HasSufficientCryptoMargin(qty, entry float64, effLev int, freeMargin float64) bool {
	if qty <= 0 || entry <= 0 || effLev <= 0 || freeMargin <= 0 {
		return false
	}
	required := (qty * entry / float64(effLev)) * 1.05
	return required <= freeMargin+1e-9
}

// Batas lot tetap platform agar selaras dengan validasi pengaturan akun.
const (
	MinFixedLot = 0.01
	MaxFixedLot = 10.00
)

// CalculateFixedLot menghitung ukuran posisi ketika akun memakai RiskMode="lot".
//
// Ukuran lot mengikuti pilihan eksplisit pengguna (dibatasi pagar platform
// 0,01–10,00 lot serta batas simbol broker), lalu risiko nominal dan persentase
// efektif terhadap ekuitas dihitung jujur untuk pencatatan posisi.
func CalculateFixedLot(requestedLot float64, req LotRequest) (LotCalculation, error) {
	if requestedLot <= 0 {
		return LotCalculation{}, fmt.Errorf("%w: ukuran lot tetap belum diatur", ErrNoLot)
	}
	if req.Spec.ValuePerLotPerPrice <= 0 {
		return LotCalculation{}, fmt.Errorf("%w: nilai per lot tidak diketahui", ErrNoLot)
	}

	stopDistance := math.Abs(req.EntryPrice - req.StopLoss)
	if stopDistance <= 0 {
		return LotCalculation{}, fmt.Errorf("%w: jarak stop loss nol", ErrNoLot)
	}

	lots := requestedLot
	if lots < MinFixedLot {
		lots = MinFixedLot
	}
	if lots > MaxFixedLot {
		lots = MaxFixedLot
	}

	var clampedMin, clampedMax bool
	if req.Spec.MinLot > 0 && lots < req.Spec.MinLot {
		lots = req.Spec.MinLot
		clampedMin = true
	}
	if req.Spec.MaxLot > 0 && lots > req.Spec.MaxLot {
		lots = req.Spec.MaxLot
		clampedMax = true
	}

	step := req.Spec.LotStep
	if step <= 0 {
		step = 0.01
	}
	lots = math.Floor(lots/step+1e-9) * step
	lots = math.Round(lots*100) / 100
	if lots <= 0 {
		return LotCalculation{}, ErrNoLot
	}

	valuePerLot := stopDistance * req.Spec.ValuePerLotPerPrice
	riskAmount := lots * valuePerLot
	riskPercent := 0.0
	if req.Equity > 0 {
		riskPercent = math.Round((riskAmount/req.Equity*100)*100) / 100
	}

	return LotCalculation{
		Lots:         lots,
		RiskAmount:   math.Round(riskAmount*100) / 100,
		RiskPercent:  riskPercent,
		StopDistance: stopDistance,
		ValuePerLot:  valuePerLot,
		ClampedMin:   clampedMin,
		ClampedMax:   clampedMax,
	}, nil
}

// EffectiveTier mengembalikan tier yang berlaku saat ini.
func EffectiveTier(tier string, tierExpiresAt *time.Time, now time.Time) string {
	return EffectiveTierWindow(tier, nil, tierExpiresAt, now)
}

// EffectiveTierWindow memeriksa jendela mulai dan kedaluwarsa paket.
// Paket terjadwal (mis. pre-register aktif 1 Januari) tetap berstatus "free"
// hingga waktu mulai tercapai agar akses berbayar tidak bocor lebih awal.
func EffectiveTierWindow(tier string, tierStartedAt, tierExpiresAt *time.Time, now time.Time) string {
	// Pioneer adalah tier inner-circle privat yang tidak diturunkan oleh kedaluwarsa.
	if tier == model.TierPioneer {
		return model.TierPioneer
	}
	if tierStartedAt != nil && now.Before(*tierStartedAt) {
		return "free"
	}
	if tierExpiresAt != nil && now.After(*tierExpiresAt) {
		return "free"
	}
	return tier
}

// WithinGrace menandai akun yang masih boleh masuk & melihat data
// tetapi tidak boleh membuka posisi baru (plans/14 §5.4).
func WithinGrace(graceUntil *time.Time, now time.Time) bool {
	return graceUntil != nil && now.After(*graceUntil)
}

// ModeAllowed menentukan apakah mode eksekusi boleh dipakai pada tier ini.
func ModeAllowed(tier, mode string) bool {
	if mode == "auto" {
		return model.TierAllowsAutoExecute(tier)
	}
	return true
}

// StrategyAllowed menentukan apakah strategi boleh dipakai pada tier ini.
// Ketersediaan tahap ILA 3.0 diperiksa terpisah di Settings.
func StrategyAllowed(tier, strategy string) bool {
	if strategy == "ila-3.0" {
		return model.TierAllowsILA3(tier)
	}
	return true
}

// StrategyKnown menandai nilai strategy_version yang dikenali platform.
func StrategyKnown(strategy string) bool {
	return strategy == "ila-2.0" || strategy == "ila-3.0"
}

// MaxAccounts mengembalikan batas jumlah akun broker per tier
// dengan satu sumber kebenaran dari model.DefaultTierAccountLimit.
func MaxAccounts(tier string) int {
	return model.DefaultTierAccountLimit(tier)
}

// RejectGroup mengelompokkan alasan penolakan menurut apa artinya bagi user.
//
// User membaca satu kalimat penutup per grup, bukan satu kalimat untuk semua
// alasan. Tanpa pengelompokan, setup yang masih hidup dan setup yang sudah mati
// mendapat kalimat penutup yang sama sehingga status sebenarnya kabur.
type RejectGroup string

const (
	// GroupNone berarti tidak ada penolakan.
	GroupNone RejectGroup = ""
	// GroupBatal: setup sudah tidak berlaku dan tidak dipantau lagi.
	GroupBatal RejectGroup = "batal"
	// GroupHarga: harga sudah melewati level entry, setup menunggu kembali.
	// Berbeda dari GroupBatal karena sinyalnya masih READY sampai ExpiresAt.
	GroupHarga RejectGroup = "harga"
	// GroupKuota: setup valid, eksekusi ditahan aturan risiko harian.
	GroupKuota RejectGroup = "kuota"
	// GroupPosisi: setup valid, eksekusi ditahan karena posisi lain berjalan.
	GroupPosisi RejectGroup = "posisi"
	// GroupAkun: setup valid, akun atau dokumen user perlu dibereskan dulu.
	GroupAkun RejectGroup = "akun"
	// GroupTerkunci: hak akses tier atau metode. Tidak dikirim ke Telegram;
	// mengirimnya berulang hanya mengganggu user yang memang belum berhak.
	GroupTerkunci RejectGroup = "terkunci"
	// GroupPasar: pasar tutup. Sementara, setup diulang saat pasar dibuka.
	GroupPasar RejectGroup = "pasar"
	// GroupSistem: pemeliharaan atau mode hanya-baca.
	GroupSistem RejectGroup = "sistem"
)

// OverrideKuotaManual menandai alasan penahanan otomatis yang boleh dilewati
// lewat eksekusi manual.
//
// Batas harian dan posisi terbuka adalah pagar otomatis: setelah 1 win,
// kuota harian habis, atau masih ada posisi berjalan, sistem berhenti membuka
// posisi sendiri. User tetap boleh memutuskan masuk lewat tombol konfirmasi
// manual, karena keputusan akhir ada di tangan pemilik akun.
//
// Pagar lain sengaja tidak bisa dilewati: ban, akun dibekukan, dokumen belum
// disetujui, harga sudah lewat (slippage), dan sinyal duplikat tetap menolak
// walau manual.
func OverrideKuotaManual(reason RejectReason) bool {
	switch reason {
	case RejectDailyQuota, RejectDailyWin, RejectTwoStrike, RejectOpenPosition:
		return true
	default:
		return false
	}
}

// RejectGroupOf memetakan alasan penolakan ke grupnya.
//
// Alasan yang belum dikenal jatuh ke GroupBatal: lebih aman menyatakan setup
// berakhir daripada menjanjikan setup masih dipantau padahal tidak.
func RejectGroupOf(reason RejectReason) RejectGroup {
	switch reason {
	case RejectNone:
		return GroupNone

	case RejectSlippage:
		return GroupHarga

	case RejectDailyQuota, RejectDailyWin, RejectTwoStrike:
		return GroupKuota

	case RejectOpenPosition, RejectExistingSymbolPosition:
		return GroupPosisi

	case RejectLegalPending, RejectAccountFrozen, RejectSuspended,
		RejectAccountBanned, RejectDuplicate, RejectConnectorOffline,
		RejectLotTooSmall, RejectCryptoMinNotional, RejectInsufficientMargin,
		RejectCryptoSymbolOnly:
		return GroupAkun

	case RejectEntitlement, RejectStrategyTier, RejectStrategyDisabled:
		return GroupTerkunci

	case RejectMarketClosed:
		return GroupPasar

	case RejectMaintenance, RejectReadOnly:
		return GroupSistem

	case RejectExpired, RejectWaitingNext, RejectNotReady, RejectTerminal,
		RejectBadSignal:
		return GroupBatal

	default:
		return GroupBatal
	}
}

// RejectTerkirimKeTelegram menandai alasan yang layak dikirim sebagai pesan.
// Penahanan karena tier atau metode hanya tampil di dashboard.
func RejectTerkirimKeTelegram(reason RejectReason) bool {
	return RejectGroupOf(reason) != GroupTerkunci
}

// Teks mengembalikan kalimat alasan yang siap ditampilkan ke user.
func (r RejectReason) Teks() string {
	return string(r)
}

// alasanMenggantikan melaporkan apakah alasan baru harus menimpa alasan lama
// pada baris user_signal.
//
// Sebagian alasan hanya berlaku sesaat: "Pasar sedang tutup" benar saat sinyal
// tiba, tetapi menyesatkan bila menempel di riwayat setelah setup kedaluwarsa
// (kasus 16 Nov 2026: sinyal terbit Minggu malam NY lalu tertulis "pasar tutup"
// padahal sesinya sudah buka). Alasan akhir selalu menimpa alasan sesaat;
// sesama alasan sesaat, yang terbaru berlaku.
func alasanMenggantikan(lama, baru string) bool {
	if baru == "" {
		return false
	}
	if lama == "" {
		return true
	}
	if lama == baru {
		return true
	}
	return !alasanAkhir(lama) || alasanAkhir(baru)
}

// alasanAkhir menandai alasan yang menyatakan nasib akhir sinyal.
func alasanAkhir(reason string) bool {
	switch RejectReason(reason) {
	case RejectExpired, RejectWaitingNext, RejectNotReady, RejectTerminal,
		RejectBadSignal, RejectDuplicate:
		return true
	}
	return false
}

// alasanTerbaru memilih alasan yang disimpan pada baris user_signal.
//
// Alasan lama dipertahankan hanya bila alasan baru kosong atau sama-sama
// sesaat dan yang baru tidak berhak menimpanya. Hasilnya dipakai untuk
// penyimpanan sekaligus untuk event, agar keduanya tidak pernah berbeda.
func alasanTerbaru(lama, baru string) string {
	if alasanMenggantikan(lama, baru) {
		return baru
	}
	return lama
}
