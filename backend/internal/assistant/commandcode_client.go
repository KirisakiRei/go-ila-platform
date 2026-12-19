package assistant

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"runtime"
	"strings"
	"time"

	"github.com/google/uuid"
)

const (
	defaultCommandCodeEndpoint  = "https://api.commandcode.ai/alpha/generate"
	commandCodeVersion          = "1.96.2"
	commandCodeProjectSlug      = "ila-platform"
	commandCodeWorkingDir       = "/workspace"
	commandCodeTextHeadroom     = 1536
	commandCodeTextMinMaxTokens = 2048
	commandCodeVisionHeadroom   = 3072
	commandCodeVisionMinTokens  = 4096
	commandCodeMaxTokensCap     = 8192
)

type commandCodeClient struct {
	baseURL     string
	apiKey      string
	version     string
	httpClient  *http.Client
	now         func() time.Time
	retryDelays []time.Duration
}

// NewCommandCodeClient membuat klien LLM untuk endpoint CommandCode (/alpha/generate)
// dengan skema CLI v0.5.112, force-streaming NDJSON, inspeksi error awal, dan retry 502/503/504.
func NewCommandCodeClient(cfg ClientConfig) LLMClient {
	timeout := cfg.Timeout
	if timeout <= 0 {
		timeout = 90 * time.Second
	}
	version := strings.TrimSpace(cfg.CommandCodeVersion)
	if version == "" {
		version = commandCodeVersion
	}
	return &commandCodeClient{
		baseURL:     strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/"),
		apiKey:      strings.TrimSpace(cfg.APIKey),
		version:     version,
		httpClient:  &http.Client{Timeout: timeout},
		now:         time.Now,
		retryDelays: []time.Duration{1 * time.Second, 2 * time.Second},
	}
}

func (c *commandCodeClient) endpoint() string {
	if c.baseURL == "" {
		return defaultCommandCodeEndpoint
	}
	if strings.HasSuffix(c.baseURL, "/alpha/generate") {
		return c.baseURL
	}
	return c.baseURL + "/alpha/generate"
}

type commandCodeError struct {
	Status  int
	Message string
}

func (e *commandCodeError) Error() string {
	return fmt.Errorf("upstream commandcode status %d: %s", e.Status, e.Message).Error()
}

func (e *commandCodeError) retryable() bool {
	return e.Status == http.StatusBadGateway ||
		e.Status == http.StatusServiceUnavailable ||
		e.Status == http.StatusGatewayTimeout
}

// Complete memaksa streaming ke upstream CommandCode lalu menggabungkan hasilnya.
func (c *commandCodeClient) Complete(ctx context.Context, req ChatRequest) (*ChatResult, error) {
	return c.Stream(ctx, req, nil)
}

func (c *commandCodeClient) Stream(ctx context.Context, req ChatRequest, onDelta func(text string) error) (*ChatResult, error) {
	threadID := commandCodeThreadID(req.SessionID)
	payload := buildCommandCodePayload(req, threadID, c.now())

	raw, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("menyusun payload commandcode: %w", err)
	}

	maxAttempts := len(c.retryDelays) + 1
	var lastErr error
	for attempt := 0; attempt < maxAttempts; attempt++ {
		if attempt > 0 {
			delay := c.retryDelays[attempt-1]
			timer := time.NewTimer(delay)
			select {
			case <-ctx.Done():
				timer.Stop()
				return nil, ctx.Err()
			case <-timer.C:
			}
		}

		res, streamed, err := c.streamAttempt(ctx, raw, threadID, onDelta)
		if err == nil {
			return res, nil
		}
		lastErr = err

		var ccErr *commandCodeError
		if streamed || !errors.As(err, &ccErr) || !ccErr.retryable() {
			return nil, err
		}
	}
	return nil, lastErr
}

func (c *commandCodeClient) streamAttempt(
	ctx context.Context,
	rawBody []byte,
	threadID string,
	onDelta func(text string) error,
) (*ChatResult, bool, error) {
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, c.endpoint(), bytes.NewReader(rawBody))
	if err != nil {
		return nil, false, fmt.Errorf("membuat permintaan commandcode: %w", err)
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Accept", "text/event-stream")
	httpReq.Header.Set("Authorization", "Bearer "+c.apiKey)
	httpReq.Header.Set("User-Agent", "cli")
	httpReq.Header.Set("x-command-code-version", c.version)
	httpReq.Header.Set("x-cli-environment", "production")
	httpReq.Header.Set("x-cli-surface", "cli")
	httpReq.Header.Set("x-taste-learning", "false")
	httpReq.Header.Set("x-project-slug", commandCodeProjectSlug)
	httpReq.Header.Set("x-session-id", threadID)

	resp, err := c.httpClient.Do(httpReq)
	if err != nil {
		return nil, false, fmt.Errorf("menghubungi commandcode: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
		msg := extractCommandCodeHTTPMessage(body)
		return nil, false, &commandCodeError{Status: resp.StatusCode, Message: msg}
	}

	return parseCommandCodeNDJSON(resp.Body, onDelta)
}

type commandCodePayload struct {
	ThreadID string            `json:"threadId"`
	Memory   string            `json:"memory"`
	Config   commandCodeConfig `json:"config"`
	Params   commandCodeParams `json:"params"`
}

type commandCodeConfig struct {
	WorkingDir    string   `json:"workingDir"`
	Date          string   `json:"date"`
	Environment   string   `json:"environment"`
	Structure     []string `json:"structure"`
	IsGitRepo     bool     `json:"isGitRepo"`
	CurrentBranch string   `json:"currentBranch"`
	MainBranch    string   `json:"mainBranch"`
	GitStatus     string   `json:"gitStatus"`
	RecentCommits []string `json:"recentCommits"`
}

type commandCodeParams struct {
	Model       string               `json:"model"`
	Messages    []commandCodeMessage `json:"messages"`
	Stream      bool                 `json:"stream"`
	MaxTokens   int                  `json:"max_tokens,omitempty"`
	Temperature *float64             `json:"temperature,omitempty"`
	System      string               `json:"system,omitempty"`
	Tools       []commandCodeTool    `json:"tools,omitempty"`
}

type commandCodeMessage struct {
	Role    string `json:"role"`
	Content []any  `json:"content"`
}

type commandCodeTool struct {
	Name        string          `json:"name"`
	Description string          `json:"description,omitempty"`
	InputSchema json.RawMessage `json:"input_schema"`
}

func buildCommandCodePayload(req ChatRequest, threadID string, now time.Time) commandCodePayload {
	var systemParts []string
	messages := make([]commandCodeMessage, 0, len(req.Messages))
	toolNamesByID := make(map[string]string)

	for _, m := range req.Messages {
		role := strings.ToLower(strings.TrimSpace(m.Role))
		switch role {
		case "system":
			if s := strings.TrimSpace(m.Content); s != "" {
				systemParts = append(systemParts, s)
			}
		case "assistant":
			blocks := make([]any, 0, 1+len(m.ToolCalls))
			if m.Content != "" {
				blocks = append(blocks, map[string]any{
					"type": "text",
					"text": m.Content,
				})
			}
			for _, tc := range m.ToolCalls {
				if tc.ID != "" && tc.Function.Name != "" {
					toolNamesByID[tc.ID] = tc.Function.Name
				}
				blocks = append(blocks, map[string]any{
					"type":       "tool-call",
					"toolCallId": tc.ID,
					"toolName":   tc.Function.Name,
					"input":      parseToolArgumentsObject(tc.Function.Arguments),
				})
			}
			if len(blocks) == 0 {
				blocks = append(blocks, map[string]any{"type": "text", "text": ""})
			}
			messages = append(messages, commandCodeMessage{
				Role:    "assistant",
				Content: blocks,
			})
		case "tool":
			toolName := strings.TrimSpace(m.Name)
			if toolName == "" {
				toolName = toolNamesByID[m.ToolCallID]
			}
			messages = append(messages, commandCodeMessage{
				Role: "tool",
				Content: []any{
					map[string]any{
						"type":       "tool-result",
						"toolCallId": m.ToolCallID,
						"toolName":   toolName,
						"output": map[string]any{
							"type":  "text",
							"value": m.Content,
						},
					},
				},
			})
		default:
			blocks := make([]any, 0, 1+len(m.Images))
			if m.Content != "" {
				blocks = append(blocks, map[string]any{
					"type": "text",
					"text": m.Content,
				})
			}
			for _, img := range m.Images {
				if strings.TrimSpace(img.DataURI) == "" {
					continue
				}
				mime := resolveImageMimeType(img.MimeType, img.DataURI)
				blocks = append(blocks, map[string]any{
					"type":      "image",
					"image":     img.DataURI,
					"mimeType":  mime,
					"mediaType": mime,
				})
			}
			if len(blocks) == 0 {
				blocks = append(blocks, map[string]any{"type": "text", "text": ""})
			}
			messages = append(messages, commandCodeMessage{
				Role:    "user",
				Content: blocks,
			})
		}
	}

	var tools []commandCodeTool
	if len(req.Tools) > 0 {
		tools = make([]commandCodeTool, 0, len(req.Tools))
		for _, td := range req.Tools {
			schema := td.Function.Parameters
			if len(bytes.TrimSpace(schema)) == 0 {
				schema = json.RawMessage(`{"type":"object","properties":{}}`)
			}
			tools = append(tools, commandCodeTool{
				Name:        td.Function.Name,
				Description: td.Function.Description,
				InputSchema: schema,
			})
		}
	}

	hasImages := false
	for _, m := range req.Messages {
		if len(m.Images) > 0 {
			hasImages = true
			break
		}
	}

	maxTokens := req.MaxTokens
	if maxTokens > 0 {
		// Model reasoning CommandCode menghitung reasoningTokens + textTokens ke dalam max_tokens.
		// Gambar chart memicu reasoning lebih panjang sehingga diberi headroom lebih lega.
		if hasImages {
			maxTokens += commandCodeVisionHeadroom
			if maxTokens < commandCodeVisionMinTokens {
				maxTokens = commandCodeVisionMinTokens
			}
		} else {
			maxTokens += commandCodeTextHeadroom
			if maxTokens < commandCodeTextMinMaxTokens {
				maxTokens = commandCodeTextMinMaxTokens
			}
		}
		if req.MaxTokens <= commandCodeMaxTokensCap && maxTokens > commandCodeMaxTokensCap {
			maxTokens = commandCodeMaxTokensCap
		}
	}

	return commandCodePayload{
		ThreadID: threadID,
		Memory:   "",
		Config: commandCodeConfig{
			WorkingDir:    commandCodeWorkingDir,
			Date:          now.Format("2006-01-02"),
			Environment:   commandCodeEnvironment(),
			Structure:     []string{},
			IsGitRepo:     false,
			CurrentBranch: "",
			MainBranch:    "",
			GitStatus:     "",
			RecentCommits: []string{},
		},
		Params: commandCodeParams{
			Model:       normalizeCommandCodeModel(req.Model),
			Messages:    messages,
			Stream:      true,
			MaxTokens:   maxTokens,
			Temperature: req.Temperature,
			System:      strings.Join(systemParts, "\n\n"),
			Tools:       tools,
		},
	}
}

func normalizeCommandCodeModel(model string) string {
	trimmed := strings.TrimSpace(model)
	lower := strings.ToLower(trimmed)
	for _, prefix := range []string{"commandcode/", "cmc/"} {
		if strings.HasPrefix(lower, prefix) {
			return strings.TrimSpace(trimmed[len(prefix):])
		}
	}
	return trimmed
}

func commandCodeThreadID(sessionID string) string {
	trimmed := strings.TrimSpace(sessionID)
	if trimmed == "" {
		return uuid.NewString()
	}
	sum := sha256.Sum256([]byte(trimmed))
	var b [16]byte
	copy(b[:], sum[:16])
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return uuid.UUID(b).String()
}

func commandCodeEnvironment() string {
	if runtime.GOOS == "windows" {
		return "win32"
	}
	return runtime.GOOS
}

func parseToolArgumentsObject(raw string) any {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return map[string]any{}
	}
	var out any
	if err := json.Unmarshal([]byte(trimmed), &out); err != nil || out == nil {
		return map[string]any{}
	}
	return out
}

func resolveImageMimeType(explicit, dataURI string) string {
	if m := strings.TrimSpace(explicit); m != "" {
		return m
	}
	if strings.HasPrefix(dataURI, "data:") {
		rest := strings.TrimPrefix(dataURI, "data:")
		if idx := strings.IndexAny(rest, ";,"); idx > 0 {
			if mime := strings.TrimSpace(rest[:idx]); mime != "" {
				return mime
			}
		}
	}
	return "image/png"
}

type commandCodeUsagePayload struct {
	InputTokens       int `json:"inputTokens"`
	CachedInputTokens int `json:"cachedInputTokens"`
	OutputTokens      int `json:"outputTokens"`
	ReasoningTokens   int `json:"reasoningTokens"`
	TotalTokens       int `json:"totalTokens"`
	InputTokenDetails *struct {
		CacheReadTokens int `json:"cacheReadTokens"`
	} `json:"inputTokenDetails"`
	OutputTokenDetails *struct {
		TextTokens      int `json:"textTokens"`
		ReasoningTokens int `json:"reasoningTokens"`
	} `json:"outputTokenDetails"`
}

func (u *commandCodeUsagePayload) toTokenUsage() TokenUsage {
	if u == nil {
		return TokenUsage{}
	}
	cached := u.CachedInputTokens
	if cached == 0 && u.InputTokenDetails != nil {
		cached = u.InputTokenDetails.CacheReadTokens
	}
	reasoning := u.ReasoningTokens
	textTok := 0
	if u.OutputTokenDetails != nil {
		if reasoning == 0 {
			reasoning = u.OutputTokenDetails.ReasoningTokens
		}
		textTok = u.OutputTokenDetails.TextTokens
	} else if u.OutputTokens >= reasoning {
		textTok = u.OutputTokens - reasoning
	}
	return TokenUsage{
		InputTokens:       u.InputTokens,
		CachedInputTokens: cached,
		OutputTokens:      u.OutputTokens,
		ReasoningTokens:   reasoning,
		TextTokens:        textTok,
		TotalTokens:       u.TotalTokens,
	}
}

type commandCodeStreamEvent struct {
	Type           string                   `json:"type"`
	ID             string                   `json:"id"`
	Delta          string                   `json:"delta"`
	TextDelta      string                   `json:"textDelta"`
	Text           string                   `json:"text"`
	ToolCallID     string                   `json:"toolCallId"`
	ToolName       string                   `json:"toolName"`
	InputTextDelta string                   `json:"inputTextDelta"`
	ArgsTextDelta  string                   `json:"argsTextDelta"`
	Input          json.RawMessage          `json:"input"`
	Args           json.RawMessage          `json:"args"`
	FinishReason   string                   `json:"finishReason"`
	Usage          *commandCodeUsagePayload `json:"usage"`
	TotalUsage     *commandCodeUsagePayload `json:"totalUsage"`
	ErrorText      string                   `json:"errorText"`
	Error          json.RawMessage          `json:"error"`
	Message        string                   `json:"message"`
}

func parseCommandCodeNDJSON(r io.Reader, onDelta func(text string) error) (*ChatResult, bool, error) {
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)

	var contentBuf strings.Builder
	var finishReason string
	var usage TokenUsage
	hasContent := false
	streamedToCaller := false
	filter := newStreamMarkupFilter(func(clean string) error {
		contentBuf.WriteString(clean)
		if onDelta != nil {
			streamedToCaller = true
			return onDelta(clean)
		}
		return nil
	})

	toolOrder := make([]string, 0)
	toolMap := make(map[string]*ToolCall)
	ensureTool := func(id, name string) *ToolCall {
		if id == "" {
			id = fmt.Sprintf("call_%d", len(toolOrder))
		}
		tc, ok := toolMap[id]
		if !ok {
			tc = &ToolCall{ID: id, Type: "function"}
			toolMap[id] = tc
			toolOrder = append(toolOrder, id)
		}
		if name != "" {
			tc.Function.Name = name
		}
		return tc
	}

	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		if strings.HasPrefix(line, "data:") {
			line = strings.TrimSpace(strings.TrimPrefix(line, "data:"))
			if line == "" || line == "[DONE]" {
				if line == "[DONE]" {
					break
				}
				continue
			}
		}

		var ev commandCodeStreamEvent
		if err := json.Unmarshal([]byte(line), &ev); err != nil {
			continue
		}

		switch ev.Type {
		case "text-delta":
			text := firstNonEmpty(ev.Delta, ev.TextDelta, ev.Text)
			if text == "" {
				continue
			}
			hasContent = true
			if err := filter.Write(text); err != nil {
				return nil, streamedToCaller, err
			}

		case "reasoning-delta":
			hasContent = true

		case "tool-input-start":
			hasContent = true
			id := firstNonEmpty(ev.ToolCallID, ev.ID)
			ensureTool(id, ev.ToolName)

		case "tool-input-delta":
			id := firstNonEmpty(ev.ToolCallID, ev.ID)
			delta := firstNonEmpty(ev.InputTextDelta, ev.Delta, ev.ArgsTextDelta)
			if delta == "" {
				continue
			}
			hasContent = true
			tc := ensureTool(id, ev.ToolName)
			tc.Function.Arguments += delta

		case "tool-call":
			hasContent = true
			id := firstNonEmpty(ev.ToolCallID, ev.ID)
			tc := ensureTool(id, ev.ToolName)
			rawInput := ev.Input
			if len(bytes.TrimSpace(rawInput)) == 0 {
				rawInput = ev.Args
			}
			if tc.Function.Arguments == "" || (!json.Valid([]byte(tc.Function.Arguments)) && len(bytes.TrimSpace(rawInput)) > 0) {
				tc.Function.Arguments = normalizeToolCallInput(rawInput)
			}

		case "finish-step":
			if fr := mapCommandCodeFinishReason(ev.FinishReason); fr != "" {
				finishReason = fr
			}
			if ev.Usage != nil {
				usage = ev.Usage.toTokenUsage()
			}

		case "finish":
			hasContent = true
			if fr := mapCommandCodeFinishReason(ev.FinishReason); fr != "" {
				finishReason = fr
			}
			if ev.TotalUsage != nil {
				usage = ev.TotalUsage.toTokenUsage()
			} else if ev.Usage != nil {
				usage = ev.Usage.toTokenUsage()
			}

		case "error":
			errMsg := extractCommandCodeEventError(ev)
			if !hasContent {
				status := parseCommandCodeErrorStatus(errMsg)
				return nil, streamedToCaller, &commandCodeError{Status: status, Message: errMsg}
			}
			return nil, streamedToCaller, fmt.Errorf("commandcode stream error: %s", errMsg)
		}
	}

	if err := scanner.Err(); err != nil {
		return nil, streamedToCaller, fmt.Errorf("membaca stream commandcode: %w", err)
	}
	if err := filter.Flush(); err != nil {
		return nil, streamedToCaller, err
	}

	var toolCalls []ToolCall
	if len(toolOrder) > 0 {
		toolCalls = make([]ToolCall, 0, len(toolOrder))
		for _, id := range toolOrder {
			tc := *toolMap[id]
			if tc.Function.Arguments == "" {
				tc.Function.Arguments = "{}"
			}
			toolCalls = append(toolCalls, tc)
		}
		if finishReason == "" || finishReason == "stop" {
			finishReason = "tool_calls"
		}
	}

	rawBuf := contentBuf.String()
	postDSML := ContainsDSMLMarkup(rawBuf)
	cleaned, postLeaked, postSample := SanitizeModelText(rawBuf)
	dsmlLeaked := filter.DSMLLeaked() || postDSML
	leaked := filter.Leaked() || postLeaked || dsmlLeaked
	sample := filter.LeakedSample()
	if sample == "" {
		sample = postSample
	}

	return &ChatResult{
		Content:      cleaned,
		ToolCalls:    toolCalls,
		FinishReason: finishReason,
		Usage:        usage,
		MarkupLeaked: leaked,
		DSMLLeaked:   dsmlLeaked,
		LeakedSample: sample,
	}, streamedToCaller, nil
}

func normalizeToolCallInput(raw json.RawMessage) string {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return "{}"
	}
	if trimmed[0] == '"' {
		var unquoted string
		if err := json.Unmarshal(trimmed, &unquoted); err == nil {
			if strings.TrimSpace(unquoted) == "" {
				return "{}"
			}
			return unquoted
		}
	}
	return string(trimmed)
}

func mapCommandCodeFinishReason(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "tool-calls", "tool_calls":
		return "tool_calls"
	case "length", "max-tokens", "max_tokens":
		return "length"
	case "content-filter", "content_filter":
		return "content_filter"
	case "stop", "end-turn", "end_turn":
		return "stop"
	default:
		return ""
	}
}

func extractCommandCodeEventError(ev commandCodeStreamEvent) string {
	if s := strings.TrimSpace(ev.ErrorText); s != "" {
		return s
	}
	if len(bytes.TrimSpace(ev.Error)) > 0 {
		var asStr string
		if json.Unmarshal(ev.Error, &asStr) == nil && strings.TrimSpace(asStr) != "" {
			return strings.TrimSpace(asStr)
		}
		var asObj struct {
			Message string `json:"message"`
			Error   string `json:"error"`
		}
		if json.Unmarshal(ev.Error, &asObj) == nil {
			if s := firstNonEmpty(asObj.Message, asObj.Error); s != "" {
				return s
			}
		}
		return strings.TrimSpace(string(ev.Error))
	}
	if s := strings.TrimSpace(ev.Message); s != "" {
		return s
	}
	return "unknown commandcode error"
}

func extractCommandCodeHTTPMessage(body []byte) string {
	var parsed struct {
		Error   json.RawMessage `json:"error"`
		Message string          `json:"message"`
	}
	if json.Unmarshal(body, &parsed) == nil {
		if msg := extractCommandCodeEventError(commandCodeStreamEvent{
			Error:   parsed.Error,
			Message: parsed.Message,
		}); msg != "" && msg != "unknown commandcode error" {
			return msg
		}
	}
	msg := strings.TrimSpace(string(body))
	if len(msg) > 200 {
		msg = msg[:200]
	}
	if msg == "" {
		return "empty upstream error"
	}
	return msg
}

// parseCommandCodeErrorStatus memetakan pesan error stream awal CommandCode ke HTTP status asli.
func parseCommandCodeErrorStatus(msg string) int {
	lower := strings.ToLower(msg)
	switch {
	case strings.Contains(lower, "401"),
		strings.Contains(lower, "unauthorized"),
		strings.Contains(lower, "invalid api key"),
		strings.Contains(lower, "invalid token"),
		strings.Contains(lower, "authentication"),
		strings.Contains(lower, "expired token"):
		return http.StatusUnauthorized
	case strings.Contains(lower, "402"),
		strings.Contains(lower, "payment required"),
		strings.Contains(lower, "insufficient credit"),
		strings.Contains(lower, "insufficient balance"),
		strings.Contains(lower, "billing"),
		strings.Contains(lower, "subscription required"):
		return http.StatusPaymentRequired
	case strings.Contains(lower, "403"),
		strings.Contains(lower, "forbidden"),
		strings.Contains(lower, "access denied"),
		strings.Contains(lower, "permission denied"),
		strings.Contains(lower, "not allowed"),
		strings.Contains(lower, "suspended"):
		return http.StatusForbidden
	case strings.Contains(lower, "404"),
		strings.Contains(lower, "not found"),
		strings.Contains(lower, "unknown model"),
		strings.Contains(lower, "does not exist"):
		return http.StatusNotFound
	case strings.Contains(lower, "429"),
		strings.Contains(lower, "rate limit"),
		strings.Contains(lower, "too many requests"),
		strings.Contains(lower, "throttl"),
		strings.Contains(lower, "quota exceeded"):
		return http.StatusTooManyRequests
	case strings.Contains(lower, "502"),
		strings.Contains(lower, "bad gateway"):
		return http.StatusBadGateway
	case strings.Contains(lower, "504"),
		strings.Contains(lower, "gateway timeout"),
		strings.Contains(lower, "timed out"):
		return http.StatusGatewayTimeout
	default:
		return http.StatusServiceUnavailable
	}
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if v != "" {
			return v
		}
	}
	return ""
}
