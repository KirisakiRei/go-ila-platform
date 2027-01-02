package service

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"ila/backend/internal/audit"
	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
	"ila/backend/pkg/backupcrypto"
	"ila/backend/pkg/utils"
)

const (
	backupExportTicketTTL    = 60 * time.Second
	backupPreviewTTL         = 10 * time.Minute
	backupMinDiskFreeBytes   = uint64(200 * 1024 * 1024) // 200 MiB
	backupSweeperInterval    = 2 * time.Minute
	backupDefaultDailyKeep   = 7
	backupDefaultWeeklyKeep  = 4
	backupDefaultMaxUploadMB = 256
)

var snapshotFilenamePattern = regexp.MustCompile(`^ila-(?:manual-|prerestore-)?[0-9]{8}T[0-9]{6}Z\.dump$`)

// BackupCommandRunner menjalankan binary CLI (pg_dump / pg_restore) tanpa shell.
type BackupCommandRunner interface {
	Run(ctx context.Context, name string, args ...string) ([]byte, error)
}

type execBackupRunner struct{}

func (execBackupRunner) Run(ctx context.Context, name string, args ...string) ([]byte, error) {
	return exec.CommandContext(ctx, name, args...).CombinedOutput()
}

// BackupUserReader mengambil identitas superadmin untuk verifikasi step-up password.
type BackupUserReader interface {
	FindByID(ctx context.Context, id string) (*model.User, error)
}

// BackupStateReader membaca mode platform saat ini (normal / read-only / maintenance).
type BackupStateReader interface {
	State(ctx context.Context) (*model.SystemState, error)
}

// BackupTelegramNotifier mengirim notifikasi operasional ke chat admin Telegram.
type BackupTelegramNotifier interface {
	Send(ctx context.Context, chatID, text string) error
}

// AdminBackupDeps adalah kumpulan dependensi layanan backup & restore database.
type AdminBackupDeps struct {
	BackupDir        string
	DBDSN            string
	MasterKeyVersion int
	MasterKeysLegacy string
	RestoreUIEnabled bool
	MaxUploadMB      int
	AdminChatID      string
	Users            BackupUserReader
	TwoFactor        TwoFactorService
	SystemState      BackupStateReader
	Audit            AdminAudit
	Telegram         BackupTelegramNotifier
	Runner           BackupCommandRunner
	DiskFree         func(dir string) (uint64, error)
	Now              func() time.Time
	Logger           *slog.Logger
}

// AdminBackupService adalah kontrak layanan backup & restore untuk superadmin (plans/41).
type AdminBackupService interface {
	List(ctx context.Context, actorID string, q dto.PaginationQuery) (*dto.AdminBackupSummaryResponse, dto.PaginationMeta, error)
	CreateSnapshot(ctx context.Context, actor AdminActor, req dto.AdminBackupCreateRequest) (*dto.BackupSnapshotItem, error)
	IssueExportTicket(ctx context.Context, actor AdminActor, sessionID, clientIP string, req dto.AdminBackupExportTicketRequest) (*dto.AdminBackupExportTicketResponse, error)
	StreamExport(ctx context.Context, ticketID, userID, sessionID, clientIP string, onStart func(downloadFilename string), dst io.Writer) error
	PreviewFromServer(ctx context.Context, actor AdminActor, filename string) (*dto.AdminBackupRestorePreviewResponse, error)
	PreviewFromUpload(ctx context.Context, actor AdminActor, origFilename string, src io.Reader, passphrase string) (*dto.AdminBackupRestorePreviewResponse, error)
	ExecuteRestore(ctx context.Context, actor AdminActor, req dto.AdminBackupRestoreExecuteRequest) (*dto.AdminBackupRestoreExecuteResponse, error)
	StartSweeper(ctx context.Context)
	MaxUploadBytes() int64
}

type exportTicket struct {
	UserID           string
	SessionID        string
	ClientIP         string
	Filename         string
	DownloadFilename string
	Passphrase       string
	ExpiresAt        time.Time
}

type restorePreview struct {
	ID                  string
	UserID              string
	Source              string
	Filename            string
	ConfirmPhrase       string
	DumpPath            string
	TempDir             string
	SizeBytes           int64
	SHA256              string
	SHA256Match         bool
	ObjectCount         int
	ArchiveMasterKeyVer int
	MasterKeyMatch      bool
	ExpiresAt           time.Time
}

type adminBackupService struct {
	deps      AdminBackupDeps
	knownKeys map[int]bool
	jobMu     sync.Mutex
	activeMu  sync.RWMutex
	activeJob string
	cryptoMu  sync.Mutex // Membatasi 1 Argon2id pada satu waktu agar RAM stabil.
	stateMu   sync.Mutex
	tickets   map[string]*exportTicket
	previews  map[string]*restorePreview
	maxUpload int64
}

// NewAdminBackupService merangkai layanan backup & restore database.
func NewAdminBackupService(deps AdminBackupDeps) AdminBackupService {
	if deps.BackupDir == "" {
		deps.BackupDir = "/var/backups/ila"
	}
	if deps.MaxUploadMB <= 0 {
		deps.MaxUploadMB = backupDefaultMaxUploadMB
	}
	if deps.MasterKeyVersion <= 0 {
		deps.MasterKeyVersion = 1
	}
	if deps.Runner == nil {
		deps.Runner = execBackupRunner{}
	}
	if deps.DiskFree == nil {
		deps.DiskFree = diskFreeBytes
	}
	if deps.Now == nil {
		deps.Now = func() time.Time { return time.Now().UTC() }
	}
	if deps.Logger == nil {
		deps.Logger = slog.Default()
	}

	return &adminBackupService{
		deps:      deps,
		knownKeys: parseKnownMasterKeyVersions(deps.MasterKeyVersion, deps.MasterKeysLegacy),
		tickets:   make(map[string]*exportTicket),
		previews:  make(map[string]*restorePreview),
		maxUpload: int64(deps.MaxUploadMB) * 1024 * 1024,
	}
}

func (s *adminBackupService) MaxUploadBytes() int64 {
	return s.maxUpload
}

// StartSweeper membersihkan tiket unduh & temp file preview kedaluwarsa berkala.
func (s *adminBackupService) StartSweeper(ctx context.Context) {
	ticker := time.NewTicker(backupSweeperInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			s.cleanupAllTemp()
			return
		case <-ticker.C:
			s.sweepExpired()
		}
	}
}

func (s *adminBackupService) sweepExpired() {
	now := s.deps.Now()
	var dirsToRemove []string

	s.stateMu.Lock()
	for k, t := range s.tickets {
		if now.After(t.ExpiresAt) {
			t.Passphrase = ""
			delete(s.tickets, k)
		}
	}
	for k, p := range s.previews {
		if now.After(p.ExpiresAt) {
			if p.TempDir != "" {
				dirsToRemove = append(dirsToRemove, p.TempDir)
			}
			delete(s.previews, k)
		}
	}
	s.stateMu.Unlock()

	for _, d := range dirsToRemove {
		_ = os.RemoveAll(d)
	}
}

func (s *adminBackupService) cleanupAllTemp() {
	var dirsToRemove []string
	s.stateMu.Lock()
	for k, t := range s.tickets {
		t.Passphrase = ""
		delete(s.tickets, k)
	}
	for k, p := range s.previews {
		if p.TempDir != "" {
			dirsToRemove = append(dirsToRemove, p.TempDir)
		}
		delete(s.previews, k)
	}
	s.stateMu.Unlock()
	for _, d := range dirsToRemove {
		_ = os.RemoveAll(d)
	}
}

func (s *adminBackupService) List(ctx context.Context, actorID string, q dto.PaginationQuery) (*dto.AdminBackupSummaryResponse, dto.PaginationMeta, error) {
	items, err := s.scanSnapshots()
	if err != nil {
		return nil, dto.PaginationMeta{}, err
	}

	page := q.Page
	if page < 1 {
		page = 1
	}
	perPage := q.PerPage
	if perPage < 1 {
		perPage = 20
	}
	if perPage > 100 {
		perPage = 100
	}

	total := int64(len(items))
	totalPages := int((total + int64(perPage) - 1) / int64(perPage))
	if totalPages == 0 {
		totalPages = 1
	}
	start := (page - 1) * perPage
	if start > len(items) {
		start = len(items)
	}
	end := start + perPage
	if end > len(items) {
		end = len(items)
	}
	paged := items[start:end]

	var lastSnap *dto.BackupSnapshotItem
	if len(items) > 0 {
		cp := items[0]
		lastSnap = &cp
	}

	freeBytes, _ := s.deps.DiskFree(s.deps.BackupDir)
	mode := s.currentPlatformMode(ctx)
	twoFAEnabled := false
	if s.deps.TwoFactor != nil && actorID != "" {
		if ok, err := s.deps.TwoFactor.Enabled(ctx, actorID); err == nil {
			twoFAEnabled = ok
		}
	}

	s.activeMu.RLock()
	activeJob := s.activeJob
	s.activeMu.RUnlock()

	resp := &dto.AdminBackupSummaryResponse{
		LastSnapshot:     lastSnap,
		DiskFreeBytes:    freeBytes,
		MasterKeyVersion: s.deps.MasterKeyVersion,
		RestoreUIEnabled: s.deps.RestoreUIEnabled,
		PlatformMode:     mode,
		TwoFactorEnabled: twoFAEnabled,
		ActiveJob:        activeJob,
		ScheduleLabel:    "Harian 00:00 WIB (simpan 7 di VPS 1 + arsip terenkripsi di VPS 2)",
		RetentionDaily:   backupDefaultDailyKeep,
		RetentionWeekly:  backupDefaultWeeklyKeep,
		MaxUploadMB:      s.deps.MaxUploadMB,
		Offsite:          s.readOffsiteStatus(),
		Items:            paged,
	}
	meta := dto.PaginationMeta{
		CurrentPage: page,
		PerPage:     perPage,
		TotalItems:  total,
		TotalPages:  totalPages,
		HasMore:     end < len(items),
	}
	return resp, meta, nil
}

func (s *adminBackupService) CreateSnapshot(ctx context.Context, actor AdminActor, req dto.AdminBackupCreateRequest) (*dto.BackupSnapshotItem, error) {
	if !s.tryAcquireJob("create_snapshot") {
		return nil, errors.Join(apperror.ErrConflict, errors.New("Operasi backup atau pemulihan lain sedang berlangsung. Tunggu hingga selesai lalu coba kembali."))
	}
	defer s.releaseJob()

	if err := s.ensureDiskSpace(); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(s.deps.BackupDir, 0o775); err != nil {
		return nil, fmt.Errorf("menyiapkan direktori backup: %w", err)
	}

	item, err := s.runDumpAndVerify(ctx, "manual")
	if err != nil {
		return nil, err
	}

	reason := strings.TrimSpace(req.Reason)
	if reason == "" {
		reason = "Snapshot manual dari panel admin"
	}
	if s.deps.Audit != nil {
		_ = s.deps.Audit.Record(ctx, AuditEntry{
			ActorID:    actor.ID,
			Action:     audit.BackupCreate,
			TargetType: "database_backup",
			TargetID:   item.Filename,
			Reason:     reason,
			After: map[string]any{
				"filename":   item.Filename,
				"size_bytes": item.SizeBytes,
				"sha256":     item.SHA256,
			},
			RequestID: actor.RequestID,
		})
	}
	return item, nil
}

func (s *adminBackupService) IssueExportTicket(ctx context.Context, actor AdminActor, sessionID, clientIP string, req dto.AdminBackupExportTicketRequest) (*dto.AdminBackupExportTicketResponse, error) {
	cleanName, fullPath, err := s.resolveSnapshotPath(req.Filename)
	if err != nil {
		return nil, err
	}
	if _, err := os.Stat(fullPath); err != nil {
		if os.IsNotExist(err) {
			return nil, errors.Join(apperror.ErrNotFound, errors.New("Snapshot yang dipilih tidak ditemukan di server."))
		}
		return nil, err
	}
	if len(req.Passphrase) < backupcrypto.MinPassphraseLen {
		return nil, errors.Join(apperror.ErrBadRequest, errors.New("Passphrase minimal 16 karakter agar arsip terenkripsi tetap aman disimpan di luar server."))
	}
	reason := strings.TrimSpace(req.Reason)
	if len([]rune(reason)) < MinReasonLength {
		return nil, errors.Join(apperror.ErrBadRequest, errors.New("Alasan ekspor minimal 10 karakter."))
	}
	user, err := s.verifyStepUp(ctx, actor.ID, req.Password, req.TOTPCode)
	if err != nil {
		return nil, err
	}

	token, err := randomHex(32)
	if err != nil {
		return nil, err
	}
	now := s.deps.Now()
	expiresAt := now.Add(backupExportTicketTTL)
	downloadName := strings.TrimSuffix(cleanName, ".dump") + ".ila.enc"

	if s.deps.Audit != nil {
		if err := s.deps.Audit.Record(ctx, AuditEntry{
			ActorID:    actor.ID,
			Action:     audit.BackupExport,
			TargetType: "database_backup",
			TargetID:   cleanName,
			Reason:     reason,
			After: map[string]any{
				"filename":          cleanName,
				"download_filename": downloadName,
				"client_ip":         clientIP,
			},
			RequestID: actor.RequestID,
		}); err != nil {
			return nil, err
		}
	}

	s.stateMu.Lock()
	s.tickets[token] = &exportTicket{
		UserID:           actor.ID,
		SessionID:        sessionID,
		ClientIP:         clientIP,
		Filename:         cleanName,
		DownloadFilename: downloadName,
		Passphrase:       req.Passphrase,
		ExpiresAt:        expiresAt,
	}
	s.stateMu.Unlock()

	s.notifyAdmin(ctx, fmt.Sprintf("[ILA SECURITY] Superadmin %s mengekspor arsip backup terenkripsi %s (IP: %s). Alasan: %s", user.Email, cleanName, clientIP, reason))

	return &dto.AdminBackupExportTicketResponse{
		Ticket:           token,
		DownloadFilename: downloadName,
		ExpiresInSec:     int(backupExportTicketTTL.Seconds()),
		ExpiresAt:        expiresAt.UTC().Format(time.RFC3339),
	}, nil
}

func (s *adminBackupService) StreamExport(ctx context.Context, ticketID, userID, sessionID, clientIP string, onStart func(downloadFilename string), dst io.Writer) error {
	now := s.deps.Now()
	s.stateMu.Lock()
	t, ok := s.tickets[ticketID]
	if !ok {
		s.stateMu.Unlock()
		return errors.Join(apperror.ErrGone, errors.New("Tautan unduh terenkripsi sudah kedaluwarsa setelah 60 detik. Ulangi verifikasi untuk membuat tautan baru."))
	}
	if now.After(t.ExpiresAt) {
		t.Passphrase = ""
		delete(s.tickets, ticketID)
		s.stateMu.Unlock()
		return errors.Join(apperror.ErrGone, errors.New("Tautan unduh terenkripsi sudah kedaluwarsa setelah 60 detik. Ulangi verifikasi untuk membuat tautan baru."))
	}
	if t.UserID != userID || t.SessionID != sessionID || t.ClientIP != clientIP {
		s.stateMu.Unlock()
		return errors.Join(apperror.ErrForbidden, errors.New("Tautan unduh tidak cocok dengan sesi aktif Anda."))
	}
	// One-time: hapus sebelum streaming dimulai agar tidak bisa dipakai ulang.
	delete(s.tickets, ticketID)
	s.stateMu.Unlock()

	passphrase := t.Passphrase
	t.Passphrase = ""

	_, fullPath, err := s.resolveSnapshotPath(t.Filename)
	if err != nil {
		return err
	}
	stat, err := os.Stat(fullPath)
	if err != nil {
		return errors.Join(apperror.ErrNotFound, errors.New("Berkas snapshot tidak ditemukan di server."))
	}
	plainSHA, err := sha256File(fullPath)
	if err != nil {
		return err
	}
	f, err := os.Open(fullPath)
	if err != nil {
		return err
	}
	defer f.Close()

	// Batasi 1 operasi Argon2id bersamaan agar penggunaan RAM tetap terkendali.
	s.cryptoMu.Lock()
	defer s.cryptoMu.Unlock()

	if onStart != nil {
		onStart(t.DownloadFilename)
	}

	if err := backupcrypto.EncryptStream(dst, f, passphrase, backupcrypto.HeaderMeta{
		MasterKeyVersion: s.deps.MasterKeyVersion,
		SourceFilename:   t.Filename,
		CreatedAt:        stat.ModTime().UTC(),
		PlainSize:        stat.Size(),
		PlainSHA256:      plainSHA,
	}); err != nil {
		return err
	}
	return nil
}

func (s *adminBackupService) PreviewFromServer(ctx context.Context, actor AdminActor, filename string) (*dto.AdminBackupRestorePreviewResponse, error) {
	cleanName, fullPath, err := s.resolveSnapshotPath(filename)
	if err != nil {
		return nil, err
	}
	stat, err := os.Stat(fullPath)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, errors.Join(apperror.ErrNotFound, errors.New("Snapshot tidak ditemukan di server."))
		}
		return nil, err
	}

	sums := s.readSHA256Sums()
	expectedSHA := sums[cleanName]
	return s.inspectAndStorePreview(ctx, actor, "server", cleanName, fullPath, "", stat.Size(), expectedSHA, s.deps.MasterKeyVersion)
}

func (s *adminBackupService) PreviewFromUpload(ctx context.Context, actor AdminActor, origFilename string, src io.Reader, passphrase string) (*dto.AdminBackupRestorePreviewResponse, error) {
	if strings.TrimSpace(passphrase) == "" {
		return nil, errors.Join(apperror.ErrBadRequest, errors.New("Passphrase dekripsi wajib diisi untuk file .ila.enc."))
	}
	if err := s.ensureDiskSpace(); err != nil {
		return nil, err
	}

	tmpDir, err := os.MkdirTemp("", "ila-restore-preview-*")
	if err != nil {
		return nil, fmt.Errorf("membuat direktori temporer: %w", err)
	}
	_ = os.Chmod(tmpDir, 0o700)

	cleanup := true
	defer func() {
		if cleanup {
			_ = os.RemoveAll(tmpDir)
		}
	}()

	dumpPath := filepath.Join(tmpDir, "decrypted.dump")
	outFile, err := os.OpenFile(dumpPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return nil, err
	}

	limited := io.LimitReader(src, s.maxUpload+1)

	s.cryptoMu.Lock()
	hdr, decErr := backupcrypto.DecryptStream(outFile, limited, passphrase)
	s.cryptoMu.Unlock()
	closeErr := outFile.Close()

	if decErr != nil {
		if errors.Is(decErr, backupcrypto.ErrInvalidFormat) || errors.Is(decErr, backupcrypto.ErrDecryptFailed) {
			return nil, errors.Join(apperror.ErrBadRequest, errors.New("Arsip tidak dapat didekripsi. Periksa kembali passphrase atau pastikan file .ila.enc selesai diunduh secara utuh."))
		}
		return nil, decErr
	}
	if closeErr != nil {
		return nil, closeErr
	}

	stat, err := os.Stat(dumpPath)
	if err != nil {
		return nil, err
	}
	displayName := filepath.Base(strings.TrimSpace(hdr.SourceFilename))
	if displayName == "" || displayName == "." {
		displayName = filepath.Base(strings.TrimSpace(origFilename))
	}

	resp, err := s.inspectAndStorePreview(ctx, actor, "upload", displayName, dumpPath, tmpDir, stat.Size(), hdr.PlainSHA256, hdr.MasterKeyVersion)
	if err != nil {
		return nil, err
	}
	cleanup = false
	return resp, nil
}

func (s *adminBackupService) inspectAndStorePreview(
	ctx context.Context,
	actor AdminActor,
	source, filename, dumpPath, tempDir string,
	sizeBytes int64,
	expectedSHA string,
	archiveMasterKeyVer int,
) (*dto.AdminBackupRestorePreviewResponse, error) {
	pgdmpValid, err := hasPGDMPMagic(dumpPath)
	if err != nil {
		return nil, err
	}
	actualSHA, err := sha256File(dumpPath)
	if err != nil {
		return nil, err
	}
	shaMatch := expectedSHA == "" || strings.EqualFold(actualSHA, expectedSHA)

	var objectCount int
	var warnings []string
	if !pgdmpValid {
		warnings = append(warnings, "Header berkas bukan format PostgreSQL custom dump (PGDMP).")
	} else {
		out, runErr := s.deps.Runner.Run(ctx, "pg_restore", "--list", dumpPath)
		if runErr != nil {
			return nil, errors.Join(apperror.ErrBadRequest, errors.New("Arsip gagal diverifikasi oleh pg_restore --list. Berkas mungkin korup atau bukan dump PostgreSQL valid."))
		}
		objectCount = countPgRestoreObjects(out)
		if objectCount == 0 {
			warnings = append(warnings, "Arsip tidak berisi objek database apa pun.")
		}
	}

	if expectedSHA != "" && !shaMatch {
		warnings = append(warnings, "Checksum SHA-256 berkas tidak cocok dengan catatan SHA256SUMS.")
	}

	masterKeyMatch := true
	if archiveMasterKeyVer > 0 && !s.knownKeys[archiveMasterKeyVer] {
		masterKeyMatch = false
		warnings = append(warnings, fmt.Sprintf("Arsip memakai Kunci Master versi v%d, sedangkan server aktif memakai v%d. Pastikan kunci versi v%d terdaftar di MASTER_KEYS_LEGACY sebelum memulihkan agar kredensial broker tetap terbaca.", archiveMasterKeyVer, s.deps.MasterKeyVersion, archiveMasterKeyVer))
	}

	previewID, err := randomHex(16)
	if err != nil {
		return nil, err
	}
	now := s.deps.Now()
	expiresAt := now.Add(backupPreviewTTL)
	confirmPhrase := "RESTORE " + filename

	canExecute := pgdmpValid && shaMatch && objectCount > 0 && s.deps.RestoreUIEnabled && s.currentPlatformMode(ctx) == "maintenance"

	s.stateMu.Lock()
	s.previews[previewID] = &restorePreview{
		ID:                  previewID,
		UserID:              actor.ID,
		Source:              source,
		Filename:            filename,
		ConfirmPhrase:       confirmPhrase,
		DumpPath:            dumpPath,
		TempDir:             tempDir,
		SizeBytes:           sizeBytes,
		SHA256:              actualSHA,
		SHA256Match:         shaMatch,
		ObjectCount:         objectCount,
		ArchiveMasterKeyVer: archiveMasterKeyVer,
		MasterKeyMatch:      masterKeyMatch,
		ExpiresAt:           expiresAt,
	}
	s.stateMu.Unlock()

	if s.deps.Audit != nil {
		_ = s.deps.Audit.Record(ctx, AuditEntry{
			ActorID:    actor.ID,
			Action:     audit.BackupRestorePreview,
			TargetType: "database_backup",
			TargetID:   filename,
			Reason:     "Verifikasi arsip (dry-run)",
			After: map[string]any{
				"source":           source,
				"pgdmp_valid":      pgdmpValid,
				"sha256_match":     shaMatch,
				"object_count":     objectCount,
				"master_key_match": masterKeyMatch,
			},
			RequestID: actor.RequestID,
		})
	}

	if warnings == nil {
		warnings = []string{}
	}

	return &dto.AdminBackupRestorePreviewResponse{
		PreviewID:           previewID,
		Source:              source,
		Filename:            filename,
		ConfirmPhrase:       confirmPhrase,
		SizeBytes:           sizeBytes,
		PGDMPValid:          pgdmpValid,
		SHA256:              actualSHA,
		SHA256Match:         shaMatch,
		ObjectCount:         objectCount,
		ArchiveMasterKeyVer: archiveMasterKeyVer,
		ServerMasterKeyVer:  s.deps.MasterKeyVersion,
		MasterKeyMatch:      masterKeyMatch,
		Warnings:            warnings,
		CanExecute:          canExecute,
		ExpiresAt:           expiresAt.UTC().Format(time.RFC3339),
		ExpiresInSec:        int(backupPreviewTTL.Seconds()),
	}, nil
}

func (s *adminBackupService) ExecuteRestore(ctx context.Context, actor AdminActor, req dto.AdminBackupRestoreExecuteRequest) (*dto.AdminBackupRestoreExecuteResponse, error) {
	// Guard 1: kill-switch server.
	if !s.deps.RestoreUIEnabled {
		return nil, errors.Join(apperror.ErrForbidden, errors.New("Eksekusi pemulihan dari panel admin sedang dikunci melalui konfigurasi server (BACKUP_RESTORE_UI_ENABLED=false)."))
	}
	// Guard 2: platform wajib dalam mode maintenance.
	if s.currentPlatformMode(ctx) != "maintenance" {
		return nil, errors.Join(apperror.ErrConflict, errors.New("Platform masih berjalan normal. Aktifkan Mode Pemeliharaan di tab pertama sebelum menjalankan pemulihan."))
	}

	reason := strings.TrimSpace(req.Reason)
	if len([]rune(reason)) < MinReasonLength {
		return nil, errors.Join(apperror.ErrBadRequest, errors.New("Alasan pemulihan minimal 10 karakter."))
	}

	// Guard 3: preview dry-run masih aktif dan milik aktor yang sama.
	now := s.deps.Now()
	s.stateMu.Lock()
	preview, ok := s.previews[req.PreviewID]
	if !ok || now.After(preview.ExpiresAt) {
		if ok {
			tmp := preview.TempDir
			delete(s.previews, req.PreviewID)
			s.stateMu.Unlock()
			if tmp != "" {
				_ = os.RemoveAll(tmp)
			}
		} else {
			s.stateMu.Unlock()
		}
		return nil, errors.Join(apperror.ErrGone, errors.New("Hasil verifikasi arsip sudah kedaluwarsa (lebih dari 10 menit). Jalankan verifikasi ulang terlebih dahulu."))
	}
	if preview.UserID != actor.ID {
		s.stateMu.Unlock()
		return nil, errors.Join(apperror.ErrForbidden, errors.New("Hasil verifikasi bukan milik akun Anda."))
	}
	if strings.TrimSpace(req.ConfirmPhrase) != preview.ConfirmPhrase {
		s.stateMu.Unlock()
		return nil, errors.Join(apperror.ErrBadRequest, fmt.Errorf("Frasa konfirmasi tidak cocok. Ketik persis: %s", preview.ConfirmPhrase))
	}
	s.stateMu.Unlock()

	user, err := s.verifyStepUp(ctx, actor.ID, req.Password, req.TOTPCode)
	if err != nil {
		return nil, err
	}

	if !s.tryAcquireJob("restore_execute") {
		return nil, errors.Join(apperror.ErrConflict, errors.New("Operasi backup atau pemulihan lain sedang berlangsung. Tunggu hingga selesai lalu coba kembali."))
	}
	defer s.releaseJob()

	if err := s.ensureDiskSpace(); err != nil {
		return nil, err
	}

	// Guard 4: wajib buat snapshot pengaman pra-restore sebelum menyentuh DB.
	preSnap, err := s.runDumpAndVerify(ctx, "prerestore")
	if err != nil {
		return nil, fmt.Errorf("gagal membuat snapshot pengaman pra-restore, pemulihan dibatalkan: %w", err)
	}

	// Jalankan pg_restore --single-transaction agar atomik (semua sukses atau rollback).
	out, err := s.deps.Runner.Run(
		ctx,
		"pg_restore",
		"--clean",
		"--if-exists",
		"--no-owner",
		"--no-privileges",
		"--single-transaction",
		"--dbname="+s.deps.DBDSN,
		preview.DumpPath,
	)
	if err != nil {
		s.deps.Logger.Error("pg_restore gagal", "error", err, "output", truncateLog(string(out), 800))
		return nil, fmt.Errorf("pemulihan database gagal (transaksi dibatalkan otomatis): %w", err)
	}

	// Bersihkan preview & temp file setelah sukses.
	s.stateMu.Lock()
	delete(s.previews, preview.ID)
	s.stateMu.Unlock()
	if preview.TempDir != "" {
		_ = os.RemoveAll(preview.TempDir)
	}

	completedAt := s.deps.Now().UTC()
	if s.deps.Audit != nil {
		_ = s.deps.Audit.Record(ctx, AuditEntry{
			ActorID:    actor.ID,
			Action:     audit.BackupRestoreExecute,
			TargetType: "database_backup",
			TargetID:   preview.Filename,
			Reason:     reason,
			After: map[string]any{
				"restored_from":        preview.Filename,
				"source":               preview.Source,
				"pre_restore_snapshot": preSnap.Filename,
			},
			RequestID: actor.RequestID,
		})
	}

	s.notifyAdmin(ctx, fmt.Sprintf("[ILA CRITICAL] Superadmin %s memulihkan database dari %s (pra-restore: %s). Alasan: %s", user.Email, preview.Filename, preSnap.Filename, reason))

	return &dto.AdminBackupRestoreExecuteResponse{
		RestoredFrom:       preview.Filename,
		PreRestoreSnapshot: preSnap.Filename,
		CompletedAt:        completedAt.Format(time.RFC3339),
	}, nil
}

func (s *adminBackupService) runDumpAndVerify(ctx context.Context, kind string) (*dto.BackupSnapshotItem, error) {
	now := s.deps.Now().UTC()
	stamp := now.Format("20060102T150405Z")
	prefix := "ila-"
	if kind == "manual" {
		prefix = "ila-manual-"
	} else if kind == "prerestore" {
		prefix = "ila-prerestore-"
	}
	filename := prefix + stamp + ".dump"
	fullPath := filepath.Join(s.deps.BackupDir, filename)

	if out, err := s.deps.Runner.Run(
		ctx,
		"pg_dump",
		"--dbname="+s.deps.DBDSN,
		"--format=custom",
		"--no-owner",
		"--no-privileges",
		"--file="+fullPath,
	); err != nil {
		_ = os.Remove(fullPath)
		s.deps.Logger.Error("pg_dump gagal", "error", err, "output", truncateLog(string(out), 500))
		return nil, fmt.Errorf("gagal membuat snapshot database: %w", err)
	}

	if out, err := s.deps.Runner.Run(ctx, "pg_restore", "--list", fullPath); err != nil {
		_ = os.Remove(fullPath)
		s.deps.Logger.Error("verifikasi snapshot gagal", "error", err, "output", truncateLog(string(out), 500))
		return nil, fmt.Errorf("snapshot gagal diverifikasi: %w", err)
	}

	stat, err := os.Stat(fullPath)
	if err != nil {
		return nil, err
	}
	sum, err := sha256File(fullPath)
	if err != nil {
		return nil, err
	}

	sumsPath := filepath.Join(s.deps.BackupDir, "SHA256SUMS")
	if f, err := os.OpenFile(sumsPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o664); err == nil {
		_, _ = fmt.Fprintf(f, "%s  %s\n", sum, filename)
		_ = f.Close()
	}

	return &dto.BackupSnapshotItem{
		Filename:    filename,
		Kind:        snapshotKind(filename),
		SizeBytes:   stat.Size(),
		CreatedAt:   stat.ModTime().UTC().Format(time.RFC3339),
		SHA256:      sum,
		SHA256Short: shortHash(sum),
		Verified:    true,
	}, nil
}

func (s *adminBackupService) verifyStepUp(ctx context.Context, userID, password, totpCode string) (*model.User, error) {
	if s.deps.Users == nil {
		return nil, apperror.ErrInternalServer
	}
	user, err := s.deps.Users.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	if s.deps.TwoFactor == nil {
		return nil, errors.Join(apperror.ErrForbidden, errors.New("Ekspor dan pemulihan memerlukan 2FA aktif pada akun superadmin. Aktifkan 2FA di pengaturan keamanan terlebih dahulu."))
	}
	enabled, err := s.deps.TwoFactor.Enabled(ctx, userID)
	if err != nil {
		return nil, err
	}
	if !enabled {
		return nil, errors.Join(apperror.ErrForbidden, errors.New("Ekspor dan pemulihan memerlukan 2FA aktif pada akun superadmin. Aktifkan 2FA di pengaturan keamanan terlebih dahulu."))
	}
	if !utils.ComparePassword(user.PasswordHash, password) {
		return nil, errors.Join(apperror.ErrUnauthorized, errors.New("Password akun superadmin tidak cocok."))
	}
	if err := s.deps.TwoFactor.Verify(ctx, userID, strings.TrimSpace(totpCode)); err != nil {
		return nil, errors.Join(apperror.ErrUnauthorized, errors.New("Kode autentikator 2FA tidak valid."))
	}
	return user, nil
}

func (s *adminBackupService) resolveSnapshotPath(name string) (string, string, error) {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" || filepath.Base(trimmed) != trimmed || !snapshotFilenamePattern.MatchString(trimmed) {
		return "", "", errors.Join(apperror.ErrBadRequest, errors.New("Nama berkas snapshot tidak valid."))
	}
	absDir, err := filepath.Abs(s.deps.BackupDir)
	if err != nil {
		return "", "", err
	}
	absFile, err := filepath.Abs(filepath.Join(absDir, trimmed))
	if err != nil {
		return "", "", err
	}
	if !strings.HasPrefix(absFile, absDir+string(os.PathSeparator)) {
		return "", "", errors.Join(apperror.ErrBadRequest, errors.New("Nama berkas snapshot tidak valid."))
	}
	return trimmed, absFile, nil
}

func (s *adminBackupService) scanSnapshots() ([]dto.BackupSnapshotItem, error) {
	entries, err := os.ReadDir(s.deps.BackupDir)
	if err != nil {
		if os.IsNotExist(err) {
			return []dto.BackupSnapshotItem{}, nil
		}
		return nil, err
	}
	sums := s.readSHA256Sums()
	items := make([]dto.BackupSnapshotItem, 0, len(entries))
	for _, e := range entries {
		if e.IsDir() || !snapshotFilenamePattern.MatchString(e.Name()) {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		sum := sums[e.Name()]
		items = append(items, dto.BackupSnapshotItem{
			Filename:    e.Name(),
			Kind:        snapshotKind(e.Name()),
			SizeBytes:   info.Size(),
			CreatedAt:   info.ModTime().UTC().Format(time.RFC3339),
			SHA256:      sum,
			SHA256Short: shortHash(sum),
			Verified:    sum != "",
		})
	}
	sort.Slice(items, func(i, j int) bool {
		if items[i].CreatedAt != items[j].CreatedAt {
			return items[i].CreatedAt > items[j].CreatedAt
		}
		return items[i].Filename > items[j].Filename
	})
	return items, nil
}

func (s *adminBackupService) readSHA256Sums() map[string]string {
	out := make(map[string]string)
	f, err := os.Open(filepath.Join(s.deps.BackupDir, "SHA256SUMS"))
	if err != nil {
		return out
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		fields := strings.Fields(sc.Text())
		if len(fields) >= 2 && len(fields[0]) == 64 {
			out[filepath.Base(fields[1])] = strings.ToLower(fields[0])
		}
	}
	return out
}

func (s *adminBackupService) readOffsiteStatus() dto.BackupOffsiteStatus {
	raw, err := os.ReadFile(filepath.Join(s.deps.BackupDir, "offsite_status.json"))
	if err != nil {
		return dto.BackupOffsiteStatus{
			Enabled:   false,
			Encrypted: true,
			Status:    "not_configured",
		}
	}
	var st dto.BackupOffsiteStatus
	if err := json.Unmarshal(raw, &st); err != nil {
		return dto.BackupOffsiteStatus{
			Enabled:   true,
			Encrypted: true,
			Status:    "error",
			Error:     "Format status offsite tidak terbaca",
		}
	}
	return st
}

func (s *adminBackupService) ensureDiskSpace() error {
	free, err := s.deps.DiskFree(s.deps.BackupDir)
	if err != nil {
		// Jika direktori belum dibuat, coba cek direktori induknya.
		free, err = s.deps.DiskFree(filepath.Dir(s.deps.BackupDir))
		if err != nil {
			return nil
		}
	}
	required := backupMinDiskFreeBytes
	if items, err := s.scanSnapshots(); err == nil && len(items) > 0 && items[0].SizeBytes > 0 {
		triple := uint64(items[0].SizeBytes) * 3
		if triple > required {
			required = triple
		}
	}
	if free < required {
		return errors.Join(apperror.ErrConflict, errors.New("Ruang penyimpanan server tidak mencukupi untuk membuat atau memverifikasi arsip. Bersihkan ruang disk terlebih dahulu."))
	}
	return nil
}

func (s *adminBackupService) currentPlatformMode(ctx context.Context) string {
	if s.deps.SystemState == nil {
		return "normal"
	}
	st, err := s.deps.SystemState.State(ctx)
	if err != nil || st == nil || strings.TrimSpace(st.Mode) == "" {
		return "normal"
	}
	return strings.TrimSpace(st.Mode)
}

func (s *adminBackupService) tryAcquireJob(name string) bool {
	if !s.jobMu.TryLock() {
		return false
	}
	s.activeMu.Lock()
	s.activeJob = name
	s.activeMu.Unlock()
	return true
}

func (s *adminBackupService) releaseJob() {
	s.activeMu.Lock()
	s.activeJob = ""
	s.activeMu.Unlock()
	s.jobMu.Unlock()
}

func (s *adminBackupService) notifyAdmin(ctx context.Context, text string) {
	if s.deps.Telegram == nil || strings.TrimSpace(s.deps.AdminChatID) == "" {
		return
	}
	go func() {
		sendCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		defer cancel()
		if err := s.deps.Telegram.Send(sendCtx, s.deps.AdminChatID, text); err != nil {
			s.deps.Logger.Warn("gagal mengirim alert backup ke telegram admin", "error", err)
		}
	}()
}

func snapshotKind(filename string) string {
	switch {
	case strings.HasPrefix(filename, "ila-manual-"):
		return "manual"
	case strings.HasPrefix(filename, "ila-prerestore-"):
		return "prerestore"
	default:
		return "auto"
	}
}

func shortHash(sum string) string {
	if len(sum) <= 8 {
		return sum
	}
	return sum[:8]
}

func parseKnownMasterKeyVersions(active int, legacy string) map[int]bool {
	m := map[int]bool{active: true}
	for _, part := range strings.Split(legacy, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		k, _, ok := strings.Cut(part, ":")
		if !ok {
			continue
		}
		if v, err := strconv.Atoi(strings.TrimSpace(k)); err == nil && v > 0 {
			m[v] = true
		}
	}
	return m
}

func sha256File(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func hasPGDMPMagic(path string) (bool, error) {
	f, err := os.Open(path)
	if err != nil {
		return false, err
	}
	defer f.Close()
	var buf [5]byte
	if _, err := io.ReadFull(f, buf[:]); err != nil {
		return false, nil
	}
	return bytes.Equal(buf[:], []byte("PGDMP")), nil
}

func countPgRestoreObjects(out []byte) int {
	count := 0
	sc := bufio.NewScanner(bytes.NewReader(out))
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, ";") {
			continue
		}
		count++
	}
	return count
}

func randomHex(nBytes int) (string, error) {
	b := make([]byte, nBytes)
	if _, err := io.ReadFull(rand.Reader, b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func truncateLog(s string, max int) string {
	s = strings.TrimSpace(s)
	if len(s) <= max {
		return s
	}
	return s[:max] + "..."
}
