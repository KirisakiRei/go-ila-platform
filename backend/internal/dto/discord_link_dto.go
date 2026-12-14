package dto

// DiscordLinkStatus merangkum status tautan akun Discord milik pengguna.
type DiscordLinkStatus struct {
	Configured      bool      `json:"configured"`
	Linked          bool      `json:"linked"`
	DiscordUserID   string    `json:"discord_user_id,omitempty"`
	DiscordUsername string    `json:"discord_username,omitempty"`
	LinkedAt        *TimePair `json:"linked_at,omitempty"`
	AccountAgeDays  int       `json:"account_age_days"`
	IsGuildMember   bool      `json:"is_guild_member"`
	ServerInviteURL string    `json:"server_invite_url,omitempty"`
}

// DiscordCallbackRequest dikirim halaman callback frontend untuk menuntaskan
// pertukaran OAuth2 dengan tetap mempertahankan cookie sesi SameSite=Strict dan CSRF.
type DiscordCallbackRequest struct {
	Code  string `json:"code" binding:"required"`
	State string `json:"state" binding:"required"`
}

// DiscordCallbackResponse mengembalikan status tautan terbaru beserta path tujuan.
type DiscordCallbackResponse struct {
	Next   string            `json:"next"`
	Status DiscordLinkStatus `json:"status"`
}
