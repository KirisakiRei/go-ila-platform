package service

import (
	"context"
	"errors"
	"net"
	"testing"
)

func TestValidateExternalBrokerURL(t *testing.T) {
	orig := lookupBrokerIPs
	t.Cleanup(func() { lookupBrokerIPs = orig })

	resolved := map[string][]net.IP{
		"trader-api.match-trader.com": {net.ParseIP("93.184.216.34")},
		"rebind-loopback.example":     {net.ParseIP("127.0.0.1")},
		"rebind-private.example":      {net.ParseIP("93.184.216.34"), net.ParseIP("172.18.0.2")},
		"rebind-imds.example":         {net.ParseIP("169.254.169.254")},
	}
	lookupBrokerIPs = func(_ context.Context, host string) ([]net.IP, error) {
		ips, ok := resolved[host]
		if !ok {
			return nil, errors.New("no such host")
		}
		return ips, nil
	}

	cases := []struct {
		name    string
		raw     string
		wantErr bool
	}{
		{name: "kosong memakai default", raw: "", wantErr: false},
		{name: "domain publik sah", raw: "https://trader-api.match-trader.com", wantErr: false},
		{name: "skema http ditolak", raw: "http://trader-api.match-trader.com", wantErr: true},
		{name: "localhost ditolak", raw: "https://localhost", wantErr: true},
		{name: "ip loopback literal ditolak", raw: "https://127.0.0.1", wantErr: true},
		{name: "ip metadata literal ditolak", raw: "https://169.254.169.254", wantErr: true},
		{name: "dns mengarah ke loopback ditolak", raw: "https://rebind-loopback.example", wantErr: true},
		{name: "dns mengarah ke jaringan docker ditolak", raw: "https://rebind-private.example", wantErr: true},
		{name: "dns mengarah ke metadata aws ditolak", raw: "https://rebind-imds.example", wantErr: true},
		{name: "dns gagal resolve ditolak", raw: "https://tidak-ada.example", wantErr: true},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := validateExternalBrokerURL(tc.raw)
			if tc.wantErr && err == nil {
				t.Fatalf("url %q seharusnya ditolak", tc.raw)
			}
			if !tc.wantErr && err != nil {
				t.Fatalf("url %q seharusnya lolos, dapat error: %v", tc.raw, err)
			}
		})
	}
}
