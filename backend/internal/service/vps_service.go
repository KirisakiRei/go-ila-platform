package service

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/pkg/apperror"
)

const (
	vpsNodeOfflineThreshold = 60 * time.Second
	vpsEAHangThreshold      = 3 * time.Minute
	vpsAutoHealWindow       = 30 * time.Minute
	vpsAutoHealMaxPerWindow = 3
	vpsJobTTL               = 5 * time.Minute
	vpsSealerContextPrefix  = "vps-job:"
)

// VPSAccountReader mengakses data akun broker & sesi konektor tanpa ketergantungan siklis.
type VPSAccountReader interface {
	FindAccountByID(ctx context.Context, id string) (*model.BrokerAccount, error)
	FindSessionByAccount(ctx context.Context, accountID string) (*model.ConnectorSession, error)
}

// VPSConnectorRotator menerbitkan token konektor baru untuk disuntikkan ke container MT5.
type VPSConnectorRotator interface {
	RotateConnectorToken(ctx context.Context, userID, accountID string) (*dto.ConnectorTokenResponse, error)
}

// VPSFeatureReader membaca kuota slot Managed VPS dari tier langganan user.
type VPSFeatureReader interface {
	EffectiveTier(ctx context.Context, userID string) (string, error)
	Feature(ctx context.Context, planCode, featureKey, fallback string) string
}

// VPSAuditRecorder menggunakan kontrak AuditRepository standar (`Record`).
type VPSAuditRecorder = AuditRepository

// VPSSlotHealthReader dipakai ConnectorService.GetHealth secara opsional.
type VPSSlotHealthReader interface {
	GetSlotHealthByAccount(ctx context.Context, accountID string) (*dto.VPSSlotHealthDTO, error)
}

// VPSSlotCleaner dipakai AccountService.Delete untuk melepas container bila akun dihapus.
type VPSSlotCleaner interface {
	DestroySlotIfExists(ctx context.Context, accountID string) error
}

// VPSServiceDeps menyatukan seluruh dependensi service Managed VPS MT5.
type VPSServiceDeps struct {
	Repo             repository.VPSRepository
	Accounts         VPSAccountReader
	ConnectorRotator VPSConnectorRotator
	Features         VPSFeatureReader
	Sealer           SecretSealer
	Audit            VPSAuditRecorder
	Logger           *slog.Logger
	APIBaseURL       string
	ServersDatDir    string
	DownloadsDir     string
	Clock            func() time.Time
}

// VPSService menangani orkestrasi node VPS MT5, alokasi slot, antrean job, dan rekonsiliasi.
type VPSService interface {
	VPSSlotHealthReader
	VPSSlotCleaner

	// Agent (outbound-only dari VPS MT5)
	AuthenticateNode(ctx context.Context, rawToken, clientIP string) (*model.VPSNode, error)
	AgentHeartbeat(ctx context.Context, node *model.VPSNode, req dto.VPSAgentHeartbeatRequest) (*dto.VPSAgentHeartbeatResponse, error)
	AgentPollJob(ctx context.Context, node *model.VPSNode, waitSec int) (*dto.VPSAgentJobResponse, error)
	AgentReportJob(ctx context.Context, node *model.VPSNode, jobID string, req dto.VPSAgentJobReportRequest) error
	ServersDatPath() string

	// User
	ListBrokerServers(ctx context.Context, search string) ([]dto.VPSBrokerServerDTO, error)
	GetUserQuota(ctx context.Context, userID string) (*dto.VPSUserQuotaResponse, error)
	ProvisionSlot(ctx context.Context, userID, accountID string, req dto.ProvisionVPSSlotRequest) (*dto.VPSSlotHealthDTO, error)
	UpdateCredentials(ctx context.Context, userID, accountID string, req dto.UpdateVPSCredentialsRequest) (*dto.VPSSlotHealthDTO, error)
	RestartUserSlot(ctx context.Context, userID, accountID string) (*dto.VPSSlotHealthDTO, error)
	DestroyUserSlot(ctx context.Context, userID, accountID string) error

	// Admin
	ListNodes(ctx context.Context) ([]dto.VPSNodeDTO, error)
	CreateNode(ctx context.Context, adminID string, req dto.CreateVPSNodeRequest) (*dto.CreateVPSNodeResponse, error)
	UpdateNode(ctx context.Context, adminID, nodeID string, req dto.UpdateVPSNodeRequest) (*dto.VPSNodeDTO, error)
	RotateNodeToken(ctx context.Context, adminID, nodeID string) (string, error)
	ListSlots(ctx context.Context, filter repository.VPSSlotFilter) ([]dto.AdminVPSSlotDTO, dto.PaginationMeta, error)
	AdminRestartSlot(ctx context.Context, adminID, slotID string) error
	AdminDestroySlot(ctx context.Context, adminID, slotID string) error
	AdminListBrokerServers(ctx context.Context, search string) ([]dto.VPSBrokerServerDTO, error)
	AdminUpsertBrokerServer(ctx context.Context, req dto.CreateVPSBrokerServerRequest) (*dto.VPSBrokerServerDTO, error)
	AdminDeleteBrokerServer(ctx context.Context, id string) error
	AdminBroadcastSyncServers(ctx context.Context) (int, error)
	AdminListBetaUsers(ctx context.Context) ([]dto.VPSBetaUserDTO, error)
	AdminSetBetaUserSlots(ctx context.Context, adminID string, req dto.SetVPSBetaUserRequest) (*dto.VPSBetaUserDTO, error)

	// Reconciler
	RunReconcileOnce(ctx context.Context)
	StartReconciler(ctx context.Context)
}

type vpsService struct {
	repo         repository.VPSRepository
	accounts     VPSAccountReader
	rotator      VPSConnectorRotator
	features     VPSFeatureReader
	sealer       SecretSealer
	audit        VPSAuditRecorder
	logger       *slog.Logger
	apiBaseURL   string
	serversDir   string
	downloadsDir string
	clock        func() time.Time

	hubMu               sync.Mutex
	waiters             map[string]map[chan struct{}]struct{}
	eaUpdateLastAttempt map[string]time.Time
}

func NewVPSService(deps VPSServiceDeps) VPSService {
	clk := deps.Clock
	if clk == nil {
		clk = func() time.Time { return time.Now().UTC() }
	}
	logger := deps.Logger
	if logger == nil {
		logger = slog.Default()
	}
	baseURL := strings.TrimRight(strings.TrimSpace(deps.APIBaseURL), "/")
	if baseURL == "" {
		baseURL = "https://api.ilatrading.com"
	}
	serversDir := strings.TrimSpace(deps.ServersDatDir)
	if serversDir == "" {
		serversDir = "/var/lib/ila/vps-servers"
	}
	return &vpsService{
		repo:                deps.Repo,
		accounts:            deps.Accounts,
		rotator:             deps.ConnectorRotator,
		features:            deps.Features,
		sealer:              deps.Sealer,
		audit:               deps.Audit,
		logger:              logger,
		apiBaseURL:          baseURL,
		serversDir:          serversDir,
		downloadsDir:        strings.TrimSpace(deps.DownloadsDir),
		clock:               clk,
		waiters:             make(map[string]map[chan struct{}]struct{}),
		eaUpdateLastAttempt: make(map[string]time.Time),
	}
}

const vpsEAUpdateCooldown = 30 * time.Minute

func (s *vpsService) latestMT5EAVersion() string {
	dir := s.downloadsDir
	if dir == "" {
		return ""
	}
	raw, err := os.ReadFile(filepath.Join(dir, "manifest.json"))
	if err != nil {
		return ""
	}
	var parsed map[string]struct {
		Version string `json:"version"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return ""
	}
	if entry, ok := parsed["mt5_ea"]; ok {
		return strings.TrimSpace(entry.Version)
	}
	return ""
}

// isVPSEAVersionOutdated membandingkan versi EA yang dilaporkan slot Managed VPS
// (termasuk format lama seperti "1.28-vps") terhadap versi rilis mt5_ea di manifest.json.
func isVPSEAVersionOutdated(current, latest string) bool {
	latest = strings.TrimSpace(latest)
	if latest == "" {
		return false
	}
	cur := strings.TrimSpace(current)
	if cur == "" {
		return true
	}
	pc := parseConnectorSemver(cur)
	pl := parseConnectorSemver(latest)
	for i := 0; i < 3; i++ {
		if pc[i] != pl[i] {
			return pc[i] < pl[i]
		}
	}
	return false
}

func hashVPSToken(raw string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(raw)))
	return hex.EncodeToString(sum[:])
}

func generateVPSToken() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return "ilavps_" + hex.EncodeToString(buf), nil
}

func (s *vpsService) subscribeNode(nodeID string) (chan struct{}, func()) {
	ch := make(chan struct{}, 1)
	s.hubMu.Lock()
	if s.waiters[nodeID] == nil {
		s.waiters[nodeID] = make(map[chan struct{}]struct{})
	}
	s.waiters[nodeID][ch] = struct{}{}
	s.hubMu.Unlock()

	return ch, func() {
		s.hubMu.Lock()
		if set, ok := s.waiters[nodeID]; ok {
			delete(set, ch)
			if len(set) == 0 {
				delete(s.waiters, nodeID)
			}
		}
		s.hubMu.Unlock()
	}
}

func (s *vpsService) notifyNode(nodeID string) {
	s.hubMu.Lock()
	defer s.hubMu.Unlock()
	for ch := range s.waiters[nodeID] {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}

func (s *vpsService) recordAudit(ctx context.Context, actorID, action, target, detail string) {
	if s.audit == nil {
		return
	}
	_ = s.audit.Record(ctx, &model.AuditLog{
		UserID:     actorID,
		ActorID:    actorID,
		Event:      action,
		Action:     action,
		Entity:     "vps",
		EntityID:   target,
		TargetType: "vps",
		TargetID:   target,
		Metadata:   detail,
	})
}

func (s *vpsService) sealJobPayload(jobOwner string, payload dto.VPSAgentJobPayload) (string, error) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	if s.sealer == nil {
		return "", errors.New("enkripsi kredensial VPS belum disiapkan")
	}
	return s.sealer.SealString(string(raw), vpsSealerContextPrefix+jobOwner)
}

func (s *vpsService) sealSlotPassword(slotID, password string) (string, error) {
	if strings.TrimSpace(password) == "" {
		return "", nil
	}
	if s.sealer == nil {
		return "", errors.New("enkripsi kredensial VPS belum disiapkan")
	}
	return s.sealer.SealString(password, vpsSealerContextPrefix+"pass:"+slotID)
}

func (s *vpsService) openSlotPassword(slotID, encrypted string) (string, error) {
	if strings.TrimSpace(encrypted) == "" || s.sealer == nil {
		return "", nil
	}
	return s.sealer.OpenString(encrypted, vpsSealerContextPrefix+"pass:"+slotID)
}

func (s *vpsService) openJobPayload(jobOwner, encoded string) (*dto.VPSAgentJobPayload, error) {
	if strings.TrimSpace(encoded) == "" {
		return nil, nil
	}
	if s.sealer == nil {
		return nil, errors.New("enkripsi kredensial VPS belum disiapkan")
	}
	plain, err := s.sealer.OpenString(encoded, vpsSealerContextPrefix+jobOwner)
	if err != nil {
		return nil, err
	}
	var payload dto.VPSAgentJobPayload
	if err := json.Unmarshal([]byte(plain), &payload); err != nil {
		return nil, err
	}
	return &payload, nil
}

// --- Agent -----------------------------------------------------------------

// AuthenticateNode memverifikasi token SHA-256 agen DAN memastikan IP pemanggil
// cocok persis dengan allowed_ip node tersebut.
func (s *vpsService) AuthenticateNode(ctx context.Context, rawToken, clientIP string) (*model.VPSNode, error) {
	rawToken = strings.TrimSpace(rawToken)
	if rawToken == "" {
		return nil, apperror.ErrUnauthorized
	}
	node, err := s.repo.FindNodeByTokenHash(ctx, hashVPSToken(rawToken))
	if err != nil {
		if errors.Is(err, apperror.ErrNotFound) {
			return nil, apperror.ErrUnauthorized
		}
		return nil, err
	}

	reqIP := normalizeIP(clientIP)
	allowedIP := normalizeIP(node.AllowedIP)
	if allowedIP != "" && reqIP != allowedIP {
		s.logger.Warn("vps agent ip mismatch", "node_id", node.ID, "allowed_ip", allowedIP, "got_ip", reqIP)
		s.recordAudit(ctx, "", "vps.agent.ip_rejected", node.ID, fmt.Sprintf("allowed=%s got=%s", allowedIP, reqIP))
		return nil, apperror.ErrForbidden
	}
	return node, nil
}

func normalizeIP(raw string) string {
	raw = strings.TrimSpace(raw)
	if host, _, err := net.SplitHostPort(raw); err == nil {
		raw = host
	}
	ip := net.ParseIP(raw)
	if ip == nil {
		return raw
	}
	return ip.String()
}

func (s *vpsService) AgentHeartbeat(ctx context.Context, node *model.VPSNode, req dto.VPSAgentHeartbeatRequest) (*dto.VPSAgentHeartbeatResponse, error) {
	now := s.clock()
	if err := s.repo.UpdateNodeHeartbeat(ctx, node.ID, req.AgentVersion, req.RAMUsedMB, req.RAMTotalMB, req.CPUPct, now); err != nil {
		return nil, err
	}
	for _, c := range req.Containers {
		_ = s.repo.UpdateSlotContainerMetrics(ctx, node.ID, c.SlotID, c.RAMMB, c.RestartCount, c.Running, now)
	}
	status := node.Status
	if status == model.VPSNodeStatusOffline {
		status = model.VPSNodeStatusOnline
	}
	return &dto.VPSAgentHeartbeatResponse{
		ServerTime: now,
		NodeStatus: status,
		MaxSlots:   node.MaxSlots,
	}, nil
}

func (s *vpsService) AgentPollJob(ctx context.Context, node *model.VPSNode, waitSec int) (*dto.VPSAgentJobResponse, error) {
	if waitSec < 0 {
		waitSec = 0
	}
	if waitSec > 25 {
		waitSec = 25
	}

	// Pola subscribe-then-check: daftar sinyal sebelum cek DB pertama agar tidak kehilangan wake-up.
	var wakeCh chan struct{}
	var unsub func()
	if waitSec > 0 {
		wakeCh, unsub = s.subscribeNode(node.ID)
		defer unsub()
	}

	claim := func() (*dto.VPSAgentJobResponse, error) {
		job, err := s.repo.ClaimNextPendingJob(ctx, node.ID, s.clock())
		if err != nil || job == nil {
			return nil, err
		}
		payload, err := s.openJobPayload(job.VPSSlotID, job.PayloadEncrypted)
		if err != nil {
			_, _ = s.repo.CompleteJobAndWipePayload(ctx, job.ID, node.ID, model.VPSJobStatusFailed, "DECRYPT_ERROR", "Gagal membuka payload job", s.clock())
			return nil, err
		}
		return &dto.VPSAgentJobResponse{
			JobID:     job.ID,
			SlotID:    job.VPSSlotID,
			Action:    job.Action,
			Payload:   payload,
			ExpiresAt: job.ExpiresAt,
		}, nil
	}

	if res, err := claim(); err != nil || res != nil {
		return res, err
	}
	if waitSec == 0 {
		return nil, nil
	}

	timer := time.NewTimer(time.Duration(waitSec) * time.Second)
	defer timer.Stop()

	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-timer.C:
		return nil, nil
	case <-wakeCh:
		return claim()
	}
}

func (s *vpsService) AgentReportJob(ctx context.Context, node *model.VPSNode, jobID string, req dto.VPSAgentJobReportRequest) error {
	now := s.clock()
	job, err := s.repo.CompleteJobAndWipePayload(ctx, jobID, node.ID, req.Status, req.ErrorCode, req.ErrorMessage, now)
	if err != nil {
		return err
	}
	if job.VPSSlotID == "" {
		return nil
	}

	slot, err := s.repo.FindSlotByID(ctx, job.VPSSlotID)
	if err != nil {
		if errors.Is(err, apperror.ErrNotFound) {
			return nil
		}
		return err
	}

	if job.Action == model.VPSJobActionDestroy && req.Status == model.VPSJobStatusDone {
		return s.repo.DeleteSlot(ctx, slot.ID)
	}

	if req.SlotStatus != "" {
		slot.Status = req.SlotStatus
	} else if req.Status == model.VPSJobStatusDone {
		switch job.Action {
		case model.VPSJobActionSpawn, model.VPSJobActionRestart:
			slot.Status = model.VPSSlotStatusRunning
		case model.VPSJobActionStop:
			slot.Status = model.VPSSlotStatusStopped
		}
	} else {
		slot.Status = model.VPSSlotStatusError
	}

	slot.LastError = strings.TrimSpace(req.ErrorMessage)
	if req.RAMMB > 0 {
		slot.RAMMB = req.RAMMB
	}
	if slot.Status == model.VPSSlotStatusRunning {
		slot.StartedAt = &now
		slot.LastError = ""
	}
	if slot.Status == model.VPSSlotStatusStopped || slot.Status == model.VPSSlotStatusAuthFailed || slot.Status == model.VPSSlotStatusInvalidServer {
		slot.StoppedAt = &now
	}
	return s.repo.UpdateSlot(ctx, slot)
}

func (s *vpsService) ServersDatPath() string {
	return filepath.Join(s.serversDir, "servers.dat")
}

// --- User ------------------------------------------------------------------

func (s *vpsService) ListBrokerServers(ctx context.Context, search string) ([]dto.VPSBrokerServerDTO, error) {
	items, err := s.repo.ListBrokerServers(ctx, search, true)
	if err != nil {
		return nil, err
	}
	return mapBrokerServerDTOs(items), nil
}

func (s *vpsService) allowedSlotsForUser(ctx context.Context, userID string) (int, error) {
	planSlots := 0
	if s.features != nil {
		tier, err := s.features.EffectiveTier(ctx, userID)
		if err != nil {
			return 0, err
		}
		raw := strings.TrimSpace(s.features.Feature(ctx, tier, model.FeatureManagedVPSSlots, "0"))
		if n, err := strconv.Atoi(raw); err == nil && n > 0 {
			planSlots = n
		}
	}
	override, err := s.repo.GetUserVPSSlotOverride(ctx, userID)
	if err != nil {
		return 0, err
	}
	if override > planSlots {
		return override, nil
	}
	return planSlots, nil
}

func (s *vpsService) GetUserQuota(ctx context.Context, userID string) (*dto.VPSUserQuotaResponse, error) {
	allowed, err := s.allowedSlotsForUser(ctx, userID)
	if err != nil {
		return nil, err
	}
	used, err := s.repo.CountActiveSlotsByUser(ctx, userID)
	if err != nil {
		return nil, err
	}
	return &dto.VPSUserQuotaResponse{
		AllowedSlots: allowed,
		UsedSlots:    int(used),
	}, nil
}

func (s *vpsService) GetSlotHealthByAccount(ctx context.Context, accountID string) (*dto.VPSSlotHealthDTO, error) {
	slot, err := s.repo.FindSlotByAccountID(ctx, accountID)
	if err != nil {
		if errors.Is(err, apperror.ErrNotFound) {
			return nil, nil
		}
		return nil, err
	}
	node, _ := s.repo.FindNodeByID(ctx, slot.VPSNodeID)
	return mapSlotHealthDTO(slot, node), nil
}

func (s *vpsService) ProvisionSlot(ctx context.Context, userID, accountID string, req dto.ProvisionVPSSlotRequest) (*dto.VPSSlotHealthDTO, error) {
	if !req.ConsentCustody {
		return nil, errors.Join(apperror.ErrBadRequest, errors.New("persetujuan penyimpanan sesi MT5 wajib dicentang"))
	}

	account, err := s.accounts.FindAccountByID(ctx, accountID)
	if err != nil {
		return nil, err
	}
	if account.UserID != userID {
		return nil, apperror.ErrNotFound
	}
	if account.BrokerType != model.BrokerTypeMT5 {
		return nil, errors.Join(apperror.ErrBadRequest, errors.New("Managed VPS hanya tersedia untuk akun MetaTrader 5"))
	}
	if account.IsPropFirm && !req.ConfirmPropRisk {
		return nil, errors.Join(apperror.ErrBadRequest, errors.New("akun Prop Firm wajib menyetujui peringatan risiko IP bersama"))
	}

	allowed, err := s.allowedSlotsForUser(ctx, userID)
	if err != nil {
		return nil, err
	}
	used, err := s.repo.CountActiveSlotsByUser(ctx, userID)
	if err != nil {
		return nil, err
	}
	if allowed <= 0 {
		return nil, errors.Join(apperror.ErrForbidden, errors.New("paket Anda belum termasuk Managed VPS ILA"))
	}
	if int(used) >= allowed {
		return nil, errors.Join(apperror.ErrForbidden, fmt.Errorf("kuota Managed VPS penuh (%d/%d slot terpakai)", used, allowed))
	}

	// Rotasi token konektor fresh khusus untuk disuntikkan ke container slot.
	tokRes, err := s.rotator.RotateConnectorToken(ctx, userID, accountID)
	if err != nil {
		return nil, err
	}

	now := s.clock()
	containerName := "ila-mt5-" + shortID(accountID)
	slotClass, brokerBrand := s.classifyBrokerSlot(ctx, account.IsPropFirm, req.BrokerServer)
	slot := &model.VPSSlot{
		BrokerAccountID: account.ID,
		UserID:          userID,
		BrokerServer:    strings.TrimSpace(req.BrokerServer),
		BrokerLogin:     strings.TrimSpace(req.BrokerLogin),
		SlotClass:       slotClass,
		BrokerBrand:     brokerBrand,
		ContainerName:   containerName,
		Status:          model.VPSSlotStatusProvisioning,
	}

	// Pre-populate slot ID via Base.BeforeCreate semantics so sealer AAD binds to slot ID.
	if err := slot.Base.BeforeCreate(nil); err != nil {
		return nil, err
	}

	encPass, err := s.sealSlotPassword(slot.ID, req.BrokerPassword)
	if err != nil {
		return nil, err
	}
	slot.PasswordEncrypted = encPass

	encPayload, err := s.sealJobPayload(slot.ID, dto.VPSAgentJobPayload{
		SlotID:         slot.ID,
		ContainerName:  containerName,
		AccountID:      account.ID,
		BrokerServer:   slot.BrokerServer,
		BrokerLogin:    slot.BrokerLogin,
		BrokerPassword: req.BrokerPassword,
		ConnectorToken: tokRes.ConnectorToken,
		ServerURL:      s.apiBaseURL,
		MagicNumber:    tokRes.MagicNumber,
	})
	if err != nil {
		return nil, err
	}

	job := &model.VPSJob{
		Action:           model.VPSJobActionSpawn,
		PayloadEncrypted: encPayload,
		Status:           model.VPSJobStatusPending,
		ExpiresAt:        now.Add(vpsJobTTL),
	}

	node, err := s.repo.AllocateSlotAndJob(ctx, slot, job)
	if err != nil {
		if errors.Is(err, apperror.ErrServiceUnavailable) {
			if slot.SlotClass == model.VPSSlotClassPropFirm {
				return nil, errors.Join(apperror.ErrServiceUnavailable, errors.New("slot VPS khusus Prop Firm dengan IP terpisah untuk broker ini sedang penuh; silakan coba lagi sebentar atau hubungi admin"))
			}
			return nil, errors.Join(apperror.ErrServiceUnavailable, errors.New("seluruh slot server VPS MT5 sedang penuh; silakan coba lagi sebentar atau hubungi admin"))
		}
		if errors.Is(err, apperror.ErrAlreadyExists) {
			return nil, errors.Join(apperror.ErrConflict, errors.New("akun ini sudah memiliki slot Managed VPS aktif"))
		}
		return nil, err
	}

	s.notifyNode(node.ID)
	s.recordAudit(ctx, userID, "vps.slot.provision", slot.ID, fmt.Sprintf("node=%s account=%s server=%s", node.Name, account.ID, slot.BrokerServer))
	return mapSlotHealthDTO(slot, node), nil
}

func (s *vpsService) UpdateCredentials(ctx context.Context, userID, accountID string, req dto.UpdateVPSCredentialsRequest) (*dto.VPSSlotHealthDTO, error) {
	slot, err := s.repo.FindSlotByAccountID(ctx, accountID)
	if err != nil {
		return nil, err
	}
	if slot.UserID != userID {
		return nil, apperror.ErrNotFound
	}
	node, err := s.repo.FindNodeByID(ctx, slot.VPSNodeID)
	if err != nil {
		return nil, err
	}
	if node.Status == model.VPSNodeStatusOffline {
		return nil, errors.Join(apperror.ErrServiceUnavailable, errors.New("server VPS sedang offline"))
	}

	tokRes, err := s.rotator.RotateConnectorToken(ctx, userID, accountID)
	if err != nil {
		return nil, err
	}

	encPass, err := s.sealSlotPassword(slot.ID, req.BrokerPassword)
	if err != nil {
		return nil, err
	}
	slot.BrokerServer = strings.TrimSpace(req.BrokerServer)
	slot.BrokerLogin = strings.TrimSpace(req.BrokerLogin)
	slot.PasswordEncrypted = encPass
	if acc, accErr := s.accounts.FindAccountByID(ctx, accountID); accErr == nil && acc != nil {
		slot.SlotClass, slot.BrokerBrand = s.classifyBrokerSlot(ctx, acc.IsPropFirm, slot.BrokerServer)
	}
	slot.Status = model.VPSSlotStatusProvisioning
	slot.LastError = ""
	slot.AutoHealCount = 0
	slot.AutoHealWindow = nil
	if err := s.repo.UpdateSlot(ctx, slot); err != nil {
		return nil, err
	}

	encPayload, err := s.sealJobPayload(slot.ID, dto.VPSAgentJobPayload{
		SlotID:         slot.ID,
		ContainerName:  slot.ContainerName,
		AccountID:      slot.BrokerAccountID,
		BrokerServer:   slot.BrokerServer,
		BrokerLogin:    slot.BrokerLogin,
		BrokerPassword: req.BrokerPassword,
		ConnectorToken: tokRes.ConnectorToken,
		ServerURL:      s.apiBaseURL,
		MagicNumber:    tokRes.MagicNumber,
	})
	if err != nil {
		return nil, err
	}

	now := s.clock()
	if err := s.repo.CreateJob(ctx, &model.VPSJob{
		VPSNodeID:        slot.VPSNodeID,
		VPSSlotID:        slot.ID,
		Action:           model.VPSJobActionSpawn,
		PayloadEncrypted: encPayload,
		Status:           model.VPSJobStatusPending,
		ExpiresAt:        now.Add(vpsJobTTL),
	}); err != nil {
		return nil, err
	}

	s.notifyNode(slot.VPSNodeID)
	return mapSlotHealthDTO(slot, node), nil
}

func (s *vpsService) RestartUserSlot(ctx context.Context, userID, accountID string) (*dto.VPSSlotHealthDTO, error) {
	slot, err := s.repo.FindSlotByAccountID(ctx, accountID)
	if err != nil {
		return nil, err
	}
	if slot.UserID != userID {
		return nil, apperror.ErrNotFound
	}
	slot.AutoHealCount = 0
	slot.AutoHealWindow = nil
	slot.LastError = ""
	_ = s.repo.UpdateSlot(ctx, slot)
	if err := s.enqueueSimpleSlotJob(ctx, slot, model.VPSJobActionRestart); err != nil {
		return nil, err
	}
	node, _ := s.repo.FindNodeByID(ctx, slot.VPSNodeID)
	return mapSlotHealthDTO(slot, node), nil
}

func (s *vpsService) DestroyUserSlot(ctx context.Context, userID, accountID string) error {
	slot, err := s.repo.FindSlotByAccountID(ctx, accountID)
	if err != nil {
		return err
	}
	if slot.UserID != userID {
		return apperror.ErrNotFound
	}
	return s.destroySlot(ctx, userID, slot)
}

func (s *vpsService) DestroySlotIfExists(ctx context.Context, accountID string) error {
	slot, err := s.repo.FindSlotByAccountID(ctx, accountID)
	if err != nil {
		if errors.Is(err, apperror.ErrNotFound) {
			return nil
		}
		return err
	}
	return s.destroySlot(ctx, slot.UserID, slot)
}

func (s *vpsService) destroySlot(ctx context.Context, actorID string, slot *model.VPSSlot) error {
	slot.Status = model.VPSSlotStatusDestroying
	slot.PasswordEncrypted = ""
	if err := s.repo.UpdateSlot(ctx, slot); err != nil {
		return err
	}
	if err := s.enqueueSimpleSlotJob(ctx, slot, model.VPSJobActionDestroy); err != nil {
		return err
	}
	s.recordAudit(ctx, actorID, "vps.slot.destroy", slot.ID, fmt.Sprintf("node=%s account=%s", slot.VPSNodeID, slot.BrokerAccountID))
	return nil
}

func (s *vpsService) enqueueSimpleSlotJob(ctx context.Context, slot *model.VPSSlot, action string) error {
	payload := dto.VPSAgentJobPayload{
		SlotID:        slot.ID,
		ContainerName: slot.ContainerName,
		AccountID:     slot.BrokerAccountID,
	}
	// Pada RESTART (manual maupun auto-heal), sertakan kredensial MT5 terenkripsi bila
	// tersedia agar terminal64.exe selalu auto-login ulang lewat startup.ini RAM-only.
	if action == model.VPSJobActionRestart && strings.TrimSpace(slot.PasswordEncrypted) != "" {
		if plainPass, err := s.openSlotPassword(slot.ID, slot.PasswordEncrypted); err == nil && plainPass != "" {
			payload.BrokerServer = slot.BrokerServer
			payload.BrokerLogin = slot.BrokerLogin
			payload.BrokerPassword = plainPass
		} else if err != nil {
			s.logger.Warn("gagal membuka password terenkripsi slot untuk restart", "slot_id", slot.ID, "error", err.Error())
		}
	}
	encPayload, err := s.sealJobPayload(slot.ID, payload)
	if err != nil {
		return err
	}
	now := s.clock()
	if err := s.repo.CreateJob(ctx, &model.VPSJob{
		VPSNodeID:        slot.VPSNodeID,
		VPSSlotID:        slot.ID,
		Action:           action,
		PayloadEncrypted: encPayload,
		Status:           model.VPSJobStatusPending,
		ExpiresAt:        now.Add(vpsJobTTL),
	}); err != nil {
		return err
	}
	s.notifyNode(slot.VPSNodeID)
	return nil
}

// --- Admin -----------------------------------------------------------------

func (s *vpsService) ListNodes(ctx context.Context) ([]dto.VPSNodeDTO, error) {
	nodes, err := s.repo.ListNodes(ctx)
	if err != nil {
		return nil, err
	}
	breakdown, err := s.repo.CountActiveSlotBreakdownByNode(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]dto.VPSNodeDTO, 0, len(nodes))
	for _, n := range nodes {
		out = append(out, mapNodeDTO(n, breakdown[n.ID]))
	}
	return out, nil
}

func (s *vpsService) CreateNode(ctx context.Context, adminID string, req dto.CreateVPSNodeRequest) (*dto.CreateVPSNodeResponse, error) {
	poolType, maxRetail, maxProp, err := normalizeNodeSlotSplit(req.PoolType, req.MaxSlots, req.MaxRetailSlots, req.MaxPropSlots)
	if err != nil {
		return nil, err
	}
	rawToken, err := generateVPSToken()
	if err != nil {
		return nil, err
	}
	node := &model.VPSNode{
		Name:           strings.TrimSpace(req.Name),
		Region:         strings.TrimSpace(req.Region),
		AllowedIP:      normalizeIP(req.AllowedIP),
		TokenHash:      hashVPSToken(rawToken),
		MaxSlots:       req.MaxSlots,
		PoolType:       poolType,
		MaxRetailSlots: maxRetail,
		MaxPropSlots:   maxProp,
		Status:         model.VPSNodeStatusOffline,
	}
	if err := s.repo.CreateNode(ctx, node); err != nil {
		return nil, err
	}
	s.recordAudit(ctx, adminID, "vps.node.create", node.ID, fmt.Sprintf("name=%s ip=%s pool=%s max=%d(r:%d/p:%d)", node.Name, node.AllowedIP, node.PoolType, node.MaxSlots, node.MaxRetailSlots, node.MaxPropSlots))
	return &dto.CreateVPSNodeResponse{
		Node:      mapNodeDTO(*node, repository.NodeSlotBreakdown{}),
		NodeToken: rawToken,
	}, nil
}

func (s *vpsService) UpdateNode(ctx context.Context, adminID, nodeID string, req dto.UpdateVPSNodeRequest) (*dto.VPSNodeDTO, error) {
	node, err := s.repo.FindNodeByID(ctx, nodeID)
	if err != nil {
		return nil, err
	}
	if req.Name != nil {
		node.Name = strings.TrimSpace(*req.Name)
	}
	if req.Region != nil {
		node.Region = strings.TrimSpace(*req.Region)
	}
	if req.AllowedIP != nil {
		node.AllowedIP = normalizeIP(*req.AllowedIP)
	}
	if req.MaxSlots != nil {
		node.MaxSlots = *req.MaxSlots
	}
	if req.PoolType != nil {
		node.PoolType = *req.PoolType
	}
	if req.MaxSlots != nil || req.PoolType != nil || req.MaxRetailSlots != nil || req.MaxPropSlots != nil {
		poolType, maxRetail, maxProp, splitErr := normalizeNodeSlotSplit(node.PoolType, node.MaxSlots, req.MaxRetailSlots, req.MaxPropSlots)
		if splitErr != nil {
			return nil, splitErr
		}
		node.PoolType = poolType
		node.MaxRetailSlots = maxRetail
		node.MaxPropSlots = maxProp
	}
	if req.Status != nil {
		node.Status = *req.Status
	}
	if err := s.repo.UpdateNode(ctx, node); err != nil {
		return nil, err
	}
	breakdown, _ := s.repo.CountActiveSlotBreakdownByNode(ctx)
	s.recordAudit(ctx, adminID, "vps.node.update", node.ID, fmt.Sprintf("status=%s pool=%s max=%d(r:%d/p:%d)", node.Status, node.PoolType, node.MaxSlots, node.MaxRetailSlots, node.MaxPropSlots))
	res := mapNodeDTO(*node, breakdown[node.ID])
	return &res, nil
}

func (s *vpsService) RotateNodeToken(ctx context.Context, adminID, nodeID string) (string, error) {
	node, err := s.repo.FindNodeByID(ctx, nodeID)
	if err != nil {
		return "", err
	}
	rawToken, err := generateVPSToken()
	if err != nil {
		return "", err
	}
	node.TokenHash = hashVPSToken(rawToken)
	if err := s.repo.UpdateNode(ctx, node); err != nil {
		return "", err
	}
	s.recordAudit(ctx, adminID, "vps.node.rotate_token", node.ID, "")
	return rawToken, nil
}

func (s *vpsService) ListSlots(ctx context.Context, filter repository.VPSSlotFilter) ([]dto.AdminVPSSlotDTO, dto.PaginationMeta, error) {
	if filter.Page < 1 {
		filter.Page = 1
	}
	if filter.PerPage < 1 {
		filter.PerPage = 20
	}
	if filter.PerPage > 100 {
		filter.PerPage = 100
	}
	rows, total, err := s.repo.ListSlotsPaginated(ctx, filter)
	if err != nil {
		return nil, dto.PaginationMeta{}, err
	}
	out := make([]dto.AdminVPSSlotDTO, 0, len(rows))
	for _, r := range rows {
		out = append(out, dto.AdminVPSSlotDTO{
			ID:              r.ID,
			VPSNodeID:       r.VPSNodeID,
			VPSNodeName:     r.VPSNodeName,
			BrokerAccountID: r.BrokerAccountID,
			UserID:          r.UserID,
			UserEmail:       r.UserEmail,
			AccountLabel:    r.AccountLabel,
			BrokerServer:    r.BrokerServer,
			BrokerLogin:     r.BrokerLogin,
			SlotClass:       r.SlotClass,
			BrokerBrand:     r.BrokerBrand,
			ContainerName:   r.ContainerName,
			Status:          r.Status,
			LastError:       r.LastError,
			RestartCount:    r.RestartCount,
			RAMMB:           r.RAMMB,
			StartedAt:       r.StartedAt,
			UpdatedAt:       r.UpdatedAt,
		})
	}
	totalPages := int((total + int64(filter.PerPage) - 1) / int64(filter.PerPage))
	if totalPages < 1 {
		totalPages = 1
	}
	return out, dto.PaginationMeta{
		CurrentPage: filter.Page,
		PerPage:     filter.PerPage,
		TotalItems:  total,
		TotalPages:  totalPages,
	}, nil
}

func (s *vpsService) AdminRestartSlot(ctx context.Context, adminID, slotID string) error {
	slot, err := s.repo.FindSlotByID(ctx, slotID)
	if err != nil {
		return err
	}
	slot.AutoHealCount = 0
	slot.AutoHealWindow = nil
	slot.LastError = ""
	_ = s.repo.UpdateSlot(ctx, slot)
	if err := s.enqueueSimpleSlotJob(ctx, slot, model.VPSJobActionRestart); err != nil {
		return err
	}
	s.recordAudit(ctx, adminID, "vps.slot.admin_restart", slot.ID, "")
	return nil
}

func (s *vpsService) AdminDestroySlot(ctx context.Context, adminID, slotID string) error {
	slot, err := s.repo.FindSlotByID(ctx, slotID)
	if err != nil {
		return err
	}
	return s.destroySlot(ctx, adminID, slot)
}

func (s *vpsService) AdminListBrokerServers(ctx context.Context, search string) ([]dto.VPSBrokerServerDTO, error) {
	items, err := s.repo.ListBrokerServers(ctx, search, false)
	if err != nil {
		return nil, err
	}
	return mapBrokerServerDTOs(items), nil
}

func (s *vpsService) AdminUpsertBrokerServer(ctx context.Context, req dto.CreateVPSBrokerServerRequest) (*dto.VPSBrokerServerDTO, error) {
	srv := &model.VPSBrokerServer{
		ServerName:  strings.TrimSpace(req.ServerName),
		BrokerBrand: strings.TrimSpace(req.BrokerBrand),
		IsPropFirm:  req.IsPropFirm,
		IsActive:    true,
	}
	if err := s.repo.UpsertBrokerServer(ctx, srv); err != nil {
		return nil, err
	}
	return &dto.VPSBrokerServerDTO{
		ID:          srv.ID,
		ServerName:  srv.ServerName,
		BrokerBrand: srv.BrokerBrand,
		IsPropFirm:  srv.IsPropFirm,
		IsActive:    srv.IsActive,
	}, nil
}

func (s *vpsService) AdminDeleteBrokerServer(ctx context.Context, id string) error {
	return s.repo.DeleteBrokerServer(ctx, id)
}

func (s *vpsService) AdminBroadcastSyncServers(ctx context.Context) (int, error) {
	if _, err := os.Stat(s.ServersDatPath()); err != nil {
		return 0, errors.Join(apperror.ErrNotFound, errors.New("berkas master servers.dat belum tersedia di server"))
	}
	nodes, err := s.repo.ListNodes(ctx)
	if err != nil {
		return 0, err
	}
	now := s.clock()
	sent := 0
	for _, n := range nodes {
		if n.Status == model.VPSNodeStatusOffline {
			continue
		}
		if err := s.repo.CreateJob(ctx, &model.VPSJob{
			VPSNodeID: n.ID,
			Action:    model.VPSJobActionSyncServers,
			Status:    model.VPSJobStatusPending,
			ExpiresAt: now.Add(vpsJobTTL),
		}); err == nil {
			s.notifyNode(n.ID)
			sent++
		}
	}
	return sent, nil
}

func (s *vpsService) AdminListBetaUsers(ctx context.Context) ([]dto.VPSBetaUserDTO, error) {
	users, err := s.repo.ListUsersWithVPSOverride(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]dto.VPSBetaUserDTO, 0, len(users))
	for _, u := range users {
		used, _ := s.repo.CountActiveSlotsByUser(ctx, u.ID)
		out = append(out, dto.VPSBetaUserDTO{
			UserID:       u.ID,
			Name:         u.Name,
			Email:        u.Email,
			Tier:         u.Tier,
			AllowedSlots: u.ManagedVPSSlotOverride,
			UsedSlots:    used,
		})
	}
	return out, nil
}

func (s *vpsService) AdminSetBetaUserSlots(ctx context.Context, adminID string, req dto.SetVPSBetaUserRequest) (*dto.VPSBetaUserDTO, error) {
	u, err := s.repo.SetUserVPSSlotOverrideByEmail(ctx, req.Email, req.Slots)
	if err != nil {
		return nil, err
	}
	used, _ := s.repo.CountActiveSlotsByUser(ctx, u.ID)
	s.recordAudit(ctx, adminID, "vps.beta_user.set_slots", u.ID, fmt.Sprintf("email=%s slots=%d", u.Email, req.Slots))
	return &dto.VPSBetaUserDTO{
		UserID:       u.ID,
		Name:         u.Name,
		Email:        u.Email,
		Tier:         u.Tier,
		AllowedSlots: u.ManagedVPSSlotOverride,
		UsedSlots:    used,
	}, nil
}

// --- Background Reconciler -------------------------------------------------

// RunReconcileOnce menandai node stale offline, membersihkan job kedaluwarsa,
// dan mendeteksi EA hang (>3 menit tanpa heartbeat) untuk auto-restart maks 3x.
func (s *vpsService) RunReconcileOnce(ctx context.Context) {
	now := s.clock()

	if n, err := s.repo.MarkStaleNodesOffline(ctx, now.Add(-vpsNodeOfflineThreshold)); err != nil {
		s.logger.Error("vps reconcile mark offline error", "error", err.Error())
	} else if n > 0 {
		s.logger.Warn("vps node ditandai offline karena heartbeat berhenti", "count", n)
	}

	if _, err := s.repo.ExpireStaleJobs(ctx, now); err != nil {
		s.logger.Error("vps reconcile expire jobs error", "error", err.Error())
	}

	if s.accounts == nil {
		return
	}
	latestMT5Ver := s.latestMT5EAVersion()
	slots, err := s.repo.ListRunningSlotsForReconcile(ctx)
	if err != nil {
		return
	}
	for i := range slots {
		slot := &slots[i]
		// Beri masa pemanasan 3 menit setelah container baru dinyalakan.
		if slot.StartedAt != nil && now.Sub(*slot.StartedAt) < vpsEAHangThreshold {
			continue
		}
		sess, err := s.accounts.FindSessionByAccount(ctx, slot.BrokerAccountID)
		if err != nil && !errors.Is(err, apperror.ErrNotFound) {
			continue
		}
		if sess != nil && now.Sub(sess.LastHeartbeatAt) <= vpsEAHangThreshold {
			// Slot sehat & online: periksa apakah ada versi EA MT5 lebih baru di manifest.
			// Hanya restart otomatis saat tidak ada posisi terbuka agar eksekusi/SL/TP tidak terganggu.
			if latestMT5Ver != "" && sess.OpenPositionsCount == 0 && isVPSEAVersionOutdated(sess.ClientVersion, latestMT5Ver) {
				s.hubMu.Lock()
				lastTry := s.eaUpdateLastAttempt[slot.ID]
				canTry := lastTry.IsZero() || now.Sub(lastTry) >= vpsEAUpdateCooldown
				s.hubMu.Unlock()
				if canTry {
					alreadyQueued, qErr := s.repo.HasPendingOrClaimedJob(ctx, slot.ID, model.VPSJobActionRestart, now)
					if qErr == nil && !alreadyQueued {
						s.hubMu.Lock()
						s.eaUpdateLastAttempt[slot.ID] = now
						s.hubMu.Unlock()
						if enqErr := s.enqueueSimpleSlotJob(ctx, slot, model.VPSJobActionRestart); enqErr != nil {
							s.logger.Error("vps auto-update EA enqueue restart gagal", "slot_id", slot.ID, "error", enqErr.Error())
						} else {
							s.logger.Info("vps auto-update EA antre restart berkredensial", "slot_id", slot.ID, "current_version", sess.ClientVersion, "target_version", latestMT5Ver)
						}
					}
				}
			}
			continue
		}

		// Reset jendela auto-heal bila sudah melewati 30 menit.
		if slot.AutoHealWindow == nil || now.Sub(*slot.AutoHealWindow) > vpsAutoHealWindow {
			slot.AutoHealCount = 0
			slot.AutoHealWindow = &now
		}

		if slot.AutoHealCount >= vpsAutoHealMaxPerWindow {
			slot.Status = model.VPSSlotStatusError
			slot.LastError = "EA tidak merespons setelah 3x restart otomatis; periksa kredensial atau server broker"
			_ = s.repo.UpdateSlot(ctx, slot)
			continue
		}

		alreadyQueued, err := s.repo.HasPendingOrClaimedJob(ctx, slot.ID, model.VPSJobActionRestart, now)
		if err != nil || alreadyQueued {
			continue
		}

		slot.AutoHealCount++
		if err := s.repo.UpdateSlot(ctx, slot); err != nil {
			continue
		}
		if err := s.enqueueSimpleSlotJob(ctx, slot, model.VPSJobActionRestart); err != nil {
			s.logger.Error("vps auto-heal enqueue restart gagal", "slot_id", slot.ID, "error", err.Error())
		}
	}
}

func (s *vpsService) StartReconciler(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(60 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.RunReconcileOnce(ctx)
			}
		}
	}()
}

func shortID(id string) string {
	clean := strings.ReplaceAll(strings.TrimSpace(id), "-", "")
	if len(clean) > 12 {
		return clean[:12]
	}
	return clean
}

func (s *vpsService) classifyBrokerSlot(ctx context.Context, accountIsProp bool, brokerServer string) (slotClass string, brokerBrand string) {
	isProp := accountIsProp
	if srv, err := s.repo.FindBrokerServerByName(ctx, brokerServer); err == nil && srv != nil {
		brokerBrand = strings.TrimSpace(srv.BrokerBrand)
		if srv.IsPropFirm {
			isProp = true
		}
	}
	if brokerBrand == "" {
		brokerBrand = inferBrandFromServerName(brokerServer)
	}
	if isProp {
		return model.VPSSlotClassPropFirm, brokerBrand
	}
	return model.VPSSlotClassRetail, brokerBrand
}

func inferBrandFromServerName(serverName string) string {
	trimmed := strings.TrimSpace(serverName)
	if trimmed == "" {
		return ""
	}
	for i, r := range trimmed {
		if r == '-' || r == '_' || r == ' ' || r == '.' {
			if i > 0 {
				return trimmed[:i]
			}
			break
		}
	}
	return trimmed
}

func normalizeNodeSlotSplit(poolType string, maxSlots int, reqRetail, reqProp *int) (string, int, int, error) {
	pool := strings.TrimSpace(poolType)
	if pool == "" {
		pool = model.VPSPoolMixed
	}
	if pool == model.VPSPoolRetailOnly {
		return pool, maxSlots, 0, nil
	}
	if reqRetail == nil && reqProp == nil {
		if maxSlots <= 1 {
			return pool, maxSlots, maxSlots, nil
		}
		prop := maxSlots / 3
		if prop < 1 {
			prop = 1
		}
		return pool, maxSlots - prop, prop, nil
	}
	r := 0
	p := 0
	if reqRetail != nil {
		r = *reqRetail
	}
	if reqProp != nil {
		p = *reqProp
	}
	if reqRetail != nil && reqProp == nil {
		p = maxSlots - r
	} else if reqProp != nil && reqRetail == nil {
		r = maxSlots - p
	}
	if r < 0 || p < 0 || r+p != maxSlots {
		return "", 0, 0, errors.Join(apperror.ErrBadRequest, fmt.Errorf("jumlah slot retail (%d) + prop firm (%d) harus sama dengan maks slot (%d)", r, p, maxSlots))
	}
	return pool, r, p, nil
}

func mapNodeDTO(n model.VPSNode, bd repository.NodeSlotBreakdown) dto.VPSNodeDTO {
	pool := n.PoolType
	if pool == "" {
		pool = model.VPSPoolMixed
	}
	retailMax, propMax := n.EffectiveSlotLimits()
	return dto.VPSNodeDTO{
		ID:               n.ID,
		Name:             n.Name,
		Region:           n.Region,
		AllowedIP:        n.AllowedIP,
		PoolType:         pool,
		MaxSlots:         n.MaxSlots,
		UsedSlots:        bd.Total,
		MaxRetailSlots:   retailMax,
		UsedRetailSlots:  bd.Retail,
		MaxPropSlots:     propMax,
		UsedPropSlots:    bd.Prop,
		ActivePropBrands: bd.PropBrands,
		Status:           n.Status,
		RAMUsedMB:        n.RAMUsedMB,
		RAMTotalMB:       n.RAMTotalMB,
		CPUPct:           n.CPUPct,
		AgentVersion:     n.AgentVersion,
		LastHeartbeatAt:  n.LastHeartbeatAt,
		CreatedAt:        n.CreatedAt,
	}
}

func mapSlotHealthDTO(slot *model.VPSSlot, node *model.VPSNode) *dto.VPSSlotHealthDTO {
	if slot == nil {
		return nil
	}
	res := &dto.VPSSlotHealthDTO{
		SlotID:       slot.ID,
		BrokerServer: slot.BrokerServer,
		BrokerLogin:  slot.BrokerLogin,
		Status:       slot.Status,
		LastError:    slot.LastError,
		RestartCount: slot.RestartCount,
		RAMMB:        slot.RAMMB,
		StartedAt:    slot.StartedAt,
		UpdatedAt:    slot.UpdatedAt,
	}
	if node != nil {
		res.NodeName = node.Name
		res.NodeRegion = node.Region
	}
	return res
}

func mapBrokerServerDTOs(items []model.VPSBrokerServer) []dto.VPSBrokerServerDTO {
	out := make([]dto.VPSBrokerServerDTO, 0, len(items))
	for _, s := range items {
		out = append(out, dto.VPSBrokerServerDTO{
			ID:          s.ID,
			ServerName:  s.ServerName,
			BrokerBrand: s.BrokerBrand,
			IsPropFirm:  s.IsPropFirm,
			IsActive:    s.IsActive,
		})
	}
	return out
}
