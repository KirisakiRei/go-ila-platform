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
