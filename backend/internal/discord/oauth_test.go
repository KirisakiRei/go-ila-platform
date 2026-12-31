package discord

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"
)

func makeSnowflake(createdAt time.Time) string {
	ms := createdAt.UTC().UnixMilli() - discordEpochMs
	return strconv.FormatInt(ms<<22, 10)
}

func TestSnowflakeAgeDays(t *testing.T) {
	now := time.Date(2026, 12, 15, 12, 0, 0, 0, time.UTC)

	sf29 := makeSnowflake(now.AddDate(0, 0, -29).Add(-2 * time.Hour))
	age29, err := SnowflakeAgeDays(sf29, now)
	if err != nil {
		t.Fatalf("SnowflakeAgeDays(29d) error: %v", err)
	}
	if age29 != 29 {
		t.Fatalf("age29 = %d, ingin 29", age29)
	}

	sf30 := makeSnowflake(now.AddDate(0, 0, -30))
	age30, err := SnowflakeAgeDays(sf30, now)
	if err != nil {
		t.Fatalf("SnowflakeAgeDays(30d) error: %v", err)
	}
	if age30 != 30 {
		t.Fatalf("age30 = %d, ingin 30", age30)
	}

	if _, err := SnowflakeAgeDays("bukan-angka", now); err == nil {
		t.Fatal("snowflake tidak valid harus error")
	}
}

func TestOAuthClient_ExchangeFetchAndGuildMember(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/oauth2/token":
			_ = json.NewEncoder(w).Encode(map[string]string{"access_token": "acc-tok-1"})
		case "/users/@me":
			if r.Header.Get("Authorization") != "Bearer acc-tok-1" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			_ = json.NewEncoder(w).Encode(OAuthUser{ID: "123456789012345678", Username: "ryan_trader"})
		case "/guilds/999/members/123456789012345678":
			if r.Header.Get("Authorization") != "Bot bot-sec" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"user":{"id":"123456789012345678"}}`))
		case "/guilds/999/members/555":
			w.WriteHeader(http.StatusNotFound)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	c := NewOAuthClient(OAuthConfig{
		ClientID:     "cid",
		ClientSecret: "csec",
		RedirectURI:  "https://rekavia.com/api/v1/me/discord/callback",
		GuildID:      "999",
		BotToken:     "bot-sec",
		APIBase:      srv.URL,
	}, srv.Client())

	tok, err := c.ExchangeCode(context.Background(), "code-1")
	if err != nil || tok != "acc-tok-1" {
		t.Fatalf("ExchangeCode = %q, err=%v", tok, err)
	}
	u, err := c.FetchUser(context.Background(), tok)
	if err != nil || u.Username != "ryan_trader" {
		t.Fatalf("FetchUser = %+v, err=%v", u, err)
	}
	ok, err := c.IsGuildMember(context.Background(), u.ID, true)
	if err != nil || !ok {
		t.Fatalf("IsGuildMember(member) = %v, err=%v", ok, err)
	}
	notOk, err := c.IsGuildMember(context.Background(), "555", true)
	if err != nil || notOk {
		t.Fatalf("IsGuildMember(non-member) = %v, err=%v", notOk, err)
	}
}

func TestOAuthClient_GuildMemberRoleOperations(t *testing.T) {
	var added, removed bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bot bot-sec" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/guilds/999/members/1001":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"roles":["1585961424872542308","999999999999999999"]}`))
		case r.Method == http.MethodGet && r.URL.Path == "/guilds/999/members/4040":
			w.WriteHeader(http.StatusNotFound)
		case r.Method == http.MethodPut && r.URL.Path == "/guilds/999/members/1001/roles/1585961421177364511":
			added = true
			w.WriteHeader(http.StatusNoContent)
		case r.Method == http.MethodDelete && r.URL.Path == "/guilds/999/members/1001/roles/1585961424872542308":
			removed = true
			w.WriteHeader(http.StatusNoContent)
		case r.Method == http.MethodPut && r.URL.Path == "/guilds/999/members/1001/roles/1544667738411372565":
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"message":"Missing Permissions","code":50013}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	c := NewOAuthClient(OAuthConfig{
		GuildID:  "999",
		BotToken: "bot-sec",
		APIBase:  srv.URL,
	}, srv.Client())

	roles, isMember, err := c.GetGuildMemberRoles(context.Background(), "1001")
	if err != nil || !isMember || len(roles) != 2 {
		t.Fatalf("GetGuildMemberRoles(member) = (%v, %v, %v)", roles, isMember, err)
	}
	roles404, isMember404, err := c.GetGuildMemberRoles(context.Background(), "4040")
	if err != nil || isMember404 || len(roles404) != 0 {
		t.Fatalf("GetGuildMemberRoles(non-member) = (%v, %v, %v)", roles404, isMember404, err)
	}
	if err := c.AddGuildMemberRole(context.Background(), "1001", "1585961421177364511", "sync plus"); err != nil {
		t.Fatalf("AddGuildMemberRole error: %v", err)
	}
	if err := c.RemoveGuildMemberRole(context.Background(), "1001", "1585961424872542308", "upgrade"); err != nil {
		t.Fatalf("RemoveGuildMemberRole error: %v", err)
	}
	if !added || !removed {
		t.Fatalf("expected added=true, removed=true, got %v/%v", added, removed)
	}
	if err := c.AddGuildMemberRole(context.Background(), "1001", "1544667738411372565", "pioneer"); err == nil {
		t.Fatal("expected error on 403 Missing Permissions")
	}
}

func TestOAuthClient_GuildRoleRetriesOn429(t *testing.T) {
	var getAttempts, putAttempts, failAttempts int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/guilds/999/members/1001":
			getAttempts++
			if getAttempts == 1 {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusTooManyRequests)
				_, _ = w.Write([]byte(`{"message":"You are being rate limited.","retry_after":0.01}`))
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"roles":["role-a"]}`))
		case r.Method == http.MethodPut && r.URL.Path == "/guilds/999/members/1001/roles/role-b":
			putAttempts++
			if putAttempts <= 2 {
				w.Header().Set("Retry-After", "0.01")
				w.WriteHeader(http.StatusTooManyRequests)
				_, _ = w.Write([]byte(`{"message":"You are being rate limited.","retry_after":0.01}`))
				return
			}
			w.WriteHeader(http.StatusNoContent)
		case r.Method == http.MethodDelete && r.URL.Path == "/guilds/999/members/1001/roles/role-always-429":
			failAttempts++
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"message":"You are being rate limited.","retry_after":0.01}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	c := NewOAuthClient(OAuthConfig{
		GuildID:  "999",
		BotToken: "bot-sec",
		APIBase:  srv.URL,
	}, srv.Client())

	roles, isMember, err := c.GetGuildMemberRoles(context.Background(), "1001")
	if err != nil || !isMember || len(roles) != 1 || getAttempts != 2 {
		t.Fatalf("GetGuildMemberRoles retry = (%v, %v, %v), attempts=%d", roles, isMember, err, getAttempts)
	}
	if err := c.AddGuildMemberRole(context.Background(), "1001", "role-b", "promote"); err != nil || putAttempts != 3 {
		t.Fatalf("AddGuildMemberRole retry err=%v, attempts=%d", err, putAttempts)
	}
	if err := c.RemoveGuildMemberRole(context.Background(), "1001", "role-always-429", "cleanup"); err == nil || failAttempts != maxBotRateLimitRetry+1 {
		t.Fatalf("expected error after exhausting 429 retries, err=%v, attempts=%d", err, failAttempts)
	}

	cancelCtx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if err := c.RemoveGuildMemberRole(cancelCtx, "1001", "role-always-429", "cancel"); err == nil {
		t.Fatal("expected error when context expires during 429 wait")
	}
}
