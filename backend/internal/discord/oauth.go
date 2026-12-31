package discord

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	// discordEpochMs adalah titik awal timestamp Snowflake Discord (2015-01-01T00:00:00Z).
	discordEpochMs       int64 = 1420070400000
	defaultAPIBase             = "https://discord.com/api/v10"
	defaultAuthURL             = "https://discord.com/oauth2/authorize"
	memberCacheTTL             = 30 * time.Second
	maxBotRateLimitRetry       = 3
	maxBotRetryAfter           = 10 * time.Second
	botRetryBuffer             = 50 * time.Millisecond
)

// OAuthUser adalah identitas dasar yang dibaca dari /users/@me.
type OAuthUser struct {
	ID         string `json:"id"`
	Username   string `json:"username"`
	GlobalName string `json:"global_name"`
}

// DisplayName memilih nama yang paling mudah dikenali pengguna.
func (u OAuthUser) DisplayName() string {
	if s := strings.TrimSpace(u.Username); s != "" {
		return s
	}
	return strings.TrimSpace(u.GlobalName)
}

// SnowflakeCreatedAt menghitung waktu pembuatan akun Discord dari Snowflake ID.
func SnowflakeCreatedAt(snowflake string) (time.Time, error) {
	id, err := strconv.ParseInt(strings.TrimSpace(snowflake), 10, 64)
	if err != nil || id <= 0 {
		return time.Time{}, errors.New("snowflake discord tidak valid")
	}
	ms := (id >> 22) + discordEpochMs
	return time.UnixMilli(ms).UTC(), nil
}

// SnowflakeAgeDays mengembalikan umur akun Discord dalam hari penuh pada waktu now.
func SnowflakeAgeDays(snowflake string, now time.Time) (int, error) {
	createdAt, err := SnowflakeCreatedAt(snowflake)
	if err != nil {
		return 0, err
	}
	diff := now.UTC().Sub(createdAt)
	if diff < 0 {
		return 0, nil
	}
	return int(diff / (24 * time.Hour)), nil
}

// OAuthConfig menyimpan kredensial OAuth2 Discord & guild tujuan.
type OAuthConfig struct {
	ClientID        string
	ClientSecret    string
	RedirectURI     string
	GuildID         string
	BotToken        string
	ServerInviteURL string
	APIBase         string
	AuthorizeBase   string
}

type memberCacheEntry struct {
	isMember  bool
	expiresAt time.Time
}

// OAuthClient menangani pertukaran kode OAuth2 Discord dan pemeriksaan anggota server.
type OAuthClient struct {
	cfg        OAuthConfig
	httpClient *http.Client

	mu          sync.Mutex
	memberCache map[string]memberCacheEntry
}

// NewOAuthClient membuat klien OAuth2 Discord.
func NewOAuthClient(cfg OAuthConfig, httpClient *http.Client) *OAuthClient {
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 8 * time.Second}
	}
	if strings.TrimSpace(cfg.APIBase) == "" {
		cfg.APIBase = defaultAPIBase
	}
	if strings.TrimSpace(cfg.AuthorizeBase) == "" {
		cfg.AuthorizeBase = defaultAuthURL
	}
	return &OAuthClient{
		cfg:         cfg,
		httpClient:  httpClient,
		memberCache: make(map[string]memberCacheEntry),
	}
}

// Configured bernilai true bila kredensial OAuth2 Discord lengkap.
func (c *OAuthClient) Configured() bool {
	return c != nil &&
		strings.TrimSpace(c.cfg.ClientID) != "" &&
		strings.TrimSpace(c.cfg.ClientSecret) != "" &&
		strings.TrimSpace(c.cfg.RedirectURI) != ""
}

// GuildConfigured bernilai true bila guild ID dan bot token tersedia untuk cek member.
func (c *OAuthClient) GuildConfigured() bool {
	return c != nil &&
		strings.TrimSpace(c.cfg.GuildID) != "" &&
		strings.TrimSpace(c.cfg.BotToken) != ""
}

// ServerInviteURL mengembalikan tautan undangan server Discord bila dikonfigurasi.
func (c *OAuthClient) ServerInviteURL() string {
	if c == nil {
		return ""
	}
	return strings.TrimSpace(c.cfg.ServerInviteURL)
}

// AuthorizeURL membentuk URL otorisasi OAuth2 Discord dengan scope minimal "identify".
func (c *OAuthClient) AuthorizeURL(state string) string {
	q := url.Values{}
	q.Set("client_id", strings.TrimSpace(c.cfg.ClientID))
	q.Set("response_type", "code")
	q.Set("redirect_uri", strings.TrimSpace(c.cfg.RedirectURI))
	q.Set("scope", "identify")
	q.Set("state", state)
	return strings.TrimRight(c.cfg.AuthorizeBase, "?") + "?" + q.Encode()
}

// ExchangeCode menukar authorization code dari callback Discord menjadi access token.
func (c *OAuthClient) ExchangeCode(ctx context.Context, code string) (string, error) {
	if !c.Configured() {
		return "", errors.New("integrasi Discord OAuth2 belum dikonfigurasi")
	}
	form := url.Values{}
	form.Set("client_id", strings.TrimSpace(c.cfg.ClientID))
	form.Set("client_secret", strings.TrimSpace(c.cfg.ClientSecret))
	form.Set("grant_type", "authorization_code")
	form.Set("code", strings.TrimSpace(code))
	form.Set("redirect_uri", strings.TrimSpace(c.cfg.RedirectURI))

	endpoint := strings.TrimRight(c.cfg.APIBase, "/") + "/oauth2/token"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("User-Agent", "ILATradingPlatform/1.0")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("menghubungi Discord OAuth2: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("discord oauth2 menolak pertukaran kode (status %d)", resp.StatusCode)
	}
	var payload struct {
		AccessToken string `json:"access_token"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return "", fmt.Errorf("membaca respons token Discord: %w", err)
	}
	if strings.TrimSpace(payload.AccessToken) == "" {
		return "", errors.New("access token Discord kosong")
	}
	return payload.AccessToken, nil
}

// FetchUser mengambil identitas akun Discord dari access token OAuth2.
func (c *OAuthClient) FetchUser(ctx context.Context, accessToken string) (*OAuthUser, error) {
	endpoint := strings.TrimRight(c.cfg.APIBase, "/") + "/users/@me"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(accessToken))
	req.Header.Set("User-Agent", "ILATradingPlatform/1.0")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("membaca profil Discord: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("discord menolak pembacaan profil (status %d)", resp.StatusCode)
	}
	var user OAuthUser
	if err := json.NewDecoder(resp.Body).Decode(&user); err != nil {
		return nil, fmt.Errorf("mengurai profil Discord: %w", err)
	}
	if strings.TrimSpace(user.ID) == "" {
		return nil, errors.New("id akun Discord tidak tersedia")
	}
	return &user, nil
}

// InvalidateMemberCache menghapus cache status keanggotaan server untuk user tertentu.
func (c *OAuthClient) InvalidateMemberCache(discordUserID string) {
	if c == nil {
		return
	}
	c.mu.Lock()
	delete(c.memberCache, strings.TrimSpace(discordUserID))
	c.mu.Unlock()
}

// IsGuildMember memeriksa lewat Bot API apakah discordUserID adalah anggota server resmi.
func (c *OAuthClient) IsGuildMember(ctx context.Context, discordUserID string, forceRefresh bool) (bool, error) {
	uid := strings.TrimSpace(discordUserID)
	if uid == "" || !c.GuildConfigured() {
		return false, nil
	}

	now := time.Now().UTC()
	if !forceRefresh {
		c.mu.Lock()
		if entry, ok := c.memberCache[uid]; ok && now.Before(entry.expiresAt) {
			c.mu.Unlock()
			return entry.isMember, nil
		}
		c.mu.Unlock()
	}

	endpoint := fmt.Sprintf("%s/guilds/%s/members/%s",
		strings.TrimRight(c.cfg.APIBase, "/"),
		url.PathEscape(strings.TrimSpace(c.cfg.GuildID)),
		url.PathEscape(uid),
	)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return false, err
	}
	req.Header.Set("Authorization", "Bot "+strings.TrimSpace(c.cfg.BotToken))
	req.Header.Set("User-Agent", "ILATradingPlatform/1.0")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return false, fmt.Errorf("memeriksa keanggotaan server Discord: %w", err)
	}
	defer resp.Body.Close()

	var member bool
	switch resp.StatusCode {
	case http.StatusOK:
		member = true
	case http.StatusNotFound:
		member = false
	default:
		return false, fmt.Errorf("discord mengembalikan status %d saat memeriksa anggota server", resp.StatusCode)
	}

	c.mu.Lock()
	if len(c.memberCache) > 2048 {
		c.memberCache = make(map[string]memberCacheEntry)
	}
	c.memberCache[uid] = memberCacheEntry{
		isMember:  member,
		expiresAt: now.Add(memberCacheTTL),
	}
	c.mu.Unlock()
	return member, nil
}

// GetGuildMemberRoles membaca daftar role ID milik anggota server saat ini.
// Mengembalikan (nil, false, nil) bila user belum bergabung di server.
func (c *OAuthClient) GetGuildMemberRoles(ctx context.Context, discordUserID string) ([]string, bool, error) {
	uid := strings.TrimSpace(discordUserID)
	if uid == "" || !c.GuildConfigured() {
		return nil, false, nil
	}

	endpoint := fmt.Sprintf("%s/guilds/%s/members/%s",
		strings.TrimRight(c.cfg.APIBase, "/"),
		url.PathEscape(strings.TrimSpace(c.cfg.GuildID)),
		url.PathEscape(uid),
	)
	status, body, err := c.doBotRequest(ctx, http.MethodGet, endpoint, "", 64*1024)
	if err != nil {
		return nil, false, fmt.Errorf("membaca role anggota server Discord: %w", err)
	}

	if status == http.StatusNotFound {
		return nil, false, nil
	}
	if status != http.StatusOK {
		if len(body) > 512 {
			body = body[:512]
		}
		return nil, false, fmt.Errorf("discord mengembalikan status %d saat membaca role anggota: %s", status, strings.TrimSpace(string(body)))
	}

	var member struct {
		Roles []string `json:"roles"`
	}
	if err := json.Unmarshal(body, &member); err != nil {
		return nil, true, fmt.Errorf("mengurai role anggota Discord: %w", err)
	}
	return member.Roles, true, nil
}

// AddGuildMemberRole memasang satu role Discord kepada anggota server.
func (c *OAuthClient) AddGuildMemberRole(ctx context.Context, discordUserID, roleID, auditReason string) error {
	return c.mutateGuildMemberRole(ctx, http.MethodPut, discordUserID, roleID, auditReason)
}

// RemoveGuildMemberRole mencopot satu role Discord dari anggota server.
func (c *OAuthClient) RemoveGuildMemberRole(ctx context.Context, discordUserID, roleID, auditReason string) error {
	return c.mutateGuildMemberRole(ctx, http.MethodDelete, discordUserID, roleID, auditReason)
}

func (c *OAuthClient) mutateGuildMemberRole(ctx context.Context, method, discordUserID, roleID, auditReason string) error {
	uid := strings.TrimSpace(discordUserID)
	rid := strings.TrimSpace(roleID)
	if uid == "" || rid == "" || !c.GuildConfigured() {
		return nil
	}

	endpoint := fmt.Sprintf("%s/guilds/%s/members/%s/roles/%s",
		strings.TrimRight(c.cfg.APIBase, "/"),
		url.PathEscape(strings.TrimSpace(c.cfg.GuildID)),
		url.PathEscape(uid),
		url.PathEscape(rid),
	)
	status, body, err := c.doBotRequest(ctx, method, endpoint, auditReason, 512)
	if err != nil {
		return fmt.Errorf("memperbarui role anggota Discord: %w", err)
	}

	if status == http.StatusNoContent || status == http.StatusOK {
		return nil
	}
	return fmt.Errorf("discord mengembalikan status %d saat %s role %s: %s", status, method, rid, strings.TrimSpace(string(body)))
}

// doBotRequest menjalankan request Bot API dengan retry terbatas saat Discord mengembalikan 429.
func (c *OAuthClient) doBotRequest(ctx context.Context, method, endpoint, auditReason string, maxBody int64) (int, []byte, error) {
	for attempt := 0; ; attempt++ {
		req, err := http.NewRequestWithContext(ctx, method, endpoint, nil)
		if err != nil {
			return 0, nil, err
		}
		req.Header.Set("Authorization", "Bot "+strings.TrimSpace(c.cfg.BotToken))
		req.Header.Set("User-Agent", "ILATradingPlatform/1.0")
		if reason := strings.TrimSpace(auditReason); reason != "" {
			req.Header.Set("X-Audit-Log-Reason", url.PathEscape(reason))
		}

		resp, err := c.httpClient.Do(req)
		if err != nil {
			return 0, nil, err
		}
		body, readErr := io.ReadAll(io.LimitReader(resp.Body, maxBody))
		_ = resp.Body.Close()

		if resp.StatusCode == http.StatusTooManyRequests && attempt < maxBotRateLimitRetry {
			wait := parseRetryAfter(resp.Header.Get("Retry-After"), body) + botRetryBuffer
			if wait > maxBotRetryAfter {
				wait = maxBotRetryAfter
			}
			select {
			case <-ctx.Done():
				return 0, nil, ctx.Err()
			case <-time.After(wait):
				continue
			}
		}

		if readErr != nil {
			return resp.StatusCode, body, readErr
		}
		return resp.StatusCode, body, nil
	}
}
