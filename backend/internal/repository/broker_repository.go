package repository

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"gorm.io/gorm"

	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
)

type brokerAccountRepository struct {
	db *gorm.DB
}

// NewBrokerAccountRepository membuat repository akun broker.
func NewBrokerAccountRepository(db *gorm.DB) BrokerAccountRepository {
	return &brokerAccountRepository{db: db}
}

func (r *brokerAccountRepository) Create(ctx context.Context, account *model.BrokerAccount) error {
	if err := r.db.WithContext(ctx).Create(account).Error; err != nil {
		return fmt.Errorf("membuat broker account: %w", err)
	}
	return nil
}

func (r *brokerAccountRepository) FindByID(ctx context.Context, id string) (*model.BrokerAccount, error) {
	var account model.BrokerAccount
	err := r.db.WithContext(ctx).Where("id = ?", id).First(&account).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("membaca broker account: %w", err)
	}
	return &account, nil
}

// ListByUser selalu dibatasi userID agar tidak ada akses lintas akun.
func (r *brokerAccountRepository) ListByUser(ctx context.Context, userID string) ([]model.BrokerAccount, error) {
	var accounts []model.BrokerAccount
	err := r.db.WithContext(ctx).
		Where("user_id = ?", userID).
		Order("created_at ASC").
		Find(&accounts).Error
	if err != nil {
		return nil, fmt.Errorf("membaca broker account milik user: %w", err)
	}
	return accounts, nil
}

func (r *brokerAccountRepository) CountActiveByUser(ctx context.Context, userID string) (int64, error) {
	var total int64
	err := r.db.WithContext(ctx).Model(&model.BrokerAccount{}).
		Where("user_id = ? AND is_active = ?", userID, true).
		Count(&total).Error
	if err != nil {
		return 0, fmt.Errorf("menghitung broker account aktif: %w", err)
	}
	return total, nil
}

func (r *brokerAccountRepository) Update(ctx context.Context, account *model.BrokerAccount) error {
	if err := r.db.WithContext(ctx).Save(account).Error; err != nil {
		return fmt.Errorf("memperbarui broker account: %w", err)
	}
	return nil
}

// Delete melakukan soft-delete pada akun broker, mencabut token konektor, dan
// membersihkan state serta saklar yang menempel agar akun hilang dari daftar
// namun riwayat posisi/jurnal tetap utuh.
func (r *brokerAccountRepository) Delete(ctx context.Context, id string) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&model.BrokerAccount{}).
			Where("id = ?", id).
			Updates(map[string]any{
				"is_active":            false,
				"is_frozen":            true,
				"connector_token_hash": "",
			}).Error; err != nil {
			return fmt.Errorf("menonaktifkan broker account: %w", err)
		}
		res := tx.Where("id = ?", id).Delete(&model.BrokerAccount{})
		if res.Error != nil {
			return fmt.Errorf("menghapus broker account: %w", res.Error)
		}
		if res.RowsAffected == 0 {
			return apperror.ErrNotFound
		}
		if err := tx.Model(&model.Subscription{}).
			Where("broker_account_id = ?", id).
			Update("is_active", false).Error; err != nil {
			return fmt.Errorf("menonaktifkan langganan akun: %w", err)
		}
		if err := tx.Where("broker_account_id = ?", id).Delete(&model.BrokerAccountState{}).Error; err != nil {
			return fmt.Errorf("menghapus state akun: %w", err)
		}
		if err := tx.Where("broker_account_id = ?", id).Delete(&model.AccountPairTimeframe{}).Error; err != nil {
			return fmt.Errorf("menghapus saklar timeframe akun: %w", err)
		}
		if err := tx.Where("broker_account_id = ?", id).Delete(&model.AccountPairStrategy{}).Error; err != nil {
			return fmt.Errorf("menghapus saklar strategi akun: %w", err)
		}
		if err := tx.Unscoped().Where("broker_account_id = ?", id).Delete(&model.ConnectorSession{}).Error; err != nil {
			return fmt.Errorf("menghapus sesi konektor akun: %w", err)
		}
		return nil
	})
}

type credentialRepository struct {
	db *gorm.DB
}

// NewCredentialRepository membuat repository blob kredensial terenkripsi.
func NewCredentialRepository(db *gorm.DB) CredentialRepository {
	return &credentialRepository{db: db}
}

// Upsert menulis atau mengganti blob kredensial untuk satu akun broker.
func (r *credentialRepository) Upsert(ctx context.Context, credential *model.Credential) error {
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var existing model.Credential
		findErr := tx.Where("broker_account_id = ?", credential.BrokerAccountID).First(&existing).Error
		if findErr != nil && !errors.Is(findErr, gorm.ErrRecordNotFound) {
			return findErr
		}

		if errors.Is(findErr, gorm.ErrRecordNotFound) {
			return tx.Create(credential).Error
		}

		existing.UserKeyWrapped = credential.UserKeyWrapped
		existing.UserKeyNonce = credential.UserKeyNonce
		existing.Ciphertext = credential.Ciphertext
		existing.Nonce = credential.Nonce
		existing.KeyVersion = credential.KeyVersion
		existing.TokenFingerprint = credential.TokenFingerprint
		existing.RotatedAt = credential.RotatedAt
		return tx.Save(&existing).Error
	})
	if err != nil {
		return fmt.Errorf("menyimpan kredensial: %w", err)
	}
	return nil
}

func (r *credentialRepository) FindByAccount(ctx context.Context, accountID string) (*model.Credential, error) {
	var credential model.Credential
	err := r.db.WithContext(ctx).Where("broker_account_id = ?", accountID).First(&credential).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("membaca kredensial: %w", err)
	}
	return &credential, nil
}

// DeleteByAccount menghapus permanen, bukan soft delete.
// Pencabutan kredensial harus benar-benar menghilangkan data.
func (r *credentialRepository) DeleteByAccount(ctx context.Context, accountID string) error {
	err := r.db.WithContext(ctx).Unscoped().
		Where("broker_account_id = ?", accountID).
		Delete(&model.Credential{}).Error
	if err != nil {
		return fmt.Errorf("menghapus kredensial: %w", err)
	}
	return nil
}

type subscriptionRepository struct {
	db *gorm.DB
}

// NewSubscriptionRepository membuat repository langganan simbol dan strategi.
func NewSubscriptionRepository(db *gorm.DB) SubscriptionRepository {
	return &subscriptionRepository{db: db}
}

func (r *subscriptionRepository) Create(ctx context.Context, sub *model.Subscription) error {
	if err := r.db.WithContext(ctx).Create(sub).Error; err != nil {
		return fmt.Errorf("membuat subscription: %w", err)
	}
	return nil
}

func (r *subscriptionRepository) ListActiveByUser(ctx context.Context, userID string) ([]model.Subscription, error) {
	var subs []model.Subscription
	err := r.db.WithContext(ctx).
		Where("user_id = ? AND is_active = ?", userID, true).
		Order("symbol ASC").
		Find(&subs).Error
	if err != nil {
		return nil, fmt.Errorf("membaca subscription user: %w", err)
	}
	return subs, nil
}

// ListByUser mengembalikan seluruh langganan termasuk yang nonaktif,
// agar user melihat apa yang pernah dipilihnya.
func (r *subscriptionRepository) ListByUser(ctx context.Context, userID string) ([]model.Subscription, error) {
	var subs []model.Subscription
	err := r.db.WithContext(ctx).
		Where("user_id = ?", userID).
		Order("symbol ASC").
		Find(&subs).Error
	if err != nil {
		return nil, fmt.Errorf("membaca subscription user: %w", err)
	}
	return subs, nil
}

// FindActive mencari langganan aktif untuk satu simbol.
//
// Metode analisis tidak lagi menjadi kunci: satu pair dipantau seluruh metode,
// dan pilihan per akun disimpan di account_pair_strategy.
func (r *subscriptionRepository) FindActive(ctx context.Context, userID, symbol string) (*model.Subscription, error) {
	var sub model.Subscription
	err := r.db.WithContext(ctx).
		Where("user_id = ? AND symbol = ? AND is_active = ?", userID, symbol, true).
		First(&sub).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("membaca subscription: %w", err)
	}
	return &sub, nil
}

// FindByID mencari langganan berdasarkan ID dan userID.
func (r *subscriptionRepository) FindByID(ctx context.Context, id, userID string) (*model.Subscription, error) {
	var sub model.Subscription
	err := r.db.WithContext(ctx).
		Where("id = ? AND user_id = ?", id, userID).
		First(&sub).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("membaca subscription: %w", err)
	}
	return &sub, nil
}

// Deactivate hanya mengubah baris milik user sendiri.
func (r *subscriptionRepository) Deactivate(ctx context.Context, id, userID string) error {
	res := r.db.WithContext(ctx).Model(&model.Subscription{}).
		Where("id = ? AND user_id = ?", id, userID).
		Update("is_active", false)
	if res.Error != nil {
		return fmt.Errorf("menonaktifkan subscription: %w", res.Error)
	}
	if res.RowsAffected == 0 {
		return apperror.ErrNotFound
	}
	return nil
}

// Delete menghapus langganan milik user.
func (r *subscriptionRepository) Delete(ctx context.Context, id, userID string) error {
	res := r.db.WithContext(ctx).
		Where("id = ? AND user_id = ?", id, userID).
		Delete(&model.Subscription{})
	if res.Error != nil {
		return fmt.Errorf("menghapus subscription: %w", res.Error)
	}
	if res.RowsAffected == 0 {
		return apperror.ErrNotFound
	}
	return nil
}

// DeleteBySymbol menghapus semua baris langganan untuk simbol tertentu milik user.
func (r *subscriptionRepository) DeleteBySymbol(ctx context.Context, userID, symbol string) error {
	symbol = strings.ToUpper(strings.TrimSpace(symbol))
	err := r.db.WithContext(ctx).
		Where("user_id = ? AND UPPER(symbol) = ?", userID, symbol).
		Delete(&model.Subscription{}).Error
	if err != nil {
		return fmt.Errorf("menghapus subscription per simbol: %w", err)
	}
	return nil
}

// DeleteBySymbolAndFeed menghapus baris langganan untuk kombinasi (symbol, feed_source)
// milik user agar mencabut satu server tidak ikut menghapus server lain dari simbol sama.
func (r *subscriptionRepository) DeleteBySymbolAndFeed(ctx context.Context, userID, symbol, feedSource string) error {
	symbol = strings.ToUpper(strings.TrimSpace(symbol))
	feed := strings.ToUpper(strings.TrimSpace(feedSource))
	if feed == "" {
		return r.DeleteBySymbol(ctx, userID, symbol)
	}
	err := r.db.WithContext(ctx).
		Where("user_id = ? AND UPPER(symbol) = ? AND UPPER(feed_source) = ?", userID, symbol, feed).
		Delete(&model.Subscription{}).Error
	if err != nil {
		return fmt.Errorf("menghapus subscription per simbol+feed: %w", err)
	}
	return nil
}

// Reactivate mengaktifkan kembali langganan yang pernah ada.
func (r *subscriptionRepository) Reactivate(ctx context.Context, id, userID string) error {
	res := r.db.WithContext(ctx).Model(&model.Subscription{}).
		Where("id = ? AND user_id = ?", id, userID).
		Update("is_active", true)
	if res.Error != nil {
		return fmt.Errorf("mengaktifkan subscription: %w", res.Error)
	}
	return nil
}

// ListActiveByAccount membaca langganan aktif yang berlaku untuk satu akun.
//
// Jika akun sudah pernah menyimpan pilihan pair sendiri (ada baris dengan
// broker_account_id = accountID, baik aktif maupun nonaktif), HANYA baris aktif
// milik akun itu yang dikembalikan agar filter pair akun tidak tertimpa oleh
// watchlist global (broker_account_id IS NULL).
//
// Jika akun belum pernah punya baris khusus sama sekali, fallback ke langganan
// global tanpa broker_account_id untuk menjaga kompatibilitas data lama.
func (r *subscriptionRepository) ListActiveByAccount(ctx context.Context, userID, accountID string) ([]model.Subscription, error) {
	var accountRowCount int64
	if err := r.db.WithContext(ctx).
		Model(&model.Subscription{}).
		Where("user_id = ? AND broker_account_id = ?", userID, accountID).
		Count(&accountRowCount).Error; err != nil {
		return nil, fmt.Errorf("memeriksa konfigurasi pair akun: %w", err)
	}

	var subs []model.Subscription
	q := r.db.WithContext(ctx).Where("user_id = ? AND is_active = ?", userID, true)
	if accountRowCount > 0 {
		q = q.Where("broker_account_id = ?", accountID)
	} else {
		q = q.Where("broker_account_id IS NULL")
	}
	if err := q.Order("symbol ASC").Find(&subs).Error; err != nil {
		return nil, fmt.Errorf("membaca subscription akun: %w", err)
	}
	return subs, nil
}

// ReplaceAccountPairs mengganti seluruh pilihan simbol satu akun secara atomik.
//
// Langganan lama yang tidak dipilih lagi dinonaktifkan (bukan dihapus) agar
// jejak historis tetap ada. Untuk simbol watchlist global yang tidak dicentang,
// baris eksplisit is_active=false dibuat agar akun tetap tercatat sudah
// dikonfigurasi (termasuk saat seluruh pair di-uncheck / daftar kosong).
func (r *subscriptionRepository) ReplaceAccountPairs(ctx context.Context, userID, accountID string, symbols []string) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		wanted := make(map[string]bool, len(symbols))
		for _, s := range symbols {
			wanted[strings.ToUpper(s)] = true
		}

		// Baca watchlist global aktif milik user sejak awal agar feed_source
		// setiap simbol bisa diwariskan ke baris subscription per akun.
		var globalSubs []model.Subscription
		if err := tx.Where("user_id = ? AND is_active = ? AND broker_account_id IS NULL", userID, true).
			Find(&globalSubs).Error; err != nil {
			return fmt.Errorf("membaca watchlist global user: %w", err)
		}

		feedBySym := make(map[string]string, len(globalSubs)+len(symbols))
		for _, g := range globalSubs {
			sym := strings.ToUpper(strings.TrimSpace(g.Symbol))
			feed := strings.ToUpper(strings.TrimSpace(g.FeedSource))
			if sym != "" && feed != "" && feedBySym[sym] == "" {
				feedBySym[sym] = feed
			}
		}

		// Fallback feed_source dari katalog trading_pair aktif untuk simbol
		// yang belum memiliki feed di watchlist global.
		missingFeed := make([]string, 0, len(symbols))
		for sym := range wanted {
			if feedBySym[sym] == "" {
				missingFeed = append(missingFeed, sym)
			}
		}
		if len(missingFeed) > 0 && tx.Migrator().HasTable(&model.TradingPair{}) {
			var catalogPairs []model.TradingPair
			if err := tx.Where("UPPER(symbol) IN ? AND is_enabled = ? AND feed_source <> ''", missingFeed, true).
				Order("sort_order ASC, created_at ASC").
				Find(&catalogPairs).Error; err != nil {
				return fmt.Errorf("membaca katalog pair: %w", err)
			}
			for _, p := range catalogPairs {
				sym := strings.ToUpper(strings.TrimSpace(p.Symbol))
				feed := strings.ToUpper(strings.TrimSpace(p.FeedSource))
				if sym != "" && feed != "" && feedBySym[sym] == "" {
					feedBySym[sym] = feed
				}
			}
		}

		// Nonaktifkan langganan akun ini yang tidak lagi dipilih.
		var existing []model.Subscription
		if err := tx.Where("user_id = ? AND broker_account_id = ?", userID, accountID).Find(&existing).Error; err != nil {
			return fmt.Errorf("membaca subscription akun: %w", err)
		}

		byPairKey := make(map[string]*model.Subscription, len(existing))
		for i := range existing {
			byPairKey[strings.ToUpper(existing[i].Symbol)] = &existing[i]
		}

		for i := range existing {
			key := strings.ToUpper(existing[i].Symbol)
			if !wanted[key] && existing[i].IsActive {
				if err := tx.Model(&model.Subscription{}).Where("id = ?", existing[i].ID).Update("is_active", false).Error; err != nil {
					return fmt.Errorf("menonaktifkan subscription: %w", err)
				}
			}
		}

		// Aktifkan atau buat baris untuk simbol yang dipilih.
		for _, raw := range symbols {
			canonical := strings.ToUpper(raw)
			resolvedFeed := feedBySym[canonical]
			if row, ok := byPairKey[canonical]; ok {
				updates := map[string]any{}
				if !row.IsActive {
					updates["is_active"] = true
				}
				if strings.TrimSpace(row.FeedSource) == "" && resolvedFeed != "" {
					updates["feed_source"] = resolvedFeed
				}
				if len(updates) == 0 {
					continue
				}
				if err := tx.Model(&model.Subscription{}).Where("id = ?", row.ID).Updates(updates).Error; err != nil {
					return fmt.Errorf("mengaktifkan subscription: %w", err)
				}
				continue
			}

			sub := &model.Subscription{
				UserID:          userID,
				Symbol:          canonical,
				FeedSource:      resolvedFeed,
				IsActive:        true,
				BrokerAccountID: strPtr(accountID),
			}
			if err := tx.Create(sub).Error; err != nil {
				return fmt.Errorf("membuat subscription: %w", err)
			}
			byPairKey[canonical] = sub
		}

		// Tandai simbol watchlist global yang tidak dipilih akun ini sebagai nonaktif
		// secara eksplisit agar ListActiveByAccount tidak jatuh balik ke watchlist global.
		for _, g := range globalSubs {
			canonical := strings.ToUpper(g.Symbol)
			if wanted[canonical] {
				continue
			}
			if _, exists := byPairKey[canonical]; exists {
				continue
			}
			sub := &model.Subscription{
				UserID:          userID,
				Symbol:          canonical,
				FeedSource:      feedBySym[canonical],
				IsActive:        false,
				BrokerAccountID: strPtr(accountID),
			}
			if err := tx.Create(sub).Error; err != nil {
				return fmt.Errorf("menandai pair nonaktif akun: %w", err)
			}
			byPairKey[canonical] = sub
		}

		return nil
	})
}

// strPtr adalah pembantu kecil untuk kolom nullable.
func strPtr(v string) *string { return &v }
