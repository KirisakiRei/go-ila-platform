package service

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
	"ila/backend/pkg/backupcrypto"
)

type fakeBackupUserReader struct {
	user *model.User
}

func (f *fakeBackupUserReader) FindByID(context.Context, string) (*model.User, error) {
	if f.user == nil {
		return nil, apperror.ErrNotFound
	}
	return f.user, nil
}

type fakeBackup2FA struct {
	enabled   bool
	validCode string
}

func (f *fakeBackup2FA) Status(context.Context, string) (*TwoFactorStatus, error) {
	return &TwoFactorStatus{Enabled: f.enabled}, nil
}
func (f *fakeBackup2FA) Enabled(context.Context, string) (bool, error) { return f.enabled, nil }
func (f *fakeBackup2FA) Setup(context.Context, string, string) (*TwoFactorSetup, error) {
	return nil, nil
}
func (f *fakeBackup2FA) Activate(context.Context, string, string) ([]string, error) { return nil, nil }
func (f *fakeBackup2FA) Verify(_ context.Context, _ string, code string) error {
	if code != f.validCode {
		return apperror.ErrUnauthorized
	}
	return nil
}
func (f *fakeBackup2FA) ConsumeRecovery(context.Context, string, string) (bool, error) {
	return false, nil
}
func (f *fakeBackup2FA) Disable(context.Context, string, string) error { return nil }
func (f *fakeBackup2FA) RegenerateRecovery(context.Context, string, string) ([]string, error) {
	return nil, nil
}

type fakeBackupStateReader struct {
	mode string
}

func (f *fakeBackupStateReader) State(context.Context) (*model.SystemState, error) {
	return &model.SystemState{Mode: f.mode}, nil
}

type fakeBackupAudit struct {
	entries []AuditEntry
}

func (f *fakeBackupAudit) Record(_ context.Context, e AuditEntry) error {
	f.entries = append(f.entries, e)
	return nil
}

type fakeBackupRunner struct {
	failDumpPrefix string
	failRestore    bool
	calls          [][]string
}

func (f *fakeBackupRunner) Run(_ context.Context, name string, args ...string) ([]byte, error) {
	f.calls = append(f.calls, append([]string{name}, args...))
	if name == "pg_dump" {
		for _, a := range args {
			if strings.HasPrefix(a, "--file=") {
				target := strings.TrimPrefix(a, "--file=")
				if f.failDumpPrefix != "" && strings.HasPrefix(filepath.Base(target), f.failDumpPrefix) {
					return []byte("simulated dump failure"), errors.New("dump failed")
				}
				if err := os.WriteFile(target, []byte("PGDMP-fake-postgres-archive-content"), 0o600); err != nil {
					return nil, err
				}
			}
		}
		return []byte("ok"), nil
	}
	if name == "pg_restore" {
		for _, a := range args {
			if a == "--list" {
				return []byte("; Archive created\n1; 1259 16384 TABLE public users ila\n2; 1259 16385 TABLE public accounts ila\n"), nil
			}
		}
		if f.failRestore {
			return []byte("restore error"), errors.New("restore failed")
		}
		return []byte("restored"), nil
	}
	return nil, errors.New("unknown command")
}

func newTestBackupHarness(t *testing.T, restoreEnabled bool, mode string, twoFAEnabled bool) (AdminBackupService, *fakeBackupRunner, *fakeBackupAudit, *time.Time, string) {
	t.Helper()
	dir := t.TempDir()
	hash, err := bcrypt.GenerateFromPassword([]byte("SuperSecretPass123!"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2027, 1, 2, 1, 0, 0, 0, time.UTC)
	runner := &fakeBackupRunner{}
	aud := &fakeBackupAudit{}
	svc := NewAdminBackupService(AdminBackupDeps{
		BackupDir:        dir,
		DBDSN:            "postgres://ila:pw@postgres:5432/ila",
		MasterKeyVersion: 2,
		MasterKeysLegacy: "1:legacykey",
		RestoreUIEnabled: restoreEnabled,
		MaxUploadMB:      64,
		Users: &fakeBackupUserReader{user: &model.User{
			Base:         model.Base{ID: "super-1"},
			Email:        "super@ilatrading.com",
			PasswordHash: string(hash),
		}},
		TwoFactor:   &fakeBackup2FA{enabled: twoFAEnabled, validCode: "123456"},
		SystemState: &fakeBackupStateReader{mode: mode},
		Audit:       aud,
		Runner:      runner,
		DiskFree:    func(string) (uint64, error) { return 5 * 1024 * 1024 * 1024, nil },
		Now:         func() time.Time { return now },
	})
	return svc, runner, aud, &now, dir
}

func TestAdminBackupCreateListExportAndUploadPreview(t *testing.T) {
	svc, _, aud, now, dir := newTestBackupHarness(t, true, "maintenance", true)
	ctx := context.Background()
	actor := AdminActor{ID: "super-1", RequestID: "req-1"}

	// Tulis offsite_status.json untuk memastikan terbaca di List.
	_ = os.WriteFile(filepath.Join(dir, "offsite_status.json"), []byte(`{"enabled":true,"encrypted":true,"status":"ok","remote_host":"13.237.200.218","remote_path":"backup-ila/2027/01/02/ila-20270102T000000Z.dump.age","remote_disk_free_bytes":31961051136}`), 0o644)

	snap, err := svc.CreateSnapshot(ctx, actor, dto.AdminBackupCreateRequest{Reason: "Uji snapshot sebelum deploy"})
	if err != nil {
		t.Fatalf("CreateSnapshot error: %v", err)
	}
	if snap.Kind != "manual" || !snap.Verified {
		t.Fatalf("snapshot tidak sesuai: %+v", snap)
	}

	summary, meta, err := svc.List(ctx, actor.ID, dto.PaginationQuery{Page: 1, PerPage: 10})
	if err != nil {
		t.Fatalf("List error: %v", err)
	}
	if meta.TotalItems != 1 || len(summary.Items) != 1 {
		t.Fatalf("jumlah snapshot = %d; ingin 1", meta.TotalItems)
	}
	if !summary.Offsite.Enabled || summary.Offsite.Status != "ok" {
		t.Fatalf("status offsite tidak terbaca: %+v", summary.Offsite)
	}

	// Path traversal harus ditolak.
	if _, err := svc.PreviewFromServer(ctx, actor, "../etc/passwd"); !errors.Is(err, apperror.ErrBadRequest) {
		t.Fatalf("path traversal harus ErrBadRequest, dapat %v", err)
	}

	// Export ticket -> stream .ila.enc -> one-time check.
	pass := "passphrase-ekspor-kuat-12345"
	ticketResp, err := svc.IssueExportTicket(ctx, actor, "sess-1", "10.0.0.1", dto.AdminBackupExportTicketRequest{
		Filename:   snap.Filename,
		Passphrase: pass,
		Reason:     "Arsip mingguan ke media offline",
		Password:   "SuperSecretPass123!",
		TOTPCode:   "123456",
	})
	if err != nil {
		t.Fatalf("IssueExportTicket error: %v", err)
	}

	// IP berbeda harus ditolak.
	var wrongBuf bytes.Buffer
	if err := svc.StreamExport(ctx, ticketResp.Ticket, actor.ID, "sess-1", "10.0.0.99", nil, &wrongBuf); !errors.Is(err, apperror.ErrForbidden) {
		t.Fatalf("IP berbeda harus ErrForbidden, dapat %v", err)
	}

	// Unduh sah.
	var encBuf bytes.Buffer
	gotName := ""
	if err := svc.StreamExport(ctx, ticketResp.Ticket, actor.ID, "sess-1", "10.0.0.1", func(fn string) { gotName = fn }, &encBuf); err != nil {
		t.Fatalf("StreamExport error: %v", err)
	}
	if !strings.HasSuffix(gotName, ".ila.enc") {
		t.Fatalf("download filename = %q", gotName)
	}

	// Konsumsi ulang harus 410 GONE.
	var againBuf bytes.Buffer
	if err := svc.StreamExport(ctx, ticketResp.Ticket, actor.ID, "sess-1", "10.0.0.1", nil, &againBuf); !errors.Is(err, apperror.ErrGone) {
		t.Fatalf("tiket dipakai ulang harus ErrGone, dapat %v", err)
	}

	// Upload balik .ila.enc ke PreviewFromUpload.
	preview, err := svc.PreviewFromUpload(ctx, actor, gotName, bytes.NewReader(encBuf.Bytes()), pass)
	if err != nil {
		t.Fatalf("PreviewFromUpload error: %v", err)
	}
	if !preview.PGDMPValid || !preview.SHA256Match || !preview.MasterKeyMatch || preview.ObjectCount != 2 {
		t.Fatalf("preview tidak cocok: %+v", preview)
	}

	// Execute restore sukses.
	*now = now.Add(30 * time.Second)
	execRes, err := svc.ExecuteRestore(ctx, actor, dto.AdminBackupRestoreExecuteRequest{
		PreviewID:     preview.PreviewID,
		ConfirmPhrase: preview.ConfirmPhrase,
		Reason:        "Pemulihan uji coba end to end",
		Password:      "SuperSecretPass123!",
		TOTPCode:      "123456",
	})
	if err != nil {
		t.Fatalf("ExecuteRestore error: %v", err)
	}
	if !strings.HasPrefix(execRes.PreRestoreSnapshot, "ila-prerestore-") {
		t.Fatalf("pre-restore snapshot = %q", execRes.PreRestoreSnapshot)
	}
	if len(aud.entries) < 4 {
		t.Fatalf("audit entries = %d; ingin >= 4", len(aud.entries))
	}
}

func TestAdminBackupGuards(t *testing.T) {
	ctx := context.Background()
	actor := AdminActor{ID: "super-1", RequestID: "req-g"}

	// 1. 2FA nonaktif menolak ekspor.
	svcNo2FA, _, _, _, _ := newTestBackupHarness(t, true, "maintenance", false)
	snap, err := svcNo2FA.CreateSnapshot(ctx, actor, dto.AdminBackupCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svcNo2FA.IssueExportTicket(ctx, actor, "s1", "1.1.1.1", dto.AdminBackupExportTicketRequest{
		Filename:   snap.Filename,
		Passphrase: "passphrase-panjang-sekali-123",
		Reason:     "Alasan cukup panjang",
		Password:   "SuperSecretPass123!",
		TOTPCode:   "123456",
	}); !errors.Is(err, apperror.ErrForbidden) {
		t.Fatalf("2FA off harus ErrForbidden, dapat %v", err)
	}

	// 2. Kill-switch off menolak restore execute.
	svcLocked, _, _, _, _ := newTestBackupHarness(t, false, "maintenance", true)
	snap2, _ := svcLocked.CreateSnapshot(ctx, actor, dto.AdminBackupCreateRequest{})
	prev, err := svcLocked.PreviewFromServer(ctx, actor, snap2.Filename)
	if err != nil {
		t.Fatal(err)
	}
	if prev.CanExecute {
		t.Fatal("CanExecute harus false saat BACKUP_RESTORE_UI_ENABLED=false")
	}
	if _, err := svcLocked.ExecuteRestore(ctx, actor, dto.AdminBackupRestoreExecuteRequest{
		PreviewID:     prev.PreviewID,
		ConfirmPhrase: prev.ConfirmPhrase,
		Reason:        "Alasan cukup panjang",
		Password:      "SuperSecretPass123!",
		TOTPCode:      "123456",
	}); !errors.Is(err, apperror.ErrForbidden) {
		t.Fatalf("kill-switch off harus ErrForbidden, dapat %v", err)
	}

	// 3. Mode normal (non-maintenance) menolak restore execute.
	svcNormal, _, _, _, _ := newTestBackupHarness(t, true, "normal", true)
	snap3, _ := svcNormal.CreateSnapshot(ctx, actor, dto.AdminBackupCreateRequest{})
	prev3, _ := svcNormal.PreviewFromServer(ctx, actor, snap3.Filename)
	if _, err := svcNormal.ExecuteRestore(ctx, actor, dto.AdminBackupRestoreExecuteRequest{
		PreviewID:     prev3.PreviewID,
		ConfirmPhrase: prev3.ConfirmPhrase,
		Reason:        "Alasan cukup panjang",
		Password:      "SuperSecretPass123!",
		TOTPCode:      "123456",
	}); !errors.Is(err, apperror.ErrConflict) {
		t.Fatalf("mode normal harus ErrConflict, dapat %v", err)
	}

	// 4. Preview kedaluwarsa > 10 menit ditolak ErrGone.
	svcExp, runnerExp, _, nowExp, _ := newTestBackupHarness(t, true, "maintenance", true)
	snap4, _ := svcExp.CreateSnapshot(ctx, actor, dto.AdminBackupCreateRequest{})
	prev4, _ := svcExp.PreviewFromServer(ctx, actor, snap4.Filename)
	*nowExp = nowExp.Add(11 * time.Minute)
	if _, err := svcExp.ExecuteRestore(ctx, actor, dto.AdminBackupRestoreExecuteRequest{
		PreviewID:     prev4.PreviewID,
		ConfirmPhrase: prev4.ConfirmPhrase,
		Reason:        "Alasan cukup panjang",
		Password:      "SuperSecretPass123!",
		TOTPCode:      "123456",
	}); !errors.Is(err, apperror.ErrGone) {
		t.Fatalf("preview expired harus ErrGone, dapat %v", err)
	}

	// 5. Gagal membuat pra-restore snapshot harus membatalkan pg_restore.
	prev5, _ := svcExp.PreviewFromServer(ctx, actor, snap4.Filename)
	runnerExp.failDumpPrefix = "ila-prerestore-"
	if _, err := svcExp.ExecuteRestore(ctx, actor, dto.AdminBackupRestoreExecuteRequest{
		PreviewID:     prev5.PreviewID,
		ConfirmPhrase: prev5.ConfirmPhrase,
		Reason:        "Alasan cukup panjang",
		Password:      "SuperSecretPass123!",
		TOTPCode:      "123456",
	}); err == nil {
		t.Fatal("gagal pra-restore snapshot harus menggagalkan restore")
	}

	// 6. Versi MASTER_KEY tidak cocok memunculkan warning di preview.
	var mismatchEnc bytes.Buffer
	plain := []byte("PGDMP-legacy-key-archive")
	_ = backupcrypto.EncryptStream(&mismatchEnc, bytes.NewReader(plain), "passphrase-mismatch-1234", backupcrypto.HeaderMeta{
		MasterKeyVersion: 99,
		SourceFilename:   "ila-20270101T000000Z.dump",
		PlainSize:        int64(len(plain)),
	})
	prevMismatch, err := svcExp.PreviewFromUpload(ctx, actor, "old.ila.enc", bytes.NewReader(mismatchEnc.Bytes()), "passphrase-mismatch-1234")
	if err != nil {
		t.Fatalf("PreviewFromUpload mismatch error: %v", err)
	}
	if prevMismatch.MasterKeyMatch || len(prevMismatch.Warnings) == 0 {
		t.Fatalf("mismatch master key harus menandai warning: %+v", prevMismatch)
	}
}
