package model

import "time"

// Status node VPS MT5.
const (
	VPSNodeStatusOnline   = "ONLINE"
	VPSNodeStatusDraining = "DRAINING"
	VPSNodeStatusOffline  = "OFFLINE"
)

// Tipe pool penjadwalan untuk node VPS MT5.
const (
	VPSPoolMixed      = "mixed"
	VPSPoolRetailOnly = "retail_only"
)

// Klasifikasi akun pada slot VPS (untuk pemisahan kuota & anti-affinity prop firm).
const (
	VPSSlotClassRetail   = "retail"
	VPSSlotClassPropFirm = "prop_firm"
)

// Status slot container MT5 per akun broker.
const (
	VPSSlotStatusQueued        = "QUEUED"
	VPSSlotStatusProvisioning  = "PROVISIONING"
	VPSSlotStatusRunning       = "RUNNING"
	VPSSlotStatusAuthFailed    = "AUTH_FAILED"
	VPSSlotStatusInvalidServer = "INVALID_SERVER"
	VPSSlotStatusStopped       = "STOPPED"
	VPSSlotStatusError         = "ERROR"
	VPSSlotStatusDestroying    = "DESTROYING"
)

// Aksi job yang diambil oleh ila-vps-agent.
const (
	VPSJobActionSpawn       = "SPAWN"
	VPSJobActionRestart     = "RESTART"
	VPSJobActionStop        = "STOP"
	VPSJobActionDestroy     = "DESTROY"
	VPSJobActionSyncServers = "SYNC_SERVERS"
)

// Status siklus hidup job agen VPS.
const (
	VPSJobStatusPending = "PENDING"
	VPSJobStatusClaimed = "CLAIMED"
	VPSJobStatusDone    = "DONE"
	VPSJobStatusFailed  = "FAILED"
)

// VPSNode merepresentasikan satu server VPS MT5 (mis. Tencent 2GB/8GB)
// yang menjalankan daemon ila-vps-agent secara outbound-only.
type VPSNode struct {
	Base
	Name            string     `gorm:"type:varchar(80);uniqueIndex;not null" json:"name"`
	Region          string     `gorm:"type:varchar(64);not null;default:''" json:"region"`
	AllowedIP       string     `gorm:"type:varchar(64);not null" json:"allowed_ip"`
	TokenHash       string     `gorm:"type:varchar(64);uniqueIndex;not null" json:"-"`
	MaxSlots        int        `gorm:"not null;default:3" json:"max_slots"`
	PoolType        string     `gorm:"type:varchar(24);not null;default:mixed" json:"pool_type"`
	MaxRetailSlots  int        `gorm:"not null;default:0" json:"max_retail_slots"`
	MaxPropSlots    int        `gorm:"not null;default:0" json:"max_prop_slots"`
	Status          string     `gorm:"type:varchar(20);index;not null;default:OFFLINE" json:"status"`
	RAMUsedMB       int        `gorm:"not null;default:0" json:"ram_used_mb"`
	RAMTotalMB      int        `gorm:"not null;default:0" json:"ram_total_mb"`
	CPUPct          float64    `gorm:"not null;default:0" json:"cpu_pct"`
	AgentVersion    string     `gorm:"type:varchar(32);not null;default:''" json:"agent_version"`
	LastHeartbeatAt *time.Time `gorm:"index" json:"last_heartbeat_at,omitempty"`
}

func (VPSNode) TableName() string {
	return "vps_node"
}

// EffectiveSlotLimits mengembalikan batas slot retail dan prop firm efektif
// untuk node ini (mundur-kompatibel bila pecahan belum diisi eksplisit).
func (n VPSNode) EffectiveSlotLimits() (retailMax int, propMax int) {
	if n.PoolType == VPSPoolRetailOnly {
		return n.MaxSlots, 0
	}
	if n.MaxRetailSlots > 0 || n.MaxPropSlots > 0 {
		return n.MaxRetailSlots, n.MaxPropSlots
	}
	if n.MaxSlots <= 1 {
		return n.MaxSlots, n.MaxSlots
	}
	prop := n.MaxSlots / 3
	if prop < 1 {
		prop = 1
	}
	return n.MaxSlots - prop, prop
}

// VPSSlot merepresentasikan satu container MT5 terisolasi yang terikat 1-ke-1
// ke satu akun broker pengguna.
type VPSSlot struct {
	Base
	VPSNodeID       string `gorm:"type:varchar(36);index;not null" json:"vps_node_id"`
	BrokerAccountID string `gorm:"type:varchar(36);uniqueIndex;not null" json:"broker_account_id"`
	UserID          string `gorm:"type:varchar(36);index;not null" json:"user_id"`
	BrokerServer    string `gorm:"type:varchar(120);not null" json:"broker_server"`
	BrokerLogin     string `gorm:"type:varchar(64);not null" json:"broker_login"`
	// PasswordEncrypted menyimpan password MT5 terenkripsi AES-256-GCM (terikat AAD slot.ID)
	// agar RESTART / auto-heal / reboot VPS bisa login ulang lewat startup.ini RAM-only
	// tanpa pernah menyimpan password plaintext di disk VPS MT5.
	PasswordEncrypted string     `gorm:"type:text;not null;default:''" json:"-"`
	SlotClass         string     `gorm:"type:varchar(20);index;not null;default:retail" json:"slot_class"`
	BrokerBrand       string     `gorm:"type:varchar(80);index;not null;default:''" json:"broker_brand"`
	ContainerName     string     `gorm:"type:varchar(96);uniqueIndex;not null" json:"container_name"`
	Status            string     `gorm:"type:varchar(24);index;not null;default:PROVISIONING" json:"status"`
	LastError         string     `gorm:"type:varchar(255);not null;default:''" json:"last_error"`
	RestartCount      int        `gorm:"not null;default:0" json:"restart_count"`
	AutoHealCount     int        `gorm:"not null;default:0" json:"auto_heal_count"`
	AutoHealWindow    *time.Time `json:"auto_heal_window,omitempty"`
	RAMMB             int        `gorm:"not null;default:0" json:"ram_mb"`
	StartedAt         *time.Time `json:"started_at,omitempty"`
	StoppedAt         *time.Time `json:"stopped_at,omitempty"`
}

func (VPSSlot) TableName() string {
	return "vps_slot"
}

// VPSJob adalah antrean perintah aman untuk ila-vps-agent.
// PayloadEncrypted menyimpan muatan sensitif (termasuk password MT5 saat SPAWN)
// terenkripsi AES-GCM lewat MASTER_KEY dan langsung dikosongkan begitu job selesai.
type VPSJob struct {
	Base
	VPSNodeID        string     `gorm:"type:varchar(36);index;not null" json:"vps_node_id"`
	VPSSlotID        string     `gorm:"type:varchar(36);index;not null;default:''" json:"vps_slot_id"`
	Action           string     `gorm:"type:varchar(24);not null" json:"action"`
	PayloadEncrypted string     `gorm:"type:text;not null;default:''" json:"-"`
	Status           string     `gorm:"type:varchar(20);index;not null;default:PENDING" json:"status"`
	ErrorCode        string     `gorm:"type:varchar(40);not null;default:''" json:"error_code"`
	ErrorMessage     string     `gorm:"type:varchar(255);not null;default:''" json:"error_message"`
	ExpiresAt        time.Time  `gorm:"index;not null" json:"expires_at"`
	ClaimedAt        *time.Time `json:"claimed_at,omitempty"`
	CompletedAt      *time.Time `json:"completed_at,omitempty"`
}

func (VPSJob) TableName() string {
	return "vps_job"
}

// VPSBrokerServer adalah katalog nama server MT5 yang sudah tersedia di master
// servers.dat agar dropdown UI bebas salah ketik.
type VPSBrokerServer struct {
	Base
	ServerName  string `gorm:"type:varchar(120);uniqueIndex;not null" json:"server_name"`
	BrokerBrand string `gorm:"type:varchar(80);index;not null" json:"broker_brand"`
	IsPropFirm  bool   `gorm:"not null;default:false" json:"is_prop_firm"`
	IsActive    bool   `gorm:"not null;default:true;index" json:"is_active"`
}

func (VPSBrokerServer) TableName() string {
	return "vps_broker_server"
}
