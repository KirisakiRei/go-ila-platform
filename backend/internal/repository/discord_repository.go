package repository

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"ila/backend/internal/discord"
	"ila/backend/internal/model"
)

// DiscordBroadcastView menggabungkan catatan kiriman Discord dengan hasil
// evaluasi harga sinyal terkini dari tabel signal.
type DiscordBroadcastView struct {
	ID                string     `json:"id"`
	SignalID          string     `json:"signal_id"`
	Symbol            string     `json:"symbol"`
	FeedSource        string     `json:"feed_source"`
	StrategyVersion   string     `json:"strategy_version"`
	Htf               string     `json:"htf"`
	Ltf               string     `json:"ltf"`
	Direction         string     `json:"direction"`
	EntryPrice        float64    `json:"entry_price"`
	StopLoss          float64    `json:"stop_loss"`
	TakeProfit        float64    `json:"take_profit"`
	RiskReward        float64    `json:"risk_reward"`
	DailySeq          int        `json:"daily_seq"`
	CycleSeq          int        `json:"cycle_seq"`
	CycleLimit        int        `json:"cycle_limit"`
	MessageID         string     `json:"message_id"`
	ChannelID         string     `json:"channel_id"`
	GuildID           string     `json:"guild_id"`
	OutcomeStatus     string     `json:"outcome_status"`
	OutcomeNotifiedAt *time.Time `json:"outcome_notified_at,omitempty"`
	SentDate          string     `json:"sent_date"`
	SentAt            time.Time  `json:"sent_at"`
	EvalStatus        string     `json:"eval_status"`
	EvalRLower        float64    `json:"eval_r_lower"`
	EvalAt            *time.Time `json:"eval_at,omitempty"`
}

// DiscordRepository mengelola penyimpanan konfigurasi & riwayat siaran Discord.
type DiscordRepository struct {
	db  *gorm.DB
	now func() time.Time
}

// NewDiscordRepository membuat repository Discord berbasis GORM.
func NewDiscordRepository(db *gorm.DB) *DiscordRepository {
	return &DiscordRepository{
		db:  db,
		now: func() time.Time { return time.Now().UTC() },
	}
}

// LoadSetting membaca satu nilai mentah dari system_setting; kosong bila belum ada.
func (r *DiscordRepository) LoadSetting(ctx context.Context, key string) (string, error) {
	var row model.SystemSetting
	err := r.db.WithContext(ctx).Where("key = ?", key).First(&row).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return "", nil
		}
		return "", fmt.Errorf("membaca pengaturan %s: %w", key, err)
	}
	return row.Value, nil
}

// SaveSetting menulis nilai ke system_setting secara upsert.
func (r *DiscordRepository) SaveSetting(ctx context.Context, key, value, reason, actorID string) error {
	row := &model.SystemSetting{
		Key:       key,
		Value:     value,
		Reason:    reason,
		UpdatedBy: actorID,
		UpdatedAt: r.now(),
	}
	err := r.db.WithContext(ctx).Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "key"}},
		DoUpdates: clause.AssignmentColumns([]string{"value", "reason", "updated_by", "updated_at"}),
	}).Create(row).Error
	if err != nil {
		return fmt.Errorf("menyimpan pengaturan %s: %w", key, err)
	}
	return nil
}

// CountSentOnDate menghitung jumlah sinyal yang sudah terkirim ke Discord pada tanggal WIB tertentu.
func (r *DiscordRepository) CountSentOnDate(ctx context.Context, dateWIB string) (int64, error) {
	var count int64
	err := r.db.WithContext(ctx).Model(&model.DiscordBroadcast{}).
		Where("sent_date = ?", dateWIB).
		Count(&count).Error
	if err != nil {
		return 0, fmt.Errorf("menghitung kuota harian discord: %w", err)
	}
	return count, nil
}

// CountSentByCycleOnDate menghitung jumlah kiriman per cycle kanonik (mis. "H4/M15")
// pada satu tanggal WIB tertentu.
func (r *DiscordRepository) CountSentByCycleOnDate(ctx context.Context, dateWIB string) (map[string]int64, error) {
	var rows []struct {
		Htf string
		Ltf string
	}
	err := r.db.WithContext(ctx).Model(&model.DiscordBroadcast{}).
		Select("htf, ltf").
		Where("sent_date = ?", dateWIB).
		Find(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("menghitung kuota per cycle discord: %w", err)
	}
	out := make(map[string]int64, len(rows))
	for _, row := range rows {
		if key := discord.CanonicalCycle(row.Htf, row.Ltf); key != "" {
			out[key]++
		}
	}
	return out, nil
}

// HasBroadcast mengecek apakah signal_id tertentu sudah pernah dikirim ke Discord.
func (r *DiscordRepository) HasBroadcast(ctx context.Context, signalID string) (bool, error) {
	var count int64
	err := r.db.WithContext(ctx).Model(&model.DiscordBroadcast{}).
		Where("signal_id = ?", signalID).
		Count(&count).Error
	if err != nil {
		return false, fmt.Errorf("memeriksa duplikat signal_id discord: %w", err)
	}
	return count > 0, nil
}

// HasRecentDuplicate mencegah spam lintas broker feed saat setup identik
// (pair + arah + strategi + cycle) terbit hampir bersamaan.
func (r *DiscordRepository) HasRecentDuplicate(ctx context.Context, symbol, direction, strategy, htf, ltf string, since time.Time) (bool, error) {
	var rows []model.DiscordBroadcast
	err := r.db.WithContext(ctx).
		Where("UPPER(symbol) = ? AND UPPER(direction) = ? AND LOWER(strategy_version) = ? AND sent_at >= ?",
			strings.ToUpper(strings.TrimSpace(symbol)),
			strings.ToUpper(strings.TrimSpace(direction)),
			strings.ToLower(strings.TrimSpace(strategy)),
			since).
		Find(&rows).Error
	if err != nil {
		return false, fmt.Errorf("memeriksa duplikat lintas feed discord: %w", err)
	}
	targetCycle := discord.CanonicalCycle(htf, ltf)
	for _, row := range rows {
		if targetCycle == "" || discord.CanonicalCycle(row.Htf, row.Ltf) == targetCycle {
			return true, nil
		}
	}
	return false, nil
}

// RecordBroadcast menyimpan catatan kiriman Discord (idempoten berdasarkan signal_id).
func (r *DiscordRepository) RecordBroadcast(ctx context.Context, rec *model.DiscordBroadcast) error {
	if rec.ID == "" {
		rec.ID = uuid.New().String()
	}
	if rec.SentAt.IsZero() {
		rec.SentAt = r.now()
	}
	if rec.SentDate == "" {
		rec.SentDate = discord.TradingDateKey(rec.SentAt)
	}
	err := r.db.WithContext(ctx).Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "signal_id"}},
		DoNothing: true,
	}).Create(rec).Error
	if err != nil {
		return fmt.Errorf("mencatat siaran discord: %w", err)
	}
	return nil
}

// ListForRecapDate mengambil seluruh sinyal Discord pada satu tanggal WIB
// beserta status evaluasi TP/SL/Running dari tabel signal.
func (r *DiscordRepository) ListForRecapDate(ctx context.Context, dateWIB string) ([]DiscordBroadcastView, error) {
	var rows []DiscordBroadcastView
	err := r.db.WithContext(ctx).
		Table("discord_broadcast AS db").
		Select(`db.id, db.signal_id, db.symbol, db.feed_source, db.strategy_version,
			db.htf, db.ltf, db.direction, db.entry_price, db.stop_loss, db.take_profit,
			db.risk_reward, db.sent_date, db.sent_at,
			COALESCE(s.setup_eval_status, '') AS eval_status,
			COALESCE(s.setup_eval_r_lower, 0) AS eval_r_lower`).
		Joins("LEFT JOIN signal AS s ON s.signal_id = db.signal_id").
		Where("db.sent_date = ?", dateWIB).
		Order("db.sent_at ASC").
		Scan(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("membaca daftar rekap discord %s: %w", dateWIB, err)
	}
	return rows, nil
}

// ListRecent mengambil riwayat kiriman Discord terbaru untuk tampilan admin.
func (r *DiscordRepository) ListRecent(ctx context.Context, limit int) ([]DiscordBroadcastView, error) {
	if limit <= 0 {
		limit = 10
	}
	if limit > 50 {
		limit = 50
	}
	var rows []DiscordBroadcastView
	err := r.db.WithContext(ctx).
		Table("discord_broadcast AS db").
		Select(`db.id, db.signal_id, db.symbol, db.feed_source, db.strategy_version,
			db.htf, db.ltf, db.direction, db.entry_price, db.stop_loss, db.take_profit,
			db.risk_reward, db.daily_seq, db.cycle_seq, db.cycle_limit,
			db.message_id, db.channel_id, db.guild_id, db.outcome_status, db.outcome_notified_at,
			db.sent_date, db.sent_at,
			COALESCE(s.setup_eval_status, '') AS eval_status,
			COALESCE(s.setup_eval_r_lower, 0) AS eval_r_lower,
			s.setup_eval_at AS eval_at`).
		Joins("LEFT JOIN signal AS s ON s.signal_id = db.signal_id").
		Order("db.sent_at DESC").
		Limit(limit).
		Scan(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("membaca riwayat siaran discord: %w", err)
	}
	return rows, nil
}

// DiscordBroadcastFilter menyaring riwayat siaran Discord dengan paginasi server.
type DiscordBroadcastFilter struct {
	Symbol     string
	EvalStatus string
	Page       int
	PerPage    int
}

// ListBroadcastsPaged mengambil riwayat kiriman Discord terpaginasi beserta total baris.
func (r *DiscordRepository) ListBroadcastsPaged(ctx context.Context, filter DiscordBroadcastFilter) ([]DiscordBroadcastView, int64, error) {
	page := filter.Page
	if page < 1 {
		page = 1
	}
	perPage := filter.PerPage
	if perPage < 1 {
		perPage = 10
	}
	if perPage > 100 {
		perPage = 100
	}

	base := r.db.WithContext(ctx).
		Table("discord_broadcast AS db").
		Joins("LEFT JOIN signal AS s ON s.signal_id = db.signal_id")

	if sym := strings.ToUpper(strings.TrimSpace(filter.Symbol)); sym != "" {
		base = base.Where("UPPER(db.symbol) = ?", sym)
	}
	switch status := strings.ToUpper(strings.TrimSpace(filter.EvalStatus)); status {
	case "TP", "SL", "NO_ENTRY":
		base = base.Where("UPPER(COALESCE(s.setup_eval_status, '')) = ?", status)
	case "RUNNING":
		base = base.Where("UPPER(COALESCE(s.setup_eval_status, '')) NOT IN ('TP', 'SL', 'NO_ENTRY')")
	}

	var total int64
	if err := base.Count(&total).Error; err != nil {
		return nil, 0, fmt.Errorf("menghitung riwayat siaran discord: %w", err)
	}
	if total == 0 {
		return []DiscordBroadcastView{}, 0, nil
	}

	var rows []DiscordBroadcastView
	err := base.
		Select(`db.id, db.signal_id, db.symbol, db.feed_source, db.strategy_version,
			db.htf, db.ltf, db.direction, db.entry_price, db.stop_loss, db.take_profit,
			db.risk_reward, db.daily_seq, db.cycle_seq, db.cycle_limit,
			db.message_id, db.channel_id, db.guild_id, db.outcome_status, db.outcome_notified_at,
			db.sent_date, db.sent_at,
			COALESCE(s.setup_eval_status, '') AS eval_status,
			COALESCE(s.setup_eval_r_lower, 0) AS eval_r_lower,
			s.setup_eval_at AS eval_at`).
		Order("db.sent_at DESC").
		Limit(perPage).
		Offset((page - 1) * perPage).
		Scan(&rows).Error
	if err != nil {
		return nil, 0, fmt.Errorf("membaca riwayat siaran discord terpaginasi: %w", err)
	}
	return rows, total, nil
}

// ListPendingOutcomeAlerts mengambil siaran Discord terbaru yang sinyal aslinya
// sudah berstatus TP atau SL namun alert hasilnya belum pernah dikirim.
func (r *DiscordRepository) ListPendingOutcomeAlerts(ctx context.Context, since time.Time, limit int) ([]DiscordBroadcastView, error) {
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	var rows []DiscordBroadcastView
	err := r.db.WithContext(ctx).
		Table("discord_broadcast AS db").
		Select(`db.id, db.signal_id, db.symbol, db.feed_source, db.strategy_version,
			db.htf, db.ltf, db.direction, db.entry_price, db.stop_loss, db.take_profit,
			db.risk_reward, db.daily_seq, db.cycle_seq, db.cycle_limit,
			db.message_id, db.channel_id, db.guild_id, db.outcome_status, db.outcome_notified_at,
			db.sent_date, db.sent_at,
			COALESCE(s.setup_eval_status, '') AS eval_status,
			COALESCE(s.setup_eval_r_lower, 0) AS eval_r_lower,
			s.setup_eval_at AS eval_at`).
		Joins("LEFT JOIN signal AS s ON s.signal_id = db.signal_id").
		Where("db.outcome_notified_at IS NULL AND db.sent_at >= ?", since).
		Where("UPPER(COALESCE(s.setup_eval_status, '')) IN ?", []string{model.EvalTP, model.EvalSL}).
		Order("db.sent_at ASC").
		Limit(limit).
		Scan(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("membaca pending outcome discord: %w", err)
	}
	return rows, nil
}

// MarkOutcomeNotified menandai satu siaran Discord sudah dikirimkan alert TP/SL-nya.
func (r *DiscordRepository) MarkOutcomeNotified(ctx context.Context, id, outcomeStatus string, at time.Time) error {
	if at.IsZero() {
		at = r.now()
	}
	err := r.db.WithContext(ctx).
		Model(&model.DiscordBroadcast{}).
		Where("id = ? AND outcome_notified_at IS NULL", id).
		Updates(map[string]any{
			"outcome_status":      strings.ToUpper(strings.TrimSpace(outcomeStatus)),
			"outcome_notified_at": at,
		}).Error
	if err != nil {
		return fmt.Errorf("menandai hasil discord %s: %w", id, err)
	}
	return nil
}

// FindLatestStructuredSignal mencari sinyal asli terbaru yang memiliki struktur
// lengkap (htf_sweep_json, cisd_json, entry/SL/TP) untuk contoh Test Sinyal.
func (r *DiscordRepository) FindLatestStructuredSignal(ctx context.Context, symbols, strategies []string) (*model.Signal, error) {
	query := func(useFilter bool) (*model.Signal, error) {
		q := r.db.WithContext(ctx).Model(&model.Signal{}).
			Where("entry_price > 0 AND stop_loss > 0 AND take_profit > 0").
			Where("COALESCE(htf_sweep_json, '') <> '' AND COALESCE(cisd_json, '') <> ''").
			Where("COALESCE(htf, '') <> '' AND COALESCE(ltf, '') <> ''")
		if useFilter {
			if len(symbols) > 0 {
				q = q.Where("UPPER(symbol) IN ?", symbols)
			}
			if len(strategies) > 0 {
				q = q.Where("LOWER(strategy_version) IN ?", strategies)
			}
		}
		var sig model.Signal
		err := q.Order("published_at DESC").First(&sig).Error
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil, nil
			}
			return nil, err
		}
		return &sig, nil
	}
	if sig, err := query(true); err != nil || sig != nil {
		return sig, err
	}
	return query(false)
}

// FindSignalByBroadcastMessageID mengambil data sinyal asli berdasarkan message_id
// Discord untuk keperluan bedah sinyal saat user me-reply kartu sinyal dan mention ILA AI.
func (r *DiscordRepository) FindSignalByBroadcastMessageID(ctx context.Context, messageID string) (*model.Signal, error) {
	msgID := strings.TrimSpace(messageID)
	if msgID == "" {
		return nil, nil
	}
	var bc model.DiscordBroadcast
	err := r.db.WithContext(ctx).Where("message_id = ?", msgID).First(&bc).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	var sig model.Signal
	if err := r.db.WithContext(ctx).Where("signal_id = ?", bc.SignalID).First(&sig).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return &model.Signal{
				SignalID:        bc.SignalID,
				Symbol:          bc.Symbol,
				FeedSource:      bc.FeedSource,
				StrategyVersion: bc.StrategyVersion,
				Htf:             bc.Htf,
				Ltf:             bc.Ltf,
				Direction:       bc.Direction,
				EntryPrice:      bc.EntryPrice,
				StopLoss:        bc.StopLoss,
				TakeProfit:      bc.TakeProfit,
				RiskReward:      bc.RiskReward,
				PublishedAt:     bc.SentAt,
			}, nil
		}
		return nil, err
	}
	return &sig, nil
}

// FindSignalBySignalID membaca satu sinyal penuh berdasarkan signal_id untuk analisa detail.
func (r *DiscordRepository) FindSignalBySignalID(ctx context.Context, signalID string) (*model.Signal, error) {
	id := strings.TrimSpace(signalID)
	if id == "" {
		return nil, nil
	}
	var sig model.Signal
	if err := r.db.WithContext(ctx).Where("signal_id = ?", id).First(&sig).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, fmt.Errorf("membaca detail sinyal discord: %w", err)
	}
	return &sig, nil
}

// ListForRecapDateRange mengambil seluruh sinyal Discord pada rentang tanggal WIB inklusif
// (startDateWIB..endDateWIB) beserta status evaluasi TP/SL/Running terkini.
func (r *DiscordRepository) ListForRecapDateRange(ctx context.Context, startDateWIB, endDateWIB string) ([]DiscordBroadcastView, error) {
	var rows []DiscordBroadcastView
	err := r.db.WithContext(ctx).
		Table("discord_broadcast AS db").
		Select(`db.id, db.signal_id, db.symbol, db.feed_source, db.strategy_version,
			db.htf, db.ltf, db.direction, db.entry_price, db.stop_loss, db.take_profit,
			db.risk_reward, db.daily_seq, db.outcome_status, db.sent_date, db.sent_at,
			COALESCE(s.setup_eval_status, '') AS eval_status,
			COALESCE(s.setup_eval_r_lower, 0) AS eval_r_lower`).
		Joins("LEFT JOIN signal AS s ON s.signal_id = db.signal_id").
		Where("db.sent_date >= ? AND db.sent_date <= ?", startDateWIB, endDateWIB).
		Order("db.sent_at ASC").
		Scan(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("membaca daftar rekap discord %s..%s: %w", startDateWIB, endDateWIB, err)
	}
	return rows, nil
}

// ListCarryOverClosedInRange mengambil sinyal dari periode sebelum startDateWIB
// yang baru selesai TP/SL pada rentang hari trading startDateWIB..endDateWIB.
func (r *DiscordRepository) ListCarryOverClosedInRange(ctx context.Context, startDateWIB, endDateWIB string) ([]DiscordBroadcastView, error) {
	startKey := strings.TrimSpace(startDateWIB)
	endKey := strings.TrimSpace(endDateWIB)
	startT, errS := time.Parse("2006-01-02", startKey)
	endT, errE := time.Parse("2006-01-02", endKey)
	if errS != nil || errE != nil {
		return nil, fmt.Errorf("rentang tanggal carry-over tidak valid: %s..%s", startDateWIB, endDateWIB)
	}
	// Rentang UTC longgar (-24j .. +48j) untuk menjaring semua batas hari trading NY (18:00 NY),
	// lalu disaring tepat memakai discord.TradingDateKey agar konsisten dengan sent_date.
	utcLo := startT.UTC().Add(-24 * time.Hour)
	utcHi := endT.UTC().Add(48 * time.Hour)

	var candidates []DiscordBroadcastView
	err := r.db.WithContext(ctx).
		Table("discord_broadcast AS db").
		Select(`db.id, db.signal_id, db.symbol, db.feed_source, db.strategy_version,
			db.htf, db.ltf, db.direction, db.entry_price, db.stop_loss, db.take_profit,
			db.risk_reward, db.daily_seq, db.cycle_seq, db.cycle_limit,
			db.message_id, db.channel_id, db.guild_id, db.outcome_status, db.outcome_notified_at,
			db.sent_date, db.sent_at,
			COALESCE(NULLIF(s.setup_eval_status, ''), db.outcome_status, '') AS eval_status,
			COALESCE(s.setup_eval_r_lower, 0) AS eval_r_lower,
			s.setup_eval_at AS eval_at`).
		Joins("LEFT JOIN signal AS s ON s.signal_id = db.signal_id").
		Where("db.sent_date < ?", startKey).
		Where("UPPER(COALESCE(NULLIF(s.setup_eval_status, ''), db.outcome_status, '')) IN ?", []string{model.EvalTP, model.EvalSL}).
		Where("COALESCE(s.setup_eval_at, db.outcome_notified_at) >= ? AND COALESCE(s.setup_eval_at, db.outcome_notified_at) < ?", utcLo, utcHi).
		Order("COALESCE(s.setup_eval_at, db.outcome_notified_at) ASC, db.sent_at ASC").
		Scan(&candidates).Error
	if err != nil {
		return nil, fmt.Errorf("membaca carry-over rekap discord %s..%s: %w", startKey, endKey, err)
	}

	out := make([]DiscordBroadcastView, 0, len(candidates))
	for _, row := range candidates {
		var closedAt time.Time
		if row.EvalAt != nil && !row.EvalAt.IsZero() {
			closedAt = *row.EvalAt
		} else if row.OutcomeNotifiedAt != nil && !row.OutcomeNotifiedAt.IsZero() {
			closedAt = *row.OutcomeNotifiedAt
		} else {
			continue
		}
		closedDay := discord.TradingDateKey(closedAt)
		if closedDay >= startKey && closedDay <= endKey {
			out = append(out, row)
		}
	}
	return out, nil
}

// HasRecapLog memeriksa apakah arsip rekap untuk (periodType, periodKey) sudah tercatat.
func (r *DiscordRepository) HasRecapLog(ctx context.Context, periodType, periodKey string) (bool, error) {
	var count int64
	err := r.db.WithContext(ctx).Model(&model.DiscordRecapLog{}).
		Where("period_type = ? AND period_key = ?", strings.TrimSpace(periodType), strings.TrimSpace(periodKey)).
		Count(&count).Error
	if err != nil {
		return false, fmt.Errorf("memeriksa arsip rekap discord %s/%s: %w", periodType, periodKey, err)
	}
	return count > 0, nil
}

// RecordRecapLog menyimpan snapshot arsip rekap periodik secara idempoten.
func (r *DiscordRepository) RecordRecapLog(ctx context.Context, rec *model.DiscordRecapLog) error {
	if rec.ID == "" {
		rec.ID = uuid.New().String()
	}
	if rec.SentAt.IsZero() {
		rec.SentAt = r.now()
	}
	if strings.TrimSpace(rec.BreakdownJSON) == "" {
		rec.BreakdownJSON = "{}"
	}
	err := r.db.WithContext(ctx).Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "period_type"}, {Name: "period_key"}},
		DoNothing: true,
	}).Create(rec).Error
	if err != nil {
		return fmt.Errorf("menyimpan arsip rekap discord %s/%s: %w", rec.PeriodType, rec.PeriodKey, err)
	}
	return nil
}

// ListOpenRecapLogs mengambil arsip rekap (harian/mingguan/bulanan/quarterly/tahunan)
// yang masih memiliki call berstatus Running agar dapat diperbarui otomatis saat
// call tersebut selesai TP/SL.
func (r *DiscordRepository) ListOpenRecapLogs(ctx context.Context, since time.Time, limit int) ([]model.DiscordRecapLog, error) {
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	var rows []model.DiscordRecapLog
	err := r.db.WithContext(ctx).Model(&model.DiscordRecapLog{}).
		Where("running_count > 0 AND sent_at >= ?", since).
		Order("sent_at ASC").
		Limit(limit).
		Find(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("membaca arsip rekap discord terbuka: %w", err)
	}
	return rows, nil
}

// UpdateRecapLog memperbarui metrik hasil pada arsip rekap yang sudah tercatat.
func (r *DiscordRepository) UpdateRecapLog(ctx context.Context, rec *model.DiscordRecapLog) error {
	if rec == nil {
		return fmt.Errorf("arsip rekap nil")
	}
	if strings.TrimSpace(rec.BreakdownJSON) == "" {
		rec.BreakdownJSON = "{}"
	}
	err := r.db.WithContext(ctx).Model(&model.DiscordRecapLog{}).
		Where("period_type = ? AND period_key = ?", strings.TrimSpace(rec.PeriodType), strings.TrimSpace(rec.PeriodKey)).
		Updates(map[string]any{
			"total_signals":   rec.TotalSignals,
			"tp_count":        rec.TPCount,
			"sl_count":        rec.SLCount,
			"running_count":   rec.RunningCount,
			"no_entry_count":  rec.NoEntryCount,
			"win_rate":        rec.WinRate,
			"net_r":           rec.NetR,
			"max_win_streak":  rec.MaxWinStreak,
			"max_loss_streak": rec.MaxLossStreak,
			"max_drawdown_r":  rec.MaxDrawdownR,
			"breakdown_json":  rec.BreakdownJSON,
		}).Error
	if err != nil {
		return fmt.Errorf("memperbarui arsip rekap discord %s/%s: %w", rec.PeriodType, rec.PeriodKey, err)
	}
	return nil
}

// ListRecapLogs mengambil arsip rekap terbaru dengan batas aman (default 12, maks 50).
func (r *DiscordRepository) ListRecapLogs(ctx context.Context, periodType string, limit int) ([]model.DiscordRecapLog, error) {
	if limit <= 0 {
		limit = 12
	}
	if limit > 50 {
		limit = 50
	}
	q := r.db.WithContext(ctx).Model(&model.DiscordRecapLog{})
	if pt := strings.TrimSpace(periodType); pt != "" {
		q = q.Where("period_type = ?", pt)
	}
	var rows []model.DiscordRecapLog
	if err := q.Order("end_date DESC, sent_at DESC").Limit(limit).Find(&rows).Error; err != nil {
		return nil, fmt.Errorf("membaca daftar arsip rekap discord: %w", err)
	}
	return rows, nil
}
