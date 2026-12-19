package assistant

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"time"
)

// ClientConfig mengatur koneksi ke provider LLM (OpenAI-compatible/9router atau CommandCode).
type ClientConfig struct {
	Provider           string
	BaseURL            string
	APIKey             string
	CommandCodeVersion string
	Timeout            time.Duration
}

// ChatRequest adalah permintaan ke provider LLM.
type ChatRequest struct {
	Model       string
	Messages    []ChatMessage
	Tools       []ToolDefinition
	Temperature *float64
	MaxTokens   int
	SessionID   string
}

// ChatResult adalah hasil lengkap satu putaran LLM (teks dan/atau tool_calls).
type ChatResult struct {
	Content      string
	ToolCalls    []ToolCall
	FinishReason string
	Usage        TokenUsage
	MarkupLeaked bool
	DSMLLeaked   bool
	LeakedSample string
}

// LLMClient mendefinisikan kontrak panggilan model OpenAI-compatible.
type LLMClient interface {
	Complete(ctx context.Context, req ChatRequest) (*ChatResult, error)
	Stream(ctx context.Context, req ChatRequest, onDelta func(text string) error) (*ChatResult, error)
}

type openAIClient struct {
	baseURL    string
	apiKey     string
	httpClient *http.Client
}

// NewClient memilih implementasi LLMClient sesuai cfg.Provider
// ("openai" default, "commandcode" / "cmc" untuk CommandCode CLI).
func NewClient(cfg ClientConfig) LLMClient {
	switch strings.ToLower(strings.TrimSpace(cfg.Provider)) {
	case "commandcode", "cmc":
		return NewCommandCodeClient(cfg)
	default:
		return NewOpenAIClient(cfg)
	}
}

// NewOpenAIClient membuat klien OpenAI-compatible untuk 9router.
func NewOpenAIClient(cfg ClientConfig) LLMClient {
	timeout := cfg.Timeout
	if timeout <= 0 {
		timeout = 90 * time.Second
	}
	return &openAIClient{
		baseURL:    strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/"),
		apiKey:     strings.TrimSpace(cfg.APIKey),
		httpClient: &http.Client{Timeout: timeout},
	}
}

type openAIWireMessage struct {
	Role       string     `json:"role"`
	Content    any        `json:"content"`
	ToolCalls  []ToolCall `json:"tool_calls,omitempty"`
	ToolCallID string     `json:"tool_call_id,omitempty"`
	Name       string     `json:"name,omitempty"`
}

func encodeOpenAIMessages(msgs []ChatMessage) []openAIWireMessage {
	out := make([]openAIWireMessage, 0, len(msgs))
	for _, m := range msgs {
		var content any = m.Content
		if len(m.Images) > 0 {
			parts := make([]any, 0, 1+len(m.Images))
			if m.Content != "" {
				parts = append(parts, map[string]any{"type": "text", "text": m.Content})
			}
			for _, img := range m.Images {
				if strings.TrimSpace(img.DataURI) == "" {
					continue
				}
				parts = append(parts, map[string]any{
					"type":      "image_url",
					"image_url": map[string]any{"url": img.DataURI},
				})
			}
			content = parts
		}
		out = append(out, openAIWireMessage{
			Role:       m.Role,
			Content:    content,
			ToolCalls:  m.ToolCalls,
			ToolCallID: m.ToolCallID,
			Name:       m.Name,
		})
	}
	return out
}

type openAIPayload struct {
	Model       string              `json:"model"`
	Messages    []openAIWireMessage `json:"messages"`
	Tools       []ToolDefinition    `json:"tools,omitempty"`
	ToolChoice  string              `json:"tool_choice,omitempty"`
	Temperature *float64            `json:"temperature,omitempty"`
	MaxTokens   int                 `json:"max_tokens,omitempty"`
	Stream      bool                `json:"stream"`
}

func (c *openAIClient) endpoint() string {
	if strings.HasSuffix(c.baseURL, "/chat/completions") {
		return c.baseURL
	}
	return c.baseURL + "/chat/completions"
}

func (c *openAIClient) Complete(ctx context.Context, req ChatRequest) (*ChatResult, error) {
	payload := openAIPayload{
		Model:       req.Model,
		Messages:    encodeOpenAIMessages(req.Messages),
		Tools:       req.Tools,
		Temperature: req.Temperature,
		MaxTokens:   req.MaxTokens,
		Stream:      false,
	}
	if len(req.Tools) > 0 {
		payload.ToolChoice = "auto"
	}

	raw, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("menyusun payload LLM: %w", err)
	}

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, c.endpoint(), bytes.NewReader(raw))
	if err != nil {
		return nil, fmt.Errorf("membuat permintaan LLM: %w", err)
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Authorization", "Bearer "+c.apiKey)

	resp, err := c.httpClient.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("menghubungi 9router: %w", err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil, fmt.Errorf("membaca respons LLM: %w", err)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, parseUpstreamError(resp.StatusCode, body)
	}

	var parsed struct {
		Choices []struct {
			Message struct {
				Content   string     `json:"content"`
				ToolCalls []ToolCall `json:"tool_calls"`
			} `json:"message"`
			FinishReason string `json:"finish_reason"`
		} `json:"choices"`
		Usage *struct {
			PromptTokens        int `json:"prompt_tokens"`
			CompletionTokens    int `json:"completion_tokens"`
			TotalTokens         int `json:"total_tokens"`
			PromptTokensDetails *struct {
				CachedTokens int `json:"cached_tokens"`
			} `json:"prompt_tokens_details"`
			CompletionTokensDetails *struct {
				ReasoningTokens int `json:"reasoning_tokens"`
			} `json:"completion_tokens_details"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return nil, fmt.Errorf("mengurai JSON respons LLM: %w", err)
	}
	if len(parsed.Choices) == 0 {
		return nil, errors.New("respons LLM tidak memiliki choices")
	}

	var usage TokenUsage
	if parsed.Usage != nil {
		usage.InputTokens = parsed.Usage.PromptTokens
		usage.OutputTokens = parsed.Usage.CompletionTokens
		usage.TotalTokens = parsed.Usage.TotalTokens
		if parsed.Usage.PromptTokensDetails != nil {
			usage.CachedInputTokens = parsed.Usage.PromptTokensDetails.CachedTokens
		}
		if parsed.Usage.CompletionTokensDetails != nil {
			usage.ReasoningTokens = parsed.Usage.CompletionTokensDetails.ReasoningTokens
			if usage.OutputTokens >= usage.ReasoningTokens {
				usage.TextTokens = usage.OutputTokens - usage.ReasoningTokens
			}
		} else {
			usage.TextTokens = usage.OutputTokens
		}
	}

	ch := parsed.Choices[0]
	dsmlLeaked := ContainsDSMLMarkup(ch.Message.Content)
	cleaned, leaked, sample := SanitizeModelText(ch.Message.Content)
	return &ChatResult{
		Content:      cleaned,
		ToolCalls:    ch.Message.ToolCalls,
		FinishReason: ch.FinishReason,
		Usage:        usage,
		MarkupLeaked: leaked || dsmlLeaked,
		DSMLLeaked:   dsmlLeaked,
		LeakedSample: sample,
	}, nil
}

func (c *openAIClient) Stream(ctx context.Context, req ChatRequest, onDelta func(text string) error) (*ChatResult, error) {
	payload := openAIPayload{
		Model:       req.Model,
		Messages:    encodeOpenAIMessages(req.Messages),
		Tools:       req.Tools,
		Temperature: req.Temperature,
		MaxTokens:   req.MaxTokens,
		Stream:      true,
	}
	if len(req.Tools) > 0 {
		payload.ToolChoice = "auto"
	}

	raw, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("menyusun payload stream LLM: %w", err)
	}

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, c.endpoint(), bytes.NewReader(raw))
	if err != nil {
		return nil, fmt.Errorf("membuat permintaan stream LLM: %w", err)
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Accept", "text/event-stream")
	httpReq.Header.Set("Authorization", "Bearer "+c.apiKey)

	resp, err := c.httpClient.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("menghubungi 9router stream: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		return nil, parseUpstreamError(resp.StatusCode, body)
	}

	// Bila upstream tidak mengembalikan SSE (mis. JSON tunggal dari proxy),
	// tangani secara defensif agar tetap berhasil.
	ct := strings.ToLower(resp.Header.Get("Content-Type"))
	if strings.Contains(ct, "application/json") {
		body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
		if err != nil {
			return nil, fmt.Errorf("membaca respons JSON stream fallback: %w", err)
		}
		var parsed struct {
			Choices []struct {
				Message struct {
					Content   string     `json:"content"`
					ToolCalls []ToolCall `json:"tool_calls"`
				} `json:"message"`
				FinishReason string `json:"finish_reason"`
			} `json:"choices"`
		}
		if err := json.Unmarshal(body, &parsed); err != nil {
			return nil, fmt.Errorf("mengurai JSON fallback stream: %w", err)
		}
		if len(parsed.Choices) == 0 {
			return nil, errors.New("respons LLM fallback tidak memiliki choices")
		}
		ch := parsed.Choices[0]
		cleaned, leaked, sample := SanitizeModelText(ch.Message.Content)
		if cleaned != "" && onDelta != nil {
			if err := onDelta(cleaned); err != nil {
				return nil, err
			}
		}
		return &ChatResult{
			Content:      cleaned,
			ToolCalls:    ch.Message.ToolCalls,
			FinishReason: ch.FinishReason,
			MarkupLeaked: leaked,
			LeakedSample: sample,
		}, nil
	}

	return parseSSEStream(resp.Body, onDelta)
}

type streamToolCallChunk struct {
	Index    int    `json:"index"`
	ID       string `json:"id"`
	Type     string `json:"type"`
	Function struct {
		Name      string `json:"name"`
		Arguments string `json:"arguments"`
	} `json:"function"`
}

func parseSSEStream(r io.Reader, onDelta func(text string) error) (*ChatResult, error) {
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 0, 64*1024), 2*1024*1024)

	var contentBuf strings.Builder
	var finishReason string
	toolMap := make(map[int]*ToolCall)
	filter := newStreamMarkupFilter(func(clean string) error {
		contentBuf.WriteString(clean)
		if onDelta != nil {
			return onDelta(clean)
		}
		return nil
	})

	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, ":") {
			continue
		}
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		data := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if data == "" {
			continue
		}
		if data == "[DONE]" {
			break
		}

		var chunk struct {
			Error *struct {
				Message string `json:"message"`
			} `json:"error"`
			Choices []struct {
				Delta struct {
					Content   string                `json:"content"`
					ToolCalls []streamToolCallChunk `json:"tool_calls"`
				} `json:"delta"`
				FinishReason string `json:"finish_reason"`
			} `json:"choices"`
		}
		if err := json.Unmarshal([]byte(data), &chunk); err != nil {
			// Abaikan chunk ping/metadata non-standar yang bukan JSON valid.
			continue
		}
		if chunk.Error != nil && chunk.Error.Message != "" {
			return nil, fmt.Errorf("9router error: %s", chunk.Error.Message)
		}
		if len(chunk.Choices) == 0 {
			continue
		}

		ch := chunk.Choices[0]
		if ch.FinishReason != "" {
			finishReason = ch.FinishReason
		}
		if ch.Delta.Content != "" {
			if err := filter.Write(ch.Delta.Content); err != nil {
				return nil, err
			}
		}
		for _, tc := range ch.Delta.ToolCalls {
			acc, exists := toolMap[tc.Index]
			if !exists {
				acc = &ToolCall{Type: "function"}
				toolMap[tc.Index] = acc
			}
			if tc.ID != "" {
				acc.ID = tc.ID
			}
			if tc.Type != "" {
				acc.Type = tc.Type
			}
			if tc.Function.Name != "" {
				acc.Function.Name += tc.Function.Name
			}
			if tc.Function.Arguments != "" {
				acc.Function.Arguments += tc.Function.Arguments
			}
		}
	}
	if err := scanner.Err(); err != nil {
		return nil, fmt.Errorf("membaca stream LLM: %w", err)
	}
	if err := filter.Flush(); err != nil {
		return nil, err
	}

	var toolCalls []ToolCall
	if len(toolMap) > 0 {
		indices := make([]int, 0, len(toolMap))
		for idx := range toolMap {
			indices = append(indices, idx)
		}
		sort.Ints(indices)
		toolCalls = make([]ToolCall, 0, len(indices))
		for _, idx := range indices {
			tc := *toolMap[idx]
			if tc.Type == "" {
				tc.Type = "function"
			}
			toolCalls = append(toolCalls, tc)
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
		MarkupLeaked: leaked,
		DSMLLeaked:   dsmlLeaked,
		LeakedSample: sample,
	}, nil
}

func parseUpstreamError(status int, body []byte) error {
	var errResp struct {
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
		Message string `json:"message"`
	}
	msg := ""
	if json.Unmarshal(body, &errResp) == nil {
		if errResp.Error.Message != "" {
			msg = errResp.Error.Message
		} else if errResp.Message != "" {
			msg = errResp.Message
		}
	}
	if msg == "" {
		msg = strings.TrimSpace(string(body))
		if len(msg) > 200 {
			msg = msg[:200]
		}
	}
	return fmt.Errorf("upstream LLM status %d: %s", status, msg)
}
