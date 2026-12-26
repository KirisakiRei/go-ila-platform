package dto

import "time"

// VPSSlotHealthDTO meringkas status Managed VPS MT5 milik satu akun broker.
// Disertakan opsional di ConnectorHealthResponse agar klien lama tetap kompatibel.
type VPSSlotHealthDTO struct {
	SlotID       string     `json:"slot_id"`
	NodeName     string     `json:"node_name,omitempty"`
	NodeRegion   string     `json:"node_region,omitempty"`
	BrokerServer string     `json:"broker_server"`
	BrokerLogin  string     `json:"broker_login"`
	Status       string     `json:"status"`
	LastError    string     `json:"last_error,omitempty"`
	RestartCount int        `json:"restart_count"`
	RAMMB        int        `json:"ram_mb"`
	StartedAt    *time.Time `json:"started_at,omitempty"`
	UpdatedAt    time.Time  `json:"updated_at"`
}

// --- User Endpoints --------------------------------------------------------

type ProvisionVPSSlotRequest struct {
	BrokerServer    string `json:"broker_server" binding:"required,min=2,max=120"`
	BrokerLogin     string `json:"broker_login" binding:"required,min=2,max=64"`
	BrokerPassword  string `json:"broker_password" binding:"required,min=1,max=128"`
	ConsentCustody  bool   `json:"consent_custody" binding:"required"`
	ConfirmPropRisk bool   `json:"confirm_prop_risk"`
}

type UpdateVPSCredentialsRequest struct {
	BrokerServer   string `json:"broker_server" binding:"required,min=2,max=120"`
	BrokerLogin    string `json:"broker_login" binding:"required,min=2,max=64"`
	BrokerPassword string `json:"broker_password" binding:"required,min=1,max=128"`
}

type VPSBrokerServerDTO struct {
	ID          string `json:"id"`
	ServerName  string `json:"server_name"`
	BrokerBrand string `json:"broker_brand"`
	IsPropFirm  bool   `json:"is_prop_firm"`
	IsActive    bool   `json:"is_active"`
}

type VPSUserQuotaResponse struct {
	AllowedSlots int `json:"allowed_slots"`
	UsedSlots    int `json:"used_slots"`
}

// --- Agent Endpoints (api.ilatrading.com) ----------------------------------

type VPSAgentContainerReport struct {
	SlotID        string `json:"slot_id" binding:"required,max=36"`
	ContainerName string `json:"container_name" binding:"required,max=96"`
	Running       bool   `json:"running"`
	RAMMB         int    `json:"ram_mb"`
	RestartCount  int    `json:"restart_count"`
	State         string `json:"state" binding:"omitempty,max=32"`
}

type VPSAgentHeartbeatRequest struct {
	AgentVersion string                    `json:"agent_version" binding:"omitempty,max=32"`
	RAMUsedMB    int                       `json:"ram_used_mb" binding:"min=0"`
	RAMTotalMB   int                       `json:"ram_total_mb" binding:"min=0"`
	CPUPct       float64                   `json:"cpu_pct"`
	Containers   []VPSAgentContainerReport `json:"containers"`
}

type VPSAgentHeartbeatResponse struct {
	ServerTime time.Time `json:"server_time"`
	NodeStatus string    `json:"node_status"`
	MaxSlots   int       `json:"max_slots"`
}

// VPSAgentJobPayload adalah muatan dekripsi yang dikirim sekali lewat HTTPS
// kepada agen node target saat job diambil.
type VPSAgentJobPayload struct {
	SlotID         string `json:"slot_id"`
	ContainerName  string `json:"container_name"`
	AccountID      string `json:"account_id"`
	BrokerServer   string `json:"broker_server,omitempty"`
	BrokerLogin    string `json:"broker_login,omitempty"`
	BrokerPassword string `json:"broker_password,omitempty"`
	ConnectorToken string `json:"connector_token,omitempty"`
	ServerURL      string `json:"server_url,omitempty"`
	MagicNumber    int64  `json:"magic_number,omitempty"`
}

type VPSAgentJobResponse struct {
	JobID     string              `json:"job_id"`
	SlotID    string              `json:"slot_id"`
	Action    string              `json:"action"`
	Payload   *VPSAgentJobPayload `json:"payload,omitempty"`
	ExpiresAt time.Time           `json:"expires_at"`
}

type VPSAgentJobReportRequest struct {
	Status       string `json:"status" binding:"required,oneof=DONE FAILED"`
	SlotStatus   string `json:"slot_status" binding:"omitempty,oneof=RUNNING AUTH_FAILED INVALID_SERVER STOPPED ERROR"`
	ErrorCode    string `json:"error_code" binding:"omitempty,max=40"`
	ErrorMessage string `json:"error_message" binding:"omitempty,max=255"`
	RAMMB        int    `json:"ram_mb"`
}

// --- Admin Endpoints (admin-app.ilatrading.com) ----------------------------

type CreateVPSNodeRequest struct {
	Name           string `json:"name" binding:"required,min=2,max=80"`
	Region         string `json:"region" binding:"omitempty,max=64"`
	AllowedIP      string `json:"allowed_ip" binding:"required,ip"`
	MaxSlots       int    `json:"max_slots" binding:"required,min=1,max=200"`
	PoolType       string `json:"pool_type" binding:"omitempty,oneof=mixed retail_only"`
	MaxRetailSlots *int   `json:"max_retail_slots" binding:"omitempty,min=0,max=200"`
	MaxPropSlots   *int   `json:"max_prop_slots" binding:"omitempty,min=0,max=200"`
}

type UpdateVPSNodeRequest struct {
	Name           *string `json:"name" binding:"omitempty,min=2,max=80"`
	Region         *string `json:"region" binding:"omitempty,max=64"`
	AllowedIP      *string `json:"allowed_ip" binding:"omitempty,ip"`
	MaxSlots       *int    `json:"max_slots" binding:"omitempty,min=1,max=200"`
	PoolType       *string `json:"pool_type" binding:"omitempty,oneof=mixed retail_only"`
	MaxRetailSlots *int    `json:"max_retail_slots" binding:"omitempty,min=0,max=200"`
	MaxPropSlots   *int    `json:"max_prop_slots" binding:"omitempty,min=0,max=200"`
	Status         *string `json:"status" binding:"omitempty,oneof=ONLINE DRAINING OFFLINE"`
}

type VPSNodeDTO struct {
	ID               string     `json:"id"`
	Name             string     `json:"name"`
	Region           string     `json:"region"`
	AllowedIP        string     `json:"allowed_ip"`
	PoolType         string     `json:"pool_type"`
	MaxSlots         int        `json:"max_slots"`
	UsedSlots        int64      `json:"used_slots"`
	MaxRetailSlots   int        `json:"max_retail_slots"`
	UsedRetailSlots  int64      `json:"used_retail_slots"`
	MaxPropSlots     int        `json:"max_prop_slots"`
	UsedPropSlots    int64      `json:"used_prop_slots"`
	ActivePropBrands []string   `json:"active_prop_brands,omitempty"`
	Status           string     `json:"status"`
	RAMUsedMB        int        `json:"ram_used_mb"`
	RAMTotalMB       int        `json:"ram_total_mb"`
	CPUPct           float64    `json:"cpu_pct"`
	AgentVersion     string     `json:"agent_version"`
	LastHeartbeatAt  *time.Time `json:"last_heartbeat_at,omitempty"`
	CreatedAt        time.Time  `json:"created_at"`
}

type CreateVPSNodeResponse struct {
	Node      VPSNodeDTO `json:"node"`
	NodeToken string     `json:"node_token"`
}

type AdminVPSSlotDTO struct {
	ID              string     `json:"id"`
	VPSNodeID       string     `json:"vps_node_id"`
	VPSNodeName     string     `json:"vps_node_name"`
	BrokerAccountID string     `json:"broker_account_id"`
	UserID          string     `json:"user_id"`
	UserEmail       string     `json:"user_email,omitempty"`
	AccountLabel    string     `json:"account_label,omitempty"`
	BrokerServer    string     `json:"broker_server"`
	BrokerLogin     string     `json:"broker_login"`
	SlotClass       string     `json:"slot_class"`
	BrokerBrand     string     `json:"broker_brand,omitempty"`
	ContainerName   string     `json:"container_name"`
	Status          string     `json:"status"`
	LastError       string     `json:"last_error,omitempty"`
	RestartCount    int        `json:"restart_count"`
	RAMMB           int        `json:"ram_mb"`
	StartedAt       *time.Time `json:"started_at,omitempty"`
	UpdatedAt       time.Time  `json:"updated_at"`
}

type CreateVPSBrokerServerRequest struct {
	ServerName  string `json:"server_name" binding:"required,min=2,max=120"`
	BrokerBrand string `json:"broker_brand" binding:"required,min=2,max=80"`
	IsPropFirm  bool   `json:"is_prop_firm"`
}

type SetVPSBetaUserRequest struct {
	Email string `json:"email" binding:"required,email"`
	Slots int    `json:"slots" binding:"min=0,max=20"`
}

type VPSBetaUserDTO struct {
	UserID       string `json:"user_id"`
	Name         string `json:"name"`
	Email        string `json:"email"`
	Tier         string `json:"tier"`
	AllowedSlots int    `json:"allowed_slots"`
	UsedSlots    int64  `json:"used_slots"`
}
