package discordbot3

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"ila/backend/internal/discord"

	"github.com/gorilla/websocket"
)

const (
	discordGatewayURL = "wss://gateway.discord.gg/?v=10&encoding=json"
	// GUILD_MESSAGES (1<<9) | MESSAGE_CONTENT (1<<15)
	gatewayIntents = (1 << 9) | (1 << 15)
)

// Gateway mempertahankan koneksi WebSocket mandiri ke Discord Gateway v10
// khusus bot ILA AI 3.0 dan meneruskan event MESSAGE_CREATE ke Responder.
type Gateway struct {
	token     string
	responder *Responder
	logger    *slog.Logger
	url       string
}

// NewGateway menyiapkan klien Discord Gateway mandiri untuk bot ILA AI 3.0.
func NewGateway(token string, responder *Responder, logger *slog.Logger) *Gateway {
	if logger == nil {
		logger = slog.Default()
	}
	return &Gateway{
		token:     strings.TrimSpace(token),
		responder: responder,
		logger:    logger,
		url:       discordGatewayURL,
	}
}

// Run menjaga koneksi Gateway tetap hidup dengan reconnect backoff sampai ctx dibatalkan.
func (g *Gateway) Run(ctx context.Context) {
	if g.token == "" || g.responder == nil {
		return
	}
	backoff := 2 * time.Second
	const maxBackoff = 60 * time.Second

	for {
		if ctx.Err() != nil {
			return
		}
		connectedAt := time.Now()
		err := g.runSession(ctx)
		if ctx.Err() != nil {
			return
		}
		if time.Since(connectedAt) > 30*time.Second {
			backoff = 2 * time.Second
		}
		g.logger.Warn("koneksi Discord Gateway ILA AI 3.0 terputus; mencoba sambung ulang",
			"evt", "discord3.gateway.reconnect",
			"backoff", backoff.String(),
			"error", errStr(err),
		)
		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
		backoff *= 2
		if backoff > maxBackoff {
			backoff = maxBackoff
		}
	}
}

type gatewayPayload struct {
	Op int             `json:"op"`
	D  json.RawMessage `json:"d,omitempty"`
	S  *int64          `json:"s,omitempty"`
	T  string          `json:"t,omitempty"`
}

type helloData struct {
	HeartbeatInterval int `json:"heartbeat_interval"`
}

type readyData struct {
	User struct {
		ID       string `json:"id"`
		Username string `json:"username"`
	} `json:"user"`
}

type messageCreateData struct {
	ID        string `json:"id"`
	ChannelID string `json:"channel_id"`
	GuildID   string `json:"guild_id"`
	Content   string `json:"content"`
	Author    struct {
		ID       string `json:"id"`
		Username string `json:"username"`
		Bot      bool   `json:"bot"`
	} `json:"author"`
	Member *struct {
		Roles []string `json:"roles"`
	} `json:"member"`
	Mentions []struct {
		ID string `json:"id"`
	} `json:"mentions"`
	MessageReference *struct {
		MessageID string `json:"message_id"`
		ChannelID string `json:"channel_id"`
	} `json:"message_reference"`
	ReferencedMessage *discord.ChannelMessage     `json:"referenced_message"`
	Attachments       []discord.ChannelAttachment `json:"attachments"`
}

func (g *Gateway) runSession(ctx context.Context) error {
	dialer := websocket.Dialer{HandshakeTimeout: 15 * time.Second}
	conn, _, err := dialer.DialContext(ctx, g.url, nil)
	if err != nil {
		return fmt.Errorf("dial gateway: %w", err)
	}

	sessCtx, cancelSess := context.WithCancel(ctx)
	defer cancelSess()

	var writeMu sync.Mutex
	writeJSON := func(v any) error {
		writeMu.Lock()
		defer writeMu.Unlock()
		_ = conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
		return conn.WriteJSON(v)
	}

	go func() {
		<-sessCtx.Done()
		writeMu.Lock()
		_ = conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, ""), time.Now().Add(2*time.Second))
		writeMu.Unlock()
		_ = conn.Close()
	}()

	var hello gatewayPayload
	_ = conn.SetReadDeadline(time.Now().Add(20 * time.Second))
	if err := conn.ReadJSON(&hello); err != nil {
		return fmt.Errorf("baca HELLO gateway: %w", err)
	}
	if hello.Op != 10 {
		return fmt.Errorf("opcode awal bukan HELLO (op=%d)", hello.Op)
	}
	var hd helloData
	if err := json.Unmarshal(hello.D, &hd); err != nil || hd.HeartbeatInterval <= 0 {
		return fmt.Errorf("payload HELLO tidak valid")
	}
	interval := time.Duration(hd.HeartbeatInterval) * time.Millisecond

	var lastSeq atomic.Int64
	lastSeq.Store(-1)
	var acked atomic.Bool
	acked.Store(true)

	sendHeartbeat := func() error {
		var d any
		if seq := lastSeq.Load(); seq >= 0 {
			d = seq
		}
		return writeJSON(map[string]any{"op": 1, "d": d})
	}

	identify := map[string]any{
		"op": 2,
		"d": map[string]any{
			"token":   g.token,
			"intents": gatewayIntents,
			"properties": map[string]string{
				"os":      "linux",
				"browser": "ila-platform-v3",
				"device":  "ila-platform-v3",
			},
		},
	}
	if err := writeJSON(identify); err != nil {
		return fmt.Errorf("kirim IDENTIFY: %w", err)
	}

	hbErrCh := make(chan error, 1)
	go func() {
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-sessCtx.Done():
				return
			case <-ticker.C:
				if !acked.Swap(false) {
					hbErrCh <- errors.New("heartbeat ACK timeout")
					cancelSess()
					return
				}
				if err := sendHeartbeat(); err != nil {
					hbErrCh <- fmt.Errorf("kirim heartbeat: %w", err)
					cancelSess()
					return
				}
			}
		}
	}()

	var botUserID atomic.Value
	botUserID.Store("")

	for {
		_ = conn.SetReadDeadline(time.Now().Add(interval*2 + 15*time.Second))
		var ev gatewayPayload
		if err := conn.ReadJSON(&ev); err != nil {
			select {
			case hbErr := <-hbErrCh:
				return hbErr
			default:
				return err
			}
		}
		if ev.S != nil {
			lastSeq.Store(*ev.S)
		}

		switch ev.Op {
		case 11:
			acked.Store(true)
		case 1:
			if err := sendHeartbeat(); err != nil {
				return fmt.Errorf("balas heartbeat: %w", err)
			}
		case 7:
			return errors.New("discord meminta reconnect (op 7)")
		case 9:
			return errors.New("sesi gateway tidak valid (op 9)")
		case 0:
			switch ev.T {
			case "READY":
				var rd readyData
				if err := json.Unmarshal(ev.D, &rd); err == nil && rd.User.ID != "" {
					botUserID.Store(rd.User.ID)
					g.logger.Info("Discord Gateway ILA AI 3.0 terhubung",
						"evt", "discord3.gateway.ready",
						"bot_user_id", rd.User.ID,
						"bot_username", rd.User.Username,
					)
				}
			case "MESSAGE_CREATE":
				var mc messageCreateData
				if err := json.Unmarshal(ev.D, &mc); err != nil {
					continue
				}
				bid, _ := botUserID.Load().(string)
				if bid == "" {
					continue
				}
				msg := toIncomingMessage(mc)
				go g.responder.HandleMessage(ctx, bid, msg)
			}
		}
	}
}

func toIncomingMessage(mc messageCreateData) IncomingMessage {
	mentions := make([]string, 0, len(mc.Mentions))
	for _, m := range mc.Mentions {
		if m.ID != "" {
			mentions = append(mentions, m.ID)
		}
	}
	var roles []string
	if mc.Member != nil && len(mc.Member.Roles) > 0 {
		roles = append([]string(nil), mc.Member.Roles...)
	}
	var refID, refCh string
	if mc.MessageReference != nil {
		refID = mc.MessageReference.MessageID
		refCh = mc.MessageReference.ChannelID
	}
	return IncomingMessage{
		ID:                  mc.ID,
		ChannelID:           mc.ChannelID,
		GuildID:             mc.GuildID,
		Content:             mc.Content,
		AuthorID:            mc.Author.ID,
		AuthorUsername:      mc.Author.Username,
		AuthorIsBot:         mc.Author.Bot,
		MemberRoles:         roles,
		Mentions:            mentions,
		ReferencedMessageID: refID,
		ReferencedChannelID: refCh,
		ReferencedMessage:   mc.ReferencedMessage,
		Attachments:         mc.Attachments,
	}
}

func errStr(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}
