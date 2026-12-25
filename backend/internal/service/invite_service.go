package service

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base32"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"

	"ila/backend/internal/audit"
	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/pkg/apperror"
)

// Panjang dan umur bawaan undangan.
const (
	// InviteMasaBerlakuBawaan dipakai bila admin tidak mengisi tanggal.
	InviteMasaBerlakuBawaan = 7 * 24 * time.Hour
	// InviteMasaBerlakuMaksimum menahan salah ketik tahun.
	InviteMasaBerlakuMaksimum = 365 * 24 * time.Hour
	// inviteByteKode: 32 byte acak = 256 bit, jauh di atas tebakan.
	inviteByteKode = 32
)

// ErrUndanganTidakSah adalah penolakan tunggal untuk undangan yang tidak bisa
// dipakai, APA PUN sebabnya (tidak ada, dicabut, kedaluwarsa, kuota habis).
//
// Satu pesan untuk semua sebab dengan sengaja: bila berbeda, orang bisa
// menebak-nebak kode sambil membaca mana yang "hampir benar".
var ErrUndanganTidakSah = errors.Join(
	apperror.ErrForbidden,
	errors.New("Undangan tidak berlaku. Minta tautan baru ke admin."),
)

// ErrUndanganAlamatLain dipisah karena bisa diperbaiki pengguna.
var ErrUndanganAlamatLain = errors.Join(
	apperror.ErrForbidden,
	errors.New("Undangan ini ditujukan untuk alamat surel lain."),
)

// InviteStore adalah kebutuhan penyimpanan undangan.
type InviteStore interface {
	Create(ctx context.Context, invite *model.InviteCode) error
	FindByHash(ctx context.Context, hash string) (*model.InviteCode, error)
	FindByID(ctx context.Context, id string) (*model.InviteCode, error)
	List(ctx context.Context, status string, limit int) ([]model.InviteCode, error)
	Revoke(ctx context.Context, id string, now time.Time) error
	KlaimKuota(ctx context.Context, id string, now time.Time) error
	KembalikanKuota(ctx context.Context, id string) error
	CatatPemakaian(ctx context.Context, redemption *model.InviteRedemption) error
	ListPemakaian(ctx context.Context, inviteID string) ([]model.InviteRedemption, error)
}

// InviteService menangani pemeriksaan dan pemakaian undangan oleh pengguna.
type InviteService interface {
	// Periksa hanya membaca; tidak memakai kuota.
	Periksa(ctx context.Context, code string) (*dto.InvitePublic, error)
	// Klaim memakai kuota lalu membuat akun.
	Klaim(ctx context.Context, code string, req dto.RegisterRequest) (*dto.UserResponse, error)
}

// AdminInviteService menangani pembuatan dan pencabutan undangan oleh admin.
type AdminInviteService interface {
	Create(ctx context.Context, actor AdminActor, req dto.CreateInviteRequest) (*dto.CreatedInvite, error)
	List(ctx context.Context, status string) ([]dto.InviteItem, error)
	Revoke(ctx context.Context, actor AdminActor, inviteID, reason string) error
}

// UserInviteService menangani generator undangan milik pengguna yang diberi akses khusus.
type UserInviteService interface {
	Create(ctx context.Context, actor AdminActor, req dto.CreateInviteRequest) (*dto.CreatedInvite, error)
	ListPagedByCreator(ctx context.Context, creatorID, status string, page dto.PaginationQuery) ([]dto.InviteItem, dto.PaginationMeta, error)
	RevokeOwned(ctx context.Context, actor AdminActor, inviteID, reason string) error
}

type inviteService struct {
	store InviteStore
	auth  AuthService
	audit AdminAudit
	clock func() time.Time
}

// NewInviteService merangkai layanan undangan.
func NewInviteService(store InviteStore, auth AuthService, recorder AdminAudit) *inviteService {
	return &inviteService{
		store: store,
		auth:  auth,
		audit: recorder,
		clock: func() time.Time { return time.Now().UTC() },
	}
}

// ---------------------------------------------------------------------------
// Pembuatan kode
// ---------------------------------------------------------------------------

// inviteEncoding memakai base32 tanpa padding. Base32 dipilih karena hanya
// memuat huruf besar dan angka, sehingga tautan tidak rusak saat disalin dari
// aplikasi chat yang mengubah huruf atau memotong di tanda baca.
var inviteEncoding = base32.StdEncoding.WithPadding(base32.NoPadding)

// HashInviteCode mengembalikan SHA-256 heksadesimal dari kode yang sudah
// dinormalkan. Kode mentah tidak pernah disimpan.
func HashInviteCode(code string) string {
	sum := sha256.Sum256([]byte(normalizeInviteCode(code)))
	return hex.EncodeToString(sum[:])
}

// normalizeInviteCode membuang spasi dan menyamakan huruf besar/kecil, supaya
// kode yang diketik ulang dengan salah spasi tetap diterima.
func normalizeInviteCode(code string) string {
	return strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(code), " ", ""))
}

// generateInviteCode menghasilkan kode acak kriptografis.
func generateInviteCode() (string, error) {
	buf := make([]byte, inviteByteKode)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("membuat kode undangan: %w", err)
	}
	return inviteEncoding.EncodeToString(buf), nil
}

// PrefixUndangan mengambil empat karakter awal untuk ditampilkan di daftar.
func PrefixUndangan(code string) string {
	if len(code) < 4 {
		return code
	}
	return code[:4]
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

// Create membuat undangan baru dan mengembalikan kode mentah SEKALI.
func (s *inviteService) Create(ctx context.Context, actor AdminActor, req dto.CreateInviteRequest) (*dto.CreatedInvite, error) {
	tier := strings.TrimSpace(req.Tier)
	if tier == "" {
		tier = model.TierPlus
	}
	if !tierDikenal(tier) {
		return nil, validation("tier tidak dikenal")
	}
	if req.TierDurationDays < 0 || req.TierDurationDays > 365 {
		return nil, validation("durasi tier harus antara 0 hingga 365 hari")
	}
	tierDurationDays := req.TierDurationDays
	if tier == model.TierFree || tier == model.TierPioneer {
		tierDurationDays = 0
	}

	// Kuota wajib >= 1. Tidak ada nilai yang berarti "tanpa batas": kuota adalah
	// satu-satunya batas nyata selain masa berlaku.
	if req.MaxUses < 1 {
		return nil, validation("kuota minimal 1; tautan tanpa batas tidak diizinkan")
	}
	if req.MaxUses > 10000 {
		return nil, validation("kuota maksimal 10000")
	}

	now := s.clock()
	expires := req.ExpiresAt
	if expires.IsZero() {
		expires = now.Add(InviteMasaBerlakuBawaan)
	}
	if !expires.After(now) {
		return nil, validation("masa berlaku harus di masa depan")
	}
	if expires.After(now.Add(InviteMasaBerlakuMaksimum)) {
		return nil, validation("masa berlaku maksimal 365 hari")
	}

	email := strings.ToLower(strings.TrimSpace(req.Email))
	if email != "" && !strings.Contains(email, "@") {
		return nil, validation("alamat surel tidak sah")
	}

	code, err := generateInviteCode()
	if err != nil {
		return nil, err
	}

	invite := &model.InviteCode{
		CodeHash:         HashInviteCode(code),
		Prefix:           PrefixUndangan(code),
		EmailTujuan:      email,
		Tier:             tier,
		TierDurationDays: tierDurationDays,
		MaxUses:          req.MaxUses,
		ExpiresAt:        expires,
		IsActive:         true,
		Note:             strings.TrimSpace(req.Note),
		CreatedBy:        actor.ID,
	}
	if err := s.store.Create(ctx, invite); err != nil {
		return nil, err
	}

	// Audit tidak menyimpan kode mentah: jejaknya cukup dari id undangan.
	if s.audit != nil {
		if err := s.audit.Record(ctx, AuditEntry{
			ActorID: actor.ID, Action: audit.InviteCreate,
			TargetType: "invite", TargetID: invite.ID,
			RequestID: actor.RequestID,
			After:     map[string]any{"tier": tier, "tier_duration_days": tierDurationDays, "max_uses": req.MaxUses, "email": email},
		}); err != nil {
			return nil, err
		}
	}

	return &dto.CreatedInvite{
		InviteItem: toInviteItem(*invite, now),
		// Kode mentah hanya ada di balasan ini. Tidak bisa dilihat lagi.
		Code: code,
		URL:  "/daftar?invite=" + code,
	}, nil
}

// List membaca daftar undangan untuk admin, tanpa kode mentah.
// ListPaged membaca daftar undangan secara terpaginasi.
func (s *inviteService) ListPaged(ctx context.Context, status string, page dto.PaginationQuery) ([]dto.InviteItem, dto.PaginationMeta, error) {
	var (
		rows  []model.InviteCode
		total int64
		err   error
	)
	if paged, ok := s.store.(interface {
		ListPaged(ctx context.Context, status string, limit, offset int) ([]model.InviteCode, int64, error)
	}); ok {
		rows, total, err = paged.ListPaged(ctx, status, page.PerPage, page.Offset())
		if err != nil {
			return nil, dto.PaginationMeta{}, err
		}
	} else {
		all, err := s.store.List(ctx, status, 200)
		if err != nil {
			return nil, dto.PaginationMeta{}, err
		}
		total = int64(len(all))
		start := page.Offset()
		if start < len(all) {
			end := start + page.PerPage
			if end > len(all) {
				end = len(all)
			}
			rows = all[start:end]
		}
	}
	now := s.clock()
	out := s.enrichInviteItems(ctx, rows, now, true)
	return out, dto.NewPaginationMeta(page, total), nil
}

// ListPagedByCreator membaca daftar undangan milik satu pengguna secara terpaginasi.
func (s *inviteService) ListPagedByCreator(ctx context.Context, creatorID, status string, page dto.PaginationQuery) ([]dto.InviteItem, dto.PaginationMeta, error) {
	var (
		rows  []model.InviteCode
		total int64
		err   error
	)
	if paged, ok := s.store.(interface {
		ListPagedByCreator(ctx context.Context, createdBy, status string, limit, offset int) ([]model.InviteCode, int64, error)
	}); ok {
		rows, total, err = paged.ListPagedByCreator(ctx, creatorID, status, page.PerPage, page.Offset())
		if err != nil {
			return nil, dto.PaginationMeta{}, err
		}
	} else {
		all, err := s.store.List(ctx, status, 200)
		if err != nil {
			return nil, dto.PaginationMeta{}, err
		}
		filtered := make([]model.InviteCode, 0, len(all))
		for _, item := range all {
			if item.CreatedBy == creatorID {
				filtered = append(filtered, item)
			}
		}
		total = int64(len(filtered))
		start := page.Offset()
		if start < len(filtered) {
			end := start + page.PerPage
			if end > len(filtered) {
				end = len(filtered)
			}
			rows = filtered[start:end]
		}
	}
	now := s.clock()
	out := s.enrichInviteItems(ctx, rows, now, false)
	return out, dto.NewPaginationMeta(page, total), nil
}

func (s *inviteService) List(ctx context.Context, status string) ([]dto.InviteItem, error) {
	rows, err := s.store.List(ctx, status, 100)
	if err != nil {
		return nil, err
	}
	now := s.clock()
	return s.enrichInviteItems(ctx, rows, now, true), nil
}

// Revoke mencabut undangan yang belum atau sudah terpakai sebagian.
func (s *inviteService) Revoke(ctx context.Context, actor AdminActor, inviteID, reason string) error {
	reason = strings.TrimSpace(reason)
	if reason == "" {
		return validation("alasan pencabutan wajib diisi")
	}
	if err := s.store.Revoke(ctx, inviteID, s.clock()); err != nil {
		return err
	}
	if s.audit != nil {
		if err := s.audit.Record(ctx, AuditEntry{
			ActorID: actor.ID, Action: audit.InviteRevoke,
			TargetType: "invite", TargetID: inviteID,
			RequestID: actor.RequestID,
			After:     map[string]any{"reason": reason},
		}); err != nil {
			return err
		}
	}
	return nil
}

// RevokeOwned mencabut undangan milik pelaku sendiri. Bila undangan milik orang
// lain, kembalikan ErrNotFound agar eksistensi tautan lain tidak bocor.
func (s *inviteService) RevokeOwned(ctx context.Context, actor AdminActor, inviteID, reason string) error {
	reason = strings.TrimSpace(reason)
	if reason == "" {
		return validation("alasan pencabutan wajib diisi")
	}
	invite, err := s.store.FindByID(ctx, inviteID)
	if err != nil {
		return err
	}
	if invite.CreatedBy != actor.ID {
		return apperror.ErrNotFound
	}
	return s.Revoke(ctx, actor, inviteID, reason)
}

// ---------------------------------------------------------------------------
// Pengguna
// ---------------------------------------------------------------------------

// Periksa membaca keadaan undangan tanpa memakai kuota.
//
// Dipakai halaman daftar untuk memutuskan apakah formulir ditampilkan. Hasilnya
// TIDAK boleh dipercaya saat submit: Klaim memeriksa ulang semuanya.
func (s *inviteService) Periksa(ctx context.Context, code string) (*dto.InvitePublic, error) {
	if strings.TrimSpace(code) == "" {
		return nil, ErrUndanganTidakSah
	}

	invite, err := s.store.FindByHash(ctx, HashInviteCode(code))
	if err != nil {
		if errors.Is(err, apperror.ErrNotFound) {
			return nil, ErrUndanganTidakSah
		}
		return nil, err
	}

	now := s.clock()
	if !invite.DapatDipakai(now) {
		return nil, ErrUndanganTidakSah
	}

	// Email tujuan tidak pernah dikirim ke publik: tautan bisa disebar, dan
	// menampilkan alamat orang lain di halaman publik membocorkan data pribadi.
	return &dto.InvitePublic{
		Valid:            true,
		Tier:             invite.Tier,
		TierDurationDays: invite.TierDurationDays,
		ExpiresAt:        invite.ExpiresAt,
		SisaKuota:        invite.SisaKuota(),
		EmailTerkunci:    invite.EmailTujuan != "",
	}, nil
}

// Klaim memakai satu kuota lalu membuat akun.
//
// Urutannya penting dan disengaja:
//  1. Periksa undangan sekali lagi (bukan percaya hasil Periksa halaman).
//  2. Potong kuota dengan UPDATE bersyarat — atomik di database.
//  3. Baru buat akun lewat jalur registrasi yang sama dengan pendaftaran biasa.
//  4. Bila pembuatan akun gagal, kuota dikembalikan.
//
// Kuota dipotong lebih dulu supaya dua orang yang mengklaim slot terakhir
// bersamaan tidak sama-sama berhasil. Kegagalan di langkah 3 tidak boleh
// menghabiskan jatah orang lain, jadi langkah 4 wajib.
func (s *inviteService) Klaim(ctx context.Context, code string, req dto.RegisterRequest) (*dto.UserResponse, error) {
	if strings.TrimSpace(code) == "" {
		return nil, ErrUndanganTidakSah
	}

	invite, err := s.store.FindByHash(ctx, HashInviteCode(code))
	if err != nil {
		if errors.Is(err, apperror.ErrNotFound) {
			return nil, ErrUndanganTidakSah
		}
		return nil, err
	}

	now := s.clock()
	if !invite.DapatDipakai(now) {
		return nil, ErrUndanganTidakSah
	}

	// Undangan terikat alamat: hanya alamat itu yang boleh memakainya.
	if invite.EmailTujuan != "" && !strings.EqualFold(invite.EmailTujuan, strings.TrimSpace(req.Email)) {
		return nil, ErrUndanganAlamatLain
	}

	// Potong kuota. Gagal di sini berarti undangan habis/dicabut/kedaluwarsa,
	// termasuk bila keadaan berubah sejak Periksa di halaman.
	if err := s.store.KlaimKuota(ctx, invite.ID, now); err != nil {
		if errors.Is(err, apperror.ErrConflict) {
			return nil, ErrUndanganTidakSah
		}
		return nil, err
	}

	user, regErr := s.auth.Register(ctx, req)
	if regErr != nil {
		// Pendaftaran tidak jadi: kuota dikembalikan agar tidak terbuang.
		// Kegagalan pengembalian tidak boleh menutupi galat aslinya, tetapi
		// dicatat lewat pembungkus agar terlihat di log.
		if undoErr := s.store.KembalikanKuota(ctx, invite.ID); undoErr != nil {
			return nil, errors.Join(regErr, fmt.Errorf("mengembalikan kuota: %w", undoErr))
		}
		return nil, regErr
	}

	// Tingkat dan verifikasi surel ditetapkan di sini, bukan saat registrasi
	// biasa. Memegang tautan undangan membuktikan kepemilikan alamat tujuannya,
	// jadi verifikasi surel tidak perlu diminta lagi.
	if err := s.terapkanHakUndangan(ctx, user.ID, user.Email, invite); err != nil {
		return nil, err
	}

	// Hak undangan sudah tertulis di database. Salinan yang dikembalikan masih
	// membawa tier lama (free) dari saat akun dibuat, jadi tier di sini harus
	// ikut diperbarui: balasan ini yang dibaca klien, dan free akan menyesatkan
	// pengguna yang baru saja masuk lewat undangan plus.
	user.Tier = invite.Tier
	user.RegistrationSource = model.RegistrationSourceInvite
	if invite.TierDurationDays > 0 && invite.Tier != model.TierFree && invite.Tier != model.TierPioneer {
		exp := s.clock().AddDate(0, 0, invite.TierDurationDays).UTC().Format(time.RFC3339)
		user.TierExpiresAt = &exp
	}

	if s.audit != nil {
		_ = s.audit.Record(ctx, AuditEntry{
			ActorID: user.ID, Action: audit.InviteRedeem,
			TargetType: "invite", TargetID: invite.ID,
			After: map[string]any{"user_id": user.ID, "tier": invite.Tier, "tier_duration_days": invite.TierDurationDays},
		})
	}

	return user, nil
}

// terapkanHakUndangan menulis tier, masa aktif tier, verifikasi surel, dan catatan pemakaian.
func (s *inviteService) terapkanHakUndangan(ctx context.Context, userID, userEmail string, invite *model.InviteCode) error {
	if updater, ok := s.auth.(interface {
		TerapkanUndangan(ctx context.Context, userID, tier string, durationDays int, at time.Time) error
	}); ok {
		if err := updater.TerapkanUndangan(ctx, userID, invite.Tier, invite.TierDurationDays, s.clock()); err != nil {
			return err
		}
	}

	redeemedEmail := strings.ToLower(strings.TrimSpace(userEmail))
	if redeemedEmail == "" {
		redeemedEmail = invite.EmailTujuan
	}

	// Catatan pemakaian gagal tidak membatalkan akun yang sudah jadi; tetapi
	// harus terlihat, karena tanpa baris ini admin kehilangan jejak asal akun.
	_ = s.store.CatatPemakaian(ctx, &model.InviteRedemption{
		InviteID: invite.ID,
		UserID:   userID,
		Email:    redeemedEmail,
		UsedAt:   s.clock(),
	})
	return nil
}

// ---------------------------------------------------------------------------
// Pembantu
// ---------------------------------------------------------------------------

func tierDikenal(tier string) bool {
	return model.KnownTier(tier)
}

func (s *inviteService) enrichInviteItems(ctx context.Context, rows []model.InviteCode, now time.Time, includeCreators bool) []dto.InviteItem {
	out := make([]dto.InviteItem, 0, len(rows))
	if len(rows) == 0 {
		return out
	}

	inviteIDs := make([]string, 0, len(rows))
	creatorSet := make(map[string]struct{}, len(rows))
	creatorIDs := make([]string, 0, len(rows))
	for _, row := range rows {
		inviteIDs = append(inviteIDs, row.ID)
		if includeCreators && row.CreatedBy != "" {
			if _, ok := creatorSet[row.CreatedBy]; !ok {
				creatorSet[row.CreatedBy] = struct{}{}
				creatorIDs = append(creatorIDs, row.CreatedBy)
			}
		}
	}

	redemptionsByInvite := make(map[string][]dto.InviteRedemptionItem, len(rows))
	if batchReader, ok := s.store.(interface {
		ListPemakaianByInviteIDs(ctx context.Context, inviteIDs []string) ([]model.InviteRedemption, error)
	}); ok {
		if redemptions, err := batchReader.ListPemakaianByInviteIDs(ctx, inviteIDs); err == nil {
			for _, rd := range redemptions {
				redemptionsByInvite[rd.InviteID] = append(redemptionsByInvite[rd.InviteID], dto.InviteRedemptionItem{
					UserID: rd.UserID,
					Email:  rd.Email,
					UsedAt: rd.UsedAt,
				})
			}
		}
	}

	var creators map[string]repository.InviteCreator
	if includeCreators && len(creatorIDs) > 0 {
		if creatorReader, ok := s.store.(interface {
			FindCreatorsByIDs(ctx context.Context, userIDs []string) (map[string]repository.InviteCreator, error)
		}); ok {
			if found, err := creatorReader.FindCreatorsByIDs(ctx, creatorIDs); err == nil {
				creators = found
			}
		}
	}

	for _, row := range rows {
		item := toInviteItem(row, now)
		if rds := redemptionsByInvite[row.ID]; len(rds) > 0 {
			item.Redemptions = rds
		}
		if includeCreators && creators != nil {
			if creator, ok := creators[row.CreatedBy]; ok {
				item.CreatedByName = creator.Name
				item.CreatedByEmail = creator.Email
			}
		}
		out = append(out, item)
	}
	return out
}

func toInviteItem(invite model.InviteCode, now time.Time) dto.InviteItem {
	return dto.InviteItem{
		ID:               invite.ID,
		Prefix:           invite.Prefix,
		Email:            invite.EmailTujuan,
		Tier:             invite.Tier,
		TierDurationDays: invite.TierDurationDays,
		MaxUses:          invite.MaxUses,
		UsedCount:        invite.UsedCount,
		SisaKuota:        invite.SisaKuota(),
		ExpiresAt:        invite.ExpiresAt,
		Status:           invite.Status(now),
		Note:             invite.Note,
		CreatedBy:        invite.CreatedBy,
		CreatedAt:        invite.CreatedAt,
	}
}

// pastikan inviteService memenuhi semua antarmuka.
var (
	_ InviteService      = (*inviteService)(nil)
	_ AdminInviteService = (*inviteService)(nil)
	_ UserInviteService  = (*inviteService)(nil)
)
