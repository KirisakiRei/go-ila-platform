package runner

import (
	"context"
	"sync"
	"testing"
	"time"
)

// TestSignalQueueMendahulukanSiap memastikan sinyal siap entry keluar lebih
// dulu walau status WAIT_* dimasukkan lebih awal. Inilah inti perbaikan:
// sebelumnya status WAIT_* memblokir sinyal siap entry di belakangnya.
func TestSignalQueueMendahulukanSiap(t *testing.T) {
	q := newSignalQueue(8)

	var urutan []string
	var mu sync.Mutex
	catat := func(nama string) func() {
		return func() {
			mu.Lock()
			urutan = append(urutan, nama)
			mu.Unlock()
		}
	}

	// WAIT masuk lebih dulu, siap entry menyusul - persis pola engine.
	if !q.push(PrioritasMenunggu, catat("wait-1")) {
		t.Fatal("push wait-1 ditolak")
	}
	if !q.push(PrioritasMenunggu, catat("wait-2")) {
		t.Fatal("push wait-2 ditolak")
	}
	if !q.push(PrioritasSiap, catat("siap-1")) {
		t.Fatal("push siap-1 ditolak")
	}

	ctx, cancel := context.WithCancel(context.Background())
	selesai := make(chan struct{})
	svc := &Service{}
	go func() {
		defer close(selesai)
		svc.jalankanAntrean(ctx, q, 1)
	}()

	// Tunggu ketiga pekerjaan selesai.
	batas := time.After(3 * time.Second)
	for {
		mu.Lock()
		n := len(urutan)
		mu.Unlock()
		if n == 3 {
			break
		}
		select {
		case <-batas:
			t.Fatalf("hanya %d pekerjaan selesai", n)
		case <-time.After(5 * time.Millisecond):
		}
	}
	cancel()
	<-selesai

	if urutan[0] != "siap-1" {
		t.Fatalf("urutan = %v, ingin siap-1 didahulukan", urutan)
	}
}

// TestSignalQueueMenolakSaatPenuh memastikan antrean tidak menahan pemanggil.
// Stream engine harus tetap terbaca walau pemrosesan tertinggal.
func TestSignalQueueMenolakSaatPenuh(t *testing.T) {
	q := newSignalQueue(2)

	if !q.push(PrioritasSiap, func() {}) {
		t.Fatal("push pertama harus diterima")
	}
	if !q.push(PrioritasSiap, func() {}) {
		t.Fatal("push kedua harus diterima")
	}
	if q.push(PrioritasSiap, func() {}) {
		t.Fatal("push ketiga harus ditolak saat penuh")
	}

	siap, tunggu, dibuang := q.stats()
	if siap != 2 || tunggu != 0 || dibuang != 1 {
		t.Fatalf("stats = %d/%d/%d, ingin 2/0/1", siap, tunggu, dibuang)
	}
}

// TestSignalQueueBerhentiBersih memastikan pekerja tidak tertinggal ketika
// Runner berhenti: pop harus terbangun dan mengembalikan false.
func TestSignalQueueBerhentiBersih(t *testing.T) {
	q := newSignalQueue(4)

	selesai := make(chan struct{})
	go func() {
		defer close(selesai)
		if _, ok := q.pop(); ok {
			t.Error("pop harus false setelah antrean dihentikan")
		}
	}()

	// Beri kesempatan pop menunggu, lalu hentikan.
	time.Sleep(20 * time.Millisecond)
	q.hentikan()

	select {
	case <-selesai:
	case <-time.After(2 * time.Second):
		t.Fatal("pop tidak terbangun saat antrean dihentikan")
	}
}

// TestSignalWorkersIsolateILA2FromILA3Flood membuktikan bahwa seluruh pekerja
// ILA 3.0 yang macet tidak pernah menahan eksekusi antrean ILA 2.0.
func TestSignalWorkersIsolateILA2FromILA3Flood(t *testing.T) {
	svc := &Service{
		antreanILA2: newSignalQueue(16),
		antreanILA3: newSignalQueue(16),
	}
	ctx, cancel := context.WithCancel(context.Background())
	workersDone := make(chan struct{})
	go func() {
		defer close(workersDone)
		svc.RunSignalWorkers(ctx)
	}()

	// Penuhi seluruh worker ILA 3.0 dengan pekerjaan yang menahan worker.
	releaseILA3 := make(chan struct{})
	ila3Started := make(chan struct{}, SignalWorkers)
	q3, lane3 := svc.antreanUntuk("ila-3.0")
	if lane3 != strategyLaneILA3 {
		t.Fatalf("lane = %q, ingin %q", lane3, strategyLaneILA3)
	}
	for i := 0; i < SignalWorkers+4; i++ {
		idx := i
		q3.push(PrioritasSiap, func() {
			if idx < SignalWorkers {
				ila3Started <- struct{}{}
			}
			<-releaseILA3
		})
	}
	for i := 0; i < SignalWorkers; i++ {
		select {
		case <-ila3Started:
		case <-time.After(2 * time.Second):
			t.Fatal("worker ILA 3.0 tidak mulai")
		}
	}

	// Dorong sinyal ke lane ILA 2.0: wajib langsung selesai meski ILA 3.0 macet total.
	ila2Done := make(chan struct{})
	q2, lane2 := svc.antreanUntuk("ila-2.0")
	if lane2 != strategyLaneILA2 {
		t.Fatalf("lane = %q, ingin %q", lane2, strategyLaneILA2)
	}
	q2.push(PrioritasSiap, func() { close(ila2Done) })

	select {
	case <-ila2Done:
	case <-time.After(300 * time.Millisecond):
		close(releaseILA3)
		cancel()
		t.Fatal("sinyal ILA 2.0 ikut tertahan oleh banjir/macet di lane ILA 3.0")
	}

	close(releaseILA3)
	cancel()
	select {
	case <-workersDone:
	case <-time.After(2 * time.Second):
		t.Fatal("RunSignalWorkers tidak berhenti bersih")
	}
}
