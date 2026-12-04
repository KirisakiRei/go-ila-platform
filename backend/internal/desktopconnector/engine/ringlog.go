package engine

import (
	"fmt"
	"os"
	"sync"
	"time"
)

const (
	maxLogEntries   = 200
	maxLogFileBytes = 5 * 1024 * 1024 // 5 MB
)

// LogEntry adalah satu baris aktivitas konektor untuk tampilan UI lokal.
type LogEntry struct {
	At      time.Time `json:"at"`
	Level   string    `json:"level"`
	Account string    `json:"account,omitempty"`
	Message string    `json:"message"`
}

// RingLog menyimpan maks 200 entri log di RAM (bebas memory leak) dan menulis
// secara opsional ke file log lokal dengan rotasi 5 MB.
type RingLog struct {
	mu       sync.Mutex
	entries  []LogEntry
	filePath string
}

func NewRingLog(filePath string) *RingLog {
	return &RingLog{
		entries:  make([]LogEntry, 0, maxLogEntries),
		filePath: filePath,
	}
}

func (r *RingLog) Add(level, account, msg string) {
	entry := LogEntry{
		At:      time.Now().UTC(),
		Level:   level,
		Account: account,
		Message: msg,
	}

	r.mu.Lock()
	if len(r.entries) >= maxLogEntries {
		copy(r.entries, r.entries[1:])
		r.entries[len(r.entries)-1] = entry
	} else {
		r.entries = append(r.entries, entry)
	}
	path := r.filePath
	r.mu.Unlock()

	if path != "" {
		r.appendFile(path, entry)
	}
}

func (r *RingLog) List() []LogEntry {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]LogEntry, len(r.entries))
	copy(out, r.entries)
	return out
}

func (r *RingLog) appendFile(path string, e LogEntry) {
	if info, err := os.Stat(path); err == nil && info.Size() >= maxLogFileBytes {
		_ = os.Rename(path, path+".1")
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return
	}
	defer f.Close()
	line := fmt.Sprintf("%s [%s] %s %s\n", e.At.Format(time.RFC3339), e.Level, e.Account, e.Message)
	_, _ = f.WriteString(line)
}
