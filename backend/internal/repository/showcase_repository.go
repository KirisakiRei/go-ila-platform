package repository

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
)

// ShowcaseAccountOptionRow adalah baris pilihan akun broker untuk form admin showcase.
type ShowcaseAccountOptionRow struct {
	ID         string
	Label      string
	BrokerType string
	Mode       string
	UserEmail  string
	IsActive   bool
	Balance    float64
	Currency   string
}

// ShowcaseTradesFilter adalah filter pagination riwayat posisi tertutup showcase.
type ShowcaseTradesFilter struct {
	Page    int
	PerPage int
	Symbol  string
	Status  string
}

// ShowcaseRepository mengelola persistensi showcase publik, jejak post Discord,
// serta pembacaan read-only posisi/saldo akun tertaut.
type ShowcaseRepository struct {
	db *gorm.DB
}

func NewShowcaseRepository(db *gorm.DB) *ShowcaseRepository {
	return &ShowcaseRepository{db: db}
}

func (r *ShowcaseRepository) ListAll(ctx context.Context) ([]model.PublicShowcase, error) {
	var rows []model.PublicShowcase
	err := r.db.WithContext(ctx).
		Order("created_at DESC").
		Find(&rows).Error
	return rows, err
}

func (r *ShowcaseRepository) FindByID(ctx context.Context, id string) (*model.PublicShowcase, error) {
	var row model.PublicShowcase
	err := r.db.WithContext(ctx).Where("id = ?", strings.TrimSpace(id)).First(&row).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, err
	}
	return &row, nil
}

func (r *ShowcaseRepository) FindBySlug(ctx context.Context, slug string) (*model.PublicShowcase, error) {
	var row model.PublicShowcase
	err := r.db.WithContext(ctx).Where("slug = ?", strings.ToLower(strings.TrimSpace(slug))).First(&row).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, err
	}
	return &row, nil
}

func (r *ShowcaseRepository) FindEnabledByAccountID(ctx context.Context, accountID string) ([]model.PublicShowcase, error) {
	var rows []model.PublicShowcase
	err := r.db.WithContext(ctx).
		Where("broker_account_id = ? AND is_enabled = ?", strings.TrimSpace(accountID), true).
		Order("created_at ASC").
		Find(&rows).Error
	return rows, err
}

func (r *ShowcaseRepository) Create(ctx context.Context, row *model.PublicShowcase) error {
	if strings.TrimSpace(row.ID) == "" {
		row.ID = uuid.NewString()
	}
	return r.db.WithContext(ctx).Create(row).Error
}

func (r *ShowcaseRepository) Update(ctx context.Context, row *model.PublicShowcase) error {
	return r.db.WithContext(ctx).Save(row).Error
}

func (r *ShowcaseRepository) Delete(ctx context.Context, id string) error {
	res := r.db.WithContext(ctx).Where("id = ?", strings.TrimSpace(id)).Delete(&model.PublicShowcase{})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return apperror.ErrNotFound
	}
	return nil
}

func (r *ShowcaseRepository) ListAccountOptions(ctx context.Context) ([]ShowcaseAccountOptionRow, error) {
	var rows []ShowcaseAccountOptionRow
	err := r.db.WithContext(ctx).
		Table("broker_account AS ba").
		Select(`
			ba.id,
			ba.label,
			ba.broker_type,
			ba.mode,
			COALESCE(u.email, '') AS user_email,
			ba.is_active,
			COALESCE(st.balance, 0) AS balance,
			COALESCE(st.currency, '') AS currency
		`).
		Joins(`LEFT JOIN "user" AS u ON u.id = ba.user_id`).
		Joins(`LEFT JOIN broker_account_state AS st ON st.broker_account_id = ba.id`).
		Order("ba.is_active DESC, ba.created_at DESC").
		Limit(200).
		Scan(&rows).Error
	return rows, err
}

func (r *ShowcaseRepository) FindAccountByID(ctx context.Context, accountID string) (*model.BrokerAccount, error) {
	var acc model.BrokerAccount
	err := r.db.WithContext(ctx).Where("id = ?", strings.TrimSpace(accountID)).First(&acc).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, err
	}
	return &acc, nil
}

func (r *ShowcaseRepository) FindAccountState(ctx context.Context, accountID string) (*model.BrokerAccountState, error) {
	var st model.BrokerAccountState
	err := r.db.WithContext(ctx).Where("broker_account_id = ?", strings.TrimSpace(accountID)).First(&st).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &st, nil
}

func (r *ShowcaseRepository) FindConnectorSession(ctx context.Context, accountID string) (*model.ConnectorSession, error) {
	var sess model.ConnectorSession
	err := r.db.WithContext(ctx).Where("broker_account_id = ?", strings.TrimSpace(accountID)).First(&sess).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &sess, nil
}

func (r *ShowcaseRepository) ListOpenPositions(ctx context.Context, accountID string, startedAt time.Time) ([]model.Position, error) {
	var rows []model.Position
	err := r.db.WithContext(ctx).
		Where("broker_account_id = ? AND status = ? AND is_dry_run = ? AND opened_at >= ?",
			strings.TrimSpace(accountID), model.PositionStatusOpen, false, startedAt).
		Order("opened_at DESC").
		Limit(50).
		Find(&rows).Error
	return rows, err
}

func (r *ShowcaseRepository) ListClosedPositionsAll(ctx context.Context, accountID string, startedAt time.Time) ([]model.Position, error) {
	var rows []model.Position
	err := r.db.WithContext(ctx).
		Where("broker_account_id = ? AND status IN ? AND is_dry_run = ? AND opened_at >= ?",
			strings.TrimSpace(accountID),
			[]string{model.PositionStatusClosedTP, model.PositionStatusClosedSL, model.PositionStatusClosedManual},
			false,
			startedAt,
		).
		Order("COALESCE(closed_at, opened_at) ASC, opened_at ASC").
		Limit(2000).
		Find(&rows).Error
	return rows, err
}

func (r *ShowcaseRepository) ListClosedPositionsPaginated(
	ctx context.Context,
	accountID string,
	startedAt time.Time,
	filter ShowcaseTradesFilter,
) ([]model.Position, int64, error) {
	page := filter.Page
	if page < 1 {
		page = 1
	}
	perPage := filter.PerPage
	if perPage < 1 {
		perPage = 20
	}
	if perPage > 100 {
		perPage = 100
	}

	statuses := []string{model.PositionStatusClosedTP, model.PositionStatusClosedSL, model.PositionStatusClosedManual}
	q := r.db.WithContext(ctx).
		Model(&model.Position{}).
		Where("broker_account_id = ? AND status IN ? AND is_dry_run = ? AND opened_at >= ?",
			strings.TrimSpace(accountID), statuses, false, startedAt)

	if sym := strings.ToUpper(strings.TrimSpace(filter.Symbol)); sym != "" {
		q = q.Where("UPPER(symbol) = ?", sym)
	}
	if st := strings.ToUpper(strings.TrimSpace(filter.Status)); st != "" {
		q = q.Where("status = ?", st)
	}

	var total int64
	if err := q.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	var rows []model.Position
	offset := (page - 1) * perPage
	err := q.Order("COALESCE(closed_at, opened_at) DESC, opened_at DESC").
		Offset(offset).
		Limit(perPage).
		Find(&rows).Error
	return rows, total, err
}

// FindShowcasePositionByID memuat satu posisi dengan pagar anti-IDOR ketat:
// wajib milik broker_account_id showcase dan dibuka pada/setelah started_at.
func (r *ShowcaseRepository) FindShowcasePositionByID(
	ctx context.Context,
	accountID string,
	startedAt time.Time,
	positionID string,
) (*model.Position, error) {
	var pos model.Position
	err := r.db.WithContext(ctx).
		Where("id = ? AND broker_account_id = ? AND is_dry_run = ? AND opened_at >= ?",
			strings.TrimSpace(positionID), strings.TrimSpace(accountID), false, startedAt).
		First(&pos).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, err
	}
	return &pos, nil
}

func (r *ShowcaseRepository) FindSignalBySignalID(ctx context.Context, signalID string) (*model.Signal, error) {
	sigID := strings.TrimSpace(signalID)
	if sigID == "" {
		return nil, nil
	}
	var sig model.Signal
	err := r.db.WithContext(ctx).Where("signal_id = ?", sigID).First(&sig).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &sig, nil
}

// FindSignalDiscordBroadcast mencari pesan asal sinyal di #ila-signals agar kartu
// Live Showcase dapat menyertakan tombol loncat langsung ke pesan sinyal tersebut.
func (r *ShowcaseRepository) FindSignalDiscordBroadcast(ctx context.Context, pos model.Position) (*model.DiscordBroadcast, error) {
	var row model.DiscordBroadcast
	if sigID := strings.TrimSpace(pos.SourceSignalID); sigID != "" {
		err := r.db.WithContext(ctx).
			Where("signal_id = ? AND guild_id <> '' AND channel_id <> '' AND message_id <> ''", sigID).
			First(&row).Error
		if err == nil {
			return &row, nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, err
		}
	}

	// Fallback lintas feed: cocokan pair, arah, dan time cycle dalam jendela +-15 menit.
	sym := strings.ToUpper(strings.TrimSpace(pos.Symbol))
	dir := strings.ToUpper(strings.TrimSpace(pos.Direction))
	htf := strings.ToUpper(strings.TrimSpace(pos.Htf))
	ltf := strings.ToUpper(strings.TrimSpace(pos.Ltf))
	if sym == "" || dir == "" || pos.OpenedAt.IsZero() {
		return nil, nil
	}

	from := pos.OpenedAt.Add(-15 * time.Minute)
	to := pos.OpenedAt.Add(15 * time.Minute)
	q := r.db.WithContext(ctx).
		Where("UPPER(symbol) = ? AND UPPER(direction) = ? AND guild_id <> '' AND channel_id <> '' AND message_id <> '' AND sent_at BETWEEN ? AND ?",
			sym, dir, from, to)
	if htf != "" {
		q = q.Where("UPPER(htf) = ?", htf)
	}
	if ltf != "" {
		q = q.Where("UPPER(ltf) = ?", ltf)
	}
	if err := q.Order("sent_at DESC").First(&row).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &row, nil
}

func (r *ShowcaseRepository) FindDiscordPost(ctx context.Context, showcaseID, positionID string) (*model.ShowcaseDiscordPost, error) {
	var post model.ShowcaseDiscordPost
	err := r.db.WithContext(ctx).
		Where("showcase_id = ? AND position_id = ?", strings.TrimSpace(showcaseID), strings.TrimSpace(positionID)).
		First(&post).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &post, nil
}

func (r *ShowcaseRepository) UpsertDiscordPost(ctx context.Context, post *model.ShowcaseDiscordPost) error {
	if post == nil {
		return nil
	}
	if strings.TrimSpace(post.ID) == "" {
		post.ID = uuid.NewString()
	}
	return r.db.WithContext(ctx).
		Clauses(clause.OnConflict{
			Columns: []clause.Column{{Name: "showcase_id"}, {Name: "position_id"}},
			DoUpdates: clause.AssignmentColumns([]string{
				"open_message_id",
				"closed_message_id",
				"closed_notified_at",
				"updated_at",
			}),
		}).
		Create(post).Error
}

// FindPendingVPSJobPayload mencari payload terenkripsi job VPS aktif (jika masih ada)
// untuk memastikan password investor yang disimpan admin tidak sama dengan master password.
func (r *ShowcaseRepository) FindPendingVPSJobPayload(ctx context.Context, accountID string) (string, string, error) {
	var slot model.VPSSlot
	err := r.db.WithContext(ctx).Where("broker_account_id = ?", strings.TrimSpace(accountID)).First(&slot).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return "", "", nil
		}
		return "", "", err
	}
	var job model.VPSJob
	err = r.db.WithContext(ctx).
		Where("vps_slot_id = ? AND payload_encrypted <> ''", slot.ID).
		Order("created_at DESC").
		First(&job).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return slot.ID, "", nil
		}
		return "", "", err
	}
	return slot.ID, job.PayloadEncrypted, nil
}
