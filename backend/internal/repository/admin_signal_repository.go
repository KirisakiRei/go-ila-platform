package repository

import (
	"context"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"

	"ila/backend/internal/model"
	"ila/backend/internal/pagination"
)

// AdminSignalFilter menyaring daftar sinyal dari panel admin.
type AdminSignalFilter struct {
	Query      string
	Symbol     string
	FeedSource string
	Htf        string
	Ltf        string
	Status     string
	Strategy   string
	From       *time.Time
	To         *time.Time
}

// AdminSignalPairFilter menyaring ringkasan radar pair dari panel admin.
type AdminSignalPairFilter struct {
	Query        string
	Symbol       string
	FeedSource   string
	Strategy     string
	IncludeEmpty bool
}

// AdminSignalRow adalah satu sinyal beserta ringkasan penerimanya.
type AdminSignalRow struct {
	model.Signal
	// Recipients adalah jumlah user_signal yang lahir dari sinyal ini.
	Recipients int64 `json:"recipients"`
	// Executed adalah jumlah user_signal yang berakhir CONSUMED.
	Executed int64 `json:"executed"`
}

// AdminSignalCycleRow merangkum satu slot cycle pada satu pair.
type AdminSignalCycleRow struct {
	Strategy         string
	Htf              string
	Ltf              string
	SubscriberCount  int64
	AutoAccountCount int64
	LatestSignal     *AdminSignalRow
}

// AdminSignalPairRow merangkum subscriber dan progres cycle untuk satu pair.
type AdminSignalPairRow struct {
	Symbol            string
	FeedSource        string
	DisplayName       string
	TotalSubscribers  int64
	TotalAutoAccounts int64
	ExecutedRecent    int64
	Cycles            []AdminSignalCycleRow
}

// AdminSignalStore membaca sinyal lintas pengguna.
//
// Engine tetap buta terhadap identitas: pembaca ini hanya dipakai panel admin
// untuk menjawab "sinyal ini diterima siapa saja".
type AdminSignalStore interface {
	List(ctx context.Context, filter AdminSignalFilter, p pagination.Params) ([]AdminSignalRow, error)
	Count(ctx context.Context, filter AdminSignalFilter) (int64, error)
	Find(ctx context.Context, signalID string) (*AdminSignalRow, error)
	Trace(ctx context.Context, signalID string) (*AdminSignalTrace, error)
	PairOverviews(ctx context.Context, filter AdminSignalPairFilter) ([]AdminSignalPairRow, error)
}

// AdminSignalTrace merangkum perjalanan satu sinyal.
type AdminSignalTrace struct {
	// Signal adalah baris sinyal beserta ringkasan penerimanya.
	Signal AdminSignalRow
	// Recipients adalah nasib sinyal per user.
	Recipients []AdminSignalRecipient
	// Events adalah riwayat perubahan status.
	Events []AdminSignalEventRow
	// Executions adalah klaim eksekusi per akun broker.
	Executions []AdminSignalExecutionRow
	// Positions adalah posisi yang lahir dari sinyal ini.
	Positions []AdminSignalPositionRow
}

// AdminSignalRecipient adalah nasib sinyal pada satu user.
type AdminSignalRecipient struct {
	UserID             string     `json:"user_id"`
	UserName           string     `json:"user_name"`
	UserEmail          string     `json:"user_email"`
	BrokerAccountID    string     `json:"broker_account_id"`
	BrokerAccountLabel string     `json:"broker_account_label"`
	BrokerType         string     `json:"broker_type"`
	Status             string     `json:"status"`
	RejectReason       string     `json:"reject_reason"`
	PositionID         string     `json:"position_id"`
	DecidedAt          *time.Time `json:"decided_at"`
	CreatedAt          time.Time  `json:"created_at"`
}

// AdminSignalEventRow adalah transisi status sinyal lengkap dengan identitas user.
type AdminSignalEventRow struct {
	UserID     string    `json:"user_id"`
	UserName   string    `json:"user_name"`
	UserEmail  string    `json:"user_email"`
	FromStatus string    `json:"from_status"`
	ToStatus   string    `json:"to_status"`
	Reason     string    `json:"reason"`
	CreatedAt  time.Time `json:"created_at"`
}

// AdminSignalExecutionRow adalah klaim eksekusi lengkap dengan identitas user dan akun broker.
type AdminSignalExecutionRow struct {
	UserID             string    `json:"user_id"`
	UserName           string    `json:"user_name"`
	UserEmail          string    `json:"user_email"`
	BrokerAccountID    string    `json:"broker_account_id"`
	BrokerAccountLabel string    `json:"broker_account_label"`
	BrokerType         string    `json:"broker_type"`
	Status             string    `json:"status"`
	CreatedAt          time.Time `json:"created_at"`
}

// AdminSignalPositionRow adalah posisi beserta identitas user dan label akun broker.
type AdminSignalPositionRow struct {
	model.Position
	UserName           string `json:"user_name"`
	UserEmail          string `json:"user_email"`
	BrokerAccountLabel string `json:"broker_account_label"`
	BrokerType         string `json:"broker_type"`
}

type adminSignalRepository struct {
	db *gorm.DB
}

// NewAdminSignalRepository membuat pembaca sinyal untuk panel admin.
func NewAdminSignalRepository(db *gorm.DB) *adminSignalRepository {
	return &adminSignalRepository{db: db}
}

func (r *adminSignalRepository) base(ctx context.Context, filter AdminSignalFilter) *gorm.DB {
	q := r.db.WithContext(ctx).Model(&model.Signal{})
	if sym := strings.ToUpper(strings.TrimSpace(filter.Symbol)); sym != "" {
		q = q.Where("UPPER(symbol) LIKE ? ESCAPE '\\'", "%"+pagination.EscapeLike(sym)+"%")
	}
	if kw := strings.ToUpper(strings.TrimSpace(filter.Query)); kw != "" {
		pattern := "%" + pagination.EscapeLike(kw) + "%"
		q = q.Where("(UPPER(symbol) LIKE ? ESCAPE '\\' OR UPPER(feed_source) LIKE ? ESCAPE '\\')", pattern, pattern)
	}
	if feed := strings.ToUpper(strings.TrimSpace(filter.FeedSource)); feed != "" {
		q = q.Where("UPPER(feed_source) = ?", feed)
	}
	if aliases := timeframeAliases(filter.Htf); len(aliases) > 0 {
		q = q.Where("UPPER(htf) IN ?", aliases)
	}
	if aliases := timeframeAliases(filter.Ltf); len(aliases) > 0 {
		q = q.Where("UPPER(ltf) IN ?", aliases)
	}
	if filter.Status != "" {
		q = q.Where("status = ?", filter.Status)
	}
	if filter.Strategy != "" {
		q = q.Where("LOWER(strategy_version) = ?", strings.ToLower(strings.TrimSpace(filter.Strategy)))
	}
	if filter.From != nil {
		q = q.Where("published_at >= ?", *filter.From)
	}
	if filter.To != nil {
		q = q.Where("published_at < ?", *filter.To)
	}
	return q
}

func (r *adminSignalRepository) List(ctx context.Context, filter AdminSignalFilter, p pagination.Params) ([]AdminSignalRow, error) {
	var rows []AdminSignalRow
	err := r.base(ctx, filter).
		Select(`signal.*,
			(SELECT COUNT(*) FROM user_signal us WHERE us.signal_id = signal.signal_id AND us.deleted_at IS NULL) AS recipients,
			(SELECT COUNT(*) FROM user_signal us WHERE us.signal_id = signal.signal_id AND us.status = ? AND us.deleted_at IS NULL) AS executed`,
			model.SignalStatusConsumed).
		Order("published_at DESC").
		Limit(p.PerPage).
		Offset(p.Offset()).
		Find(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("membaca sinyal admin: %w", err)
	}
	return rows, nil
}

func (r *adminSignalRepository) Count(ctx context.Context, filter AdminSignalFilter) (int64, error) {
	var total int64
	if err := r.base(ctx, filter).Count(&total).Error; err != nil {
		return 0, fmt.Errorf("menghitung sinyal admin: %w", err)
	}
	return total, nil
}

func (r *adminSignalRepository) Find(ctx context.Context, signalID string) (*AdminSignalRow, error) {
	var row AdminSignalRow
	err := r.db.WithContext(ctx).Model(&model.Signal{}).
		Select(`signal.*,
			(SELECT COUNT(*) FROM user_signal us WHERE us.signal_id = signal.signal_id AND us.deleted_at IS NULL) AS recipients,
			(SELECT COUNT(*) FROM user_signal us WHERE us.signal_id = signal.signal_id AND us.status = ? AND us.deleted_at IS NULL) AS executed`,
			model.SignalStatusConsumed).
		Where("signal_id = ?", signalID).
		Limit(1).
		Find(&row).Error
	if err != nil {
		return nil, fmt.Errorf("membaca sinyal: %w", err)
	}
	if row.ID == "" {
		return nil, fmt.Errorf("sinyal %s tidak ditemukan", signalID)
	}
	return &row, nil
}

func (r *adminSignalRepository) Trace(ctx context.Context, signalID string) (*AdminSignalTrace, error) {
	found, err := r.Find(ctx, signalID)
	if err != nil {
		return nil, err
	}

	var recipients []AdminSignalRecipient
	err = r.db.WithContext(ctx).
		Table("user_signal AS us").
		Select(`us.user_id, COALESCE(u.name, '') AS user_name, COALESCE(u.email, '') AS user_email,
			COALESCE(us.broker_account_id, '') AS broker_account_id,
			COALESCE(ba.label, '') AS broker_account_label, COALESCE(ba.broker_type, '') AS broker_type,
			us.status, COALESCE(us.reject_reason, '') AS reject_reason, COALESCE(us.position_id, '') AS position_id,
			us.decided_at, us.created_at`).
		Joins(`LEFT JOIN "user" AS u ON u.id = us.user_id`).
		Joins(`LEFT JOIN broker_account AS ba ON ba.id = us.broker_account_id`).
		Where("us.signal_id = ? AND us.deleted_at IS NULL", signalID).
		Order("us.created_at ASC").
		Scan(&recipients).Error
	if err != nil {
		return nil, fmt.Errorf("membaca penerima sinyal: %w", err)
	}

	var events []AdminSignalEventRow
	if err := r.db.WithContext(ctx).
		Table("signal_event AS se").
		Select(`se.user_id, COALESCE(u.name, '') AS user_name, COALESCE(u.email, '') AS user_email,
			COALESCE(se.from_status, '') AS from_status, se.to_status,
			COALESCE(se.reason, '') AS reason, se.created_at`).
		Joins(`LEFT JOIN "user" AS u ON u.id = se.user_id`).
		Where("se.signal_id = ?", signalID).
		Order("se.created_at ASC").
		Scan(&events).Error; err != nil {
		return nil, fmt.Errorf("membaca riwayat sinyal: %w", err)
	}

	var executions []AdminSignalExecutionRow
	if err := r.db.WithContext(ctx).
		Table("execution_record AS er").
		Select(`er.user_id, COALESCE(u.name, '') AS user_name, COALESCE(u.email, '') AS user_email,
			er.broker_account_id, COALESCE(ba.label, '') AS broker_account_label,
			COALESCE(ba.broker_type, '') AS broker_type, er.status, er.created_at`).
		Joins(`LEFT JOIN "user" AS u ON u.id = er.user_id`).
		Joins(`LEFT JOIN broker_account AS ba ON ba.id = er.broker_account_id`).
		Where("er.signal_id = ?", signalID).
		Order("er.created_at ASC").
		Scan(&executions).Error; err != nil {
		return nil, fmt.Errorf("membaca eksekusi sinyal: %w", err)
	}

	var positions []AdminSignalPositionRow
	if err := r.db.WithContext(ctx).
		Table("position AS p").
		Select(`p.*, COALESCE(u.name, '') AS user_name, COALESCE(u.email, '') AS user_email,
			COALESCE(ba.label, '') AS broker_account_label, COALESCE(ba.broker_type, '') AS broker_type`).
		Joins(`LEFT JOIN "user" AS u ON u.id = p.user_id`).
		Joins(`LEFT JOIN broker_account AS ba ON ba.id = p.broker_account_id`).
		Where("p.source_signal_id = ? AND p.deleted_at IS NULL", signalID).
		Order("p.opened_at ASC").
		Scan(&positions).Error; err != nil {
		return nil, fmt.Errorf("membaca posisi sinyal: %w", err)
	}

	return &AdminSignalTrace{
		Signal:     *found,
		Recipients: recipients,
		Events:     events,
		Executions: executions,
		Positions:  positions,
	}, nil
}
