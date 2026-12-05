package connector

import (
	"testing"
	"time"
)

func TestHubBroadcastAlertDeliversAndUnsubscribesCleanly(t *testing.T) {
	hub := NewHub()
	ch, unsub := hub.SubscribeAlerts("user-1")

	want := AlertEvent{
		Title: "XAUUSD · BUY 0.05 lot",
		Body:  "Open 2650.00",
		Level: "success",
		URL:   "/app/posisi",
		Tag:   "pos-1",
	}
	hub.BroadcastAlert("user-1", want)

	select {
	case got := <-ch:
		if got != want {
			t.Fatalf("alert mismatch: got %+v, want %+v", got, want)
		}
	case <-time.After(time.Second):
		t.Fatal("timeout waiting for alert")
	}

	unsub()
	// Broadcast setelah unsub tidak boleh block maupun masuk ke channel.
	hub.BroadcastAlert("user-1", want)
	select {
	case got := <-ch:
		t.Fatalf("unexpected alert after unsubscribe: %+v", got)
	default:
	}
}
