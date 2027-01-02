package dto

// BackupSnapshotItem merepresentasikan satu file snapshot PostgreSQL di server.
type BackupSnapshotItem struct {
	Filename    string `json:"filename"`
	Kind        string `json:"kind"` // "auto" | "manual" | "prerestore"
	SizeBytes   int64  `json:"size_bytes"`
	CreatedAt   string `json:"created_at"`
	SHA256      string `json:"sha256,omitempty"`
	SHA256Short string `json:"sha256_short,omitempty"`
	Verified    bool   `json:"verified"`
}

// BackupOffsiteStatus merepresentasikan status sinkronisasi offsite terenkripsi ke VPS 2.
type BackupOffsiteStatus struct {
	Enabled             bool   `json:"enabled"`
	Encrypted           bool   `json:"encrypted"`
	Status              string `json:"status"` // "ok" | "error" | "not_configured"
	LastSyncAt          string `json:"last_sync_at,omitempty"`
	LastFile            string `json:"last_file,omitempty"`
	RemoteHost          string `json:"remote_host,omitempty"`
	RemotePath          string `json:"remote_path,omitempty"`
	RemoteDiskFreeBytes uint64 `json:"remote_disk_free_bytes,omitempty"`
	Error               string `json:"error,omitempty"`
}

// AdminBackupSummaryResponse adalah payload GET /api/v1/admin/system/backups.
type AdminBackupSummaryResponse struct {
	LastSnapshot     *BackupSnapshotItem  `json:"last_snapshot,omitempty"`
	DiskFreeBytes    uint64               `json:"disk_free_bytes"`
	MasterKeyVersion int                  `json:"master_key_version"`
	RestoreUIEnabled bool                 `json:"restore_ui_enabled"`
	PlatformMode     string               `json:"platform_mode"`
	TwoFactorEnabled bool                 `json:"two_factor_enabled"`
	ActiveJob        string               `json:"active_job,omitempty"`
	ScheduleLabel    string               `json:"schedule_label"`
	RetentionDaily   int                  `json:"retention_daily"`
	RetentionWeekly  int                  `json:"retention_weekly"`
	MaxUploadMB      int                  `json:"max_upload_mb"`
	Offsite          BackupOffsiteStatus  `json:"offsite"`
	Items            []BackupSnapshotItem `json:"items"`
}

// AdminBackupCreateRequest adalah body POST /api/v1/admin/system/backups.
type AdminBackupCreateRequest struct {
	Reason string `json:"reason"`
}

// AdminBackupExportTicketRequest adalah body POST /api/v1/admin/system/backups/export-ticket.
type AdminBackupExportTicketRequest struct {
	Filename   string `json:"filename" binding:"required"`
	Passphrase string `json:"passphrase" binding:"required"`
	Reason     string `json:"reason" binding:"required"`
	Password   string `json:"password" binding:"required"`
	TOTPCode   string `json:"totp_code" binding:"required"`
}

// AdminBackupExportTicketResponse adalah hasil penerbitan tiket unduh 1x pakai.
type AdminBackupExportTicketResponse struct {
	Ticket           string `json:"ticket"`
	DownloadFilename string `json:"download_filename"`
	ExpiresInSec     int    `json:"expires_in_sec"`
	ExpiresAt        string `json:"expires_at"`
}

// AdminBackupRestorePreviewServerRequest adalah body JSON untuk dry-run snapshot server.
type AdminBackupRestorePreviewServerRequest struct {
	Filename string `json:"filename" binding:"required"`
}

// AdminBackupRestorePreviewResponse adalah hasil dry-run verifikasi arsip.
type AdminBackupRestorePreviewResponse struct {
	PreviewID           string   `json:"preview_id"`
	Source              string   `json:"source"` // "server" | "upload"
	Filename            string   `json:"filename"`
	ConfirmPhrase       string   `json:"confirm_phrase"`
	SizeBytes           int64    `json:"size_bytes"`
	PGDMPValid          bool     `json:"pgdmp_valid"`
	SHA256              string   `json:"sha256"`
	SHA256Match         bool     `json:"sha256_match"`
	ObjectCount         int      `json:"object_count"`
	ArchiveMasterKeyVer int      `json:"archive_master_key_version,omitempty"`
	ServerMasterKeyVer  int      `json:"server_master_key_version"`
	MasterKeyMatch      bool     `json:"master_key_match"`
	Warnings            []string `json:"warnings"`
	CanExecute          bool     `json:"can_execute"`
	ExpiresAt           string   `json:"expires_at"`
	ExpiresInSec        int      `json:"expires_in_sec"`
}

// AdminBackupRestoreExecuteRequest adalah body POST /api/v1/admin/system/backups/restore/execute.
type AdminBackupRestoreExecuteRequest struct {
	PreviewID     string `json:"preview_id" binding:"required"`
	ConfirmPhrase string `json:"confirm_phrase" binding:"required"`
	Reason        string `json:"reason" binding:"required"`
	Password      string `json:"password" binding:"required"`
	TOTPCode      string `json:"totp_code" binding:"required"`
}

// AdminBackupRestoreExecuteResponse adalah hasil eksekusi restore database.
type AdminBackupRestoreExecuteResponse struct {
	RestoredFrom       string `json:"restored_from"`
	PreRestoreSnapshot string `json:"pre_restore_snapshot"`
	CompletedAt        string `json:"completed_at"`
}
