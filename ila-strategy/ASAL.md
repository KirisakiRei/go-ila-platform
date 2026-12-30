# Asal kode `ila-strategy`

Folder ini adalah **salinan** aturan trading ILA 2.0. Sumbernya:

| Hal | Nilai |
|---|---|
| Repo asal | `go-trade` (engine live, VPS 1) |
| Path asal | `pkg/ila` dan `pkg/indicators` |
| Commit SHA | `1daaab8e41714b543ff07a6c4fca923362d9ba4b` |
| Tanggal commit | 2026-12-31 |
| Judul commit | feat(ila): enforce CISD SL anchor retention, open level for Model 3, and instant legacy rollback toggle (v2.4.0) |
| Disalin pada | 2026-12-31 |

## Mengapa disalin, bukan diimpor

`pkg/ila` hanya bergantung pada `pkg/indicators` — dua paket murni tanpa
database, gRPC, maupun jaringan. Namun `go-trade` adalah module terpisah yang
tidak dipublikasikan, sehingga mengimpornya langsung akan memaksa build
platform membutuhkan kredensial jaringan. Salinan di dalam repo membuat build
Docker tetap mandiri.

## Konsekuensi yang harus dijaga

Ada **dua salinan** kode yang sama di dua repo. Bila salah satu diubah dan yang
lain tidak, hasil backtest tidak lagi mencerminkan engine live — dan tidak ada
yang akan menyadarinya sampai angkanya meleset.

Aturan yang wajib diikuti:

1. Setiap perubahan aturan ILA 2.0 **wajib disalin ke dua tempat**.
2. Naikkan `Version` di `version.go` setelah menyalin perubahan.
3. Jalankan `scripts/cek-ila-strategy.sh` sebelum commit untuk memastikan
   keduanya masih identik.
4. Perbarui commit SHA di berkas ini setiap kali menyalin ulang.

## Berkas uji

Berkas `*_test.go` **ikut disalin** dan lulus di module ini (`go test ./...`
bersih). Uji itu menjadi jaring pengaman: bila kelak ada yang mengubah aturan
di sini tanpa sengaja, uji akan menangkapnya.

Satu catatan: uji di sini hanya menguji paket `ila` dan `indicators` secara
mandiri. Di `go-trade` sebagian uji menyentuh paket lain (`internal/service`,
feed pasar), dan bagian itu memang tidak ikut — bukan kehilangan, karena
module ini sengaja tidak tahu soal feed maupun database.
