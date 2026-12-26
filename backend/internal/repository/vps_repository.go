package repository

import (
	"context"
	"errors"
	"math/rand/v2"
	"sort"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
)

// VPSSlotFilter menyaring daftar slot di panel admin.
type VPSSlotFilter struct {
	NodeID    string
	Status    string
	SlotClass string
	Search    string
	Page      int
	PerPage   int
}

// NodeSlotBreakdown merangkum jumlah slot aktif per kelas (retail/prop) dan brand prop aktif pada 1 node.
type NodeSlotBreakdown struct {
	Total      int64
	Retail     int64
	Prop       int64
	PropBrands []string
}

// AdminVPSSlotRow membawa hasil join ringan slot + node + email user + label akun.
type AdminVPSSlotRow struct {
	model.VPSSlot
	VPSNodeName  string
	UserEmail    string
	AccountLabel string
}

// VPSRepository menangani persistensi node VPS MT5, slot container, antrean job, dan katalog server.
type VPSRepository interface {
	// Node
	CreateNode(ctx context.Context, node *model.VPSNode) error
	FindNodeByID(ctx context.Context, id string) (*model.VPSNode, error)
	FindNodeByTokenHash(ctx context.Context, hash string) (*model.VPSNode, error)
	ListNodes(ctx context.Context) ([]model.VPSNode, error)
	UpdateNode(ctx context.Context, node *model.VPSNode) error
	UpdateNodeHeartbeat(ctx context.Context, nodeID, agentVersion string, ramUsedMB, ramTotalMB int, cpuPct float64, now time.Time) error
	MarkStaleNodesOffline(ctx context.Context, cutoff time.Time) (int64, error)
	CountActiveSlotsByNode(ctx context.Context) (map[string]int64, error)
	CountActiveSlotBreakdownByNode(ctx context.Context) (map[string]NodeSlotBreakdown, error)

	// Slot
	AllocateSlotAndJob(ctx context.Context, slot *model.VPSSlot, job *model.VPSJob) (*model.VPSNode, error)
	FindSlotByID(ctx context.Context, id string) (*model.VPSSlot, error)
	FindSlotByAccountID(ctx context.Context, accountID string) (*model.VPSSlot, error)
	CountActiveSlotsByUser(ctx context.Context, userID string) (int64, error)
	ListSlotsPaginated(ctx context.Context, filter VPSSlotFilter) ([]AdminVPSSlotRow, int64, error)
	ListRunningSlotsForReconcile(ctx context.Context) ([]model.VPSSlot, error)
	UpdateSlot(ctx context.Context, slot *model.VPSSlot) error
	UpdateSlotContainerMetrics(ctx context.Context, nodeID, slotID string, ramMB, restartCount int, running bool, now time.Time) error
	DeleteSlot(ctx context.Context, id string) error

	// Job
	CreateJob(ctx context.Context, job *model.VPSJob) error
	HasPendingOrClaimedJob(ctx context.Context, slotID, action string, now time.Time) (bool, error)
	ClaimNextPendingJob(ctx context.Context, nodeID string, now time.Time) (*model.VPSJob, error)
	FindJobByID(ctx context.Context, id string) (*model.VPSJob, error)
	CompleteJobAndWipePayload(ctx context.Context, jobID, nodeID, status, errCode, errMsg string, completedAt time.Time) (*model.VPSJob, error)
	ExpireStaleJobs(ctx context.Context, now time.Time) (int64, error)

	// Broker Server Catalog
	FindBrokerServerByName(ctx context.Context, serverName string) (*model.VPSBrokerServer, error)
	ListBrokerServers(ctx context.Context, search string, onlyActive bool) ([]model.VPSBrokerServer, error)
	UpsertBrokerServer(ctx context.Context, srv *model.VPSBrokerServer) error
	DeleteBrokerServer(ctx context.Context, id string) error

	// Beta / Per-User Whitelist Override
	GetUserVPSSlotOverride(ctx context.Context, userID string) (int, error)
	SetUserVPSSlotOverrideByEmail(ctx context.Context, email string, slots int) (*model.User, error)
	ListUsersWithVPSOverride(ctx context.Context) ([]model.User, error)
}

type vpsRepository struct {
	db *gorm.DB
}

func NewVPSRepository(db *gorm.DB) VPSRepository {
	return &vpsRepository{db: db}
}

func (r *vpsRepository) CreateNode(ctx context.Context, node *model.VPSNode) error {
	if err := r.db.WithContext(ctx).Create(node).Error; err != nil {
		if isUniqueViolation(err) {
			return apperror.ErrAlreadyExists
		}
		return err
	}
	return nil
}

func (r *vpsRepository) FindNodeByID(ctx context.Context, id string) (*model.VPSNode, error) {
	var node model.VPSNode
	err := r.db.WithContext(ctx).Where("id = ?", id).First(&node).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, err
	}
	return &node, nil
}

func (r *vpsRepository) FindNodeByTokenHash(ctx context.Context, hash string) (*model.VPSNode, error) {
	var node model.VPSNode
	err := r.db.WithContext(ctx).Where("token_hash = ?", hash).First(&node).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, err
	}
	return &node, nil
}

func (r *vpsRepository) ListNodes(ctx context.Context) ([]model.VPSNode, error) {
	var nodes []model.VPSNode
	err := r.db.WithContext(ctx).Order("created_at ASC").Find(&nodes).Error
	return nodes, err
}

func (r *vpsRepository) UpdateNode(ctx context.Context, node *model.VPSNode) error {
	return r.db.WithContext(ctx).Save(node).Error
}

func (r *vpsRepository) UpdateNodeHeartbeat(ctx context.Context, nodeID, agentVersion string, ramUsedMB, ramTotalMB int, cpuPct float64, now time.Time) error {
	updates := map[string]any{
		"agent_version":     agentVersion,
		"ram_used_mb":       ramUsedMB,
		"ram_total_mb":      ramTotalMB,
		"cpu_pct":           cpuPct,
		"last_heartbeat_at": now,
		"updated_at":        now,
	}
	// Node yang tadinya OFFLINE otomatis kembali ONLINE saat heartbeat masuk;
	// node DRAINING tetap dipertahankan DRAINING agar tidak menerima slot baru.
	if err := r.db.WithContext(ctx).Model(&model.VPSNode{}).
		Where("id = ? AND status = ?", nodeID, model.VPSNodeStatusOffline).
		Update("status", model.VPSNodeStatusOnline).Error; err != nil {
		return err
	}
	return r.db.WithContext(ctx).Model(&model.VPSNode{}).Where("id = ?", nodeID).Updates(updates).Error
}

func (r *vpsRepository) MarkStaleNodesOffline(ctx context.Context, cutoff time.Time) (int64, error) {
	res := r.db.WithContext(ctx).Model(&model.VPSNode{}).
		Where("status = ? AND (last_heartbeat_at IS NULL OR last_heartbeat_at < ?)", model.VPSNodeStatusOnline, cutoff).
		Update("status", model.VPSNodeStatusOffline)
	return res.RowsAffected, res.Error
}

func (r *vpsRepository) CountActiveSlotsByNode(ctx context.Context) (map[string]int64, error) {
	type row struct {
		VPSNodeID string
		Cnt       int64
	}
	var rows []row
	err := r.db.WithContext(ctx).Model(&model.VPSSlot{}).
		Select("vps_node_id, COUNT(*) AS cnt").
		Where("status NOT IN ?", []string{model.VPSSlotStatusStopped, model.VPSSlotStatusDestroying}).
		Group("vps_node_id").
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	out := make(map[string]int64, len(rows))
	for _, item := range rows {
		out[item.VPSNodeID] = item.Cnt
	}
	return out, nil
}

func (r *vpsRepository) CountActiveSlotBreakdownByNode(ctx context.Context) (map[string]NodeSlotBreakdown, error) {
	type row struct {
		VPSNodeID   string
		SlotClass   string
		BrokerBrand string
	}
	var rows []row
	err := r.db.WithContext(ctx).Model(&model.VPSSlot{}).
		Select("vps_node_id, slot_class, broker_brand").
		Where("status NOT IN ?", []string{model.VPSSlotStatusStopped, model.VPSSlotStatusDestroying}).
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	out := make(map[string]NodeSlotBreakdown)
	brandSets := make(map[string]map[string]struct{})
	for _, item := range rows {
		b := out[item.VPSNodeID]
		b.Total++
		if item.SlotClass == model.VPSSlotClassPropFirm {
			b.Prop++
			brand := strings.TrimSpace(item.BrokerBrand)
			if brand != "" {
				if brandSets[item.VPSNodeID] == nil {
					brandSets[item.VPSNodeID] = make(map[string]struct{})
				}
				brandSets[item.VPSNodeID][brand] = struct{}{}
			}
		} else {
			b.Retail++
		}
		out[item.VPSNodeID] = b
	}
	for nodeID, set := range brandSets {
		brands := make([]string, 0, len(set))
		for br := range set {
			brands = append(brands, br)
		}
		sort.Strings(brands)
		b := out[nodeID]
		b.PropBrands = brands
		out[nodeID] = b
	}
	return out, nil
}

// AllocateSlotAndJob memilih node ONLINE dengan kapasitas kosong secara atomik
// (SELECT ... FOR UPDATE) memakai pemisahan pool retail/prop dan anti-affinity prop firm,
// lalu menulis vps_slot + vps_job dalam satu transaksi.
func (r *vpsRepository) AllocateSlotAndJob(ctx context.Context, slot *model.VPSSlot, job *model.VPSJob) (*model.VPSNode, error) {
	var chosen *model.VPSNode
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Cek apakah akun sudah punya slot aktif.
		var existing model.VPSSlot
		err := tx.Where("broker_account_id = ?", slot.BrokerAccountID).First(&existing).Error
		if err == nil {
			return apperror.ErrAlreadyExists
		}
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}

		// Kunci seluruh kandidat node ONLINE agar dua permintaan paralel tidak melampaui batas kapasitas.
		var nodes []model.VPSNode
		q := tx.Where("status = ?", model.VPSNodeStatusOnline).Order("created_at ASC")
		if tx.Dialector.Name() == "postgres" {
			q = q.Clauses(clause.Locking{Strength: "UPDATE"})
		}
		if err := q.Find(&nodes).Error; err != nil {
			return err
		}
		if len(nodes) == 0 {
			return apperror.ErrServiceUnavailable
		}

		// Ambil seluruh slot aktif pada node-node ONLINE dalam 1 query batch (hindari N+1).
		nodeIDs := make([]string, 0, len(nodes))
		for i := range nodes {
			nodeIDs = append(nodeIDs, nodes[i].ID)
		}
		type slotSummary struct {
			VPSNodeID   string
			SlotClass   string
			BrokerBrand string
		}
		var activeSlots []slotSummary
		if err := tx.Model(&model.VPSSlot{}).
			Select("vps_node_id, slot_class, broker_brand").
			Where("vps_node_id IN ? AND status NOT IN ?", nodeIDs, []string{model.VPSSlotStatusStopped, model.VPSSlotStatusDestroying}).
			Scan(&activeSlots).Error; err != nil {
			return err
		}

		type usage struct {
			total      int
			retail     int
			prop       int
			propBrands map[string]struct{}
		}
		byNode := make(map[string]*usage, len(nodes))
		for _, s := range activeSlots {
			u := byNode[s.VPSNodeID]
			if u == nil {
				u = &usage{propBrands: make(map[string]struct{})}
				byNode[s.VPSNodeID] = u
			}
			u.total++
			if s.SlotClass == model.VPSSlotClassPropFirm {
				u.prop++
				if br := strings.ToLower(strings.TrimSpace(s.BrokerBrand)); br != "" {
					u.propBrands[br] = struct{}{}
				}
			} else {
				u.retail++
			}
		}

		type candidate struct {
			node *model.VPSNode
			free int
		}
		isProp := slot.SlotClass == model.VPSSlotClassPropFirm
		wantBrand := strings.ToLower(strings.TrimSpace(slot.BrokerBrand))

		var retailOnlyCands []candidate
		var mixedCands []candidate

		for i := range nodes {
			n := &nodes[i]
			u := byNode[n.ID]
			totalUsed, retailUsed, propUsed := 0, 0, 0
			if u != nil {
				totalUsed, retailUsed, propUsed = u.total, u.retail, u.prop
			}
			totalFree := n.MaxSlots - totalUsed
			if totalFree <= 0 {
				continue
			}

			retailMax, propMax := n.EffectiveSlotLimits()
			if isProp {
				if n.PoolType == model.VPSPoolRetailOnly {
					continue
				}
				propFree := propMax - propUsed
				if propFree <= 0 {
					continue
				}
				// Anti-affinity keras: jangan menempatkan dua akun dari Prop Firm yang sama pada 1 IP node.
				if wantBrand != "" && u != nil {
					if _, clash := u.propBrands[wantBrand]; clash {
						continue
					}
				}
				free := propFree
				if totalFree < free {
					free = totalFree
				}
				mixedCands = append(mixedCands, candidate{node: n, free: free})
				continue
			}

			retailFree := retailMax - retailUsed
			if retailFree <= 0 {
				continue
			}
			free := retailFree
			if totalFree < free {
				free = totalFree
			}
			if n.PoolType == model.VPSPoolRetailOnly {
				retailOnlyCands = append(retailOnlyCands, candidate{node: n, free: free})
			} else {
				mixedCands = append(mixedCands, candidate{node: n, free: free})
			}
		}

		// Untuk retail, prioritaskan node retail_only agar slot mixed tetap lapang bagi Prop Firm.
		pool := mixedCands
		if !isProp && len(retailOnlyCands) > 0 {
			pool = retailOnlyCands
		}
		if len(pool) == 0 {
			return apperror.ErrServiceUnavailable
		}

		// Pilih acak secara sistematis di antara kandidat dengan ruang kosong terbanyak.
		maxFree := 0
		for _, c := range pool {
			if c.free > maxFree {
				maxFree = c.free
			}
		}
		top := make([]*model.VPSNode, 0, len(pool))
		for _, c := range pool {
			if c.free == maxFree {
				top = append(top, c.node)
			}
		}
		best := top[rand.IntN(len(top))]

		slot.VPSNodeID = best.ID
		if err := tx.Create(slot).Error; err != nil {
			if isUniqueViolation(err) {
				return apperror.ErrAlreadyExists
			}
			return err
		}

		job.VPSNodeID = best.ID
		job.VPSSlotID = slot.ID
		if err := tx.Create(job).Error; err != nil {
			return err
		}

		chosen = best
		return nil
	})
	return chosen, err
}

func (r *vpsRepository) FindSlotByID(ctx context.Context, id string) (*model.VPSSlot, error) {
	var slot model.VPSSlot
	err := r.db.WithContext(ctx).Where("id = ?", id).First(&slot).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, err
	}
	return &slot, nil
}

func (r *vpsRepository) FindSlotByAccountID(ctx context.Context, accountID string) (*model.VPSSlot, error) {
	var slot model.VPSSlot
	err := r.db.WithContext(ctx).Where("broker_account_id = ?", accountID).First(&slot).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, err
	}
	return &slot, nil
}

func (r *vpsRepository) CountActiveSlotsByUser(ctx context.Context, userID string) (int64, error) {
	var count int64
	err := r.db.WithContext(ctx).Model(&model.VPSSlot{}).
		Where("user_id = ? AND status NOT IN ?", userID, []string{model.VPSSlotStatusStopped, model.VPSSlotStatusDestroying}).
		Count(&count).Error
	return count, err
}

func (r *vpsRepository) ListSlotsPaginated(ctx context.Context, filter VPSSlotFilter) ([]AdminVPSSlotRow, int64, error) {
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

	base := r.db.WithContext(ctx).Table("vps_slot AS s").
		Joins("LEFT JOIN vps_node AS n ON n.id = s.vps_node_id").
		Joins(`LEFT JOIN "user" AS u ON u.id = s.user_id`).
		Joins("LEFT JOIN broker_account AS a ON a.id = s.broker_account_id").
		Where("s.deleted_at IS NULL")

	if filter.NodeID != "" {
		base = base.Where("s.vps_node_id = ?", filter.NodeID)
	}
	if filter.Status != "" {
		base = base.Where("s.status = ?", strings.ToUpper(filter.Status))
	}
	if filter.SlotClass != "" {
		base = base.Where("s.slot_class = ?", strings.ToLower(strings.TrimSpace(filter.SlotClass)))
	}
	if q := strings.TrimSpace(filter.Search); q != "" {
		like := "%" + strings.ToLower(q) + "%"
		base = base.Where(
			"LOWER(s.broker_login) LIKE ? OR LOWER(s.broker_server) LIKE ? OR LOWER(COALESCE(u.email, '')) LIKE ? OR LOWER(COALESCE(a.label, '')) LIKE ?",
			like, like, like, like,
		)
	}

	var total int64
	if err := base.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	var rows []AdminVPSSlotRow
	err := base.Select("s.*, COALESCE(n.name, '') AS vps_node_name, COALESCE(u.email, '') AS user_email, COALESCE(a.label, '') AS account_label").
		Order("s.updated_at DESC").
		Offset((page - 1) * perPage).
		Limit(perPage).
		Scan(&rows).Error
	return rows, total, err
}

func (r *vpsRepository) ListRunningSlotsForReconcile(ctx context.Context) ([]model.VPSSlot, error) {
	var slots []model.VPSSlot
	err := r.db.WithContext(ctx).Where("status = ?", model.VPSSlotStatusRunning).Find(&slots).Error
	return slots, err
}

func (r *vpsRepository) UpdateSlot(ctx context.Context, slot *model.VPSSlot) error {
	return r.db.WithContext(ctx).Save(slot).Error
}

func (r *vpsRepository) UpdateSlotContainerMetrics(ctx context.Context, nodeID, slotID string, ramMB, restartCount int, running bool, now time.Time) error {
	updates := map[string]any{
		"ram_mb":        ramMB,
		"restart_count": restartCount,
		"updated_at":    now,
	}
	if !running {
		// Hanya ubah ke ERROR jika slot sebelumnya dianggap RUNNING dan container ternyata mati.
		return r.db.WithContext(ctx).Model(&model.VPSSlot{}).
			Where("id = ? AND vps_node_id = ?", slotID, nodeID).
			Updates(updates).Error
	}
	return r.db.WithContext(ctx).Model(&model.VPSSlot{}).
		Where("id = ? AND vps_node_id = ?", slotID, nodeID).
		Updates(updates).Error
}

func (r *vpsRepository) DeleteSlot(ctx context.Context, id string) error {
	return r.db.WithContext(ctx).Unscoped().Where("id = ?", id).Delete(&model.VPSSlot{}).Error
}

func (r *vpsRepository) CreateJob(ctx context.Context, job *model.VPSJob) error {
	return r.db.WithContext(ctx).Create(job).Error
}

func (r *vpsRepository) HasPendingOrClaimedJob(ctx context.Context, slotID, action string, now time.Time) (bool, error) {
	var count int64
	err := r.db.WithContext(ctx).Model(&model.VPSJob{}).
		Where("vps_slot_id = ? AND action = ? AND status IN ? AND expires_at > ?",
			slotID, action, []string{model.VPSJobStatusPending, model.VPSJobStatusClaimed}, now).
		Count(&count).Error
	return count > 0, err
}

func (r *vpsRepository) ClaimNextPendingJob(ctx context.Context, nodeID string, now time.Time) (*model.VPSJob, error) {
	var claimed *model.VPSJob
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var job model.VPSJob
		q := tx.Where("vps_node_id = ? AND status = ? AND expires_at > ?", nodeID, model.VPSJobStatusPending, now).
			Order("created_at ASC")
		if tx.Dialector.Name() == "postgres" {
			q = q.Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"})
		}
		if err := q.First(&job).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil
			}
			return err
		}
		job.Status = model.VPSJobStatusClaimed
		job.ClaimedAt = &now
		if err := tx.Save(&job).Error; err != nil {
			return err
		}
		claimed = &job
		return nil
	})
	return claimed, err
}

func (r *vpsRepository) FindJobByID(ctx context.Context, id string) (*model.VPSJob, error) {
	var job model.VPSJob
	err := r.db.WithContext(ctx).Where("id = ?", id).First(&job).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, err
	}
	return &job, nil
}

func (r *vpsRepository) CompleteJobAndWipePayload(ctx context.Context, jobID, nodeID, status, errCode, errMsg string, completedAt time.Time) (*model.VPSJob, error) {
	var job model.VPSJob
	err := r.db.WithContext(ctx).Where("id = ? AND vps_node_id = ?", jobID, nodeID).First(&job).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, err
	}
	job.Status = status
	job.ErrorCode = errCode
	job.ErrorMessage = errMsg
	job.PayloadEncrypted = ""
	job.CompletedAt = &completedAt
	if err := r.db.WithContext(ctx).Save(&job).Error; err != nil {
		return nil, err
	}
	return &job, nil
}

func (r *vpsRepository) ExpireStaleJobs(ctx context.Context, now time.Time) (int64, error) {
	res := r.db.WithContext(ctx).Model(&model.VPSJob{}).
		Where("status IN ? AND expires_at <= ?", []string{model.VPSJobStatusPending, model.VPSJobStatusClaimed}, now).
		Updates(map[string]any{
			"status":            model.VPSJobStatusFailed,
			"error_code":        "TIMEOUT",
			"error_message":     "Job kedaluwarsa sebelum selesai dijalankan agen VPS",
			"payload_encrypted": "",
			"completed_at":      now,
		})
	return res.RowsAffected, res.Error
}

func (r *vpsRepository) FindBrokerServerByName(ctx context.Context, serverName string) (*model.VPSBrokerServer, error) {
	var srv model.VPSBrokerServer
	err := r.db.WithContext(ctx).
		Where("LOWER(server_name) = ?", strings.ToLower(strings.TrimSpace(serverName))).
		First(&srv).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, err
	}
	return &srv, nil
}

func (r *vpsRepository) ListBrokerServers(ctx context.Context, search string, onlyActive bool) ([]model.VPSBrokerServer, error) {
	q := r.db.WithContext(ctx).Model(&model.VPSBrokerServer{})
	if onlyActive {
		q = q.Where("is_active = ?", true)
	}
	if s := strings.TrimSpace(search); s != "" {
		like := "%" + strings.ToLower(s) + "%"
		q = q.Where("LOWER(server_name) LIKE ? OR LOWER(broker_brand) LIKE ?", like, like)
	}
	var out []model.VPSBrokerServer
	err := q.Order("broker_brand ASC, server_name ASC").Limit(200).Find(&out).Error
	return out, err
}

func (r *vpsRepository) UpsertBrokerServer(ctx context.Context, srv *model.VPSBrokerServer) error {
	var existing model.VPSBrokerServer
	err := r.db.WithContext(ctx).Where("server_name = ?", srv.ServerName).First(&existing).Error
	if err == nil {
		existing.BrokerBrand = srv.BrokerBrand
		existing.IsPropFirm = srv.IsPropFirm
		existing.IsActive = srv.IsActive
		*srv = existing
		return r.db.WithContext(ctx).Save(&existing).Error
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return err
	}
	return r.db.WithContext(ctx).Create(srv).Error
}

func (r *vpsRepository) DeleteBrokerServer(ctx context.Context, id string) error {
	res := r.db.WithContext(ctx).Unscoped().Where("id = ?", id).Delete(&model.VPSBrokerServer{})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return apperror.ErrNotFound
	}
	return nil
}

func (r *vpsRepository) GetUserVPSSlotOverride(ctx context.Context, userID string) (int, error) {
	var u model.User
	err := r.db.WithContext(ctx).Select("id", "managed_vps_slot_override").Where("id = ?", userID).First(&u).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return 0, nil
		}
		return 0, err
	}
	return u.ManagedVPSSlotOverride, nil
}

func (r *vpsRepository) SetUserVPSSlotOverrideByEmail(ctx context.Context, email string, slots int) (*model.User, error) {
	var u model.User
	err := r.db.WithContext(ctx).Where("LOWER(email) = ?", strings.ToLower(strings.TrimSpace(email))).First(&u).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, err
	}
	if err := r.db.WithContext(ctx).Model(&model.User{}).
		Where("id = ?", u.ID).
		Updates(map[string]any{
			"managed_vps_slot_override": slots,
			"updated_at":                time.Now().UTC(),
		}).Error; err != nil {
		return nil, err
	}
	u.ManagedVPSSlotOverride = slots
	return &u, nil
}

func (r *vpsRepository) ListUsersWithVPSOverride(ctx context.Context) ([]model.User, error) {
	var users []model.User
	err := r.db.WithContext(ctx).
		Where("managed_vps_slot_override > 0").
		Order("updated_at DESC").
		Limit(200).
		Find(&users).Error
	return users, err
}

func isUniqueViolation(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "unique") || strings.Contains(msg, "duplicate key")
}
