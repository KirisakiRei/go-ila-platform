package legal

import (
	"fmt"
	"strings"
)

// Draft adalah isi baku versi 1 setiap dokumen. Disimpan di kode agar
// penerbitan awal tidak bergantung pada data manual, lalu boleh dikembangkan
// admin lewat CMS sebagai versi baru.
type Draft struct {
	Slug            string
	Title           string
	BodyMD          string
	RequireReaccept bool
}

// Drafts mengembalikan lima dokumen versi 1.
func Drafts() []Draft {
	return []Draft{
		{
			Slug:            SlugTOS,
			Title:           Title(SlugTOS),
			RequireReaccept: false,
			BodyMD:          strings.TrimSpace(termsOfService),
		},
		{
			Slug:            SlugPrivacy,
			Title:           Title(SlugPrivacy),
			RequireReaccept: false,
			BodyMD:          strings.TrimSpace(privacyPolicy),
		},
		{
			Slug:            SlugRisk,
			Title:           Title(SlugRisk),
			RequireReaccept: false,
			BodyMD:          strings.TrimSpace(riskDisclaimer),
		},
		{
			Slug:            SlugRefund,
			Title:           Title(SlugRefund),
			RequireReaccept: false,
			BodyMD:          strings.TrimSpace(refundPolicy),
		},
		{
			Slug:            SlugFairUse,
			Title:           Title(SlugFairUse),
			RequireReaccept: false,
			BodyMD:          strings.TrimSpace(fairUsePolicy),
		},
	}
}

// DraftBySlug mengembalikan draf satu dokumen.
func DraftBySlug(slug string) (Draft, bool) {
	for _, draft := range Drafts() {
		if draft.Slug == slug {
			return draft, true
		}
	}
	return Draft{}, false
}

// ContactLine menyusun baris kontak yang dipakai beberapa dokumen.
func ContactLine(email string) string {
	if email == "" {
		email = "support@ilatrading.com"
	}
	return fmt.Sprintf("Pertanyaan mengenai dokumen ini dapat dikirim ke %s.", email)
}

const termsOfService = `
Ketentuan ini mengatur hubungan hukum antara Anda sebagai pengguna dan Imaginary Liquidity sebagai penyelenggara layanan. Bacalah dokumen ini dengan saksama sebelum membuat akun, menghubungkan akun broker, atau menggunakan layanan kami.

| Penyelenggara | Layanan | Kontak & Jam Layanan |
|---|---|---|
| Imaginary Liquidity, Indonesia · ilatrading.com | Platform analisis likuiditas & otomasi eksekusi trading | support@ilatrading.com · Senin–Jumat, 09:00–17:00 WIB |

## 1. Definisi

1. **Layanan** adalah platform perangkat lunak berbasis web dan konektor lokal (MT5 EA, Desktop Windows, dan Android) yang menyediakan analisis teknikal berdasarkan metode Imaginary Liquidity, notifikasi sinyal, jurnal eksekusi, serta fitur eksekusi order sesuai konfigurasi Anda.
2. **Sinyal** adalah informasi bahwa kondisi teknikal tertentu terpenuhi pada suatu instrumen, disertai rencana harga Entry, Stop Loss (SL), Take Profit (TP), dan rasio Risk-to-Reward (RR).
3. **Akun Broker** adalah akun trading milik Anda pada pialang atau broker pihak ketiga yang Anda hubungkan sendiri ke Layanan.
4. **Langganan** adalah hak akses menggunakan Layanan selama periode tertentu sesuai paket yang aktif.
5. **Penyelenggara** adalah Imaginary Liquidity, Indonesia sebagai penyedia Layanan.

## 2. Ruang Lingkup Layanan

Layanan menyediakan pembacaan struktur pasar, pemberitahuan sinyal, pencatatan jurnal eksekusi, dan pada paket yang mendukung, eksekusi order manual maupun otomatis beserta manajemen posisi (seperti Auto Break Even dan Trailing SL) sesuai aturan risiko yang Anda tetapkan.

> [!penting] Batas Peran Penyelenggara
> Imaginary Liquidity tidak bertindak sebagai pialang, tidak menyediakan jasa kustodian, tidak menghimpun atau mengelola dana Anda, dan tidak bertindak sebagai penasihat keuangan. Dana trading sepenuhnya berada di Akun Broker atas nama Anda.

## 3. Bukan Nasihat Keuangan

Seluruh sinyal, analisis, grafik, dan respons Asisten ILA AI disediakan semata-mata sebagai alat bantu analisis teknikal berbasis aturan umum. Informasi tersebut bukan rekomendasi investasi pribadi dan tidak memperhitungkan profil keuangan masing-masing pengguna. Keputusan untuk membuka, mengubah, atau menutup posisi sepenuhnya merupakan tanggung jawab Anda.

## 4. Risiko Trading

Perdagangan Forex, komoditas, indeks, dan aset kripto dengan leverage mengandung risiko kerugian tinggi yang dapat melebihi modal awal. Ketentuan risiko diatur secara terperinci dalam Disclaimer Risiko Trading yang menjadi bagian tidak terpisahkan dari Syarat & Ketentuan ini.

## 5. Kewajiban Pengguna

Selama menggunakan Layanan, Anda menyatakan dan menjamin bahwa:

1. Akun Broker yang Anda hubungkan adalah milik Anda sendiri atau Anda memiliki kewenangan sah secara tertulis untuk menggunakannya.
2. Informasi akun dan kredensial koneksi yang Anda berikan adalah benar dan sah.
3. Anda menjaga kerahasiaan kata sandi, kode autentikasi dua faktor (2FA), kode cadangan, serta token konektor lokal milik Anda.
4. Anda mematuhi hukum dan ketentuan broker yang berlaku di yurisdiksi Anda.
5. Anda memahami cara kerja paket, profil risiko, serta mode eksekusi Manual maupun Otomatis yang Anda aktifkan.

> [!perhatian] Akun Milik Pihak Lain
> Menghubungkan Akun Broker milik orang lain tanpa izin sah merupakan pelanggaran berat yang dapat berakibat pemblokiran akun segera tanpa pengembalian dana.

## 6. Larangan Penggunaan

Pengguna dilarang melakukan tindakan berikut:

1. Menyebarluaskan, meneruskan ke grup atau kanal publik, maupun menjual kembali Sinyal tanpa izin tertulis dari Penyelenggara.
2. Membagikan satu akun Langganan untuk digunakan bersama oleh beberapa orang.
3. Membuat akun ganda untuk menyalahgunakan paket gratis, undangan, atau voucher promo.
4. Melakukan manipulasi pembayaran atau klaim pembayaran palsu.
5. Membebani infrastruktur sistem secara tidak wajar atau mencoba mengakses data pengguna lain tanpa izin.
6. Menggunakan Layanan untuk aktivitas yang melanggar hukum.

## 7. Biaya, Pembayaran, dan Pengembalian Dana

Biaya Langganan mengikuti tarif paket yang tercantum saat transaksi dilakukan. Biaya spread, komisi, dan swap dari broker sepenuhnya berada di luar biaya Langganan. Ketentuan pengembalian dana diatur secara khusus pada Kebijakan Pengembalian Dana.

## 8. Penangguhan dan Pemblokiran Akun

Penyelenggara berhak menangguhkan atau memblokir akun apabila ditemukan pelanggaran terhadap Syarat & Ketentuan, Kebijakan Penggunaan Wajar, penyalahgunaan sistem, atau kewajiban pembayaran yang tidak dipenuhi.

> [!catatan] Pemberitahuan & Keberatan
> Setiap tindakan penangguhan atau pemblokiran disertai alasan yang disampaikan melalui email terdaftar. Anda dapat mengajukan keberatan melalui support@ilatrading.com untuk ditinjau kembali.

## 9. Batas Tanggung Jawab

Sejauh diperbolehkan oleh hukum yang berlaku, Penyelenggara tidak bertanggung jawab atas kerugian finansial maupun non-finansial yang timbul dari keputusan trading Anda, volatilitas pasar, slippage, perubahan spread, gangguan broker pihak ketiga, maupun kegagalan perangkat atau koneksi internet lokal Anda.

Pemeliharaan terjadwal atau gangguan teknis dapat menahan pengiriman order baru sementara waktu, sedangkan posisi yang sudah terbuka tetap berada di bawah pengelolaan broker Anda.

## 10. Hak Kekayaan Intelektual

Seluruh perangkat lunak, metodologi, tampilan antarmuka, konektor, dan dokumentasi di dalam Layanan dilindungi oleh hukum hak kekayaan intelektual. Langganan memberi Anda lisensi terbatas, non-eksklusif, dan tidak dapat dialihkan untuk penggunaan pribadi selama masa aktif.

## 11. Perubahan Ketentuan

Penyelenggara dapat memperbarui Syarat & Ketentuan ini dari waktu ke waktu. Setiap perubahan akan diterbitkan sebagai versi baru dengan tanggal berlaku yang jelas. Jika perubahan menyangkut hak atau kewajiban material, Anda akan diminta menyetujui versi terbaru untuk melanjutkan penggunaan fitur terkait.

## 12. Penghentian Layanan

Anda dapat menghentikan perpanjangan Langganan kapan saja melalui dashboard. Akses paket berbayar tetap aktif hingga akhir periode yang telah dibayar.

## 13. Hukum yang Berlaku dan Penyelesaian Sengketa

Syarat & Ketentuan ini tunduk pada hukum Republik Indonesia. Setiap perselisihan akan diupayakan terlebih dahulu melalui musyawarah secara kekeluargaan. Apabila tidak tercapai kesepakatan, penyelesaian dilakukan melalui jalur hukum yang berlaku di Republik Indonesia.

## 14. Kontak

Pertanyaan terkait Syarat & Ketentuan ini dapat dikirimkan melalui email ke support@ilatrading.com.
`

const privacyPolicy = `
Kebijakan ini menjelaskan jenis data yang dikumpulkan Imaginary Liquidity saat Anda menggunakan situs, dashboard, dan konektor kami, tujuan penggunaannya, masa penyimpanan, serta hak Anda atas data tersebut.

| Penyelenggara | Layanan | Kontak Privasi & Jam Layanan |
|---|---|---|
| Imaginary Liquidity, Indonesia · ilatrading.com | Platform analisis likuiditas & otomasi eksekusi trading | support@ilatrading.com · Senin–Jumat, 09:00–17:00 WIB |

## 1. Ruang Lingkup

Kebijakan ini berlaku untuk situs web, dashboard akun, saluran notifikasi, serta Konektor Lokal (MT5 EA, Desktop Windows, dan Android) milik Imaginary Liquidity. Kebijakan ini tidak mencakup pemrosesan data oleh broker pihak ketiga tempat Anda menyimpan dana; silakan tinjau kebijakan privasi masing-masing broker.

## 2. Data yang Kami Kumpulkan

Kami hanya mengumpulkan data yang diperlukan untuk mengoperasikan Layanan, mengamankan akun Anda, dan memenuhi kewajiban hukum.

| Kategori | Contoh Data | Tujuan Penggunaan |
|---|---|---|
| Identitas akun | Nama, username, alamat email | Pembuatan akun, autentikasi, dan komunikasi layanan |
| Keamanan akun | Data autentikasi terenkripsi, pengaturan 2FA | Melindungi akun dari akses tidak sah |
| Koneksi broker & konektor | Kredensial koneksi terenkripsi, identitas akun MT5, status koneksi & versi konektor lokal | Menjalankan eksekusi dan proteksi posisi atas perintah Anda |
| Aktivitas & jurnal trading | Sinyal yang diterima, catatan order, posisi, dan hasilnya | Menyajikan Jurnal Eksekusi dan riwayat yang dapat Anda evaluasi |
| Pembayaran | Nomor invoice, nominal, status, referensi pembayaran | Penerbitan tagihan dan kewajiban akuntansi/perpajakan |
| Interaksi dukungan & AI | Pesan dukungan serta pertanyaan yang Anda kirim ke Asisten ILA AI | Menyelesaikan kendala teknis dan memberikan respons bantuan |

> [!catatan] Keamanan Data Pembayaran
> Detail kartu pembayaran atau rekening perbankan Anda diproses langsung oleh penyedia pembayaran resmi dan tidak pernah disimpan di server kami.

## 3. Data yang Tidak Kami Kumpulkan

Kami tidak meminta dan tidak menyimpan nomor kartu kredit/debit, nomor identitas kependudukan (KTP/paspor), data biometrik, daftar kontak atau berkas pribadi di perangkat Anda, maupun dana saldo trading Anda.

## 4. Penggunaan Data

Data Anda digunakan untuk:

1. Mengautentikasi akses dan menjaga keamanan akun.
2. Menyampaikan notifikasi sinyal melalui dashboard dan Telegram.
3. Meneruskan instruksi order serta proteksi posisi ke akun broker melalui koneksi yang Anda aktifkan.
4. Menyusun Jurnal Eksekusi dan riwayat aktivitas akun Anda.
5. Memproses langganan, invoice, dan permintaan pengembalian dana.
6. Mencegah penyalahgunaan layanan dan menjaga stabilitas sistem.

Kami tidak menjual data pribadi Anda dan tidak menggunakannya untuk iklan bertarget pihak ketiga.

## 5. Perlindungan Data

Kata sandi dan kredensial sensitif disimpan menggunakan standar kriptografi dan enkripsi yang aman. Setelah kredensial broker tersimpan, data tersebut tidak ditampilkan kembali kepada pengguna lain maupun staf, dan hanya dipakai untuk menjalankan perintah pada akun yang Anda hubungkan. Akses internal dibatasi sesuai peran dan seluruh tindakan administratif tercatat.

## 6. Pihak Ketiga Pendukung Layanan

Untuk menjalankan operasional Layanan, sebagian data diteruskan secara terbatas kepada mitra pendukung sesuai fungsinya:

| Pihak | Data yang Diteruskan | Tujuan |
|---|---|---|
| Broker Anda | Instruksi order dan parameter manajemen posisi | Eksekusi transaksi pada akun broker Anda |
| Penyedia pembayaran | Nomor invoice, nominal, dan email | Pemrosesan transaksi langganan dan refund |
| Telegram | ID chat dan isi notifikasi sinyal | Pengiriman notifikasi yang Anda aktifkan |
| Penyedia infrastruktur & layanan AI | Data operasional terenkripsi atau prompt pertanyaan AI | Penyelenggaraan server, cadangan data, dan fitur Asisten AI |

## 7. Masa Simpan Data

| Jenis Data | Masa Simpan | Alasan |
|---|---|---|
| Invoice dan catatan pembayaran | 10 tahun | Kewajiban akuntansi dan perpajakan |
| Riwayat sinyal dan jurnal posisi | 1 tahun, lalu dapat diringkas | Evaluasi pengguna dan penyelesaian sengketa |
| Log keamanan dan aktivitas teknis | 30 hari | Pemantauan keamanan dan stabilitas sistem |
| Kredensial koneksi broker | Selama akun broker terhubung | Dihapus begitu Anda memutus akun broker |
| Catatan persetujuan dokumen legal | Selama akun aktif dan setelahnya dalam bentuk ringkas | Bukti versi dokumen yang Anda setujui |

## 8. Hak Anda atas Data Pribadi

Anda dapat mengajukan permintaan terkait data pribadi Anda melalui dashboard atau email support@ilatrading.com:

1. Melihat dan memperbarui data profil akun langsung melalui pengaturan dashboard.
2. Meminta salinan data pribadi yang tersimpan pada akun Anda.
3. Menghentikan notifikasi Telegram kapan saja melalui pengaturan akun atau perintah bot.
4. Meminta penghapusan akun; data pribadi akan dihapus sesuai ketentuan, kecuali catatan transaksi yang wajib disimpan berdasarkan peraturan perpajakan.

## 9. Perubahan Kebijakan Privasi

Kebijakan ini dapat diperbarui sewaktu-waktu dengan nomor versi dan tanggal berlaku terbaru. Untuk perubahan material terkait pemrosesan data pribadi, kami akan memberitahukan Anda melalui dashboard atau email terdaftar.

## 10. Kontak

Pertanyaan, permintaan akses, atau keberatan terkait data pribadi dapat disampaikan melalui support@ilatrading.com.
`

const riskDisclaimer = `
Dokumen ini menguraikan risiko utama yang melekat pada perdagangan instrumen keuangan dan penggunaan perangkat lunak Imaginary Liquidity. Pahami seluruh risiko berikut sebelum menghubungkan akun broker live.

> [!penting] Peringatan Risiko Utama
> Perdagangan Forex, komoditas, indeks, dan aset kripto dengan leverage memiliki risiko kerugian tinggi yang dapat melebihi modal awal Anda. Imaginary Liquidity adalah perangkat lunak analisis dan alat bantu eksekusi, bukan jaminan keuntungan dan bukan nasihat keuangan. Kinerja masa lalu tidak menjamin hasil di masa depan.

## 1. Risiko Pasar dan Volatilitas

Harga instrumen keuangan dapat bergerak sangat cepat akibat rilis berita ekonomi, kebijakan bank sentral, peristiwa geopolitik, dan perubahan likuiditas. Pergerakan tajam atau gap pasar dapat menembus level Stop Loss (SL) maupun target yang telah direncanakan.

## 2. Tidak Ada Jaminan Keuntungan

Metode Imaginary Liquidity (ILA) bekerja berdasarkan aturan analisis teknikal yang objektif, namun tidak ada strategi trading yang menjamin profit di setiap kondisi pasar. Sebagian hari dapat tanpa sinyal valid, dan sebagian setup tetap dapat berakhir pada Stop Loss meskipun seluruh aturan dijalankan dengan benar.

## 3. Risiko Teknis, Konektivitas, dan Pihak Ketiga

Meskipun kami menjaga keandalan sistem sebaik mungkin, perangkat lunak dan jaringan tidak terlepas dari potensi gangguan, termasuk:

1. Keterlambatan atau ketidaklengkapan feed data pasar dari penyedia data.
2. Gangguan jaringan internet, latensi server, atau pemeliharaan sistem terjadwal.
3. Gangguan server, penolakan order, atau pembatasan dari broker pihak ketiga.
4. Untuk pengguna Konektor Lokal (MT5 EA, Desktop Windows, atau Android), eksekusi dan proteksi lokal bergantung pada kestabilan perangkat, aplikasi MetaTrader 5, serta koneksi internet di sisi Anda.

## 4. Slippage dan Perbedaan Harga Eksekusi

Harga eksekusi aktual (fill price) di broker dapat berbeda dari harga saat sinyal diterbitkan akibat slippage, pelebaran spread, likuiditas tipis, atau kecepatan eksekusi broker. Penyelenggara tidak menjamin order selalu terpenuhi tepat pada harga sinyal.

## 5. Tanggung Jawab Penuh atas Posisi Terbuka

Setiap posisi yang terbuka di akun broker sepenuhnya menjadi tanggung jawab Anda. Anda disarankan memantau akun secara berkala langsung di aplikasi broker atau terminal MetaTrader 5 Anda, terutama saat terjadi berita berdampak tinggi atau setelah mengubah pengaturan risiko.

## 6. Batasan Cakupan Pemantauan

Layanan hanya memantau instrumen, timeframe, dan jadwal sesi sesuai paket serta pengaturan aktif Anda. Pergerakan harga pada pair di luar pantauan atau di luar sesi aktif tidak diproses oleh sistem.

## 7. Pengelolaan Modal

Gunakan hanya dana yang siap Anda tanggung risikonya. Hindari menggunakan dana pinjaman, dana kebutuhan pokok, atau dana darurat untuk aktivitas trading ber-leverage.

## 8. Keamanan Akses Pengguna

Keamanan eksekusi bergantung pada kerahasiaan kata sandi, 2FA, dan token koneksi Anda. Segera ganti kata sandi, cabut sesi aktif, dan hubungi support@ilatrading.com apabila Anda menduga terjadi akses tidak sah.

## 9. Aturan Broker dan Akun Prop Firm

Sebelum menghubungkan Akun Broker, periksa aturan broker atau prop firm terkait penggunaan Expert Advisor, eksekusi API, *copy trading*, batas rugi harian, dan aturan rilis berita berdampak tinggi. Ketentuan ini berlaku untuk seluruh platform yang didukung, termasuk MetaTrader 5, cTrader, Match-Trader, dan Crypto Perpetual Futures.

Jika broker atau prop firm membatasi, membekukan, atau membatalkan Akun Broker karena penggunaan EA, API, atau kesamaan transaksi, seluruh kerugian dan sanksi berada di luar tanggung jawab Penyelenggara. Pastikan kepatuhan terhadap aturan broker sebelum mengaktifkan eksekusi otomatis.

## 10. Batas Tanggung Jawab

Sejauh diizinkan oleh hukum yang berlaku, Imaginary Liquidity tidak bertanggung jawab atas kerugian trading, pembatalan atau *breach* akun prop firm, kehilangan peluang profit, maupun kerugian tidak langsung yang timbul dari penggunaan Layanan.

## 11. Pernyataan Pemahaman

Dengan menyetujui dokumen ini, Anda menyatakan memahami bahwa trading mengandung risiko kerugian modal, Layanan tidak menjamin profit, kendala teknis maupun perbedaan harga eksekusi dapat terjadi, dan seluruh keputusan trading berada di bawah tanggung jawab Anda sepenuhnya.

Pertanyaan mengenai dokumen ini dapat dikirimkan ke support@ilatrading.com.
`

const refundPolicy = `
Kebijakan ini mengatur syarat dan prosedur pengembalian dana (refund) untuk langganan berbayar Imaginary Liquidity. Bacalah ketentuan ini sebelum menyelesaikan pembayaran paket.

| Penyelenggara | Dasar Pengembalian Dana | Kontak & Jam Layanan |
|---|---|---|
| Imaginary Liquidity, Indonesia · ilatrading.com | Khusus kendala teknis dari sisi platform | support@ilatrading.com · Senin–Jumat, 09:00–17:00 WIB |

## 1. Prinsip Dasar Pengembalian Dana

Imaginary Liquidity menyediakan paket Free agar Anda dapat mengenal tampilan radar dan alur sinyal sebelum berlangganan paket berbayar.

Pengembalian dana hanya diberikan apabila terjadi kendala teknis atau kegagalan sistem dari sisi platform Imaginary Liquidity, dan tidak pernah didasarkan pada hasil trading Anda.

> [!penting] Khusus Error Platform, Bukan Hasil Trading
> Jika Akun Broker sudah berhasil terhubung dan layanan atau eksekusi sinyal sudah berjalan, pembayaran tidak dapat dikembalikan. Ketentuan ini tetap berlaku jika transaksi mengalami kerugian, slippage, atau drawdown. Pengecualian hanya berlaku jika gangguan layanan total dari server Imaginary Liquidity berlangsung lebih dari 48 jam berturut-turut sesuai tabel di bawah.

## 2. Kondisi yang Memenuhi dan Tidak Memenuhi Syarat

| Situasi | Status Pengembalian Dana |
|---|---|
| Akun broker tidak dapat terhubung atau fitur langganan gagal berjalan akibat error teknis dari sisi platform (dibuktikan bersama tim dukungan) dalam 7 hari sejak pembayaran, dan belum ada eksekusi yang berjalan | Berhak atas pengembalian dana penuh (100%) |
| Gangguan layanan total dari sisi server Imaginary Liquidity lebih dari 48 jam berturut-turut | Ditinjau khusus untuk pengembalian dana proporsional atau perpanjangan masa aktif sesuai kesepakatan |
| Akun broker sudah berhasil terhubung dan/atau layanan atau eksekusi sudah pernah digunakan | Tidak ada pengembalian dana |
| Kerugian trading (loss), terkena Stop Loss, perbedaan harga fill/slippage, atau perubahan preferensi pribadi | Tidak ada pengembalian dana |
| Kendala yang berasal dari sisi broker pihak ketiga, perangkat lokal pengguna mati/offline, atau kesalahan pengaturan risiko oleh pengguna | Tidak ada pengembalian dana |
| Akun ditangguhkan atau diblokir karena pelanggaran Syarat & Ketentuan atau Kebijakan Penggunaan Wajar | Tidak ada pengembalian dana |

## 3. Prosedur Pengajuan

1. Kirim permohonan ke **support@ilatrading.com** dari alamat email terdaftar pada akun Anda.
2. Sertakan nomor invoice, tanggal pembayaran, serta deskripsi dan tangkapan layar kendala teknis yang dialami.
3. Tim dukungan akan melakukan verifikasi teknis bersama Anda untuk memastikan apakah kendala berasal dari sisi platform.
4. Keputusan disampaikan paling lambat 7 hari kerja sejak verifikasi selesai. Apabila disetujui, dana dikembalikan ke metode pembayaran asal sesuai waktu proses penyedia pembayaran.

## 4. Ketentuan Tambahan

1. Nilai pengembalian dihitung berdasarkan nominal yang benar-benar Anda bayarkan setelah potongan voucher atau kredit.
2. Anda dapat menghentikan perpanjangan langganan kapan saja melalui dashboard sebelum periode berikutnya dimulai. Penghentian perpanjangan menghentikan tagihan berikutnya dan tidak otomatis menghasilkan pengembalian dana untuk periode berjalan.

## 5. Kontak

Pengajuan atau pertanyaan mengenai Kebijakan Pengembalian Dana dapat disampaikan ke support@ilatrading.com.
`

const fairUsePolicy = `
Kebijakan ini menetapkan batas penggunaan wajar agar kualitas layanan, kecepatan distribusi sinyal, dan keadilan bagi seluruh pelanggan Imaginary Liquidity tetap terjaga.

| Penyelenggara | Ruang Lingkup | Kontak & Jam Layanan |
|---|---|---|
| Imaginary Liquidity, Indonesia · ilatrading.com | Seluruh akun & paket layanan | support@ilatrading.com · Senin–Jumat, 09:00–17:00 WIB |

## 1. Prinsip Penggunaan Wajar

Setiap akun dan langganan bersifat pribadi untuk satu pengguna. Sinyal, analisis, serta akses konektor yang Anda terima ditujukan bagi akun trading Anda sendiri dan tidak boleh didistribusikan ulang kepada pihak lain.

## 2. Tindakan yang Dilarang

| Tindakan | Contoh Pelanggaran | Sanksi |
|---|---|---|
| Distribusi ulang sinyal | Meneruskan sinyal ke grup, kanal publik, copy-trade massal, atau menjual kembali sinyal tanpa izin tertulis | Pemblokiran permanen |
| Berbagi akun | Satu akun langganan dipakai bersama oleh beberapa orang | Peringatan tertulis, lalu pemblokiran bila berulang |
| Penyalahgunaan akun ganda | Membuat banyak akun untuk mengakali batas paket Free, undangan, atau voucher promo | Penghentian akses akun terkait |
| Akun broker milik pihak lain | Menghubungkan akun broker orang lain tanpa izin sah tertulis | Pemblokiran segera |
| Manipulasi pembayaran | Mengajukan bukti bayar palsu atau penyalahgunaan sengketa pembayaran | Pemblokiran akun dan peninjauan |
| Penyalahgunaan infrastruktur | Permintaan API otomatis berlebihan, scraping, atau mencoba mengganggu stabilitas server | Pembatasan akses hingga pemblokiran |
| Akses tidak sah | Mencoba membaca, mengubah, atau mengambil data pengguna lain | Pemblokiran permanen dan pelaporan hukum |

## 3. Tingkat Pelanggaran dan Penanganan

| Tingkat | Contoh | Penanganan |
|---|---|---|
| Sedang | Indikasi berbagi akses akun antar beberapa pengguna | Peringatan tertulis dan pemutusan sesi aktif |
| Berat | Penyebaran ulang sinyal atau penyalahgunaan akun ganda secara sistematis | Pemblokiran akun |
| Sangat berat | Menggunakan akun broker milik orang lain tanpa izin, manipulasi pembayaran, atau upaya peretasan | Pemblokiran permanen dan pertimbangan langkah hukum |

> [!perhatian] Konsekuensi Pemblokiran
> Akun yang diblokir karena pelanggaran tidak berhak atas pengembalian dana sesuai Kebijakan Pengembalian Dana. Posisi yang sudah terbuka di akun broker tetap berada di bawah kendali broker Anda.

## 4. Prosedur Penegakan dan Pengajuan Keberatan

Setiap penindakan didasarkan pada bukti aktivitas yang tercatat di sistem dan disertai pemberitahuan alasan ke email terdaftar. Apabila Anda merasa tindakan tersebut keliru, Anda dapat mengajukan keberatan disertai penjelasan dan bukti pendukung ke support@ilatrading.com untuk ditinjau kembali.

## 5. Kontak

Pertanyaan mengenai Kebijakan Penggunaan Wajar dapat dikirimkan ke support@ilatrading.com.
`
