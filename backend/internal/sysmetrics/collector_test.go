package sysmetrics

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestParseProcStatAndCPU(t *testing.T) {
	a, err := parseProcStat(strings.NewReader("cpu  100 0 50 850 0 0 0 0 0 0\ncpu0 50 0 25 425 0 0 0 0 0 0\n"))
	if err != nil {
		t.Fatalf("parseProcStat a: %v", err)
	}
	b, err := parseProcStat(strings.NewReader("cpu  130 0 70 900 0 0 0 0 0 0\n"))
	if err != nil {
		t.Fatalf("parseProcStat b: %v", err)
	}
	// total delta = 100, idle delta = 50 => busy 50.0%
	got := computeCPUPercent(a, b)
	if got != 50.0 {
		t.Fatalf("CPUPercent = %v, ingin 50.0", got)
	}
}

func TestParseProcMeminfo(t *testing.T) {
	raw := `MemTotal:        1024000 kB
MemFree:          102400 kB
MemAvailable:     256000 kB
SwapTotal:        512000 kB
SwapFree:         409600 kB
`
	ms := parseProcMeminfo(strings.NewReader(raw))
	if ms.ramTotalMB != 1000 || ms.ramUsedMB != 750 || ms.ramPercent != 75.0 {
		t.Fatalf("RAM mismatch: %+v", ms)
	}
	if ms.swapTotalMB != 500 || ms.swapUsedMB != 100 {
		t.Fatalf("Swap mismatch: %+v", ms)
	}
}

func TestParseProcLoadavgAndUptime(t *testing.T) {
	l1, l5, l15 := parseProcLoadavg(strings.NewReader("0.42 0.35 0.28 1/128 4321\n"))
	if l1 != 0.42 || l5 != 0.35 || l15 != 0.28 {
		t.Fatalf("load mismatch: %v %v %v", l1, l5, l15)
	}
	up := parseProcUptime(strings.NewReader("86412.55 172000.12\n"))
	if up != 86412 {
		t.Fatalf("uptime = %d, ingin 86412", up)
	}
}

func TestParsePayload(t *testing.T) {
	in := Sample{
		Event:      EventName,
		Node:       "vps1",
		SampledAt:  time.Date(2026, 12, 24, 10, 0, 0, 0, time.UTC),
		CPUPercent: 14.5,
		RAMUsedMB:  280,
		RAMTotalMB: 960,
		RAMPercent: 29.2,
	}
	b, _ := json.Marshal(in)
	got, ok := ParsePayload(b)
	if !ok {
		t.Fatal("seharusnya terbaca sebagai sys.metrics")
	}
	if got.Node != "vps1" || got.CPUPercent != 14.5 {
		t.Fatalf("hasil tidak cocok: %+v", got)
	}

	if _, ok := ParsePayload([]byte(`{"evt":"signal.published","symbol":"XAUUSD"}`)); ok {
		t.Fatal("event log biasa tidak boleh dianggap sys.metrics")
	}
}
