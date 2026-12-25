package service

import (
	"context"
	"testing"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
	"ila/backend/pkg/utils"
)

type fakeUserRepo struct {
	users map[string]*model.User
}

func newFakeUserRepo() *fakeUserRepo {
	return &fakeUserRepo{users: map[string]*model.User{}}
}

func (f *fakeUserRepo) Create(_ context.Context, user *model.User) error {
	if _, exists := f.users[user.Email]; exists {
		return apperror.ErrAlreadyExists
	}
	if user.ID == "" {
		user.ID = user.Email
	}
	f.users[user.Email] = user
	return nil
}

func (f *fakeUserRepo) FindByID(_ context.Context, id string) (*model.User, error) {
	for _, u := range f.users {
		if u.ID == id {
			return u, nil
		}
	}
	return nil, apperror.ErrNotFound
}

func (f *fakeUserRepo) FindByEmail(_ context.Context, email string) (*model.User, error) {
	if u, ok := f.users[email]; ok {
		return u, nil
	}
	return nil, apperror.ErrNotFound
}

func (f *fakeUserRepo) FindByUsername(_ context.Context, username string) (*model.User, error) {
	for _, u := range f.users {
		if u.Username != "" && u.Username == username {
			return u, nil
		}
	}
	return nil, apperror.ErrNotFound
}

func (f *fakeUserRepo) FindByIdentifier(_ context.Context, identifier string) (*model.User, error) {
	if u, ok := f.users[identifier]; ok {
		return u, nil
	}
	for _, u := range f.users {
		if u.Username != "" && u.Username == identifier {
			return u, nil
		}
	}
	return nil, apperror.ErrNotFound
}

func (f *fakeUserRepo) FindByTelegramChatID(_ context.Context, _ string) (*model.User, error) {
	return nil, apperror.ErrNotFound
}

func (f *fakeUserRepo) UpdateLastLogin(_ context.Context, _ string, _ time.Time) error {
	return nil
}

func (f *fakeUserRepo) Update(_ context.Context, user *model.User) error {
	f.users[user.Email] = user
	return nil
}

func (f *fakeUserRepo) CountByTier(_ context.Context, _ string) (int64, error) {
	return 0, nil
}

func (f *fakeUserRepo) RevokeSessions(_ context.Context, id string) error {
	for _, u := range f.users {
		if u.ID == id {
			u.SessionVersion++
		}
	}
	return nil
}

func (f *fakeUserRepo) UpdatePassword(_ context.Context, id, hash string) error {
	for _, u := range f.users {
		if u.ID == id {
			u.PasswordHash = hash
			u.SessionVersion++
		}
	}
	return nil
}

type fakeAuditRepo struct {
	events []string
}

func (f *fakeAuditRepo) Record(_ context.Context, entry *model.AuditLog) error {
	f.events = append(f.events, entry.Event)
	return nil
}

type fakeTokenIssuer struct{}

func (fakeTokenIssuer) Issue(userID, role string) (string, time.Time, error) {
	return "token-" + userID, time.Now().Add(time.Hour), nil
}

func (fakeTokenIssuer) IssueWithClaims(c utils.Claims) (string, time.Time, error) {
	return "token-" + c.UserID, time.Now().Add(time.Hour), nil
}

func (fakeTokenIssuer) Verify(_ string) (utils.TokenClaims, error) {
	return utils.TokenClaims{}, nil
}

func (fakeTokenIssuer) TTL() time.Duration {
	return time.Hour
}

func newTestAuth() (AuthService, *fakeUserRepo, *fakeAuditRepo) {
	repo := newFakeUserRepo()
	audit := &fakeAuditRepo{}
	return NewAuthService(repo, audit, fakeTokenIssuer{}), repo, audit
}

func TestRegisterCreatesFreeUser(t *testing.T) {
	svc, repo, audit := newTestAuth()

	got, err := svc.Register(context.Background(), dto.RegisterRequest{
		Name:     "Budi",
		Email:    "  Budi@Example.COM ",
		Password: "rahasia-panjang-123",
	})
	if err != nil {
		t.Fatalf("register gagal: %v", err)
	}

	if got.Email != "budi@example.com" {
		t.Errorf("email harus dinormalisasi, dapat %q", got.Email)
	}
	if got.Tier != "free" {
		t.Errorf("akun baru harus tier free, dapat %q", got.Tier)
	}
	if _, ok := repo.users["budi@example.com"]; !ok {
		t.Fatal("user tidak tersimpan")
	}
	if len(audit.events) != 1 || audit.events[0] != "auth.register" {
		t.Errorf("audit register tidak tercatat: %v", audit.events)
	}
}

func TestRegisterRejectsDuplicateEmail(t *testing.T) {
	svc, _, _ := newTestAuth()
	req := dto.RegisterRequest{Name: "Budi", Email: "budi@example.com", Password: "rahasia-panjang-123"}

	if _, err := svc.Register(context.Background(), req); err != nil {
		t.Fatalf("register pertama gagal: %v", err)
	}

	if _, err := svc.Register(context.Background(), req); err != apperror.ErrAlreadyExists {
		t.Errorf("register duplikat harus ErrAlreadyExists, dapat %v", err)
	}
}

type fakeSignupSubscriber struct {
	subscribedUsers []string
}

func (f *fakeSignupSubscriber) SubscribeDefaults(_ context.Context, userID string) error {
	f.subscribedUsers = append(f.subscribedUsers, userID)
	return nil
}

func TestRegisterSeedsDefaultSubscriptions(t *testing.T) {
	svc, _, _ := newTestAuth()
	sub := &fakeSignupSubscriber{}
	WithSignupSubscriber(svc, sub)

	got, err := svc.Register(context.Background(), dto.RegisterRequest{
		Name:     "Budi",
		Email:    "budi.defaults@example.com",
		Password: "rahasia-panjang-123",
	})
	if err != nil {
		t.Fatalf("register gagal: %v", err)
	}

	if len(sub.subscribedUsers) != 1 || sub.subscribedUsers[0] != got.ID {
		t.Fatalf("seharusnya default subscription di-seed untuk user %s, dapat %v", got.ID, sub.subscribedUsers)
	}
}

func TestLoginWithWrongPasswordIsUnauthorized(t *testing.T) {
	svc, _, _ := newTestAuth()
	ctx := context.Background()

	_, _ = svc.Register(ctx, dto.RegisterRequest{Name: "Budi", Email: "budi@example.com", Password: "rahasia-panjang-123"})

	_, err := svc.Login(ctx, dto.LoginRequest{Identifier: "budi@example.com", Password: "salah-sekali"})
	if err != apperror.ErrUnauthorized {
		t.Errorf("password salah harus ErrUnauthorized, dapat %v", err)
	}
}

func TestLoginUnknownEmailDoesNotLeakExistence(t *testing.T) {
	svc, _, _ := newTestAuth()

	_, err := svc.Login(context.Background(), dto.LoginRequest{Identifier: "tidak-ada@example.com", Password: "apa-saja"})
	if err != apperror.ErrUnauthorized {
		t.Errorf("email tak dikenal harus ErrUnauthorized (bukan NOT_FOUND), dapat %v", err)
	}
}

func TestLoginSucceedsAndRecordsAudit(t *testing.T) {
	svc, _, audit := newTestAuth()
	ctx := context.Background()

	_, _ = svc.Register(ctx, dto.RegisterRequest{Name: "Budi", Email: "budi@example.com", Password: "rahasia-panjang-123"})
	audit.events = nil

	got, err := svc.Login(ctx, dto.LoginRequest{Identifier: "budi@example.com", Password: "rahasia-panjang-123"})
	if err != nil {
		t.Fatalf("login gagal: %v", err)
	}
	if got.Token == "" {
		t.Error("token tidak boleh kosong")
	}
	if len(audit.events) != 1 || audit.events[0] != "auth.login" {
		t.Errorf("audit login tidak tercatat: %v", audit.events)
	}
}

func TestLoginRememberMeExtendsSessionTo30Days(t *testing.T) {
	repo := newFakeUserRepo()
	audit := &fakeAuditRepo{}
	issuer := utils.NewJWTIssuer("test-secret-remember-me", 12*time.Hour)
	svc := NewAuthService(repo, audit, issuer)
	ctx := context.Background()
	_, _ = svc.Register(ctx, dto.RegisterRequest{Name: "Budi", Email: "budi@example.com", Password: "rahasia-panjang-123"})

	standard, err := svc.Login(ctx, dto.LoginRequest{
		Identifier: "budi@example.com",
		Password:   "rahasia-panjang-123",
		RememberMe: false,
	})
	if err != nil {
		t.Fatalf("login standar gagal: %v", err)
	}
	remembered, err := svc.Login(ctx, dto.LoginRequest{
		Identifier: "budi@example.com",
		Password:   "rahasia-panjang-123",
		RememberMe: true,
	})
	if err != nil {
		t.Fatalf("login remember_me gagal: %v", err)
	}

	stdClaims, err := issuer.Verify(standard.Token)
	if err != nil {
		t.Fatalf("verify token standar: %v", err)
	}
	remClaims, err := issuer.Verify(remembered.Token)
	if err != nil {
		t.Fatalf("verify token remember_me: %v", err)
	}
	if remClaims.ExpiresAt.Sub(stdClaims.ExpiresAt) < 28*24*time.Hour {
		t.Fatalf("sesi remember_me seharusnya ~30 hari lebih lama dari standar: std=%s rem=%s", stdClaims.ExpiresAt, remClaims.ExpiresAt)
	}
}

func TestTerapkanUndanganBerbatasDurasiDanOtomatisFreeSaatHabis(t *testing.T) {
	repo := newFakeUserRepo()
	audit := &fakeAuditRepo{}
	issuer := utils.NewJWTIssuer("test-secret-invite-dur", 12*time.Hour)
	svc := NewAuthService(repo, audit, issuer).(*authService)
	now := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)
	svc.now = func() time.Time { return now }

	ctx := context.Background()
	reg, err := svc.Register(ctx, dto.RegisterRequest{Name: "Andi", Email: "andi@example.com", Password: "rahasia-panjang-123"})
	if err != nil {
		t.Fatalf("register gagal: %v", err)
	}
	if err := svc.TerapkanUndangan(ctx, reg.ID, model.TierPlus, 30, now); err != nil {
		t.Fatalf("TerapkanUndangan gagal: %v", err)
	}

	// Selama 30 hari masih Plus dan tier_expires_at terisi.
	prof, err := svc.Profile(ctx, reg.ID)
	if err != nil {
		t.Fatalf("Profile gagal: %v", err)
	}
	if prof.Tier != model.TierPlus || prof.TierExpiresAt == nil {
		t.Fatalf("selama aktif harus plus dengan tier_expires_at, dapat tier=%s exp=%v", prof.Tier, prof.TierExpiresAt)
	}

	// Hari ke-31 otomatis kembali ke free di /auth/me.
	svc.now = func() time.Time { return now.AddDate(0, 0, 31) }
	profExpired, err := svc.Profile(ctx, reg.ID)
	if err != nil {
		t.Fatalf("Profile setelah habis gagal: %v", err)
	}
	if profExpired.Tier != model.TierFree || profExpired.TierExpiresAt != nil {
		t.Fatalf("setelah durasi habis harus free tanpa expiry, dapat tier=%s exp=%v", profExpired.Tier, profExpired.TierExpiresAt)
	}
}
