package market

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gorilla/websocket"
)

const (
	defaultTVPoolMaxConns          = 8
	defaultTVPoolMaxSessionsPerCon = 4
	tvPoolMinDialGap               = 250 * time.Millisecond
	tvPoolDialTimeout              = 6 * time.Second
	tvPoolWriteTimeout             = 10 * time.Second
	tvPoolReadIdleTimeout          = 90 * time.Second
	tvPoolMaxConsecTimeouts        = 3
	tvPoolSessionBuffer            = 64
)

var (
	errTVConnClosed  = errors.New("koneksi websocket TradingView terputus")
	errTVPoolFull    = errors.New("pool sesi TradingView penuh")
	errTVReadTimeout = errors.New("batas waktu membaca feed TradingView")
)

type tvFrame struct {
	method string
	raw    map[string]any
}

type tvSession struct {
	id       string
	conn     *tvConn
	events   chan tvFrame
	closedMu sync.Mutex
	closed   bool
}

func (s *tvSession) send(funcName string, params []any) error {
	return s.conn.writeText(formatMsg(funcName, params))
}

func (s *tvSession) close() {
	s.closedMu.Lock()
	if s.closed {
		s.closedMu.Unlock()
		return
	}
	s.closed = true
	s.closedMu.Unlock()

	s.conn.removeSession(s.id)
	// Lepas sesi di sisi server TradingView secara best-effort tanpa memutus socket bersama.
	_ = s.conn.writeText(formatMsg("chart_delete_session", []any{s.id}))
}

type tvConn struct {
	ws             *websocket.Conn
	pool           *tvConnPool
	writeMu        sync.Mutex
	consecTimeouts atomic.Int32

	sessMu   sync.RWMutex
	sessions map[string]*tvSession
	closed   bool
	done     chan struct{}
	doneOnce sync.Once
}

func (c *tvConn) writeText(msg string) error {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()
	select {
	case <-c.done:
		return errTVConnClosed
	default:
	}
	_ = c.ws.SetWriteDeadline(time.Now().Add(tvPoolWriteTimeout))
	if err := c.ws.WriteMessage(websocket.TextMessage, []byte(msg)); err != nil {
		c.fail()
		return err
	}
	return nil
}

func (c *tvConn) tryRegister(csID string, maxSessions int) (*tvSession, bool) {
	c.sessMu.Lock()
	defer c.sessMu.Unlock()
	if c.closed || len(c.sessions) >= maxSessions {
		return nil, false
	}
	sess := &tvSession{
		id:     csID,
		conn:   c,
		events: make(chan tvFrame, tvPoolSessionBuffer),
	}
	c.sessions[csID] = sess
	return sess, true
}

func (c *tvConn) sessionCount() (int, bool) {
	c.sessMu.RLock()
	defer c.sessMu.RUnlock()
	return len(c.sessions), !c.closed
}

func (c *tvConn) removeSession(csID string) {
	c.sessMu.Lock()
	delete(c.sessions, csID)
	c.sessMu.Unlock()
}

func (c *tvConn) fail() {
	c.doneOnce.Do(func() {
		c.sessMu.Lock()
		c.closed = true
		c.sessions = make(map[string]*tvSession)
		c.sessMu.Unlock()
		close(c.done)
		_ = c.ws.Close()
		if c.pool != nil {
			c.pool.removeConn(c)
		}
	})
}

func (c *tvConn) readLoop() {
	defer c.fail()
	for {
		// Batas baca 90 detik mendeteksi socket TCP setengah-mati (NAT/upstream drop)
		// karena TradingView mengirim heartbeat ~h~ secara rutin setiap ~10-15 detik.
		_ = c.ws.SetReadDeadline(time.Now().Add(tvPoolReadIdleTimeout))
		_, msgBytes, err := c.ws.ReadMessage()
		if err != nil {
			return
		}
		for _, part := range tvMsgRegex.Split(string(msgBytes), -1) {
			part = strings.TrimSpace(part)
			if part == "" {
				continue
			}
			if strings.HasPrefix(part, "~h~") {
				_ = c.writeText(fmt.Sprintf("~m~%d~m~%s", len(part), part))
				continue
			}

			var raw map[string]any
			if err := json.Unmarshal([]byte(part), &raw); err != nil {
				continue
			}
			method, _ := raw["m"].(string)
			params, _ := raw["p"].([]any)
			if method == "" {
				continue
			}
			var csID string
			if len(params) > 0 {
				csID, _ = params[0].(string)
			}

			c.sessMu.RLock()
			sess := c.sessions[csID]
			c.sessMu.RUnlock()
			if sess == nil {
				// Galat level koneksi tanpa session ID (mis. protocol_error/critical_error)
				// menandakan socket sudah tidak sehat: daur ulang koneksi.
				if method == "critical_error" || method == "protocol_error" {
					return
				}
				continue
			}
			if method == "timescale_update" || method == "du" {
				c.consecTimeouts.Store(0)
			}

			frame := tvFrame{method: method, raw: raw}
			select {
			case sess.events <- frame:
			default:
				// Jika konsumen terlambat membaca stream, buang frame terlama agar
				// reader loop socket bersama tidak pernah terblokir.
				select {
				case <-sess.events:
				default:
				}
				select {
				case sess.events <- frame:
				default:
				}
			}
		}
	}
}

type tvConnPool struct {
	wsURL              string
	headers            http.Header
	maxConns           int
	maxSessionsPerConn int

	mu         sync.Mutex
	conns      []*tvConn
	dialing    int
	dialNotify chan struct{}
	dialMu     sync.Mutex
	lastDial   time.Time
}

func newTVConnPool(wsURL string, headers http.Header, maxConns, maxSessionsPerConn int) *tvConnPool {
	if maxConns <= 0 {
		maxConns = defaultTVPoolMaxConns
	}
	if maxConns > 8 {
		maxConns = 8
	}
	if maxSessionsPerConn <= 0 {
		maxSessionsPerConn = defaultTVPoolMaxSessionsPerCon
	}
	if maxSessionsPerConn > 20 {
		maxSessionsPerConn = 20
	}
	return &tvConnPool{
		wsURL:              wsURL,
		headers:            headers.Clone(),
		maxConns:           maxConns,
		maxSessionsPerConn: maxSessionsPerConn,
	}
}

func (p *tvConnPool) removeConn(target *tvConn) {
	p.mu.Lock()
	defer p.mu.Unlock()
	kept := p.conns[:0]
	for _, c := range p.conns {
		if c != target {
			kept = append(kept, c)
		}
	}
	p.conns = kept
}

func (p *tvConnPool) acquireSession(ctx context.Context) (*tvSession, error) {
	csID := randomSessionID("cs_")

	for {
		// 1. Cari koneksi hidup yang memiliki sesi paling sedikit.
		if sess := p.tryAcquireExisting(csID); sess != nil {
			return sess, nil
		}

		// 2. Reservasi slot dial tanpa memegang mutex selama network I/O DialContext
		// agar 1 TCP/TLS handshake lambat tidak menahan seluruh goroutine lain.
		p.mu.Lock()
		// Cek ulang di bawah p.mu untuk menutup celah TOCTOU bila koneksi baru
		// baru saja selesai dial tepat sebelum lock ini diperoleh.
		if sess := p.tryAcquireLocked(csID); sess != nil {
			p.mu.Unlock()
			return sess, nil
		}
		if len(p.conns)+p.dialing >= p.maxConns {
			if p.dialing > 0 {
				if p.dialNotify == nil {
					p.dialNotify = make(chan struct{})
				}
				waitCh := p.dialNotify
				p.mu.Unlock()
				select {
				case <-waitCh:
					continue
				case <-ctx.Done():
					return nil, ctx.Err()
				}
			}
			p.mu.Unlock()
			return nil, errTVPoolFull
		}
		p.dialing++
		p.mu.Unlock()
		break
	}
	defer func() {
		p.mu.Lock()
		p.dialing--
		if p.dialNotify != nil {
			close(p.dialNotify)
			p.dialNotify = nil
		}
		p.mu.Unlock()
	}()

	// Pacing singkat antar handshake ke TradingView publik (tanpa menahan DialContext).
	if !isLocalWSURL(p.wsURL) {
		p.dialMu.Lock()
		wait := time.Duration(0)
		if !p.lastDial.IsZero() {
			wait = tvPoolMinDialGap - time.Since(p.lastDial)
		}
		if wait > 0 {
			p.lastDial = time.Now().Add(wait)
		} else {
			p.lastDial = time.Now()
		}
		p.dialMu.Unlock()
		if wait > 0 {
			timer := time.NewTimer(wait)
			select {
			case <-ctx.Done():
				timer.Stop()
				return nil, ctx.Err()
			case <-timer.C:
			}
		}
	}

	// Cek ulang: mungkin koneksi lain selesai dial selama jeda pacing.
	if sess := p.tryAcquireExisting(csID); sess != nil {
		return sess, nil
	}

	dialCtx, dialCancel := context.WithTimeout(ctx, tvPoolDialTimeout)
	ws, _, err := websocket.DefaultDialer.DialContext(dialCtx, p.wsURL, p.headers)
	dialCancel()
	if err != nil {
		// Bila koneksi lain berhasil dibuka saat dial ini gagal/timeout, pakai koneksi sehat itu.
		if ctx.Err() == nil {
			if sess := p.tryAcquireExisting(csID); sess != nil {
				return sess, nil
			}
		}
		return nil, fmt.Errorf("gagal menyambung pool TradingView: %w", err)
	}

	conn := &tvConn{
		ws:       ws,
		pool:     p,
		sessions: make(map[string]*tvSession),
		done:     make(chan struct{}),
	}
	if err := conn.writeText(formatMsg("set_auth_token", []any{"unauthorized_user_token"})); err != nil {
		conn.fail()
		return nil, err
	}
	if err := conn.writeText(formatMsg("set_locale", []any{"en", "US"})); err != nil {
		conn.fail()
		return nil, err
	}

	sess, ok := conn.tryRegister(csID, p.maxSessionsPerConn)
	if !ok {
		conn.fail()
		return nil, errTVPoolFull
	}

	p.mu.Lock()
	p.conns = append(p.conns, conn)
	p.mu.Unlock()

	go conn.readLoop()
	return sess, nil
}

func (p *tvConnPool) tryAcquireExisting(csID string) *tvSession {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.tryAcquireLocked(csID)
}

func (p *tvConnPool) tryAcquireLocked(csID string) *tvSession {
	var best *tvConn
	bestCount := p.maxSessionsPerConn
	for _, c := range p.conns {
		count, alive := c.sessionCount()
		if !alive || count >= p.maxSessionsPerConn {
			continue
		}
		if best == nil || count < bestCount {
			best = c
			bestCount = count
		}
	}
	if best == nil {
		return nil
	}
	sess, ok := best.tryRegister(csID, p.maxSessionsPerConn)
	if !ok {
		return nil
	}
	return sess
}

func (p *tvConnPool) close() {
	p.mu.Lock()
	conns := append([]*tvConn(nil), p.conns...)
	p.conns = nil
	p.mu.Unlock()
	for _, c := range conns {
		c.fail()
	}
}

func isLocalWSURL(raw string) bool {
	return strings.Contains(raw, "127.0.0.1") || strings.Contains(raw, "localhost")
}

func envBoolDefault(key string, fallback bool) bool {
	raw := strings.TrimSpace(strings.ToLower(os.Getenv(key)))
	if raw == "" {
		return fallback
	}
	switch raw {
	case "1", "true", "yes", "on":
		return true
	case "0", "false", "no", "off":
		return false
	default:
		return fallback
	}
}

func envIntDefault(key string, fallback int) int {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n <= 0 {
		return fallback
	}
	return n
}

func (p *TradingViewProvider) getPool() *tvConnPool {
	if !p.multiplexEnabled {
		return nil
	}
	p.poolMu.Lock()
	defer p.poolMu.Unlock()
	if p.pool != nil && p.pool.wsURL == p.wsURL {
		return p.pool
	}
	if p.pool != nil {
		p.pool.close()
	}
	maxConns := p.poolMaxConns
	if maxConns <= 0 {
		maxConns = envIntDefault("TV_WS_POOL_CONNS", defaultTVPoolMaxConns)
	}
	maxSess := p.poolMaxSessions
	if maxSess <= 0 {
		maxSess = envIntDefault("TV_WS_MAX_SESSIONS_PER_CONN", defaultTVPoolMaxSessionsPerCon)
	}
	p.pool = newTVConnPool(p.wsURL, p.headers, maxConns, maxSess)
	return p.pool
}

// Close menutup seluruh koneksi WebSocket persisten milik TradingViewProvider.
func (p *TradingViewProvider) Close() {
	if p == nil {
		return
	}
	p.poolMu.Lock()
	pool := p.pool
	p.pool = nil
	p.poolMu.Unlock()
	if pool != nil {
		pool.close()
	}
}

func (p *TradingViewProvider) fetchPooled(ctx context.Context, tvSymbol, resolution string, limit int) ([]Candle, error) {
	pool := p.getPool()
	if pool == nil {
		return p.fetchEphemeral(ctx, tvSymbol, resolution, limit)
	}

	sess, err := pool.acquireSession(ctx)
	if err != nil {
		if errors.Is(err, errTVPoolFull) {
			return p.fetchEphemeral(ctx, tvSymbol, resolution, limit)
		}
		return nil, err
	}
	defer sess.close()

	symSpec, _ := json.Marshal(map[string]string{"symbol": tvSymbol, "adjustment": "splits"})
	if err := sess.send("chart_create_session", []any{sess.id, ""}); err != nil {
		return nil, err
	}
	if err := sess.send("resolve_symbol", []any{sess.id, "sds_sym_1", "=" + string(symSpec)}); err != nil {
		return nil, err
	}
	if err := sess.send("create_series", []any{sess.id, "sds_1", "s1", "sds_sym_1", resolution, limit, ""}); err != nil {
		return nil, err
	}

	const batasBaca = 7 * time.Second
	timer := time.NewTimer(batasBaca)
	defer timer.Stop()

	var fallbackDU []Candle

	for {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-sess.conn.done:
			return nil, errTVConnClosed
		case <-timer.C:
			if sess.conn.consecTimeouts.Add(1) >= tvPoolMaxConsecTimeouts {
				sess.conn.fail()
			}
			return nil, fmt.Errorf("%w (%s)", errTVReadTimeout, tvSymbol)
		case frame := <-sess.events:
			switch frame.method {
			case "symbol_error":
				return nil, fmt.Errorf("simbol %s tidak tersedia pada feed (%s)", tvSymbol, tvErrorText(frame.raw))
			case "series_error", "critical_error", "protocol_error":
				return nil, fmt.Errorf("feed menolak permintaan %s (%s)", tvSymbol, tvErrorText(frame.raw))
			case "series_completed":
				if len(fallbackDU) > 0 {
					if len(fallbackDU) > limit {
						fallbackDU = fallbackDU[len(fallbackDU)-limit:]
					}
					return fallbackDU, nil
				}
				continue
			}

			if frame.method != "timescale_update" && frame.method != "du" {
				continue
			}
			candles, ok := parseBars(frame.raw)
			if !ok || len(candles) == 0 {
				continue
			}
			if frame.method == "du" && limit > 1 && len(candles) < limit {
				fallbackDU = candles
				continue
			}
			if len(candles) > limit {
				candles = candles[len(candles)-limit:]
			}
			return candles, nil
		}
	}
}

func (p *TradingViewProvider) streamPooled(ctx context.Context, tvSymbol, resolution string, onBars func([]Candle)) error {
	pool := p.getPool()
	if pool == nil {
		return p.streamEphemeral(ctx, tvSymbol, resolution, onBars)
	}

	sess, err := pool.acquireSession(ctx)
	if err != nil {
		if errors.Is(err, errTVPoolFull) {
			return p.streamEphemeral(ctx, tvSymbol, resolution, onBars)
		}
		return err
	}
	defer sess.close()

	symSpec, _ := json.Marshal(map[string]string{"symbol": tvSymbol, "adjustment": "splits"})
	if err := sess.send("chart_create_session", []any{sess.id, ""}); err != nil {
		return err
	}
	if err := sess.send("resolve_symbol", []any{sess.id, "sds_sym_1", "=" + string(symSpec)}); err != nil {
		return err
	}
	if err := sess.send("create_series", []any{sess.id, "sds_1", "s1", "sds_sym_1", resolution, 5, ""}); err != nil {
		return err
	}

	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-sess.conn.done:
			if ctx.Err() != nil {
				return ctx.Err()
			}
			return fmt.Errorf("stream TradingView (%s): %w", tvSymbol, errTVConnClosed)
		case frame := <-sess.events:
			switch frame.method {
			case "symbol_error":
				return fmt.Errorf("simbol %s tidak tersedia pada feed (%s)", tvSymbol, tvErrorText(frame.raw))
			case "series_error", "critical_error", "protocol_error":
				return fmt.Errorf("feed menolak stream %s (%s)", tvSymbol, tvErrorText(frame.raw))
			}
			if frame.method != "timescale_update" && frame.method != "du" {
				continue
			}
			candles, ok := parseBars(frame.raw)
			if !ok || len(candles) == 0 {
				continue
			}
			if len(candles) > 2 {
				candles = candles[len(candles)-2:]
			}
			onBars(candles)
		}
	}
}
