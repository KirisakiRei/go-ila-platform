# Asal kode `ila-strategy/ila3`

Folder `ila3/` adalah **salinan mandiri** aturan trading **New ILA 3.0 (v1)** (Quarterly Theory + SSMT + CISD, 2 timeframe). Sumbernya:

| Hal | Nilai |
|---|---|
| Repo asal | `go-trade` (engine live `engine3`, VPS 1) |
| Path asal | `pkg/ila3` |
| Commit SHA | `2d6080f1e86a3aee447f5cc5dfea4c5b35a9a554` |
| Versi aturan | `ila-3.0-v3.2.0` |
| Acuan dokumen | `go-trade/New ILA 3.0/*.md` (termasuk 4 klarifikasi RnD: 1A, 2A, 3A, 4A) |
| Disalin pada | 2026-12-27 |

## Pemisahan dari ILA 2.0

Paket `ila3` terpisah sepenuhnya dari `ila` (ILA 2.0) dan hanya memakai `ila-strategy/indicators` untuk tipe `Candle`. Verifikasi keselarasan dilakukan lewat skrip terpisah:

```bash
bash scripts/cek-ila3-strategy.sh
```

Untuk menyalin ulang setelah aturan ILA 3.0 berubah di `go-trade/pkg/ila3`:

```bash
bash scripts/cek-ila3-strategy.sh --salin
```
