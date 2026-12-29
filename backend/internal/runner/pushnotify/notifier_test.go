package pushnotify

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"sync/atomic"
	"testing"

	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/service"
)

type stubPushRepo struct {
	repository.WebPushRepository
}

func (stubPushRepo) EnsureSchema(context.Context) error { return nil }
func (stubPushRepo) ListActiveByUser(_ context.Context, _ string, _ int) ([]model.WebPushSubscription, error) {
	return nil, nil
}

func TestPushNotifierHandles400BurstWithoutDrop(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	n := New(stubPushRepo{}, nil, nil, nil, logger, 8)

	var nativeDelivered atomic.Int32
	n.SetNativeAlertSink(func(_ context.Context, _ string, _ service.WebPushPayload) {
		nativeDelivered.Add(1)
	})

	const total = 400
	for i := 0; i < total; i++ {
		n.Enqueue(Job{
			UserID:     fmt.Sprintf("user-%d", i),
			MessageKey: fmt.Sprintf("push-%d", i),
			Kind:       KindEntry,
			Build: func(_ context.Context) service.WebPushPayload {
				return service.WebPushPayload{Title: "Sinyal Baru", Body: "XAUUSD"}
			},
		})
	}
	n.Close()

	if got := n.DroppedCount(); got != 0 {
		t.Fatalf("DroppedCount() = %d, ingin 0 untuk burst %d pesan", got, total)
	}
	if got := int(nativeDelivered.Load()); got != total {
		t.Fatalf("nativeDelivered = %d, ingin %d", got, total)
	}
}
