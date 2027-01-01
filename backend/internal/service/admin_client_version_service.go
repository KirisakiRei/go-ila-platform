package service

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
)

const mobileSessionOnlineWindow = 15 * time.Minute

// AdminClientVersionService menyusun rekap massal versi klien (Desktop, MT5 EA,
// Mobile Android) agar admin dapat memantau pengguna yang belum memperbarui aplikasi.
type AdminClientVersionService interface {
	Report(ctx context.Context, query dto.AdminClientVersionQuery) (*dto.AdminClientVersionsResponse, dto.PaginationMeta, error)
}

type adminClientVersionService struct {
	repo         repository.AdminClientVersionRepository
	downloadsDir string
	clock        func() time.Time

	manifestMu         sync.RWMutex
	manifestCache      map[string]connectorManifestEntry
	manifestCacheUntil time.Time
}

// NewAdminClientVersionService membuat layanan rekap versi klien untuk panel admin.
func NewAdminClientVersionService(repo repository.AdminClientVersionRepository, downloadsDir string) AdminClientVersionService {
	return &adminClientVersionService{
		repo:         repo,
		downloadsDir: strings.TrimSpace(downloadsDir),
		clock:        func() time.Time { return time.Now().UTC() },
	}
}

func (s *adminClientVersionService) Report(
	ctx context.Context,
	query dto.AdminClientVersionQuery,
) (*dto.AdminClientVersionsResponse, dto.PaginationMeta, error) {
	now := s.clock()
	latest := s.readLatestVersions(now)

	connectors, err := s.repo.ListConnectorVersions(ctx)
	if err != nil {
		return nil, dto.PaginationMeta{}, err
	}
	mobileRows, err := s.repo.ListActiveAppSessions(ctx, now)
	if err != nil {
		return nil, dto.PaginationMeta{}, err
	}

	all := make([]dto.AdminClientVersionItem, 0, len(connectors)+len(mobileRows))

	for _, c := range connectors {
		clientType := normalizeAdminClientType(c.ClientType)
		if clientType == "" {
			continue
		}
		latestVer := latestForClientType(latest, clientType)
		curVer := strings.TrimSpace(c.ClientVersion)
		managedVPS := strings.Contains(strings.ToLower(curVer), "-vps")
		outdated := isVersionBelowLatest(curVer, latestVer)
		online := !c.LastHeartbeatAt.IsZero() && now.Sub(c.LastHeartbeatAt) <= model.ConnectorLeaseTTL

		var lastSeen *time.Time
		if !c.LastHeartbeatAt.IsZero() {
			t := c.LastHeartbeatAt.UTC()
			lastSeen = &t
		}

		all = append(all, dto.AdminClientVersionItem{
			Source:         "connector",
			ClientType:     clientType,
			UserID:         c.UserID,
			UserEmail:      c.UserEmail,
			UserName:       c.UserName,
			AccountID:      c.BrokerAccountID,
			AccountLabel:   c.AccountLabel,
			BrokerServer:   c.BrokerServer,
			DeviceName:     c.DeviceName,
			CurrentVersion: curVer,
			LatestVersion:  latestVer,
			Outdated:       outdated,
			ManagedVPS:     managedVPS,
			Online:         online,
			LastSeenAt:     lastSeen,
		})
	}

	// Deduplikasi sesi mobile per (user_id, device) agar login ulang tidak menggandakan baris.
	seenMobile := make(map[string]struct{}, len(mobileRows))
	for _, m := range mobileRows {
		deviceKey := strings.TrimSpace(m.DeviceID)
		if deviceKey == "" {
			deviceKey = strings.TrimSpace(m.DeviceLabel)
		}
		if deviceKey == "" {
			deviceKey = m.SessionID
		}
		dedupKey := m.UserID + "|" + deviceKey
		if _, dup := seenMobile[dedupKey]; dup {
			continue
		}
		seenMobile[dedupKey] = struct{}{}

		latestVer := latest.AndroidAPK
		curVer := strings.TrimSpace(m.AppVersion)
		outdated := isVersionBelowLatest(curVer, latestVer)
		online := !m.LastSeenAt.IsZero() && now.Sub(m.LastSeenAt) <= mobileSessionOnlineWindow

		var lastSeen *time.Time
		if !m.LastSeenAt.IsZero() {
			t := m.LastSeenAt.UTC()
			lastSeen = &t
		}

		deviceName := strings.TrimSpace(m.DeviceLabel)
		if deviceName == "" {
			deviceName = "Android APK"
		}

		all = append(all, dto.AdminClientVersionItem{
			Source:         "mobile_session",
			ClientType:     "android",
			UserID:         m.UserID,
			UserEmail:      m.UserEmail,
			UserName:       m.UserName,
			DeviceName:     deviceName,
			CurrentVersion: curVer,
			LatestVersion:  latestVer,
			Outdated:       outdated,
			Online:         online,
			LastSeenAt:     lastSeen,
		})
	}

	// Hitung ringkasan per tipe dari keseluruhan data (sebelum filter).
	summaryMap := map[string]*dto.ClientVersionTypeSummary{
		"desktop": {ClientType: "desktop", LatestVersion: latest.DesktopWin},
		"mt5_ea":  {ClientType: "mt5_ea", LatestVersion: latest.MT5EA},
		"mt4_ea":  {ClientType: "mt4_ea", LatestVersion: latest.MT4EA},
		"android": {ClientType: "android", LatestVersion: latest.AndroidAPK},
	}
	var totalOutdated, totalUpToDate, totalOnline int
	for _, item := range all {
		bucket, ok := summaryMap[item.ClientType]
		if !ok {
			continue
		}
		bucket.Total++
		if item.Outdated {
			bucket.Outdated++
			totalOutdated++
		} else {
			bucket.UpToDate++
			totalUpToDate++
		}
		if item.Online {
			bucket.Online++
			totalOnline++
		}
	}

	// Filter sesuai permintaan admin.
	wantType := normalizeAdminClientType(query.ClientType)
	wantStatus := strings.ToLower(strings.TrimSpace(query.Status))
	wantSearch := strings.ToLower(strings.TrimSpace(query.Search))

	filtered := make([]dto.AdminClientVersionItem, 0, len(all))
	for _, item := range all {
		if wantType != "" && item.ClientType != wantType {
			continue
		}
		if wantStatus == "outdated" && !item.Outdated {
			continue
		}
		if wantStatus == "up_to_date" && item.Outdated {
			continue
		}
		if query.OnlineOnly && !item.Online {
			continue
		}
		if wantSearch != "" && !matchesClientVersionSearch(item, wantSearch) {
			continue
		}
		filtered = append(filtered, item)
	}

	// Urutkan: yang belum update selalu di atas, lalu online, lalu paling baru aktif.
	sort.SliceStable(filtered, func(i, j int) bool {
		a, b := filtered[i], filtered[j]
		if a.Outdated != b.Outdated {
			return a.Outdated
		}
		if a.Online != b.Online {
			return a.Online
		}
		at := time.Time{}
		if a.LastSeenAt != nil {
			at = *a.LastSeenAt
		}
		bt := time.Time{}
		if b.LastSeenAt != nil {
			bt = *b.LastSeenAt
		}
		if !at.Equal(bt) {
			return at.After(bt)
		}
		return a.UserEmail < b.UserEmail
	})

	pq := query.Pagination.Normalized()
	meta := dto.NewPaginationMeta(pq, int64(len(filtered)))
	start := pq.Offset()
	var pageItems []dto.AdminClientVersionItem
	if start >= len(filtered) {
		pageItems = []dto.AdminClientVersionItem{}
	} else {
		end := start + pq.PerPage
		if end > len(filtered) {
			end = len(filtered)
		}
		pageItems = filtered[start:end]
	}

	res := &dto.AdminClientVersionsResponse{
		Latest: latest,
		Summary: []dto.ClientVersionTypeSummary{
			*summaryMap["desktop"],
			*summaryMap["mt5_ea"],
			*summaryMap["mt4_ea"],
			*summaryMap["android"],
		},
		TotalClients:  len(all),
		TotalOutdated: totalOutdated,
		TotalUpToDate: totalUpToDate,
		TotalOnline:   totalOnline,
		Items:         pageItems,
	}
	return res, meta, nil
}

func (s *adminClientVersionService) readLatestVersions(now time.Time) dto.ClientVersionLatest {
	if s.downloadsDir == "" {
		return dto.ClientVersionLatest{}
	}
	s.manifestMu.RLock()
	if s.manifestCache != nil && now.Before(s.manifestCacheUntil) {
		cached := s.manifestCache
		s.manifestMu.RUnlock()
		return extractLatestFromManifest(cached)
	}
	s.manifestMu.RUnlock()

	raw, err := os.ReadFile(filepath.Join(s.downloadsDir, "manifest.json"))
	if err != nil {
		return dto.ClientVersionLatest{}
	}
	var parsed map[string]connectorManifestEntry
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return dto.ClientVersionLatest{}
	}

	s.manifestMu.Lock()
	s.manifestCache = parsed
	s.manifestCacheUntil = now.Add(60 * time.Second)
	s.manifestMu.Unlock()
	return extractLatestFromManifest(parsed)
}

func extractLatestFromManifest(m map[string]connectorManifestEntry) dto.ClientVersionLatest {
	return dto.ClientVersionLatest{
		DesktopWin: strings.TrimSpace(m["desktop_win"].Version),
		MT5EA:      strings.TrimSpace(m["mt5_ea"].Version),
		MT4EA:      strings.TrimSpace(m["mt4_ea"].Version),
		AndroidAPK: strings.TrimSpace(m["android_apk"].Version),
	}
}

func normalizeAdminClientType(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "desktop", "desktop_win":
		return "desktop"
	case "mt5_ea", "ea":
		return "mt5_ea"
	case "mt4_ea":
		return "mt4_ea"
	case "android", "android_apk", "mobile":
		return "android"
	default:
		return ""
	}
}

func latestForClientType(latest dto.ClientVersionLatest, clientType string) string {
	switch clientType {
	case "desktop":
		return latest.DesktopWin
	case "mt5_ea":
		return latest.MT5EA
	case "mt4_ea":
		return latest.MT4EA
	case "android":
		return latest.AndroidAPK
	default:
		return ""
	}
}

// isVersionBelowLatest membandingkan versi aktual terhadap manifest terbaru
// (termasuk terminal "-vps" agar admin tetap mengetahui slot VPS yang tertinggal).
func isVersionBelowLatest(current, latest string) bool {
	latest = strings.TrimSpace(latest)
	if latest == "" {
		return false
	}
	current = strings.TrimSpace(current)
	if current == "" {
		return true
	}
	pc := parseConnectorSemver(current)
	pl := parseConnectorSemver(latest)
	for i := 0; i < 3; i++ {
		if pc[i] != pl[i] {
			return pc[i] < pl[i]
		}
	}
	return false
}

func matchesClientVersionSearch(item dto.AdminClientVersionItem, q string) bool {
	for _, field := range []string{
		item.UserEmail,
		item.UserName,
		item.AccountLabel,
		item.BrokerServer,
		item.DeviceName,
		item.CurrentVersion,
	} {
		if strings.Contains(strings.ToLower(field), q) {
			return true
		}
	}
	return false
}
