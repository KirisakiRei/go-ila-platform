/**
 * Naskah cadangan dokumen legal publik Imaginary Liquidity.
 *
 * Sumber kebenaran resmi tetap `legal_document` di server (`backend/internal/legal/drafts.go`).
 * Naskah di berkas ini disinkronkan 100% agar tampilan awal (0ms) dan fallback identik dengan server.
 */

export type LegalSlug = 'privacy' | 'tos' | 'risk' | 'refund' | 'fair_use'

export type LegalDocumentContent = {
  slug: LegalSlug
  title: string
  /** Ringkasan satu kalimat untuk kartu hub dan kepala dokumen. */
  summary: string
  /** Kelompok dokumen pada hub Legal Center. */
  group: 'Kebijakan' | 'Perjanjian'
  /** Dokumen yang paling sering dibuka, ditandai di hub. */
  featured?: boolean
  body: string
}

export const LEGAL_GROUPS: { key: LegalDocumentContent['group']; label: string; note: string }[] = [
  {
    key: 'Perjanjian',
    label: 'Perjanjian',
    note: 'Dasar hubungan Anda dengan layanan. Disetujui saat mendaftar dan sebelum menghubungkan akun broker.',
  },
  {
    key: 'Kebijakan',
    label: 'Kebijakan',
    note: 'Ketentuan mengenai data pribadi, pengembalian dana, dan batas penggunaan wajar.',
  },
]

const PRIVACY = `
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

const TOS = `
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

const RISK = `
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

const REFUND = `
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

const FAIR_USE = `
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

const DOCUMENTS: Record<LegalSlug, Omit<LegalDocumentContent, 'slug' | 'body'>> = {
  privacy: {
    title: 'Kebijakan Privasi',
    summary:
      'Jenis data yang dikumpulkan, tujuan penggunaan, masa penyimpanan, dan hak Anda atas data pribadi.',
    group: 'Kebijakan',
    featured: true,
  },
  tos: {
    title: 'Syarat & Ketentuan',
    summary:
      'Aturan penggunaan platform, ruang lingkup layanan, kewajiban pengguna, dan batas tanggung jawab.',
    group: 'Perjanjian',
    featured: true,
  },
  risk: {
    title: 'Disclaimer Risiko Trading',
    summary: 'Risiko volatilitas pasar, slippage, konektivitas, dan tanggung jawab posisi terbuka.',
    group: 'Perjanjian',
    featured: true,
  },
  refund: {
    title: 'Kebijakan Pengembalian Dana',
    summary: 'Syarat refund khusus kendala teknis platform, pengecualian hasil trading, dan prosedur pengajuan.',
    group: 'Kebijakan',
  },
  fair_use: {
    title: 'Kebijakan Penggunaan Wajar',
    summary: 'Batas penggunaan pribadi, larangan distribusi sinyal, dan penanganan pelanggaran.',
    group: 'Kebijakan',
  },
}

export const LEGAL_DOCUMENTS: Record<LegalSlug, LegalDocumentContent> = {
  privacy: { slug: 'privacy', body: PRIVACY.trim(), ...DOCUMENTS.privacy },
  tos: { slug: 'tos', body: TOS.trim(), ...DOCUMENTS.tos },
  risk: { slug: 'risk', body: RISK.trim(), ...DOCUMENTS.risk },
  refund: { slug: 'refund', body: REFUND.trim(), ...DOCUMENTS.refund },
  fair_use: { slug: 'fair_use', body: FAIR_USE.trim(), ...DOCUMENTS.fair_use },
}

/** Urutan tampil pada pengelompokan hub dan tab sub-navigasi dokumen. */
export const LEGAL_ORDER: LegalSlug[] = ['privacy', 'tos', 'risk', 'refund', 'fair_use']

export const LEGAL_GROUPS_EN: { key: LegalDocumentContent['group']; label: string; note: string }[] = [
  {
    key: 'Perjanjian',
    label: 'Agreements',
    note: 'The legal foundation of your use of the service. Accepted at sign-up and before connecting a broker account.',
  },
  {
    key: 'Kebijakan',
    label: 'Policies',
    note: 'Terms governing personal data, subscription refunds, and fair usage limits.',
  },
]

const PRIVACY_EN = `
This policy explains what data Imaginary Liquidity collects when you use our website, dashboard, and connectors, how we use it, how long we retain it, and your rights regarding that data.

| Operator | Service | Privacy Contact & Support Hours |
|---|---|---|
| Imaginary Liquidity, Indonesia · ilatrading.com | Liquidity analysis & trade execution automation platform | support@ilatrading.com · Mon–Fri, 09:00–17:00 WIB |

## 1. Scope

This policy applies to Imaginary Liquidity's website, account dashboard, notification channels, and Local Connectors (MT5 EA, Windows Desktop, and Android). It does not cover data processing by third-party brokers where you hold funds; please review your broker's own privacy policy.

## 2. Data We Collect

We collect only the data necessary to operate the Service, secure your account, and fulfill legal obligations.

| Category | Examples | Purpose |
|---|---|---|
| Account identity | Name, username, email address | Account creation, authentication, and service communications |
| Account security | Encrypted authentication data, 2FA settings | Protecting your account from unauthorized access |
| Broker & connector links | Encrypted connection credentials, MT5 account identifier, local connector status & version | Executing orders and position protection at your instruction |
| Trading activity & journal | Signals received, order records, positions, and outcomes | Providing the Execution Journal and history for your review |
| Billing | Invoice number, amount, payment status, payment reference | Invoicing and accounting/tax compliance |
| Support & AI interactions | Support messages and prompts you send to the ILA AI Assistant | Resolving technical issues and providing assistance |

> [!catatan] Payment Data Security
> Your payment card details or bank account credentials are processed directly by authorized payment providers and are never stored on our servers.

## 3. Data We Do Not Collect

We do not request or store credit/debit card numbers, national ID or passport numbers, biometric data, device contacts or personal files, or your trading account funds.

## 4. How We Use Data

Your data is used to:

1. Authenticate access and safeguard account security.
2. Deliver signal alerts via the dashboard and Telegram.
3. Relay order instructions and position protection rules to your broker account through the connector you enable.
4. Compile your Execution Journal and account activity history.
5. Process subscriptions, invoices, and refund requests.
6. Prevent misuse of the service and maintain system stability.

We do not sell your personal data and do not use it for third-party targeted advertising.

## 5. Data Protection

Passwords and sensitive credentials are stored using secure cryptographic hashing and encryption standards. Once broker credentials are saved, they are never displayed again to other users or staff, and are used strictly to execute instructions on the account you linked. Internal access is role-restricted and all administrative actions are logged.

## 6. Third-Party Service Providers

To operate the Service, limited data is passed to supporting partners strictly for their respective functions:

| Party | Data Shared | Purpose |
|---|---|---|
| Your Broker | Order instructions and position management parameters | Executing trades on your broker account |
| Payment Providers | Invoice number, amount, and email | Processing subscription payments and refunds |
| Telegram | Chat ID and signal alert content | Delivering notifications you enabled |
| Infrastructure & AI Providers | Encrypted operational data or AI query prompts | Server hosting, data backups, and AI Assistant features |

## 7. Data Retention

| Data Type | Retention Period | Reason |
|---|---|---|
| Invoices and payment records | 10 years | Accounting and tax regulations |
| Signal history and position journal | 1 year, then may be summarized | User review and dispute resolution |
| Security and technical activity logs | 30 days | Security monitoring and system stability |
| Broker connection credentials | While the broker account stays linked | Deleted as soon as you disconnect the broker account |
| Legal document acceptance records | While the account is active and summarized thereafter | Proof of the document versions you accepted |

## 8. Your Personal Data Rights

You may submit requests regarding your personal data through the dashboard or by emailing support@ilatrading.com:

1. View and update your account profile directly in dashboard settings.
2. Request a copy of the personal data stored on your account.
3. Stop Telegram notifications at any time via account settings or bot commands.
4. Request account deletion; personal data will be deleted accordingly, except transaction records legally required under tax regulations.

## 9. Changes to This Privacy Policy

We may update this policy from time to time with a new version number and effective date. For material changes affecting personal data processing, we will notify you via the dashboard or your registered email.

## 10. Contact

Questions, access requests, or concerns regarding personal data may be sent to support@ilatrading.com.
`

const TOS_EN = `
These terms govern the legal relationship between you as a user and Imaginary Liquidity as the service operator. Please read this document carefully before creating an account, connecting a broker account, or using our service.

| Operator | Service | Official Contact & Support Hours |
|---|---|---|
| Imaginary Liquidity, Indonesia · ilatrading.com | Liquidity analysis & trade execution automation platform | support@ilatrading.com · Mon–Fri, 09:00–17:00 WIB |

## 1. Definitions

1. **Service** means the web-based software platform and local connectors (MT5 EA, Windows Desktop, and Android) providing technical analysis based on the Imaginary Liquidity methodology, signal alerts, execution journaling, and order execution features according to your configuration.
2. **Signal** means information indicating that specific technical criteria have been met on an instrument, accompanied by planned Entry, Stop Loss (SL), Take Profit (TP), and Risk-to-Reward (RR) levels.
3. **Broker Account** means your trading account held with a third-party broker that you connect to the Service yourself.
4. **Subscription** means the right to access and use the Service for a specific billing period according to your active plan.
5. **Operator** means Imaginary Liquidity, Indonesia as the provider of the Service.

## 2. Scope of Service

The Service provides market structure readings, signal notifications, execution journaling, and on eligible plans, manual or automated order execution alongside position management (such as Auto Break Even and Trailing SL) based on the risk rules you configure.

> [!penting] Role of the Operator
> Imaginary Liquidity does not act as a broker, does not provide custody services, does not hold or manage your funds, and does not act as a financial advisor. Your trading funds remain solely in the Broker Account under your name.

## 3. Not Financial Advice

All signals, analyses, charts, and ILA AI Assistant responses are provided strictly as rule-based technical analysis tools. Nothing in the Service constitutes personalized investment advice or accounts for your individual financial circumstances. Every decision to open, modify, or close a position is solely your responsibility.

## 4. Trading Risk

Leveraged trading in Forex, commodities, indices, and crypto assets carries a high risk of loss that may exceed your initial capital. Detailed risk disclosures are set out in the Trading Risk Disclaimer, which forms an integral part of these Terms of Service.

## 5. User Obligations

While using the Service, you represent and warrant that:

1. Any Broker Account you connect belongs to you or you hold valid written authorization to operate it.
2. All account details and connection credentials you provide are accurate and lawful.
3. You safeguard the confidentiality of your password, two-factor authentication (2FA) codes, backup codes, and local connector tokens.
4. You comply with applicable laws and your broker's terms in your jurisdiction.
5. You understand how your plan, risk profile, and Manual or Automated execution modes operate before enabling them.

> [!perhatian] Third-Party Broker Accounts
> Connecting a Broker Account belonging to someone else without valid authorization is a severe violation and may result in immediate account termination without refund.

## 6. Prohibited Conduct

Users are prohibited from:

1. Redistributing, forwarding to public groups or channels, or reselling Signals without written permission from the Operator.
2. Sharing a single Subscription account among multiple individuals.
3. Creating multiple accounts to abuse the Free plan, invite links, or promotional vouchers.
4. Submitting fraudulent payment proofs or abusing payment disputes.
5. Placing unreasonable load on system infrastructure or attempting unauthorized access to other users' data.
6. Using the Service for any unlawful activity.

## 7. Fees, Billing, and Refunds

Subscription fees follow the plan pricing displayed at checkout. Broker spreads, commissions, and swap fees are entirely separate from Subscription fees. Refund eligibility is governed specifically by our Refund Policy.

## 8. Account Suspension and Termination

The Operator reserves the right to suspend or block an account if a violation of these Terms of Service, the Fair Use Policy, system abuse, or unpaid billing obligations is identified.

> [!catatan] Notice & Appeal
> Every suspension or termination includes the reason sent to your registered email. You may submit an appeal to support@ilatrading.com for review.

## 9. Limitation of Liability

To the maximum extent permitted by applicable law, the Operator is not liable for financial or non-financial losses arising from your trading decisions, market volatility, slippage, spread widening, third-party broker disruptions, or failures of your local device or internet connection.

Scheduled maintenance or technical disruptions may temporarily pause new order dispatches, while existing open positions remain under your broker's custody and management.

## 10. Intellectual Property

All software, methodologies, user interfaces, connectors, and documentation within the Service are protected by intellectual property laws. A Subscription grants you a limited, non-exclusive, non-transferable license for personal use during your active billing period.

## 11. Amendments

The Operator may update these Terms of Service from time to time. Each revision is published as a new version with a clear effective date. Where changes materially affect your rights or obligations, you will be asked to accept the latest version to continue using the relevant features.

## 12. Cancellation

You may disable Subscription renewal at any time via the dashboard. Paid plan access remains active until the end of your paid billing period.

## 13. Governing Law and Dispute Resolution

These Terms of Service are governed by the laws of the Republic of Indonesia. Any dispute shall first be settled amicably in good faith. If no resolution is reached, disputes shall be resolved through the applicable legal channels in the Republic of Indonesia.

## 14. Contact

Questions regarding these Terms of Service may be emailed to support@ilatrading.com.
`

const RISK_EN = `
This document outlines the principal risks inherent in trading financial instruments and using Imaginary Liquidity software. Please understand every risk below before connecting a live broker account.

> [!penting] Primary Risk Warning
> Leveraged trading in Forex, commodities, indices, and crypto assets carries a high risk of loss that may exceed your initial capital. Imaginary Liquidity is an analytical and execution-assistance software tool, not a guarantee of profit and not financial advice. Past performance does not guarantee future results.

## 1. Market Risk and Volatility

Financial instrument prices can move rapidly due to economic releases, central bank decisions, geopolitical events, and shifts in liquidity. Sharp price movements or market gaps can breach planned Stop Loss (SL) or target levels.

## 2. No Guarantee of Profit

The Imaginary Liquidity (ILA) methodology operates on objective technical rules, but no trading strategy guarantees profits under all market conditions. Some days will produce no valid setup, and valid setups can still hit Stop Loss even when every rule is followed accurately.

## 3. Technical, Connectivity, and Third-Party Risks

While we work to keep the system reliable, software and networks remain subject to potential disruptions, including:

1. Delayed or incomplete market data feeds from upstream providers.
2. Internet outages, server latency, or scheduled system maintenance.
3. Third-party broker server issues, order rejections, or account restrictions.
4. For Local Connector users (MT5 EA, Windows Desktop, or Android), execution and local protection depend on the stability of your device, MetaTrader 5 terminal, and local internet connection.

## 4. Slippage and Execution Price Differences

Your actual fill price at the broker may differ from the price at signal issuance due to slippage, spread widening, thin liquidity, or broker execution speed. The Operator does not guarantee that orders will fill at the exact signal price.

## 5. Full Responsibility for Open Positions

Every open position in your broker account is solely your responsibility. You are advised to monitor your account regularly directly inside your broker app or MetaTrader 5 terminal, especially around high-impact news or after modifying risk settings.

## 6. Monitoring Scope Limits

The Service monitors only the instruments, timeframes, and session schedules enabled under your active plan and settings. Price action on pairs outside your watchlist or outside active sessions is not processed by the system.

## 7. Capital Management

Trade only with capital you can afford to lose. Never use borrowed money, essential living funds, or emergency reserves for leveraged trading.

## 8. User Access Security

Execution security relies on keeping your password, 2FA, and connector tokens confidential. Change your password immediately, revoke active sessions, and email support@ilatrading.com if you suspect unauthorized access.

## 9. Broker and Prop Firm Rules

Before connecting a Broker Account, review your broker or prop firm rules covering Expert Advisors, API execution, copy trading, daily drawdown limits, and high-impact news restrictions. This applies across all supported platforms, including MetaTrader 5, cTrader, Match-Trader, and Crypto Perpetual Futures.

If a broker or prop firm restricts, suspends, or terminates a Broker Account due to EA usage, API execution, or trade similarity, all resulting losses and penalties are outside the Operator's responsibility. Verify rule compliance before enabling automated execution.

## 10. Limitation of Liability

To the extent permitted by applicable law, Imaginary Liquidity is not liable for trading losses, prop firm account breaches, missed profit opportunities, or indirect damages arising from your use of the Service.

## 11. Acknowledgment

By accepting this document, you confirm that you understand trading involves the risk of capital loss, the Service does not guarantee profit, technical issues and execution price differences can occur, and all trading decisions remain entirely your responsibility.

Questions regarding this document may be sent to support@ilatrading.com.
`

const REFUND_EN = `
This policy sets out the eligibility criteria and procedure for subscription refunds on paid Imaginary Liquidity plans. Please review these terms before completing payment.

| Operator | Refund Basis | Official Contact & Support Hours |
|---|---|---|
| Imaginary Liquidity, Indonesia · ilatrading.com | Platform-side technical errors only | support@ilatrading.com · Mon–Fri, 09:00–17:00 WIB |

## 1. Core Refund Principle

Imaginary Liquidity offers a Free plan so you can inspect the radar interface and signal workflow before subscribing to a paid plan.

Refunds are granted solely for technical faults or system failures on the Imaginary Liquidity platform, and are never based on your trading results.

> [!penting] Platform Errors Only, Never Trading Outcomes
> Once your Broker Account has connected and the service or signal execution has run, payments are non-refundable. This applies even when trades result in losses, slippage, or drawdown. The only exception is a complete Imaginary Liquidity server outage lasting more than 48 consecutive hours as listed in the table below.

## 2. Eligible and Non-Eligible Scenarios

| Scenario | Refund Status |
|---|---|
| Broker account cannot connect or paid features fail to operate due to a platform-side technical error (verified with support) within 7 days of payment, with zero executions run | Eligible for a full (100%) refund |
| Complete Imaginary Liquidity server outage lasting more than 48 consecutive hours | Reviewed for a pro-rata refund or subscription extension by mutual agreement |
| Broker account has already connected successfully and/or the service or execution has been used | Non-refundable |
| Trading losses, hitting Stop Loss, fill price differences/slippage, or change of personal preference | Non-refundable |
| Issues originating from a third-party broker, user's local device being powered off/offline, or user risk configuration mistakes | Non-refundable |
| Account suspended or terminated due to violations of the Terms of Service or Fair Use Policy | Non-refundable |

## 3. How to Request a Refund

1. Email **support@ilatrading.com** from the email address registered on your account.
2. Include your invoice number, payment date, and a description with screenshots of the technical issue encountered.
3. Our support team will perform technical verification with you to confirm whether the issue originates from the platform.
4. A decision is provided within 7 business days after verification concludes. If approved, funds are returned to your original payment method subject to payment provider processing times.

## 4. Additional Terms

1. Refund amounts are calculated based on the net amount you actually paid after any voucher or account credit deductions.
2. You may turn off subscription renewal at any time in the dashboard before the next billing cycle begins. Stopping renewal halts future charges and does not automatically trigger a refund for the current active period.

## 5. Contact

Refund requests or questions regarding this Refund Policy may be sent to support@ilatrading.com.
`

const FAIR_USE_EN = `
This policy establishes fair usage boundaries to protect service quality, signal distribution speed, and fairness for all Imaginary Liquidity subscribers.

| Operator | Scope | Official Contact & Support Hours |
|---|---|---|
| Imaginary Liquidity, Indonesia · ilatrading.com | All accounts & service plans | support@ilatrading.com · Mon–Fri, 09:00–17:00 WIB |

## 1. Fair Use Principle

Every account and subscription is strictly personal to a single user. Signals, analyses, and connector access you receive are intended solely for your own trading accounts and may not be redistributed to third parties.

## 2. Prohibited Activities

| Activity | Examples | Enforcement |
|---|---|---|
| Signal redistribution | Forwarding signals to groups, public channels, mass copy-trading, or reselling signals without written permission | Permanent ban |
| Account sharing | Sharing one subscription account across multiple individuals | Written warning, followed by ban if repeated |
| Multi-account abuse | Creating multiple accounts to bypass Free plan limits, invite rules, or promo vouchers | Termination of related accounts |
| Unauthorized broker accounts | Connecting someone else's broker account without valid written authorization | Immediate ban |
| Payment manipulation | Submitting forged payment proofs or abusing payment chargebacks | Account ban and investigation |
| Infrastructure abuse | Excessive automated API requests, scraping, or disrupting server stability | Access throttling up to ban |
| Unauthorized access | Attempting to read, modify, or extract other users' data | Permanent ban and legal reporting |

## 3. Violation Tiers and Actions

| Severity | Examples | Action |
|---|---|---|
| Moderate | Indications of account sharing across multiple users | Written warning and active session revocation |
| Severe | Systematic signal redistribution or multi-account abuse | Account ban |
| Critical | Operating another person's broker account without permission, payment fraud, or hacking attempts | Permanent ban and potential legal action |

> [!perhatian] Consequences of Termination
> Accounts banned for policy violations are not eligible for refunds under the Refund Policy. Any open positions on your broker account remain under your broker's control.

## 4. Enforcement Process and Appeals

Every enforcement action is based on logged system evidence and accompanied by a reason sent to your registered email. If you believe an action was taken in error, you may submit an appeal with supporting details to support@ilatrading.com for review.

## 5. Contact

Questions regarding this Fair Use Policy may be sent to support@ilatrading.com.
`

const DOCUMENTS_EN: Record<LegalSlug, Omit<LegalDocumentContent, 'slug' | 'body'>> = {
  privacy: {
    title: 'Privacy Policy',
    summary:
      'What data we collect, how it is used, retention timelines, and your rights over personal data.',
    group: 'Kebijakan',
    featured: true,
  },
  tos: {
    title: 'Terms of Service',
    summary:
      'Platform usage rules, scope of service, user responsibilities, and limitation of liability.',
    group: 'Perjanjian',
    featured: true,
  },
  risk: {
    title: 'Trading Risk Disclaimer',
    summary: 'Market volatility, slippage, connectivity risks, and full responsibility for open positions.',
    group: 'Perjanjian',
    featured: true,
  },
  refund: {
    title: 'Refund Policy',
    summary: 'Refund eligibility strictly for platform technical errors, trading-loss exclusions, and request steps.',
    group: 'Kebijakan',
  },
  fair_use: {
    title: 'Fair Use Policy',
    summary: 'Personal usage boundaries, prohibition on signal redistribution, and violation handling.',
    group: 'Kebijakan',
  },
}

export const LEGAL_DOCUMENTS_EN: Record<LegalSlug, LegalDocumentContent> = {
  privacy: { slug: 'privacy', body: PRIVACY_EN.trim(), ...DOCUMENTS_EN.privacy },
  tos: { slug: 'tos', body: TOS_EN.trim(), ...DOCUMENTS_EN.tos },
  risk: { slug: 'risk', body: RISK_EN.trim(), ...DOCUMENTS_EN.risk },
  refund: { slug: 'refund', body: REFUND_EN.trim(), ...DOCUMENTS_EN.refund },
  fair_use: { slug: 'fair_use', body: FAIR_USE_EN.trim(), ...DOCUMENTS_EN.fair_use },
}

export function getLegalDocuments(lang: 'id' | 'en'): Record<LegalSlug, LegalDocumentContent> {
  return lang === 'en' ? LEGAL_DOCUMENTS_EN : LEGAL_DOCUMENTS
}

export function getLegalGroups(lang: 'id' | 'en') {
  return lang === 'en' ? LEGAL_GROUPS_EN : LEGAL_GROUPS
}

export function legalGroupLabel(group: LegalDocumentContent['group'], lang: 'id' | 'en'): string {
  if (lang === 'en') {
    return group === 'Perjanjian' ? 'Agreements' : 'Policies'
  }
  return group
}

/** isLegalSlug mempersempit segmen URL menjadi slug yang dikenal. */
export function isLegalSlug(value: string | undefined): value is LegalSlug {
  return value !== undefined && value in LEGAL_DOCUMENTS
}
