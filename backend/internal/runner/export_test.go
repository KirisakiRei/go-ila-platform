package runner

import "ila/backend/internal/broker"

// SetClientForTest menyuntikkan klien broker tiruan ke cache sesi saat pengujian.
func (s *Service) SetClientForTest(accountID string, client broker.Client) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.clients[accountID] = client
}
