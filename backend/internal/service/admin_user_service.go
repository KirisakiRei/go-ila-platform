package service

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"ila/backend/internal/audit"
	"ila/backend/internal/authz"
	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/pagination"
	"ila/backend/internal/repository"
	"ila/backend/pkg/apperror"
	"ila/backend/pkg/utils"
)

// AdminUserService adalah manajemen pelanggan dari panel admin.
//
// Batas pandangnya tetap: tidak ada metode yang mengembalikan kredensial, dan
// saldo hanya keluar lewat jalur yang tercatat audit (plans/07 §2).
type AdminUserService interface {
	List(ctx context.Context, actor AdminActor, filter dto.AdminUserFilter) ([]dto.UserListItem, pagination.Meta, error)
	Detail(ctx context.Context, actor AdminActor, userID string) (*dto.UserDetail, error)
	Accounts(ctx context.Context, actor AdminActor, userID string) ([]dto.AdminAccountItem, error)
	// Balances mengembalikan saldo akun; dijaga account.balance.
	Balances(ctx context.Context, actor AdminActor, userID string) ([]dto.AdminAccountBalanceItem, error)
	Positions(ctx context.Context, actor AdminActor, userID string) ([]dto.AdminPositionItem, error)
	// Watchlist mengembalikan pair pantau, saklar strategi, dan konfigurasi auto-eksekusi.
	Watchlist(ctx context.Context, actor AdminActor, userID string) (*dto.AdminUserWatchlist, error)
	// TradingEvents mengembalikan sinyal ditolak/dilewati dan log eksekusi (baca sensitif, diaudit).
	TradingEvents(ctx context.Context, actor AdminActor, userID string) (*dto.AdminUserTradingEvents, error)
	// ExportPositions mengunduh riwayat posisi pelanggan sebagai CSV.
	ExportPositions(ctx context.Context, actor AdminActor, userID, from, to string) (*PositionExport, error)
	Legal(ctx context.Context, actor AdminActor, userID string) ([]dto.AdminLegalAcceptance, error)
	Notes(ctx context.Context, actor AdminActor, userID string) ([]dto.AdminNoteItem, error)
	AddNote(ctx context.Context, actor AdminActor, userID string, req dto.UserNoteRequest) error
	Suspend(ctx context.Context, actor AdminActor, userID string, req dto.UserActionRequest) error
	Unsuspend(ctx context.Context, actor AdminActor, userID string, req dto.UserActionRequest) error
	Ban(ctx context.Context, actor AdminActor, userID string, req dto.UserActionRequest) error
	Unban(ctx context.Context, actor AdminActor, userID string, req dto.UserActionRequest) error
	ChangeTier(ctx context.Context, actor AdminActor, userID string, req dto.UserTierRequest) error
	SetInviteAccess(ctx context.Context, actor AdminActor, userID string, req dto.UserInviteAccessRequest) error
	Delete(ctx context.Context, actor AdminActor, userID string, req dto.UserActionRequest) error
	FreezeAccount(ctx context.Context, actor AdminActor, accountID string, req dto.AccountFreezeRequest) error
	UnfreezeAccount(ctx context.Context, actor AdminActor, accountID string, req dto.AccountFreezeRequest) error
	// UpdateAccountLabel hanya mengganti label tampilan. Mode, risiko, dan
	// kredensial tetap milik pelanggan: admin tidak boleh mengubahnya.
	UpdateAccountLabel(ctx context.Context, actor AdminActor, accountID string, req dto.AdminAccountLabelRequest) error
	// DeleteAccount menghapus akun broker pelanggan beserta kredensialnya.
	DeleteAccount(ctx context.Context, actor AdminActor, accountID string, req dto.UserActionRequest) error
	// Create membuat akun pelanggan baru secara manual dari panel admin.
	Create(ctx context.Context, actor AdminActor, req dto.AdminCreateUserRequest) (*dto.UserListItem, error)
	ExportUsers(ctx context.Context, actor AdminActor, filter dto.AdminUserFilter) ([]byte, string, error)
}

// AdminActor adalah pelaku aksi admin. RequestID dipakai menelusuri satu
// permintaan lintas baris audit.
type AdminActor struct {
	ID        string
	RequestID string
}

// Store kebutuhan manajemen pelanggan.
type adminUserStore interface {
	List(ctx context.Context, filter repository.UserFilter, p pagination.Params) ([]repository.UserRow, error)
	Count(ctx context.Context, filter repository.UserFilter) (int64, error)
	FindRow(ctx context.Context, id string) (*repository.UserRow, error)
	UpdateStatus(ctx context.Context, id, status string, fields map[string]any) error
	UpdateTier(ctx context.Context, id, tier string, startedAt, expiresAt *time.Time) error
	UpdateInviteAccess(ctx context.Context, id string, enabled bool) error
	Anonymize(ctx context.Context, id string) error
	CountActiveAdmins(ctx context.Context) (int64, error)
	Create(ctx context.Context, user *model.User) error
	FindByEmail(ctx context.Context, email string) (*model.User, error)
	FindByUsername(ctx context.Context, username string) (*model.User, error)
}

type adminUserService struct {
	store    adminUserStore
	extras   AdminUserExtras
	audit    AdminAudit
	sessions SessionRevoker
	now      func() time.Time
}

// AdminUserExtras adalah kebutuhan pendukung: akun, posisi, legal, catatan, insight.
type AdminUserExtras struct {
	Accounts     AdminAccountStore
	Positions    AdminPositionStore
	Legal        AdminLegalStore
	Notes        AdminNoteStore
	Insights     AdminUserInsightStore
	DiscordRoles DiscordRoleSyncer
}

func (s *adminUserService) syncDiscordRole(ctx context.Context, userID string) {
	if s.extras.DiscordRoles != nil && strings.TrimSpace(userID) != "" {
		s.extras.DiscordRoles.SyncUser(ctx, userID)
	}
}

func (s *adminUserService) revokeDiscordRole(ctx context.Context, discordUserID *string) {
	if s.extras.DiscordRoles != nil && discordUserID != nil && strings.TrimSpace(*discordUserID) != "" {
		s.extras.DiscordRoles.RevokeDiscordUser(ctx, *discordUserID)
	}
}

// NewAdminUserService merangkai manajemen pelanggan.
func NewAdminUserService(store adminUserStore, extras AdminUserExtras, recorder AdminAudit, sessions SessionRevoker) AdminUserService {
	return &adminUserService{
		store:    store,
		extras:   extras,
		audit:    recorder,
		sessions: sessions,
		now:      func() time.Time { return time.Now().UTC() },
	}
}

// DestructiveReason memastikan alasan cukup panjang dan kategorinya dikenal.
func destructiveReason(action audit.Action, req dto.UserActionRequest) (string, string, error) {
	if err := ValidateReason(action, req.Reason); err != nil {
		return "", "", err
	}
	category := strings.TrimSpace(req.Category)
	if category == "" {
		category = model.ReasonOther
	}
	if !model.KnownReasonCategory(category) {
		return "", "", validation("kategori alasan tidak dikenal")
	}
	return strings.TrimSpace(req.Reason), category, nil
}

func (s *adminUserService) List(ctx context.Context, actor AdminActor, filter dto.AdminUserFilter) ([]dto.UserListItem, pagination.Meta, error) {
	params, storeFilter, err := buildUserList(filter)
	if err != nil {
		return nil, pagination.Meta{}, err
	}

	rows, err := s.store.List(ctx, storeFilter, params)
	if err != nil {
		return nil, pagination.Meta{}, err
	}
	total, err := s.store.Count(ctx, storeFilter)
	if err != nil {
		return nil, pagination.Meta{}, err
	}

	items := make([]dto.UserListItem, 0, len(rows))
	for _, row := range rows {
		items = append(items, toUserListItem(row))
	}
	return items, pagination.NewMeta(params, total), nil
}

func (s *adminUserService) Detail(ctx context.Context, actor AdminActor, userID string) (*dto.UserDetail, error) {
	row, err := s.store.FindRow(ctx, userID)
	if err != nil {
		return nil, err
	}

	detail := dto.UserDetail{
		UserListItem:     toUserListItem(*row),
		Username:         row.Username,
		Phone:            row.Phone,
		EmailVerifiedAt:  dto.NewTimePairPtr(row.EmailVerifiedAt),
		TierStartedAt:    dto.NewTimePairPtr(row.TierStartedAt),
		TrialUsed:        row.TrialUsed,
		TrialStartedAt:   dto.NewTimePairPtr(row.TrialStartedAt),
		TrialExpires:     dto.NewTimePairPtr(row.TrialExpiresAt),
		GraceUntil:       dto.NewTimePairPtr(row.GraceUntil),
		SuspendedAt:      dto.NewTimePairPtr(row.SuspendedAt),
		BannedAt:         dto.NewTimePairPtr(row.BannedAt),
		BanReason:        row.BanReason,
		BanCategory:      row.BanCategory,
		InternalNote:     row.InternalNote,
		IdleWarning:      row.IdleWarning,
		NotifyEnabled:      row.NotifyEnabled,
		OnboardingDone:     row.OnboardingDone,
		CanGenerateInvites: row.CanGenerateInvites,
		TelegramLinkedAt:   dto.NewTimePairPtr(row.TelegramLinkedAt),
	}
	if s.extras.Insights != nil {
		if ex, err := s.extras.Insights.ProfileExtras(ctx, userID, s.now()); err == nil && ex != nil {
			detail.TwoFactorOn = ex.TwoFactorEnabled
			detail.RecoveryCodesLeft = ex.RecoveryCodesLeft
			detail.ActiveSessionCount = ex.ActiveSessionCount
			detail.InviteCodeUsed = ex.InviteCodeUsed
			if ex.Subscription != nil {
				detail.Subscription = &dto.AdminSubscriptionBrief{
					PlanCode:          ex.Subscription.PlanCode,
					Status:            ex.Subscription.Status,
					PeriodStart:       dto.NewTimePair(ex.Subscription.CurrentPeriodStart),
					PeriodEnd:         dto.NewTimePair(ex.Subscription.CurrentPeriodEnd),
					CancelAtEnd:       ex.Subscription.CancelAtPeriodEnd,
					ScheduledPlanCode: ex.Subscription.ScheduledPlanCode,
				}
			}
			if ex.DailySummary != nil {
				detail.DailySummary = &dto.AdminDailySummaryBrief{
					Day:         ex.DailySummary.Day,
					WinCount:    ex.DailySummary.WinCount,
					LossCount:   ex.DailySummary.LossCount,
					TotalTrades: ex.DailySummary.TotalTrades,
					LockedAt:    dto.NewTimePairPtr(ex.DailySummary.LockedAt),
					LockReason:  ex.DailySummary.LockReason,
				}
			}
		}
	}
	return &detail, nil
}

func (s *adminUserService) Accounts(ctx context.Context, actor AdminActor, userID string) ([]dto.AdminAccountItem, error) {
	if s.extras.Accounts == nil {
		return []dto.AdminAccountItem{}, nil
	}
	rows, err := s.extras.Accounts.ListForAdmin(ctx, userID)
	if err != nil {
		return nil, err
	}
	var runtimeMap map[string]repository.AdminAccountRuntime
	if s.extras.Insights != nil && len(rows) > 0 {
		if loaded, err := s.extras.Insights.AccountRuntimeMap(ctx, userID, s.now()); err == nil {
			runtimeMap = loaded
		}
	}
	items := make([]dto.AdminAccountItem, 0, len(rows))
	for _, row := range rows {
		var rt *repository.AdminAccountRuntime
		if entry, ok := runtimeMap[row.ID]; ok {
			copyEntry := entry
			rt = &copyEntry
		}
		items = append(items, toAdminAccountItem(row, rt))
	}
	return items, nil
}

// Balances mengembalikan telemetri saldo akun pelanggan.
//
// Sengaja dipisah dari daftar akun: angka uang hanya keluar lewat satu pintu
// yang dijaga account.balance dan setiap pembacaannya dicatat audit
// (plans/07 §2 tingkat 3).
func (s *adminUserService) Balances(ctx context.Context, actor AdminActor, userID string) ([]dto.AdminAccountBalanceItem, error) {
	if _, err := s.store.FindRow(ctx, userID); err != nil {
		return nil, err
	}
	if s.extras.Accounts == nil {
		return []dto.AdminAccountBalanceItem{}, nil
	}

	balances, err := s.extras.Accounts.BalancesForUser(ctx, userID)
	if err != nil {
		return nil, err
	}

	if err := s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.UserViewSensitive,
		TargetType: "user", TargetID: userID, RequestID: actor.RequestID,
		Reason: "membuka saldo akun pelanggan",
	}); err != nil {
		return nil, err
	}

	items := make([]dto.AdminAccountBalanceItem, 0, len(balances))
	for accountID, balance := range balances {
		observed := dto.TimePair{}
		if balance.LastSyncedAt != nil {
			observed = dto.NewTimePair(*balance.LastSyncedAt)
		}
		items = append(items, dto.AdminAccountBalanceItem{
			AccountID:  accountID,
			Balance:    balance.Balance,
			Equity:     balance.Equity,
			FreeMargin: balance.FreeMargin,
			Currency:   balance.Currency,
			Source:     balance.Source,
			ObservedAt: observed,
		})
	}
	// Urutan peta acak; disortir agar tampilan dan ekspor stabil.
	sort.Slice(items, func(i, j int) bool { return items[i].AccountID < items[j].AccountID })
	return items, nil
}

func (s *adminUserService) Watchlist(ctx context.Context, actor AdminActor, userID string) (*dto.AdminUserWatchlist, error) {
	if _, err := s.store.FindRow(ctx, userID); err != nil {
		return nil, err
	}
	out := &dto.AdminUserWatchlist{
		Subscriptions: []dto.AdminSubscriptionPair{},
		Strategies:    []dto.AdminAccountPairStrategy{},
		Timeframes:    []dto.AdminAccountPairTimeframe{},
	}
	if s.extras.Insights == nil {
		return out, nil
	}
	subs, strategies, timeframes, err := s.extras.Insights.Watchlist(ctx, userID)
	if err != nil {
		return nil, err
	}
	for _, sub := range subs {
		baID := ""
		if sub.BrokerAccountID != nil {
			baID = *sub.BrokerAccountID
		}
		out.Subscriptions = append(out.Subscriptions, dto.AdminSubscriptionPair{
			Symbol:          sub.Symbol,
			FeedSource:      sub.FeedSource,
			IsActive:        sub.IsActive,
			BrokerAccountID: baID,
		})
	}
	for _, st := range strategies {
		out.Strategies = append(out.Strategies, dto.AdminAccountPairStrategy{
			BrokerAccountID: st.BrokerAccountID,
			Symbol:          st.Symbol,
			Strategy:        st.Strategy,
			IsEnabled:       st.IsEnabled,
		})
	}
	for _, tf := range timeframes {
		out.Timeframes = append(out.Timeframes, dto.AdminAccountPairTimeframe{
			BrokerAccountID: tf.BrokerAccountID,
			Symbol:          tf.Symbol,
			Strategy:        tf.Strategy,
			Htf:             tf.Htf,
			Ltf:             tf.Ltf,
			IsWatch:         tf.IsWatch,
			IsAuto:          tf.IsAuto,
			BiasFilter:      tf.BiasFilter,
			HTFTypeFilter:   tf.HTFTypeFilter,
			TargetRR:        tf.TargetRR,
			SLRules:         parseTimeframeSLRules(tf.SLRulesJSON),
			PartialRules:    parseTimeframePartialRules(tf.PartialRulesJSON),
		})
	}
	return out, nil
}

func (s *adminUserService) TradingEvents(ctx context.Context, actor AdminActor, userID string) (*dto.AdminUserTradingEvents, error) {
	if _, err := s.store.FindRow(ctx, userID); err != nil {
		return nil, err
	}
	if err := s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.UserViewSensitive,
		TargetType: "user", TargetID: userID, RequestID: actor.RequestID,
		Reason: "membuka riwayat sinyal dan eksekusi pelanggan",
	}); err != nil {
		return nil, err
	}
	out := &dto.AdminUserTradingEvents{
		Signals:    []dto.AdminUserSignalItem{},
		Executions: []dto.AdminExecutionRecordItem{},
	}
	if s.extras.Insights == nil {
		return out, nil
	}
	signals, executions, err := s.extras.Insights.TradingEvents(ctx, userID, 100)
	if err != nil {
		return nil, err
	}
	for _, sig := range signals {
		out.Signals = append(out.Signals, dto.AdminUserSignalItem{
			SignalID:        sig.SignalID,
			Symbol:          sig.Symbol,
			StrategyVersion: sig.StrategyVersion,
			Htf:             sig.Htf,
			Ltf:             sig.Ltf,
			Direction:       sig.Direction,
			BrokerAccountID: sig.BrokerAccountID,
			Status:          sig.Status,
			RejectReason:    sig.RejectReason,
			EvalStatus:      sig.EvalStatus,
			EvalRLower:      sig.EvalRLower,
			DecidedAt:       dto.NewTimePairPtr(sig.DecidedAt),
			CreatedAt:       dto.NewTimePair(sig.CreatedAt),
		})
	}
	for _, ex := range executions {
		out.Executions = append(out.Executions, dto.AdminExecutionRecordItem{
			ID:              ex.ID,
			SignalID:        ex.SignalID,
			BrokerAccountID: ex.BrokerAccountID,
			PositionID:      ex.PositionID,
			Status:          ex.Status,
			FailureReason:   ex.FailureReason,
			CreatedAt:       dto.NewTimePair(ex.CreatedAt),
			CompletedAt:     dto.NewTimePairPtr(ex.CompletedAt),
		})
	}
	return out, nil
}

func (s *adminUserService) Positions(ctx context.Context, actor AdminActor, userID string) ([]dto.AdminPositionItem, error) {
	if _, err := s.store.FindRow(ctx, userID); err != nil {
		return nil, err
	}
	rows, err := s.extras.Positions.ListForAdmin(ctx, userID, 200)
	if err != nil {
		return nil, err
	}

	// Membuka riwayat posisi adalah baca sensitif: wajib tercatat agar
	// pertanyaan "apakah staf melihat data saya?" bisa dijawab (plans/07 §9).
	if err := s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.UserViewSensitive,
		TargetType: "user", TargetID: userID, RequestID: actor.RequestID,
		Reason: "membuka riwayat posisi pelanggan",
	}); err != nil {
		return nil, err
	}

	items := make([]dto.AdminPositionItem, 0, len(rows))
	for _, row := range rows {
		items = append(items, toAdminPositionItem(row))
	}
	return items, nil
}

// ExportPositions mengunduh riwayat posisi pelanggan sebagai CSV.
//
// Rentang tanggal memakai hari akuntansi WIB agar "5 November" berarti hari
// yang sama dengan yang dipakai Runner. Ekspor adalah baca sensitif, jadi
// aksesnya tercatat audit sebelum berkas disusun.
func (s *adminUserService) ExportPositions(ctx context.Context, actor AdminActor, userID, from, to string) (*PositionExport, error) {
	if _, err := s.store.FindRow(ctx, userID); err != nil {
		return nil, err
	}

	params, err := pagination.Build(pagination.Request{
		From:             from,
		To:               to,
		AllowedSort:      map[string]string{"created_at": "created_at"},
		DefaultSort:      "created_at",
		RequireRange:     true,
		DefaultRangeDays: 30,
		Now:              s.now(),
	})
	if err != nil {
		return nil, err
	}

	if s.extras.Positions == nil {
		return nil, apperror.ErrNotFound
	}
	rows, err := s.extras.Positions.ListForAdmin(ctx, userID, maxExportPositions)
	if err != nil {
		return nil, err
	}

	if err := s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.UserViewSensitive,
		TargetType: "user", TargetID: userID, RequestID: actor.RequestID,
		Reason: "mengekspor riwayat posisi pelanggan",
	}); err != nil {
		return nil, err
	}

	var start, end time.Time
	if params.From != nil {
		start = *params.From
	}
	if params.To != nil {
		end = *params.To
	}
	return buildPositionCSV(rows, start, end, "riwayat-posisi-"+userID[:min(8, len(userID))])
}

func (s *adminUserService) Legal(ctx context.Context, actor AdminActor, userID string) ([]dto.AdminLegalAcceptance, error) {
	if s.extras.Legal == nil {
		return []dto.AdminLegalAcceptance{}, nil
	}
	rows, err := s.extras.Legal.ListAcceptance(ctx, userID)
	if err != nil {
		return nil, err
	}
	items := make([]dto.AdminLegalAcceptance, 0, len(rows))
	for _, row := range rows {
		items = append(items, dto.AdminLegalAcceptance{
			Slug: row.Slug, Title: row.Title, Version: row.Version,
			AcceptedAt: dto.NewTimePair(row.AcceptedAt), IPHash: row.IPHash,
		})
	}
	return items, nil
}

func (s *adminUserService) Notes(ctx context.Context, actor AdminActor, userID string) ([]dto.AdminNoteItem, error) {
	if s.extras.Notes == nil {
		return []dto.AdminNoteItem{}, nil
	}
	rows, err := s.extras.Notes.List(ctx, userID)
	if err != nil {
		return nil, err
	}
	items := make([]dto.AdminNoteItem, 0, len(rows))
	for _, row := range rows {
		items = append(items, dto.AdminNoteItem{
			ID: row.ID, AuthorID: row.AuthorID, AuthorName: row.AuthorName,
			Body: row.Body, CreatedAt: dto.NewTimePair(row.CreatedAt),
		})
	}
	return items, nil
}

func (s *adminUserService) AddNote(ctx context.Context, actor AdminActor, userID string, req dto.UserNoteRequest) error {
	body := strings.TrimSpace(req.Body)
	if len([]rune(body)) < 3 {
		return validation("catatan terlalu pendek")
	}
	if _, err := s.store.FindRow(ctx, userID); err != nil {
		return err
	}
	if err := s.extras.Notes.Add(ctx, userID, actor.ID, body); err != nil {
		return err
	}
	return s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.UserNoteAdd,
		TargetType: "user", TargetID: userID, RequestID: actor.RequestID,
		After: map[string]any{"note": body},
	})
}

func (s *adminUserService) Suspend(ctx context.Context, actor AdminActor, userID string, req dto.UserActionRequest) error {
	reason, category, err := destructiveReason(audit.UserSuspend, req)
	if err != nil {
		return err
	}
	row, err := s.store.FindRow(ctx, userID)
	if err != nil {
		return err
	}
	if guardSelf(actor.ID, userID, "menangguhkan") {
		return validation("tidak dapat menangguhkan akun sendiri")
	}
	if row.Status == model.UserStatusDeleted {
		return validation("akun yang sudah dihapus tidak dapat ditangguhkan")
	}
	if guardAdminTarget(*row) {
		return validation("akun admin tidak dapat ditangguhkan")
	}

	now := s.now()
	fields := map[string]any{
		"suspended_at":  nowOf(now),
		"internal_note": appendNote(row.InternalNote, "Suspend: "+reason),
	}
	if err := s.store.UpdateStatus(ctx, userID, model.UserStatusSuspended, fields); err != nil {
		return err
	}
	s.revoke(ctx, userID)
	s.syncDiscordRole(ctx, userID)

	return s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.UserSuspend,
		TargetType: "user", TargetID: userID, Reason: reason, RequestID: actor.RequestID,
		Before: map[string]any{"status": row.Status},
		After:  map[string]any{"status": model.UserStatusSuspended, "category": category},
	})
}

func (s *adminUserService) Unsuspend(ctx context.Context, actor AdminActor, userID string, req dto.UserActionRequest) error {
	row, err := s.store.FindRow(ctx, userID)
	if err != nil {
		return err
	}
	if row.Status != model.UserStatusSuspended {
		return validation("akun ini tidak sedang ditangguhkan")
	}

	if err := s.store.UpdateStatus(ctx, userID, model.UserStatusActive, map[string]any{"suspended_at": nil}); err != nil {
		return err
	}
	s.syncDiscordRole(ctx, userID)

	return s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.UserUnsuspend,
		TargetType: "user", TargetID: userID, RequestID: actor.RequestID,
		Before: map[string]any{"status": row.Status},
		After:  map[string]any{"status": model.UserStatusActive},
	})
}

func (s *adminUserService) Ban(ctx context.Context, actor AdminActor, userID string, req dto.UserActionRequest) error {
	reason, category, err := destructiveReason(audit.UserBan, req)
	if err != nil {
		return err
	}
	row, err := s.store.FindRow(ctx, userID)
	if err != nil {
		return err
	}
	if guardSelf(actor.ID, userID, "memblokir") {
		return validation("tidak dapat memblokir akun sendiri")
	}
	if row.Status == model.UserStatusDeleted {
		return validation("akun yang sudah dihapus tidak dapat diblokir")
	}
	// Blokir hanya untuk pelanggan. Mencabut hak admin dilakukan lewat role,
	// agar admin biasa tidak bisa mem-boot admin lain.
	if guardAdminTarget(*row) {
		return validation("akun admin tidak dapat diblokir; cabut role-nya terlebih dahulu")
	}
	if err := confirmEmail(row.Email, req.ConfirmEmail); err != nil {
		return err
	}

	now := s.now()
	fields := map[string]any{
		"banned_at":    now,
		"ban_reason":   reason,
		"ban_category": category,
		"suspended_at": nil,
	}
	if err := s.store.UpdateStatus(ctx, userID, model.UserStatusBanned, fields); err != nil {
		return err
	}
	// Ban memutus seluruh sesi: token lama langsung gugur.
	s.revoke(ctx, userID)
	s.syncDiscordRole(ctx, userID)

	return s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.UserBan,
		TargetType: "user", TargetID: userID, Reason: reason, RequestID: actor.RequestID,
		Before: map[string]any{"status": row.Status},
		After:  map[string]any{"status": model.UserStatusBanned, "category": category},
	})
}

func (s *adminUserService) Unban(ctx context.Context, actor AdminActor, userID string, req dto.UserActionRequest) error {
	row, err := s.store.FindRow(ctx, userID)
	if err != nil {
		return err
	}
	if row.Status != model.UserStatusBanned {
		return validation("akun ini tidak sedang diblokir")
	}

	updates := map[string]any{"banned_at": nil, "ban_reason": "", "ban_category": ""}
	if err := s.store.UpdateStatus(ctx, userID, model.UserStatusActive, updates); err != nil {
		return err
	}
	s.syncDiscordRole(ctx, userID)

	return s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.UserUnban,
		TargetType: "user", TargetID: userID, RequestID: actor.RequestID,
		Before: map[string]any{"status": row.Status, "ban_reason": row.BanReason},
		After:  map[string]any{"status": model.UserStatusActive},
	})
}

func (s *adminUserService) ChangeTier(ctx context.Context, actor AdminActor, userID string, req dto.UserTierRequest) error {
	reason, _, err := destructiveReason(audit.UserTierChange, dto.UserActionRequest{Reason: req.Reason, Category: model.ReasonOther})
	if err != nil {
		return err
	}
	row, err := s.store.FindRow(ctx, userID)
	if err != nil {
		return err
	}
	// Menaikkan tier sendiri berarti memberi diri akses berbayar tanpa bayar.
	if actor.ID == userID {
		return validation("tidak dapat mengubah tier akun sendiri")
	}
	if row.Status == model.UserStatusDeleted {
		return validation("tidak dapat mengubah tier akun yang sudah dihapus")
	}

	now := s.now()
	var startedAt, expiresAt *time.Time
	if req.Tier != model.TierFree {
		started := now
		startedAt = &started
		if req.Days > 0 {
			end := now.AddDate(0, 0, req.Days)
			expiresAt = &end
		}
	}
	if err := s.store.UpdateTier(ctx, userID, req.Tier, startedAt, expiresAt); err != nil {
		return err
	}
	s.syncDiscordRole(ctx, userID)

	return s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.UserTierChange,
		TargetType: "user", TargetID: userID, Reason: reason, RequestID: actor.RequestID,
		Before: map[string]any{"tier": row.Tier},
		After:  map[string]any{"tier": req.Tier, "days": req.Days},
	})
}

func (s *adminUserService) SetInviteAccess(ctx context.Context, actor AdminActor, userID string, req dto.UserInviteAccessRequest) error {
	reason := strings.TrimSpace(req.Reason)
	if len([]rune(reason)) < 3 {
		return validation("alasan perubahan minimal 3 karakter")
	}
	row, err := s.store.FindRow(ctx, userID)
	if err != nil {
		return err
	}
	if row.Status == model.UserStatusDeleted {
		return validation("tidak dapat mengubah akses akun yang sudah dihapus")
	}
	if err := s.store.UpdateInviteAccess(ctx, userID, req.Enabled); err != nil {
		return err
	}
	return s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.UserInviteAccessChange,
		TargetType: "user", TargetID: userID, Reason: reason, RequestID: actor.RequestID,
		Before: map[string]any{"can_generate_invites": row.CanGenerateInvites},
		After:  map[string]any{"can_generate_invites": req.Enabled},
	})
}

func (s *adminUserService) Delete(ctx context.Context, actor AdminActor, userID string, req dto.UserActionRequest) error {
	reason, category, err := destructiveReason(audit.UserDelete, req)
	if err != nil {
		return err
	}
	if !req.Acknowledge {
		return validation("centang pernyataan bahwa penghapusan tidak bisa dibatalkan")
	}
	row, err := s.store.FindRow(ctx, userID)
	if err != nil {
		return err
	}
	if guardSelf(actor.ID, userID, "menghapus") {
		return validation("tidak dapat menghapus akun sendiri")
	}
	if row.IsProtected {
		return apperror.ErrForbidden
	}
	if row.Status == model.UserStatusDeleted {
		return validation("akun ini sudah dihapus sebelumnya")
	}
	if err := confirmEmail(row.Email, req.ConfirmEmail); err != nil {
		return err
	}
	// Akun admin terakhir tidak boleh dihapus: platform akan terkunci.
	if row.Role == "admin" {
		active, err := s.store.CountActiveAdmins(ctx)
		if err != nil {
			return err
		}
		if active <= 1 {
			return validation("tidak dapat menghapus admin aktif terakhir")
		}
	}

	// Akun broker beserta kredensial dihapus lebih dulu, lalu baris user
	// dianonimkan. Posisi dan invoice tetap ada untuk kewajiban pajak.
	if s.extras.Accounts != nil {
		if err := s.extras.Accounts.DeleteAllForUser(ctx, userID); err != nil {
			return err
		}
	}
	s.revoke(ctx, userID)
	if err := s.store.Anonymize(ctx, userID); err != nil {
		return err
	}
	s.revokeDiscordRole(ctx, row.DiscordUserID)

	return s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.UserDelete,
		TargetType: "user", TargetID: userID, Reason: reason, RequestID: actor.RequestID,
		Before: map[string]any{"email": row.Email, "tier": row.Tier, "status": row.Status},
		After:  map[string]any{"status": model.UserStatusDeleted, "category": category},
	})
}

func (s *adminUserService) FreezeAccount(ctx context.Context, actor AdminActor, accountID string, req dto.AccountFreezeRequest) error {
	reason, _, err := destructiveReason(audit.AccountFreeze, dto.UserActionRequest{Reason: req.Reason, Category: model.ReasonOther})
	if err != nil {
		return err
	}
	account, err := s.extras.Accounts.FindForAdmin(ctx, accountID)
	if err != nil {
		return err
	}
	now := s.now()
	if err := s.extras.Accounts.SetFrozen(ctx, accountID, true, &now, reason); err != nil {
		return err
	}
	return s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.AccountFreeze,
		TargetType: "account", TargetID: accountID, Reason: reason, RequestID: actor.RequestID,
		Before: map[string]any{"is_frozen": account.IsFrozen, "user_id": account.UserID},
		After:  map[string]any{"is_frozen": true},
	})
}

func (s *adminUserService) UnfreezeAccount(ctx context.Context, actor AdminActor, accountID string, req dto.AccountFreezeRequest) error {
	account, err := s.extras.Accounts.FindForAdmin(ctx, accountID)
	if err != nil {
		return err
	}
	if !account.IsFrozen {
		return validation("akun ini tidak sedang dibekukan")
	}
	if err := s.extras.Accounts.SetFrozen(ctx, accountID, false, nil, ""); err != nil {
		return err
	}
	return s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.AccountUnfreeze,
		TargetType: "account", TargetID: accountID, RequestID: actor.RequestID,
		Before: map[string]any{"is_frozen": true, "reason": account.FrozenReason},
		After:  map[string]any{"is_frozen": false},
	})
}

// UpdateAccountLabel hanya mengganti label tampilan akun.
//
// Batas kewenangan disengaja: mode, risk_percent, dan kredensial adalah milik
// pelanggan. Admin yang bisa menaikkan risiko atau memindahkan mode ke auto
// dapat mengubah kerugian pelanggan tanpa persetujuan, jadi kolom itu ditolak
// di DTO — bukan sekadar disembunyikan di antarmuka.
func (s *adminUserService) UpdateAccountLabel(ctx context.Context, actor AdminActor, accountID string, req dto.AdminAccountLabelRequest) error {
	label := strings.TrimSpace(req.Label)
	if len(label) < 2 || len(label) > 60 {
		return validation("label akun harus 2 sampai 60 karakter")
	}

	account, err := s.extras.Accounts.FindForAdmin(ctx, accountID)
	if err != nil {
		return err
	}
	if account.Label == label {
		return nil
	}
	if err := s.extras.Accounts.SetLabel(ctx, accountID, label); err != nil {
		return err
	}
	return s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.AccountUpdate,
		TargetType: "account", TargetID: accountID, RequestID: actor.RequestID,
		Reason: "mengubah label akun pelanggan",
		Before: map[string]any{"label": account.Label, "user_id": account.UserID},
		After:  map[string]any{"label": label},
	})
}

// DeleteAccount menghapus akun broker beserta kredensialnya.
//
// Posisi yang sudah terbuka di broker tidak ditutup di sini: platform memang
// tidak pernah menutup posisi pelanggan. Yang dihentikan hanya pengawasan
// sinyal berikutnya.
func (s *adminUserService) DeleteAccount(ctx context.Context, actor AdminActor, accountID string, req dto.UserActionRequest) error {
	reason, category, err := destructiveReason(audit.AccountDelete, req)
	if err != nil {
		return err
	}

	account, err := s.extras.Accounts.FindForAdmin(ctx, accountID)
	if err != nil {
		return err
	}
	if err := s.extras.Accounts.DeleteAccount(ctx, accountID); err != nil {
		return err
	}

	// Pencabutan sesi membuat Runner berhenti memakai akun ini pada putaran
	// berikutnya, tanpa menunggu kedaluwarsa token.
	s.revoke(ctx, account.UserID)

	return s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.AccountDelete,
		TargetType: "account", TargetID: accountID,
		Reason: reason, RequestID: actor.RequestID,
		Before: map[string]any{
			"user_id": account.UserID, "label": account.Label,
			"broker_type": account.BrokerType, "category": category,
		},
		After: map[string]any{"deleted": true},
	})
}

func (s *adminUserService) revoke(ctx context.Context, userID string) {
	if s.sessions != nil {
		_ = s.sessions.RevokeSessions(ctx, userID)
	}
}

// guardSelf menolak aksi terhadap akun sendiri.
func guardSelf(actorID, targetID, action string) bool {
	return actorID != "" && actorID == targetID
}

// guardAdminTarget menolak suspend pada akun admin: penurunan hak akses admin
// dilakukan lewat role, bukan lewat penangguhan.
func guardAdminTarget(row repository.UserRow) bool {
	return row.Role == "admin"
}

// confirmEmail memastikan admin mengetik ulang email target dengan benar.
func confirmEmail(actual, typed string) error {
	if strings.TrimSpace(typed) == "" {
		return validation("ketik ulang email akun untuk melanjutkan")
	}
	if !strings.EqualFold(strings.TrimSpace(actual), strings.TrimSpace(typed)) {
		return validation("email yang diketik tidak cocok")
	}
	return nil
}

func appendNote(existing, line string) string {
	existing = strings.TrimSpace(existing)
	if existing == "" {
		return line
	}
	return existing + "\n" + line
}

func nowOf(t time.Time) *time.Time {
	return &t
}

func (s *adminUserService) Create(ctx context.Context, actor AdminActor, req dto.AdminCreateUserRequest) (*dto.UserListItem, error) {
	email := strings.ToLower(strings.TrimSpace(req.Email))
	if existing, err := s.store.FindByEmail(ctx, email); err == nil && existing != nil {
		return nil, validation("email sudah terdaftar")
	} else if err != nil && !errors.Is(err, apperror.ErrNotFound) {
		return nil, err
	}

	username := normalizeUsername(req.Username)
	if username == "" {
		parts := strings.Split(email, "@")
		username = sanitizeUsername(parts[0])
	}
	if !isValidUsername(username) {
		return nil, validation("username 3-32 karakter, hanya huruf kecil, angka, titik, garis bawah, atau strip")
	}

	orig := username
	for i := 1; i <= 10; i++ {
		existing, err := s.store.FindByUsername(ctx, username)
		if errors.Is(err, apperror.ErrNotFound) || existing == nil {
			break
		}
		username = fmt.Sprintf("%s%d", orig, i)
	}

	hash, err := utils.HashPassword(req.Password)
	if err != nil {
		return nil, fmt.Errorf("hashing password: %w", err)
	}

	now := s.now()
	user := &model.User{
		Name:            strings.TrimSpace(req.Name),
		Username:        username,
		Email:           email,
		PasswordHash:    hash,
		Role:            "user", // Role murni pelanggan
		RoleID:          nil,    // Tanpa kewenangan admin
		Tier:            req.Tier,
		Status:          model.UserStatusActive,
		TrialUsed:       true,
		OnboardingDone:  true,
		EmailVerifiedAt: &now,
		NotifyEnabled:   true,
	}
	if req.Tier != model.TierFree {
		started := now
		user.TierStartedAt = &started
	}

	if err := s.store.Create(ctx, user); err != nil {
		return nil, err
	}

	row := repository.UserRow{
		User:         *user,
		RoleCode:     "",
		AccountCount: 0,
	}
	item := toUserListItem(row)

	_ = s.audit.Record(ctx, AuditEntry{
		ActorID:    actor.ID,
		Action:     audit.UserCreate,
		TargetType: "user",
		TargetID:   user.ID,
		Reason:     "Pembuatan akun pelanggan baru oleh admin",
		RequestID:  actor.RequestID,
		After: map[string]any{
			"email": user.Email,
			"tier":  user.Tier,
			"role":  user.Role,
		},
	})

	return &item, nil
}

func sanitizeUsername(raw string) string {
	raw = strings.ToLower(strings.TrimSpace(raw))
	var buf strings.Builder
	for _, r := range raw {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '_' || r == '-' || r == '.' {
			buf.WriteRune(r)
		}
	}
	res := buf.String()
	if len(res) < 3 {
		res = res + "user"
	}
	if len(res) > 32 {
		res = res[:32]
	}
	return res
}

var _ = errors.Join
var _ = apperror.ErrForbidden
var _ = authz.UserView
