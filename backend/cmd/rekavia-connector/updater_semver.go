package main

import (
	"strconv"
	"strings"
)

const desktopAppVersion = "1.5.1"

type connectorManifestResponse struct {
	Data struct {
		DesktopWin *desktopManifestEntry `json:"desktop_win"`
		MT5EA      *desktopManifestEntry `json:"mt5_ea"`
		MT4EA      *desktopManifestEntry `json:"mt4_ea"`
	} `json:"data"`
}

type desktopManifestEntry struct {
	Version     string `json:"version"`
	SHA256      string `json:"sha256"`
	SizeBytes   int64  `json:"size_bytes"`
	DownloadURL string `json:"download_url"`
	Notes       string `json:"notes"`
}

type desktopUpdateState struct {
	CurrentVersion string `json:"current_version"`
	LatestVersion  string `json:"latest_version,omitempty"`
	Notes          string `json:"notes,omitempty"`
	Status         string `json:"status"` // idle | checking | downloading | ready | up_to_date | error
	Progress       int    `json:"progress"`
	Error          string `json:"error,omitempty"`
}

// compareSemver membandingkan dua versi semver ("1.2.0" vs "1.1.9").
// Mengembalikan >0 bila a > b, <0 bila a < b, dan 0 bila setara.
func compareSemver(a, b string) int {
	pa := parseSemverParts(a)
	pb := parseSemverParts(b)
	for i := 0; i < 3; i++ {
		if pa[i] != pb[i] {
			if pa[i] > pb[i] {
				return 1
			}
			return -1
		}
	}
	return 0
}

func parseSemverParts(raw string) [3]int {
	s := strings.TrimSpace(strings.TrimPrefix(strings.ToLower(raw), "v"))
	if idx := strings.IndexAny(s, "-+"); idx >= 0 {
		s = s[:idx]
	}
	parts := strings.Split(s, ".")
	var out [3]int
	for i := 0; i < len(parts) && i < 3; i++ {
		if n, err := strconv.Atoi(strings.TrimSpace(parts[i])); err == nil && n > 0 {
			out[i] = n
		}
	}
	return out
}
