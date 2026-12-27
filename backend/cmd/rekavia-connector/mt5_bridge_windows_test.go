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
