package telegram

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestSendPhotoAndFallbackAndEditReplyMarkup(t *testing.T) {
	t.Run("sendPhoto multipart berhasil", func(t *testing.T) {
		var gotPath, gotCT string
		var gotBody string
		c := NewClient(Config{BotToken: "tok", MinInterval: 1}, nil)
		c.http = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
			gotPath = r.URL.Path
			gotCT = r.Header.Get("Content-Type")
			b, _ := io.ReadAll(r.Body)
			gotBody = string(b)
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(strings.NewReader(`{"ok":true,"result":{"message_id":42}}`)),
				Header:     make(http.Header),
			}, nil
		})}

		msgID, err := c.SendMessageReturningID(context.Background(), "123", Message{
			Text:      "<b>BUY · XAUUSD</b>",
			Photo:     []byte{0x89, 'P', 'N', 'G'},
			PhotoName: "chart.png",
			Buttons:   [][]InlineButton{{{Text: "⚡ Eksekusi", CallbackData: "a:tok1"}}},
		})
		if err != nil || msgID != 42 {
			t.Fatalf("msgID=%d err=%v", msgID, err)
		}
		if !strings.HasSuffix(gotPath, "/sendPhoto") || !strings.HasPrefix(gotCT, "multipart/form-data;") {
			t.Fatalf("unexpected path=%q ct=%q", gotPath, gotCT)
		}
		if !strings.Contains(gotBody, "BUY · XAUUSD") || !strings.Contains(gotBody, "a:tok1") {
			t.Fatalf("multipart payload missing caption or markup: %s", gotBody)
		}
	})

	t.Run("sendPhoto gagal fallback ke sendMessage", func(t *testing.T) {
		var paths []string
		c := NewClient(Config{BotToken: "tok", MinInterval: 1}, nil)
		c.http = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
			paths = append(paths, r.URL.Path)
			if strings.HasSuffix(r.URL.Path, "/sendPhoto") {
				return &http.Response{
					StatusCode: http.StatusBadRequest,
					Body:       io.NopCloser(strings.NewReader(`{"ok":false,"description":"bad photo"}`)),
					Header:     make(http.Header),
				}, nil
			}
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(strings.NewReader(`{"ok":true,"result":{"message_id":99}}`)),
				Header:     make(http.Header),
			}, nil
		})}

		msgID, err := c.SendMessageReturningID(context.Background(), "123", Message{
			Text:  "fallback text",
			Photo: []byte{1, 2, 3},
		})
		if err != nil || msgID != 99 {
			t.Fatalf("fallback gagal: msgID=%d err=%v", msgID, err)
		}
		if len(paths) != 2 || !strings.HasSuffix(paths[0], "/sendPhoto") || !strings.HasSuffix(paths[1], "/sendMessage") {
			t.Fatalf("unexpected paths: %v", paths)
		}
	})

	t.Run("EditMessageReplyMarkup kirim endpoint tepat", func(t *testing.T) {
		var gotPath, gotBody string
		c := NewClient(Config{BotToken: "tok", MinInterval: 1}, nil)
		c.http = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
			gotPath = r.URL.Path
			b, _ := io.ReadAll(r.Body)
			gotBody = string(b)
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(strings.NewReader(`{"ok":true}`)),
				Header:     make(http.Header),
			}, nil
		})}

		err := c.EditMessageReplyMarkup(context.Background(), "123", 42, TombolStatusSinyal("⌛ Kedaluwarsa", CallbackNoopExpired))
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if !strings.HasSuffix(gotPath, "/editMessageReplyMarkup") || !strings.Contains(gotBody, CallbackNoopExpired) {
			t.Fatalf("unexpected path=%q body=%s", gotPath, gotBody)
		}
	})
}
