//go:build windows

package main

import (
	"strings"
	"testing"
)

func TestUTF16LEDecodeAndCommonIniPreservesEncryptedWebRequest(t *testing.T) {
	sample := "[Common]\r\nLogin=680526\r\nServer=FTTrading-Server\r\n\r\n" +
		"[Experts]\r\nAllowDllImport=0\r\nEnabled=0\r\nWebRequest=1\r\n" +
		"WebRequestUrl=A9A0CAE3061D60BE30CAE621F63906049188B9CFFF1648A633\r\n"

	encoded := encodeUTF16LEBOM(sample)
	decoded := decodeTextAuto(encoded)

	login, server, enabled := parseCommonIni(decoded)
	if login != "680526" || server != "FTTrading-Server" || enabled {
		t.Fatalf("unexpected parseCommonIni: login=%q server=%q enabled=%v", login, server, enabled)
	}

	updated := ensureCommonIniExpertsEnabled(decoded)
	login2, server2, enabled2 := parseCommonIni(updated)
	if login2 != "680526" || server2 != "FTTrading-Server" || !enabled2 {
		t.Fatalf("expected enabled=true after update: login=%q server=%q enabled=%v", login2, server2, enabled2)
	}
	if !strings.Contains(updated, "WebRequestUrl=A9A0CAE3061D60BE30CAE621F63906049188B9CFFF1648A633") {
		t.Fatalf("encrypted WebRequestUrl was modified or dropped:\n%s", updated)
	}
}

func TestExtractSymbolFromChart(t *testing.T) {
	raw := encodeUTF16LEBOM("<chart>\r\nid=13399\r\nsymbol=XAUUSD.raw\r\nperiod_size=15\r\n</chart>\r\n")
	if got := extractSymbolFromChart(decodeTextAuto(raw)); got != "XAUUSD.raw" {
		t.Fatalf("want XAUUSD.raw, got %q", got)
	}
}

func TestParseBridgeRequestSecurityBoundary(t *testing.T) {
	valid := "POST\nhttps://rekavia.com\n/api/v1/connector/heartbeat\nrkv_secret_token_1234\ndev-1\nMT5-680526\n5000\n{\"login\":680526}"
	req, err := parseBridgeRequest([]byte(valid), "rekavia.com")
	if err != nil {
		t.Fatalf("expected valid bridge request, got err: %v", err)
	}
	if req.Method != "POST" || req.DeviceName != "MT5-680526" || req.TimeoutMS != 5000 {
		t.Fatalf("unexpected parsed request: %+v", req)
	}

	cases := []struct {
		name string
		raw  string
	}{
		{"untrusted host", "POST\nhttps://evil.example\n/api/v1/connector/heartbeat\nrkv_secret_token_1234\ndev\nMT5\n5000\n{}"},
		{"plain http remote", "POST\nhttp://rekavia.com\n/api/v1/connector/heartbeat\nrkv_secret_token_1234\ndev\nMT5\n5000\n{}"},
		{"non connector path", "GET\nhttps://rekavia.com\n/api/v1/accounts\nrkv_secret_token_1234\ndev\nMT5\n5000\n"},
		{"path traversal", "GET\nhttps://rekavia.com\n/api/v1/connector/../accounts\nrkv_secret_token_1234\ndev\nMT5\n5000\n"},
		{"disallowed method", "DELETE\nhttps://rekavia.com\n/api/v1/connector/heartbeat\nrkv_secret_token_1234\ndev\nMT5\n5000\n{}"},
	}
	for _, tc := range cases {
		if _, err := parseBridgeRequest([]byte(tc.raw), "rekavia.com"); err == nil {
			t.Fatalf("case %q should be rejected", tc.name)
		}
	}
}
