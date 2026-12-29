package notify

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"sync/atomic"
	"testing"

	"ila/backend/internal/model"
	"ila/backend/internal/telegram"
)

type stubUsers struct{ calls atomic.Int32 }

func (s *stubUsers) FindUserByID(_ context.Context, _ string) (*model.User, error) {
	s.calls.Add(1)
	// NotifyEnabled=false memutus delivery tanpa menyentuh HTTP Telegram,
	// cukup untuk menguji kapasitas antrean & worker pada burst 400 pesan.
	return &model.User{NotifyEnabled: false}, nil
}

type stubClaims struct{}

func (stubClaims) ClaimMessage(_ context.Context, _, _, _ string) (bool, error) { return true, nil }
func (stubClaims) MarkMessageSent(_ context.Context, _ string) error            { return nil }
func (stubClaims) MarkMessageFailed(_ context.Context, _, _ string) error       { return nil }

func TestNotifierHandles400BurstWithoutDrop(t *testing.T) {
	users := &stubUsers{}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	tg := telegram.NewClient(telegram.Config{BotToken: "dummy-token"}, logger)
	n := New(users, stubClaims{}, tg, nil, logger, 6)

	const total = 400
	for i := 0; i < total; i++ {
		n.Enqueue(fmt.Sprintf("user-%d", i), fmt.Sprintf("msg-%d", i), func(chatID string) telegram.Message {
			return telegram.Message{Text: "test:" + chatID}
		})
	}
	n.Close()

	if got := n.DroppedCount(); got != 0 {
		t.Fatalf("DroppedCount() = %d, ingin 0 untuk burst %d pesan", got, total)
	}
	if got := int(users.calls.Load()); got != total {
		t.Fatalf("total diproses = %d, ingin %d", got, total)
	}
}
