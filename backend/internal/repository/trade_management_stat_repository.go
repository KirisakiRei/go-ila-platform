package repository

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"

	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"

	"gorm.io/gorm"
)

// TradeManagementPositionRow adalah proyeksi ringan dari tabel position untuk
// menghitung agregat performa per konfigurasi Trade Management.
type TradeManagementPositionRow struct {
	BrokerAccountID       string  `gorm:"column:broker_account_id"`
	Symbol                string  `gorm:"column:symbol"`
	Htf                   string  `gorm:"column:htf"`
	Ltf                   string  `gorm:"column:ltf"`
	TradeMgmtHash         string  `gorm:"column:trade_mgmt_hash"`
	TradeMgmtSnapshotJSON string  `gorm:"column:trade_mgmt_snapshot_json"`
	OutcomeR              float64 `gorm:"column:outcome_r"`
}

// TradeManagementStatRepository mengelola statistik agregat performa konfigurasi
// Trade Management komunitas.
type TradeManagementStatRepository interface {
	// ListByScope membaca seluruh baris agregat untuk satu scope ("" berarti semua).
	ListByScope(ctx context.Context, symbol, htf, ltf string) ([]model.TradeManagementStat, error)
	// FindByScopeAndHash mencari satu baris agregat berdasarkan scope dan hash.
	FindByScopeAndHash(ctx context.Context, symbol, htf, ltf, hash string) (*model.TradeManagementStat, error)
	// ReplaceAll mengganti seluruh snapshot agregat dalam satu transaksi atomik.
	ReplaceAll(ctx context.Context, stats []model.TradeManagementStat) error
	// ListClosedRealPositions membaca posisi real tertutup yang memiliki hash
	// untuk dihitung ulang oleh runner secara periodik.
	ListClosedRealPositions(ctx context.Context) ([]TradeManagementPositionRow, error)
	// ListActiveAccounts membaca seluruh akun broker aktif untuk menghitung jumlah
	// pemakai aktif per konfigurasi.
	ListActiveAccounts(ctx context.Context) ([]model.BrokerAccount, error)
	// ListActivePairTimeframes membaca seluruh baris saklar timeframe aktif
	// (is_watch=true atau punya override) milik akun aktif.
	ListActivePairTimeframes(ctx context.Context) ([]model.AccountPairTimeframe, error)
	// ListFilterOptions membaca daftar simbol & cycle yang memiliki statistik atau
	// pair aktif untuk dropdown filter modal Lihat Semua.
	ListFilterOptions(ctx context.Context) (symbols []string, cycles []TimeframePairRef, err error)
}

type tradeManagementStatRepository struct {
	db *gorm.DB
}

// NewTradeManagementStatRepository merangkai penyimpanan statistik Trade Management.
func NewTradeManagementStatRepository(db *gorm.DB) TradeManagementStatRepository {
	return &tradeManagementStatRepository{db: db}
}

func (r *tradeManagementStatRepository) ListByScope(ctx context.Context, symbol, htf, ltf string) ([]model.TradeManagementStat, error) {
	var rows []model.TradeManagementStat
	err := r.db.WithContext(ctx).
		Where("scope_symbol = ? AND scope_htf = ? AND scope_ltf = ?",
			strings.ToUpper(strings.TrimSpace(symbol)),
			CanonTimeframe(htf),
			CanonTimeframe(ltf),
		).
		Find(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("membaca statistik trade management: %w", err)
	}
	return rows, nil
}

func (r *tradeManagementStatRepository) FindByScopeAndHash(ctx context.Context, symbol, htf, ltf, hash string) (*model.TradeManagementStat, error) {
	var row model.TradeManagementStat
	err := r.db.WithContext(ctx).
		Where("scope_symbol = ? AND scope_htf = ? AND scope_ltf = ? AND trade_mgmt_hash = ?",
			strings.ToUpper(strings.TrimSpace(symbol)),
			CanonTimeframe(htf),
			CanonTimeframe(ltf),
			strings.TrimSpace(hash),
		).
		First(&row).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("mencari statistik trade management: %w", err)
	}
	return &row, nil
}

func (r *tradeManagementStatRepository) ReplaceAll(ctx context.Context, stats []model.TradeManagementStat) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Unscoped().Where("1 = 1").Delete(&model.TradeManagementStat{}).Error; err != nil {
			return fmt.Errorf("membersihkan statistik trade management lama: %w", err)
		}
		if len(stats) == 0 {
			return nil
		}
		if err := tx.CreateInBatches(&stats, 200).Error; err != nil {
			return fmt.Errorf("menyimpan statistik trade management: %w", err)
		}
		return nil
	})
}

func (r *tradeManagementStatRepository) ListClosedRealPositions(ctx context.Context) ([]TradeManagementPositionRow, error) {
	var rows []TradeManagementPositionRow
	err := r.db.WithContext(ctx).
		Model(&model.Position{}).
		Select("broker_account_id, symbol, htf, ltf, trade_mgmt_hash, trade_mgmt_snapshot_json, outcome_r").
		Where("is_dry_run = ? AND trade_mgmt_hash <> '' AND status IN ?",
			false,
			[]string{
				model.PositionStatusClosedTP,
				model.PositionStatusClosedSL,
				model.PositionStatusClosedManual,
			},
		).
		Find(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("membaca posisi tertutup untuk statistik trade management: %w", err)
	}
	return rows, nil
}

func (r *tradeManagementStatRepository) ListActiveAccounts(ctx context.Context) ([]model.BrokerAccount, error) {
	var rows []model.BrokerAccount
	err := r.db.WithContext(ctx).
		Where("is_active = ? AND deleted_at IS NULL", true).
		Find(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("membaca akun broker aktif: %w", err)
	}
	return rows, nil
}

func (r *tradeManagementStatRepository) ListActivePairTimeframes(ctx context.Context) ([]model.AccountPairTimeframe, error) {
	var rows []model.AccountPairTimeframe
	err := r.db.WithContext(ctx).
		Where("deleted_at IS NULL AND broker_account_id NOT LIKE ?", model.UserWatchScopePrefix+"%").
		Where("is_watch = ? OR target_rr IS NOT NULL OR sl_rules_json IS NOT NULL OR partial_rules_json IS NOT NULL", true).
		Find(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("membaca saklar timeframe aktif: %w", err)
	}
	return rows, nil
}

func (r *tradeManagementStatRepository) ListFilterOptions(ctx context.Context) ([]string, []TimeframePairRef, error) {
	var statSymbols []string
	if err := r.db.WithContext(ctx).
		Model(&model.TradeManagementStat{}).
		Distinct("scope_symbol").
		Where("scope_symbol <> ''").
		Pluck("scope_symbol", &statSymbols).Error; err != nil {
		return nil, nil, fmt.Errorf("membaca opsi simbol statistik: %w", err)
	}

	var pairSymbols []string
	if err := r.db.WithContext(ctx).
		Model(&model.TradingPair{}).
		Distinct("symbol").
		Where("is_enabled = ? AND deleted_at IS NULL", true).
		Pluck("symbol", &pairSymbols).Error; err != nil {
		// Tidak fatal bila tabel trading_pair belum terisi pada test terisolasi.
		pairSymbols = nil
	}

	symSet := map[string]struct{}{}
	for _, s := range statSymbols {
		if clean := strings.ToUpper(strings.TrimSpace(s)); clean != "" {
			symSet[clean] = struct{}{}
		}
	}
	for _, s := range pairSymbols {
		if clean := strings.ToUpper(strings.TrimSpace(s)); clean != "" {
			symSet[clean] = struct{}{}
		}
	}
	symbols := make([]string, 0, len(symSet))
	for s := range symSet {
		symbols = append(symbols, s)
	}
	sort.Strings(symbols)

	type cycleRow struct {
		Htf string `gorm:"column:scope_htf"`
		Ltf string `gorm:"column:scope_ltf"`
	}
	var statCycles []cycleRow
	if err := r.db.WithContext(ctx).
		Model(&model.TradeManagementStat{}).
		Select("DISTINCT scope_htf, scope_ltf").
		Where("scope_htf <> '' AND scope_ltf <> ''").
		Scan(&statCycles).Error; err != nil {
		return nil, nil, fmt.Errorf("membaca opsi cycle statistik: %w", err)
	}

	cycleMap := map[string]TimeframePairRef{}
	for _, c := range statCycles {
		h := CanonTimeframe(c.Htf)
		l := CanonTimeframe(c.Ltf)
		if h != "" && l != "" {
			cycleMap[h+"|"+l] = TimeframePairRef{Htf: h, Ltf: l}
		}
	}
	// Sertakan cycle pakem ILA dalam bentuk kanonik agar dropdown selalu cocok saat filter.
	defaults := []TimeframePairRef{
		{Htf: "W", Ltf: "4H"},
		{Htf: "D", Ltf: "1H"},
		{Htf: "4H", Ltf: "15M"},
		{Htf: "1H", Ltf: "5M"},
		{Htf: "15M", Ltf: "1M"},
	}
	for _, d := range defaults {
		if _, ok := cycleMap[d.Htf+"|"+d.Ltf]; !ok {
			cycleMap[d.Htf+"|"+d.Ltf] = d
		}
	}
	cycles := make([]TimeframePairRef, 0, len(cycleMap))
	for _, c := range cycleMap {
		cycles = append(cycles, c)
	}
	sort.Slice(cycles, func(i, j int) bool {
		if cycles[i].Htf != cycles[j].Htf {
			return timeframeRank(cycles[i].Htf) > timeframeRank(cycles[j].Htf)
		}
		return timeframeRank(cycles[i].Ltf) > timeframeRank(cycles[j].Ltf)
	})
	return symbols, cycles, nil
}

func timeframeRank(tf string) int {
	switch strings.ToUpper(strings.TrimSpace(tf)) {
	case "MN", "1M":
		return 100
	case "W", "1W", "W1":
		return 90
	case "D", "1D", "D1":
		return 80
	case "H4", "4H":
		return 70
	case "H1", "1H":
		return 60
	case "M30", "30M":
		return 50
	case "M15", "15M":
		return 40
	case "M5", "5M":
		return 30
	case "M1", "1M_MIN":
		return 20
	default:
		return 10
	}
}
