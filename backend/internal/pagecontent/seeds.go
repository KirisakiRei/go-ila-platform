package pagecontent

// FaqSeed adalah satu entri pertanyaan umum awal untuk Pusat Bantuan.
type FaqSeed struct {
	Category string
	Question string
	AnswerMD string
}

// Seeds mengembalikan isi awal setiap halaman publik.
func Seeds() []Seed {
	return []Seed{features(), pricing(), about(), help(), legal()}
}

// DefaultFAQs mengembalikan daftar pertanyaan umum awal untuk Pusat Bantuan.
func DefaultFAQs() []FaqSeed {
	return []FaqSeed{
		{
			Category: "Akun & Akses",
			Question: "Bagaimana cara mendapatkan akses ke Imaginary Liquidity?",
			AnswerMD: "Saat pendaftaran bertahap aktif, Anda dapat mengajukan akses melalui formulir di beranda tanpa perlu memasukkan kata sandi atau kredensial broker. Tautan undangan dikirim ke email Anda begitu permohonan disetujui.",
		},
		{
			Category: "Akun & Akses",
			Question: "Apakah dana trading saya disimpan di Imaginary Liquidity?",
			AnswerMD: "Tidak. Dana tetap berada sepenuhnya di akun broker atas nama Anda. Imaginary Liquidity berfungsi sebagai lapisan analisis sinyal dan eksekusi order sesuai izin yang Anda aktifkan.",
		},
		{
			Category: "Sinyal & Strategi",
			Question: "Apa perbedaan utama ILA 2.0 dan ILA 3.0?",
			AnswerMD: "ILA 2.0 memetakan Time Cycle dengan konfirmasi sweep HTF dan validasi CISD di LTF pada berbagai horizon waktu, mulai dari Micro hingga Monthly. ILA 3.0 mengembangkan kerangka tersebut ke struktur Nested Multi-Timeframe dan Quarterly Theory dengan target ekspansi Standard Deviation.",
		},
		{
			Category: "Sinyal & Strategi",
			Question: "Mengapa tidak setiap hari muncul sinyal entry?",
			AnswerMD: "Sinyal hanya diterbitkan ketika struktur pasar memenuhi seluruh syarat validasi, termasuk konfirmasi candle close. Pada kondisi pasar yang tidak valid atau sepi likuiditas, sistem sengaja menahan sinyal agar Anda tidak dipaksa masuk pasar.",
		},
		{
			Category: "Konektor & Eksekusi",
			Question: "Bagaimana cara menghubungkan akun MetaTrader 5 (MT5)?",
			AnswerMD: "Anda cukup menggunakan Konektor Lokal kami yang tersedia untuk MT5 EA, Desktop Windows, dan Android. Setelah terpasang, eksekusi order, Auto Break Even, dan Trailing SL berjalan langsung di akun MT5 Anda sesuai aturan risiko yang sudah diatur di dashboard.",
		},
		{
			Category: "Konektor & Eksekusi",
			Question: "Apa bedanya mode eksekusi Manual dan Otomatis?",
			AnswerMD: "Pada mode Manual, setiap sinyal yang masuk membutuhkan konfirmasi sekali ketuk dari Anda di dashboard atau Telegram sebelum order dibuka. Pada mode Otomatis, order langsung dieksekusi begitu sinyal valid terbit, selama masih berada di dalam batas risiko harian dan jadwal sesi aktif akun Anda.",
		},
		{
			Category: "Konektor & Eksekusi",
			Question: "Bagaimana cara kerja Auto Break Even dan Trailing SL?",
			AnswerMD: "Perhitungan progres Risk-to-Reward (RR) mengacu pada struktur sinyal CISD, sementara level penguncian Break Even selalu menggunakan harga fill aktual di broker Anda. Sistem hanya memindahkan SL ke area aman saat harga sudah bergerak di sisi profit.",
		},
		{
			Category: "Risiko & Waktu",
			Question: "Mengapa dashboard menampilkan jam New York dan WIB sekaligus?",
			AnswerMD: "Pembacaan sesi pasar dan Time Cycle mengikuti jam New York karena likuiditas utama bergerak di sana. Sementara itu, reset kuota transaksi dan batas kerugian harian Anda mengikuti tanggal WIB (reset pukul 00.00 WIB).",
		},
		{
			Category: "Tagihan & Kebijakan",
			Question: "Bagaimana ketentuan pengembalian dana (refund)?",
			AnswerMD: "Pengembalian dana berlaku apabila akun broker Anda tidak dapat terhubung atau layanan langganan gagal berjalan akibat kendala teknis dari sisi platform, termasuk gangguan layanan dari sisi kami lebih dari 48 jam berturut-turut. Pengembalian dana tidak berlaku setelah akun terhubung dan layanan digunakan, dan tidak mencakup hasil trading. Rincian lengkap tersedia di Kebijakan Pengembalian Dana.",
		},
		{
			Category: "Tagihan & Kebijakan",
			Question: "Apakah biaya komisi atau spread broker sudah termasuk dalam langganan?",
			AnswerMD: "Belum. Spread, komisi, dan swap ditetapkan langsung oleh broker yang Anda gunakan dan terpisah dari biaya langganan Imaginary Liquidity.",
		},
	}
}

func features() Seed {
	return Seed{
		Slug:            "fitur",
		Eyebrow:         "Fitur Platform",
		Title:           "Tak perlu mantau chart seharian untuk menangkap setup valid.",
		Lead:            "Biarkan sistem mencari peluang di pasar dan mengeksekusinya langsung di akun MT5 Anda, lengkap dengan Entry, SL, TP, dan proteksi otomatis.",
		MetaTitle:       "Fitur Platform | Imaginary Liquidity",
		MetaDescription: "Platform trading otomatis dengan radar multi-timeframe, konektor MT5 EA, Auto Break Even, Trailing SL, dan jurnal eksekusi lengkap.",
		Sections: []Section{
			{
				Key:   "alur",
				Kind:  KindSteps,
				Title: "Cara kerja dari sinyal sampai posisi terbuka",
				Lead:  "Seluruh alur berjalan cepat dalam hitungan detik begitu candle konfirmasi ditutup.",
				Items: []Item{
					{
						Label: "Pantau pasar otomatis",
						Value: "Sistem memindai instrumen Forex, Emas, Indeks, dan Kripto secara kontinu sepanjang sesi untuk menangkap peluang sweep di timeframe besar (HTF).",
					},
					{
						Label: "Konfirmasi & hitung risiko",
						Value: "Setelah konfirmasi CISD closed candle terbentuk di LTF, sistem langsung menyusun rencana lengkap: harga Entry, Stop Loss (SL), Take Profit (TP), dan rasio Risk-to-Reward (RR).",
					},
					{
						Label: "Eksekusi manual atau otomatis",
						Value: "Sinyal langsung masuk ke dashboard dan Telegram Anda. Pilih konfirmasi sekali ketuk, atau jalankan otomatis penuh lewat Konektor Lokal (MT5 EA, Desktop Windows, dan Android) sesuai lot risiko tiap akun.",
					},
					{
						Label: "Proteksi posisi & jurnal otomatis",
						Value: "Begitu order terbuka di broker, Auto Break Even dan Trailing SL langsung mengawal posisi. Semua transaksi tersimpan rapi di Jurnal Eksekusi lengkap dengan chart perbandingan harga sinyal dan fill broker.",
					},
				},
			},
			{
				Key:   "kemampuan",
				Kind:  KindFeatures,
				Title: "Fitur lengkap untuk trading yang lebih rapi",
				Lead:  "Semua alat yang Anda butuhkan untuk eksekusi cepat, menjaga risiko, dan mengevaluasi performa akun.",
				Items: []Item{
					{
						Label: "Radar Multi-Timeframe (Micro hingga Monthly)",
						Value: "Pantau peluang dari scalping M15/M1, intraday H1/M5 dan H4/M15, hingga swing D1/H1 dan Weekly/H4 dalam satu tampilan radar yang rapi.",
						Icon:  "layers",
					},
					{
						Label: "Konektor Lokal MT5 EA, Desktop & Android",
						Value: "Hubungkan akun MetaTrader 5 langsung dari perangkat Anda dengan latensi rendah, status koneksi real-time, dan pembaruan EA otomatis.",
						Icon:  "plug",
					},
					{
						Label: "Auto Break Even & Trailing SL",
						Value: "Geser SL otomatis ke harga fill saat target RR tercapai, lalu kawal profit lewat trailing bertahap sesuai profil manajemen posisi Anda.",
						Icon:  "shield",
					},
					{
						Label: "Mode Manual & Otomatis per Akun",
						Value: "Bebas atur gaya berbeda di tiap akun broker: aktifkan eksekusi otomatis penuh di satu akun, atau gunakan persetujuan sekali ketuk lewat Telegram dan dashboard.",
						Icon:  "zap",
					},
					{
						Label: "Kontrol Risiko & Jadwal Sesi",
						Value: "Atur risiko per transaksi, batas transaksi harian, batas kerugian harian, hingga jam sesi London dan New York secara terpisah untuk setiap akun.",
						Icon:  "gauge",
					},
					{
						Label: "Jurnal Eksekusi & Chart Bukti Harga",
						Value: "Evaluasi setiap posisi yang berjalan maupun sinyal yang terlewat lewat chart candlestick, garis sinyal vs fill, serta riwayat hasil yang jelas.",
						Icon:  "history",
					},
				},
			},
			{
				Key:   "pengaman",
				Kind:  KindProse,
				Title: "Kendali akun tetap 100% di tangan Anda",
				Lead:  "Semua otomasi berjalan mengikuti pagar aturan yang Anda tentukan sendiri.",
				Body: `Setiap akun broker yang Anda hubungkan berjalan dengan aturan independen. Sistem menjaga agar tidak ada posisi ganda di pair dan cycle yang sama, berhenti membuka order baru begitu batas kerugian atau kuota harian tercapai, dan hanya aktif pada sesi pasar yang Anda izinkan.

Dana trading Anda tetap berada sepenuhnya di broker atas nama Anda. Kapan saja Anda ingin menjeda sistem, mengubah profil risiko, atau memutus koneksi akun, semuanya bisa dilakukan langsung dari dashboard.`,
			},
			{
				Key:   "batasan",
				Kind:  KindCallout,
				Title: "Transparansi risiko",
				Body: `Imaginary Liquidity adalah perangkat lunak analisis dan otomasi eksekusi trading, bukan layanan pengelola dana maupun penasihat keuangan. Perdagangan Forex, komoditas, indeks, dan kripto dengan leverage memiliki risiko kerugian tinggi yang dapat melebihi modal awal.

Pelajari rincian risiko pada halaman Disclaimer Risiko Trading sebelum menghubungkan akun broker live.`,
			},
			{
				Key:   "faq",
				Kind:  KindFaq,
				Title: "Pertanyaan yang sering diajukan",
				Items: []Item{
					{
						Label: "Apakah Imaginary Liquidity memegang atau mengelola dana saya?",
						Value: "Tidak. Dana tetap berada di akun broker atas nama Anda. Platform hanya mengirimkan analisis sinyal dan perintah order sesuai aturan yang Anda aktifkan.",
					},
					{
						Label: "Apakah saya bisa memakai akun broker MT5 yang sudah ada?",
						Value: "Bisa. Anda cukup memasang Konektor Lokal kami (MT5 EA, Desktop Windows, atau Android) pada akun MT5 yang sudah Anda miliki tanpa perlu memindahkan dana.",
					},
					{
						Label: "Apakah saya bisa mengatur lot dan batas rugi berbeda di tiap akun?",
						Value: "Bisa. Setiap akun memiliki pengaturan risiko per transaksi, batas harian, pilihan pair, mode Manual/Otomatis, serta aturan Auto Break Even dan Trailing SL secara terpisah.",
					},
					{
						Label: "Apa yang terjadi jika koneksi perangkat sedang offline saat sinyal muncul?",
						Value: "Order tidak akan dibuka secara paksa atau mengejar harga terlambat. Sinyal yang tidak tereksekusi tetap tercatat di tab Tidak Tereksekusi pada Jurnal lengkap dengan status pergerakan harganya untuk bahan evaluasi.",
					},
				},
			},
		},
	}
}

func pricing() Seed {
	return Seed{
		Slug:            "harga",
		Eyebrow:         "Paket & Harga",
		Title:           "Mulai gratis, upgrade saat Anda siap jalan otomatis.",
		Lead:            "Pantau radar sinyal tanpa biaya di paket Free, lalu aktifkan eksekusi otomatis hingga multi-akun kapan pun Anda butuh.",
		MetaTitle:       "Paket & Harga | Imaginary Liquidity",
		MetaDescription: "Bandingkan paket Free, Basic, dan Plus Imaginary Liquidity untuk pantauan sinyal gratis, eksekusi otomatis multi-akun, dan Asisten ILA AI.",
		Sections: []Section{
			{
				Key:   "perbandingan",
				Kind:  KindTable,
				Title: "Bandingkan isi tiap paket",
				Lead:  "Pilih kapasitas akun broker, jumlah pair, dan kuota fitur yang paling cocok dengan gaya trading Anda.",
			},
			{
				Key:   "faq",
				Kind:  KindFaq,
				Title: "Pertanyaan seputar langganan",
				Lead:  "Informasi mengenai siklus tagihan, perpindahan paket, dan ketentuan pengembalian dana.",
				Items: []Item{
					{
						Label: "Bagaimana siklus penagihan langganan bekerja?",
						Value: "Langganan ditagihkan per bulan sesuai paket yang Anda pilih. Anda dapat memantau tanggal jatuh tempo dan riwayat invoice langsung dari halaman Langganan di dashboard.",
					},
					{
						Label: "Bisakah saya upgrade, downgrade, atau berhenti kapan saja?",
						Value: "Bisa. Anda dapat menaikkan paket kapan saja sesuai kebutuhan akun broker, atau menghentikan perpanjangan agar paket aktif tetap berjalan sampai akhir periode yang sudah dibayar.",
					},
					{
						Label: "Apakah tersedia paket gratis sebelum berlangganan?",
						Value: "Ya. Paket Free dapat digunakan tanpa batas waktu untuk memantau radar setup dan menerima sinyal entry harian sebelum Anda memutuskan beralih ke paket berbayar.",
					},
					{
						Label: "Apakah biaya komisi atau spread broker sudah termasuk?",
						Value: "Belum. Spread, komisi, dan swap ditetapkan langsung oleh broker Anda dan terpisah dari biaya langganan platform.",
					},
				},
			},
			{
				Key:   "catatan",
				Kind:  KindCallout,
				Title: "Catatan risiko",
				Body:  `Langganan memberikan akses ke perangkat analisis, konektor eksekusi, dan jurnal trading. Hasil trading sepenuhnya bergantung pada kondisi pasar serta manajemen risiko yang Anda terapkan.`,
			},
		},
	}
}

func about() Seed {
	return Seed{
		Slug:            "tentang",
		Eyebrow:         "Tentang Kami",
		Title:           "Dibuat agar trading Anda lebih disiplin, tanpa drama emosi.",
		Lead:            "Banyak trader punya strategi bagus, tapi sering goyah saat eksekusi. Imaginary Liquidity membantu Anda menjalankan rencana trading secara otomatis dan konsisten, tanpa harus menempel di layar seharian.",
		MetaTitle:       "Tentang Kami | Imaginary Liquidity",
		MetaDescription: "Kenali alasan Imaginary Liquidity dibangun dan bagaimana platform ini membantu trader mengeksekusi strategi secara otomatis dan disiplin.",
		Sections: []Section{
			{
				Key:   "ringkas",
				Kind:  KindStats,
				Title: "Sekilas platform",
				Items: []Item{
					{Label: "Fokus utama", Value: "Radar sinyal otomatis, konektor MT5, dan proteksi posisi."},
					{Label: "Kepemilikan dana", Value: "100% tetap berada di akun broker atas nama Anda."},
					{Label: "Acuan waktu", Value: "Sesi pasar New York dengan reset kuota harian WIB."},
				},
			},
			{
				Key:   "bangun",
				Kind:  KindCards,
				Title: "Yang kami bangun untuk trader",
				Items: []Item{
					{
						Label: "Aturan entry yang jelas",
						Value: "Setiap sinyal hadir bersama titik Entry, Stop Loss, Take Profit, dan rasio RR yang jelas berdasarkan candle close.",
						Icon:  "layers",
					},
					{
						Label: "Akun tetap di kendali Anda",
						Value: "Anda pegang kendali penuh atas profil risiko, mode Manual atau Otomatis, serta koneksi akun broker kapan saja.",
						Icon:  "shield",
					},
					{
						Label: "Evaluasi berbasis data asli",
						Value: "Seluruh riwayat transaksi dan sinyal terlewat tersimpan lengkap bersama chart harga agar evaluasi performa lebih objektif.",
						Icon:  "history",
					},
				},
			},
			{
				Key:   "prinsip",
				Kind:  KindProse,
				Title: "Standar kerja kami",
				Body: `Kami membangun perangkat lunak untuk trader yang ingin eksekusinya lebih rapi. Fokus kami adalah kecepatan pengiriman sinyal, kejelasan aturan setup, dan perlindungan posisi otomatis di akun broker Anda.

Privasi dan keamanan data pengguna menjadi prioritas utama. Informasi akun dan kredensial broker Anda digunakan semata-mata untuk menjalankan layanan yang Anda aktifkan, tanpa pernah diperjualbelikan ke pihak ketiga.`,
			},
			{
				Key:   "tidak",
				Kind:  KindCallout,
				Title: "Posisi kami sebagai penyedia teknologi",
				Body: `Imaginary Liquidity adalah penyedia perangkat lunak analisis dan eksekusi trading, bukan pialang, bukan pengelola dana, dan bukan penasihat keuangan. Kami tidak menjanjikan keuntungan pasti karena setiap aktivitas trading memiliki risiko kerugian pasar.

Apabila ada pihak luar yang menjanjikan profit tetap atas nama Imaginary Liquidity, pernyataan tersebut tidak mewakili kami.`,
			},
		},
	}
}

func help() Seed {
	return Seed{
		Slug:            "bantuan",
		Eyebrow:         "Pusat Bantuan",
		Title:           "Butuh panduan? Semua langkahnya ada di sini.",
		Lead:            "Cari panduan mulai dari aktivasi akun, pasang konektor MT5, atur risiko, sampai cara baca zona waktu. Masih bingung? Tim dukungan kami siap bantu.",
		MetaTitle:       "Pusat Bantuan | Imaginary Liquidity",
		MetaDescription: "Panduan langkah demi langkah penggunaan Imaginary Liquidity: aktivasi akun, strategi ILA, konektor MT5, tagihan, keamanan, dan zona waktu.",
		Sections: []Section{
			{
				Key:   "topik",
				Kind:  KindCards,
				Title: "Topik panduan",
				Lead:  "Pilih topik yang sesuai dengan kebutuhan Anda.",
				Items: []Item{
					{
						Label: "Memulai",
						Value: "Aktivasi akun, pengaturan risiko awal, dan menghubungkan notifikasi Telegram.",
						Icon:  "book",
						Href:  "/bantuan/memulai",
					},
					{
						Label: "Strategi & Sinyal",
						Value: "Cara kerja ILA 2.0 & 3.0, Time Cycle, konfirmasi CISD, dan alasan sinyal disaring.",
						Icon:  "layers",
						Href:  "/bantuan/strategi",
					},
					{
						Label: "Akun Broker & Konektor",
						Value: "Menghubungkan akun MT5 lewat EA, Desktop Windows, Android, maupun API broker.",
						Icon:  "plug",
						Href:  "/bantuan/akun-broker",
					},
					{
						Label: "Tagihan & Langganan",
						Value: "Siklus pembayaran bulanan, upgrade paket, promo voucher, dan ketentuan refund.",
						Icon:  "card",
						Href:  "/bantuan/tagihan",
					},
					{
						Label: "Keamanan Akun",
						Value: "Autentikasi dua faktor (2FA), pengelolaan sesi aktif, dan pengamanan akun.",
						Icon:  "shield",
						Href:  "/bantuan/keamanan",
					},
					{
						Label: "Sesi Pasar & Zona Waktu",
						Value: "Memahami peran jam New York untuk sesi pasar dan WIB untuk reset kuota harian.",
						Icon:  "clock",
						Href:  "/bantuan/zona-waktu",
					},
				},
			},
			{
				Key:   "kontak",
				Kind:  KindProse,
				Title: "Masih butuh bantuan langsung?",
				Body: `Hubungi tim dukungan kami melalui email ke **dukungan@rekavia.com**. Sertakan alamat email akun dan nomor invoice (jika terkait tagihan) agar tim kami dapat langsung menelusuri kendala Anda.

Tim dukungan beroperasi pada hari kerja. Untuk kendala teknis yang memengaruhi eksekusi, cantumkan kata "URGENT" pada subjek email.`,
			},
		},
	}
}

func legal() Seed {
	return Seed{
		Slug:            "legal",
		Eyebrow:         "Legal Center",
		Title:           "Dokumen Legal & Kebijakan Layanan.",
		Lead:            "Seluruh syarat penggunaan, kebijakan privasi, pengungkapan risiko trading, kebijakan pengembalian dana, dan aturan penggunaan wajar Imaginary Liquidity tersedia terbuka di sini.",
		MetaTitle:       "Legal Center | Imaginary Liquidity",
		MetaDescription: "Syarat & Ketentuan, Kebijakan Privasi, Disclaimer Risiko Trading, Kebijakan Pengembalian Dana, dan Kebijakan Penggunaan Wajar Imaginary Liquidity.",
		Sections: []Section{
			{
				Key:   "kapan",
				Kind:  KindTable,
				Title: "Ringkasan dokumen",
				Lead:  "Setiap dokumen mencantumkan nomor versi dan tanggal berlaku secara transparan.",
			},
			{
				Key:   "catatan",
				Kind:  KindCallout,
				Title: "Pembaruan dokumen",
				Body:  `Versi yang tampil di halaman ini adalah versi resmi yang sedang berlaku. Apabila terdapat pembaruan material, kami mencantumkan versi baru beserta tanggal efektifnya.`,
			},
		},
	}
}
