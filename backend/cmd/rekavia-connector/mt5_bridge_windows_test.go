//go:build windows

package main

import (
	"testing"
)

func TestMT5BridgeRecordHeartbeatUsesBrokerPingAndEAKeys(t *testing.T) {
	b := &mt5Bridge{
		peers: make(map[string]*mt5LivePeer),
	}
	req := &mt5BridgeReq{
		DeviceName: "MT5-123456",
		Path:       "/api/v1/connector/heartbeat",
		Body:       `{"device_name":"MT5-123456","broker_login":"123456","broker_server":"Exness-MT5Real","currency":"USD","latency_ms":27,"balance":5000.25,"equity":5012.50,"open_positions_count":2}`,
	}

	b.recordHeartbeat(req)

	p, ok := b.peers["MT5-123456"]
	if !ok {
		t.Fatal("peer MT5-123456 tidak tercatat")
	}
	if p.Login != "123456" {
		t.Fatalf("Login = %q, want 123456", p.Login)
	}
	if p.Server != "Exness-MT5Real" {
		t.Fatalf("Server = %q, want Exness-MT5Real", p.Server)
	}
	if p.LatencyMS != 27 {
		t.Fatalf("LatencyMS = %d, want 27 (ping broker EA)", p.LatencyMS)
	}
	if p.OpenCount != 2 {
		t.Fatalf("OpenCount = %d, want 2", p.OpenCount)
	}
}

func TestMT5BridgeRecognizesMT4PeerInActiveStatuses(t *testing.T) {
	b := &mt5Bridge{
		peers: make(map[string]*mt5LivePeer),
	}
	b.recordHeartbeat(&mt5BridgeReq{
		DeviceID:   "mt4-778899-ABCD",
		DeviceName: "MT4-778899",
		Path:       "/api/v1/connector/heartbeat",
		Body:       `{"device_name":"MT4-778899","broker_login":"778899","broker_server":"Exness-Real15","currency":"USD","latency_ms":19,"balance":1000,"equity":1005,"open_positions_count":1}`,
	})

	statuses := b.ActiveStatuses()
	if len(statuses) != 1 {
		t.Fatalf("ActiveStatuses len=%d, want 1", len(statuses))
	}
	if statuses[0].BrokerType != "mt4" || statuses[0].ID != "mt4:MT4-778899" {
		t.Fatalf("status MT4 tidak sesuai: %+v", statuses[0])
	}
}
