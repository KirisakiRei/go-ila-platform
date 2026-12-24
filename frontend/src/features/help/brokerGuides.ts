import type { PublicLang } from '@/lib/public-lang'
import { stripMarkdownForSearch } from './helpTopics'

export type BrokerGuideGroupId = 'forex' | 'crypto'

export type BrokerSubGuide = {
  slug: string
  brokerType: 'mt5' | 'ctrader' | 'matchtrader' | 'binance_futures' | 'bybit_futures' | 'okx_futures'
  group: BrokerGuideGroupId
  name: string
  methodLabel: string
  readMinutes: number
  summary: string
  menuPath: string
  prerequisites: string[]
  keywords: string[]
  contentMd: string
}

export type BrokerGuideGroupMeta = {
  id: BrokerGuideGroupId
  title: string
  description: string
}

export const BROKER_GROUPS_ID: BrokerGuideGroupMeta[] = [
  {
    id: 'forex',
    title: 'Forex, Gold, & Indices',
    description: 'Panduan lengkap untuk MetaTrader 5, cTrader, dan Match-Trader.',
  },
  {
    id: 'crypto',
    title: 'Crypto Perpetual Futures',
    description: 'Panduan penautan API dengan perlindungan IP Whitelist untuk Binance, Bybit, dan OKX.',
  },
]

export const BROKER_GROUPS_EN: BrokerGuideGroupMeta[] = [
  {
    id: 'forex',
    title: 'Forex, Gold, & Indices',
    description: 'Step-by-step setup guides for MetaTrader 5, cTrader, and Match-Trader.',
  },
  {
    id: 'crypto',
    title: 'Crypto Perpetual Futures',
    description: 'API setup with IP Whitelist protection for Binance, Bybit, and OKX.',
  },
]

const BROKER_GUIDES_ID: BrokerSubGuide[] = [
  {
    slug: 'mt5',
    brokerType: 'mt5',
    group: 'forex',
    name: 'MetaTrader 5',
    methodLabel: 'Paling praktis 1 klik lewat Desktop Windows, atau pasang manual di VPS',
    readMinutes: 2,
    summary: 'Unduh aplikasi Desktop Windows lalu pasang ke MetaTrader 5 dalam 1 klik, tanpa perlu menyetel EA dan WebRequest satu per satu.',
    menuPath: 'Akun Broker → + Hubungkan Akun → MetaTrader 5',
    prerequisites: [
      'Terminal MetaTrader 5 sudah terpasang dan login ke akun broker Anda',
      'Paket minimal Basic untuk memakai Konektor Lokal',
      'Aplikasi ILA Platform Desktop Windows untuk cara 1 klik paling cepat',
    ],
    keywords: [
      'mt5',
      'metatrader',
      'metatrader 5',
      'ea',
      'expert advisor',
      'set',
      'preset',
      'webrequest',
      '4014',
      'algo trading',
      'ilaconnector',
      'rekaviaconnector',
      'vps',
      'desktop',
      'windows',
      'android',
      'prop firm',
      'market watch',
      '1 klik',
      'otomatis',
    ],
    contentMd: `## 1. Cara tercepat: 1 klik lewat aplikasi Desktop

Cara paling praktis adalah lewat **ILA Platform Desktop Windows** di PC atau VPS tempat MetaTrader 5 berjalan. Anda cukup ikuti tiga langkah singkat:

1. Unduh **ILA Platform Desktop (.exe)** dari halaman **Akun Broker**, lalu buka dan masuk ke akun Anda.
2. Klik **+ Hubungkan Akun → MetaTrader 5**, isi **Nama Akun**, pilih **Mode Eksekusi** dan **Risiko per Trade**, centang Disclaimer Risiko Trading, lalu klik **Buat Koneksi MT5**.
3. Pada langkah berikutnya, klik **Pasang Otomatis ke MT5** lalu pilih terminal MetaTrader 5 Anda.

Aplikasi Desktop otomatis menyalin file EA dan preset token, menyalakan Algo Trading, mengatur izin koneksi, lalu membuka chart untuk Anda. Begitu selesai, status langsung berubah menjadi **MetaTrader 5 Terhubung**.

::preview[mt5-wizard]

## 2. Opsi manual untuk browser biasa atau VPS terpisah

Jika Anda membuka dashboard dari browser biasa atau terminal MetaTrader 5 berada di VPS lain, klik bagian **Atau pasang manual** di wizard lalu ikuti tiga langkah ini:

1. Klik **Unduh File EA** dan **Unduh Preset .set**, lalu salin file EA ke folder **File → Open Data Folder → MQL5 → Experts** di MT5 dan klik kanan **Expert Advisors → Refresh**.
2. Buka **Tools → Options → Expert Advisors**, centang **Allow Algorithmic Trading** dan **Allow WebRequest for listed URL**, lalu tambahkan \`https://ilatrading.com\`.
3. Tarik **ILAConnector** ke satu chart mana saja, buka tab **Inputs → Load**, pilih file \`.set\` tadi, lalu klik **OK**. Satu chart sudah cukup untuk semua pair di akun tersebut.

> [!catatan] Pengguna aplikasi Android
> Bila Anda menjalankan konektor di ponsel Android, matikan pembatasan baterai khusus aplikasi konektor agar tidak berhenti saat layar terkunci.

## 3. Jika MT5 belum langsung tersambung

- Pastikan tombol **Algo Trading** di bilah atas MetaTrader 5 menyala hijau.
- Bila muncul kode **4014** di tab Experts, cek kembali apakah \`https://ilatrading.com\` sudah tercantum persis di daftar **Allow WebRequest**.
- Pastikan semua pair yang ingin Anda jalankan sudah muncul di panel **Market Watch** MetaTrader 5.`,
  },
  {
    slug: 'ctrader',
    brokerType: 'ctrader',
    group: 'forex',
    name: 'cTrader',
    methodLabel: 'Otorisasi langsung via cTrader ID resmi',
    readMinutes: 2,
    summary: 'Menghubungkan seluruh akun broker di bawah cTrader ID Anda secara aman tanpa memasang aplikasi tambahan.',
    menuPath: 'Akun Broker → + Hubungkan Akun → cTrader',
    prerequisites: [
      'Akun cTrader ID yang aktif dan sudah terhubung dengan broker Anda',
      'Email akun dashboard Anda sudah terverifikasi',
    ],
    keywords: ['ctrader', 'ctrader id', 'oauth', 'otorisasi', 'forex', 'gold', 'indices'],
    contentMd: `## 1. Pilih cTrader di halaman Akun Broker

1. Buka menu **Akun Broker** lalu klik **+ Hubungkan Akun**.
2. Pada bagian **Forex, Gold, & Indices**, pilih **cTrader**.

## 2. Tentukan pengaturan awal sebelum otorisasi

Sebelum diarahkan ke halaman resmi cTrader, tentukan dua setelan awal untuk akun Anda:

- **Mode Eksekusi Awal** — pilih **Manual** bila ingin meninjau setiap sinyal lebih dulu, atau **Otomatis** bila paket Anda sudah mendukungnya.
- **Risiko per Trade** — masukkan persentase risiko per transaksi. Rentang yang umum dan aman adalah antara 0,10% sampai 1,00%.

Centang persetujuan Disclaimer Risiko Trading lalu klik **Lanjutkan ke cTrader**.

::preview[ctrader-auth]

## 3. Setujui akses di halaman resmi cTrader

1. Masuk menggunakan **cTrader ID** Anda pada halaman resmi cTrader yang terbuka.
2. Klik tombol persetujuan akses agar platform dapat membaca saldo dan menjalankan order sesuai izin Anda.
3. Anda akan diarahkan kembali ke dashboard, dan seluruh akun trading yang berada di bawah cTrader ID tersebut akan langsung tersinkronisasi otomatis.

> [!perhatian] Kata sandi tetap berada di cTrader
> Anda tidak pernah memasukkan kata sandi cTrader di dashboard kami. Izin akses selalu dapat Anda cabut kapan saja baik dari halaman **Akun Broker** maupun dari pengaturan akun cTrader Anda.`,
  },
  {
    slug: 'matchtrader',
    brokerType: 'matchtrader',
    group: 'forex',
    name: 'Match-Trader',
    methodLabel: 'Koneksi langsung memakai Access Token',
    readMinutes: 2,
    summary: 'Cara mengambil Access Token dari menu API Access di Match-Trader lalu menautkannya ke dashboard.',
    menuPath: 'Akun Broker → + Hubungkan Akun → Match-Trader',
    prerequisites: [
      'Akses masuk ke web atau aplikasi Match-Trader dari broker Anda',
      'Fitur API Access sudah tersedia pada akun broker Match-Trader Anda',
    ],
    keywords: ['match-trader', 'matchtrader', 'access token', 'api access', 'token', 'forex'],
    contentMd: `## 1. Ambil Access Token dari Match-Trader

1. Masuk ke web atau aplikasi **Match-Trader** milik broker Anda.
2. Buka menu **Profil** atau **Pengaturan Akun** di pojok kanan atas.
3. Pilih menu **API Access**.
4. Buat Access Token baru atau salin token yang tersedia.

## 2. Hubungkan token di dashboard

1. Buka menu **Akun Broker** lalu klik **+ Hubungkan Akun**.
2. Pada bagian **Forex, Gold, & Indices**, pilih **Match-Trader**.
3. Isi **Nama Akun** sesuai keinginan Anda, misalnya Akun Utama Match-Trader.
4. Tempel token tadi pada kolom **Access Token**.
5. Pilih **Mode Eksekusi** dan isi **Risiko per Trade** dalam persen.
6. Centang persetujuan Disclaimer Risiko Trading lalu klik **Hubungkan Match-Trader**.

::preview[matchtrader-token]

> [!catatan] Keamanan Access Token
> Access Token disimpan secara terenkripsi dan tidak akan ditampilkan kembali setelah tersimpan. Jika sewaktu-waktu Anda memperbarui token di broker, cukup perbarui atau hubungkan ulang dari halaman **Akun Broker**.`,
  },
  {
    slug: 'binance-futures',
    brokerType: 'binance_futures',
    group: 'crypto',
    name: 'Binance Futures',
    methodLabel: 'API Key dengan IP Whitelist untuk USD-M Futures',
    readMinutes: 4,
    summary: 'Cara membuat API Key Binance yang aman dengan pembatasan IP server, izin khusus Futures, dan One-Way Mode.',
    menuPath: 'Akun Broker → + Hubungkan Akun → Binance Futures',
    prerequisites: [
      'Akun Binance yang sudah mengaktifkan dompet USD-M Futures',
      'Position Mode pada USD-M Futures sudah disetel ke One-Way Mode',
    ],
    keywords: ['binance', 'binance futures', 'usd-m', 'api key', 'api secret', 'whitelist', 'one-way', 'leverage', 'isolated', 'cross', 'crypto'],
    contentMd: `## 1. Salin IP Server dari dashboard terlebih dahulu

1. Buka menu **Akun Broker** lalu klik **+ Hubungkan Akun**.
2. Pada bagian **Crypto Perpetual Futures**, pilih **Binance Futures**.
3. Klik tombol **Salin** di samping alamat **IP Server** yang tampil di bagian atas formulir. Anda akan membutuhkannya saat membuat API Key di Binance.

## 2. Buat API Key di Binance

1. Masuk ke akun Binance Anda lalu buka menu **API Management**.
2. Klik **Create API** dan pilih tipe **System generated**.
3. Beri label API Key agar mudah diingat, lalu selesaikan verifikasi keamanan Binance.
4. Pada bagian **IP access restrictions**, pilih **Restrict access to trusted IPs only**, lalu tempel alamat IP Server yang tadi Anda salin.
5. Pada bagian **API restrictions**, centang **hanya dua izin**:
   - **Enable Reading**
   - **Enable Futures**
6. Biarkan izin **Withdraw**, **Internal Transfer**, dan izin lain dalam keadaan **mati**.
7. Simpan pengaturan lalu salin **API Key** dan **API Secret** Anda.

> [!perhatian] Wajib memakai One-Way Mode
> Pastikan pengaturan **Position Mode** di Binance USD-M Futures Anda memakai **One-Way Mode**, bukan Hedge Mode. Jika masih Hedge Mode, pembukaan order dari sinyal dapat ditolak oleh exchange.

## 3. Lengkapi formulir di dashboard

1. Kembali ke jendela **Hubungkan Binance Futures** di dashboard.
2. Isi **Nama Akun**, tempel **API Key** dan **API Secret**.
3. Pilih **Mode Eksekusi** dan isi **Risiko per Trade** berdasarkan persen ekuitas.
4. Atur **Leverage** antara 1x sampai 50x serta pilih **Margin Mode** antara **Isolated** atau **Cross**. Leverage akan otomatis diturunkan jika jarak Stop Loss melebihi batas aman likuidasi.
5. Centang persetujuan Disclaimer Risiko Trading lalu klik **Hubungkan Binance Futures**.

::preview[crypto-binance]`,
  },
  {
    slug: 'bybit-futures',
    brokerType: 'bybit_futures',
    group: 'crypto',
    name: 'Bybit Futures',
    methodLabel: 'API Key dengan IP Whitelist untuk Linear Perpetual',
    readMinutes: 4,
    summary: 'Panduan membuat API Key Read-Write di Bybit dengan pembatasan IP server, izin Contract Trade, dan One-Way Mode.',
    menuPath: 'Akun Broker → + Hubungkan Akun → Bybit Futures',
    prerequisites: [
      'Akun Bybit aktif dengan saldo pada dompet kontrak Linear Perpetual',
      'Position Mode kontrak Linear Perpetual sudah memakai One-Way Mode',
    ],
    keywords: ['bybit', 'bybit futures', 'linear perpetual', 'contract trade', 'api key', 'api secret', 'whitelist', 'one-way', 'leverage', 'crypto'],
    contentMd: `## 1. Salin IP Server dari dashboard

1. Buka menu **Akun Broker** lalu klik **+ Hubungkan Akun**.
2. Pada bagian **Crypto Perpetual Futures**, pilih **Bybit Futures**.
3. Klik tombol **Salin** pada kolom **IP Server** di bagian atas formulir.

## 2. Buat API Key di Bybit

1. Masuk ke akun Bybit Anda lalu buka halaman **API Management**.
2. Pilih **Create New Key**, lalu pilih **System-generated API Keys**.
3. Pilih penggunaan **API Transaction** dengan hak akses **Read-Write**.
4. Pada bagian pembatasan IP, pilih **Only IPs with permissions granted** lalu tempel alamat IP Server yang tadi Anda salin.
5. Pada daftar izin akses, centang **hanya Contract Trade** untuk **Orders & Positions**.
6. Pastikan izin **Withdraw** dan **Transfer** tetap nonaktif demi keamanan saldo Anda.
7. Selesaikan konfirmasi lalu salin **API Key** dan **API Secret** yang ditampilkan.

> [!perhatian] Pastikan One-Way Mode aktif
> Di halaman perdagangan Linear Perpetual Bybit, pastikan pengaturan posisi memakai **One-Way Mode** agar eksekusi sinyal berjalan lancar tanpa bentrok posisi.

## 3. Simpan koneksi di dashboard

1. Kembali ke formulir **Bybit Futures** di dashboard.
2. Masukkan **Nama Akun**, **API Key**, dan **API Secret**.
3. Pilih **Mode Eksekusi**, masukkan **Risiko per Trade**, lalu tentukan **Leverage** dan **Margin Mode** antara Isolated atau Cross.
4. Centang persetujuan Disclaimer Risiko Trading lalu klik **Hubungkan Bybit Futures**.

::preview[crypto-bybit]`,
  },
  {
    slug: 'okx-futures',
    brokerType: 'okx_futures',
    group: 'crypto',
    name: 'OKX Futures',
    methodLabel: 'V5 API Key, Passphrase, dan IP Allowlist',
    readMinutes: 4,
    summary: 'Langkah membuat V5 API Key beserta Passphrase di OKX, mengatur IP allowlist, serta memilih mode margin yang tepat.',
    menuPath: 'Akun Broker → + Hubungkan Akun → OKX Futures',
    prerequisites: [
      'Akun OKX aktif dengan Account Mode Single-currency Margin atau Multi-currency Margin',
      'Position Mode sudah disetel ke One-Way Mode',
    ],
    keywords: ['okx', 'okx futures', 'v5 api', 'passphrase', 'allowlist', 'single-currency', 'multi-currency', 'one-way', 'leverage', 'crypto'],
    contentMd: `## 1. Salin IP Server dari dashboard

1. Buka menu **Akun Broker** lalu klik **+ Hubungkan Akun**.
2. Pada bagian **Crypto Perpetual Futures**, pilih **OKX Futures**.
3. Klik tombol **Salin** di samping alamat **IP Server** di bagian atas formulir.

## 2. Buat V5 API Key dan Passphrase di OKX

1. Masuk ke akun OKX lalu buka menu **API**.
2. Pilih **Create V5 API Key** dengan tujuan **API Trading**.
3. Buat **Passphrase** khusus untuk API Key ini dan catat dengan teliti karena akan dimasukkan ke dashboard.
4. Pada kolom **IP address allowlist**, tempel alamat IP Server yang tadi Anda salin.
5. Pada bagian izin akses, centang **hanya Read dan Trade**. Biarkan izin **Withdraw** tetap nonaktif.
6. Setelah verifikasi selesai, salin **API Key** dan **API Secret** Anda.

> [!perhatian] Periksa Account Mode dan Position Mode di OKX
> OKX membutuhkan mode akun **Single-currency Margin** atau **Multi-currency Margin**, bukan Simple Mode, serta **Position Mode One-Way** agar order futures dapat dieksekusi dengan benar.

## 3. Hubungkan akun OKX di dashboard

1. Kembali ke formulir **OKX Futures** di dashboard.
2. Isi **Nama Akun**, lalu tempel **API Key**, **API Secret**, dan **API Passphrase** yang baru Anda buat.
3. Pilih **Mode Eksekusi**, isi **Risiko per Trade**, serta atur **Leverage** dan **Margin Mode** pilihan Anda.
4. Centang persetujuan Disclaimer Risiko Trading lalu klik **Hubungkan OKX Futures**.

::preview[crypto-okx]`,
  },
]

const BROKER_GUIDES_EN: BrokerSubGuide[] = [
  {
    slug: 'mt5',
    brokerType: 'mt5',
    group: 'forex',
    name: 'MetaTrader 5',
    methodLabel: 'Fastest 1-click setup via Windows Desktop, or manual VPS install',
    readMinutes: 2,
    summary: 'Download the Windows Desktop app and connect MetaTrader 5 in one click, without configuring EA files or WebRequest manually.',
    menuPath: 'Broker Accounts → + Connect Account → MetaTrader 5',
    prerequisites: [
      'MetaTrader 5 installed and signed in to your broker account',
      'Basic plan or higher to access Local Connector',
      'ILA Platform Windows Desktop app for the fastest 1-click setup',
    ],
    keywords: ['mt5', 'metatrader', 'ea', 'expert advisor', 'set', 'preset', 'webrequest', '4014', 'algo trading', 'ilaconnector', 'rekaviaconnector', 'vps', 'desktop', 'android', '1-click'],
    contentMd: `## 1. Fastest way: 1-click via Windows Desktop

The easiest way to connect is with the **ILA Platform Windows Desktop** app on the same PC or VPS as MetaTrader 5:

1. Download **ILA Platform Desktop (.exe)** from **Broker Accounts**, open it, and sign in.
2. Click **+ Connect Account → MetaTrader 5**, fill in **Account Name**, **Execution Mode**, and **Risk per Trade**, accept the Trading Risk Disclaimer, and click **Create MT5 Connection**.
3. Click **Auto Install to MT5** and select your MetaTrader 5 terminal.

The Desktop app automatically copies the EA and preset token, enables Algo Trading, configures permissions, and opens the chart for you. Status switches to **MetaTrader 5 Connected** right away.

::preview[mt5-wizard]

## 2. Manual option for web browsers or another VPS

If you are using a regular browser or MetaTrader 5 runs on a separate VPS, expand the manual section in the wizard:

1. Click **Download EA File** and **Download .set Preset**, copy the EA into MT5 **File → Open Data Folder → MQL5 → Experts**, then right-click **Expert Advisors → Refresh**.
2. Open **Tools → Options → Expert Advisors**, check **Allow Algorithmic Trading** and **Allow WebRequest for listed URL**, and add \`https://ilatrading.com\`.
3. Drag **ILAConnector** onto any single chart, open **Inputs → Load**, select your \`.set\` file, and click **OK**. One chart covers every pair on the account.

> [!catatan] Android Connector tip
> If you use the Android connector app, disable battery optimization for the app so the OS never pauses it in the background.

## 3. If MT5 does not connect right away

- Confirm the **Algo Trading** toolbar button in MetaTrader 5 is green.
- If error **4014** appears in the Experts tab, check that \`https://ilatrading.com\` is listed under **Allow WebRequest**.
- Make sure the pairs you trade are visible in MetaTrader 5 **Market Watch**.`,
  },
  {
    slug: 'ctrader',
    brokerType: 'ctrader',
    group: 'forex',
    name: 'cTrader',
    methodLabel: 'Direct authorization via official cTrader ID',
    readMinutes: 2,
    summary: 'Authorize your cTrader ID securely to sync all trading accounts under it with no extra software.',
    menuPath: 'Broker Accounts → + Connect Account → cTrader',
    prerequisites: [
      'Active cTrader ID linked to your broker',
      'Verified dashboard email address',
    ],
    keywords: ['ctrader', 'ctrader id', 'oauth', 'authorization', 'forex', 'gold'],
    contentMd: `## 1. Choose cTrader in Broker Accounts

Open **Broker Accounts**, click **+ Connect Account**, and select **cTrader** under **Forex, Gold, & Indices**.

## 2. Pick initial execution mode and risk

Choose **Manual** or **Auto** execution mode and set your **Risk per Trade** percentage, then check the Trading Risk Disclaimer and click **Continue to cTrader**.

::preview[ctrader-auth]

## 3. Approve access on cTrader

Sign in with your official **cTrader ID** and approve access. You will return to the dashboard with every trading account under that cTrader ID connected automatically.

> [!perhatian] Your password stays with cTrader
> You never share your cTrader password with our platform, and you can revoke access anytime from either **Broker Accounts** or cTrader settings.`,
  },
  {
    slug: 'matchtrader',
    brokerType: 'matchtrader',
    group: 'forex',
    name: 'Match-Trader',
    methodLabel: 'Direct connection via Access Token',
    readMinutes: 2,
    summary: 'Generate an Access Token from Match-Trader API Access and link your account in seconds.',
    menuPath: 'Broker Accounts → + Connect Account → Match-Trader',
    prerequisites: [
      'Login access to your broker Match-Trader web or mobile app',
      'API Access enabled on your broker account',
    ],
    keywords: ['match-trader', 'matchtrader', 'access token', 'api access', 'token'],
    contentMd: `## 1. Copy your Access Token from Match-Trader

1. Sign in to your broker **Match-Trader** web or app interface.
2. Open **Profile** or **Account Settings** in the top-right corner and select **API Access**.
3. Create or copy your **Access Token**.

## 2. Link the account in the dashboard

1. Open **Broker Accounts**, click **+ Connect Account**, and select **Match-Trader**.
2. Enter an **Account Name**, paste your **Access Token**, choose your **Execution Mode** and **Risk per Trade**, accept the Trading Risk Disclaimer, and submit.

::preview[matchtrader-token]

> [!catatan] Encrypted storage
> Your Access Token is stored encrypted and is never displayed again after saving.`,
  },
  {
    slug: 'binance-futures',
    brokerType: 'binance_futures',
    group: 'crypto',
    name: 'Binance Futures',
    methodLabel: 'API Key with IP Whitelist for USD-M Futures',
    readMinutes: 4,
    summary: 'Create a restricted Binance API Key with server IP Whitelist, Futures-only permissions, and One-Way Mode.',
    menuPath: 'Broker Accounts → + Connect Account → Binance Futures',
    prerequisites: [
      'Binance account with USD-M Futures wallet activated',
      'USD-M Futures Position Mode set to One-Way Mode',
    ],
    keywords: ['binance', 'binance futures', 'usd-m', 'api key', 'api secret', 'whitelist', 'one-way', 'leverage', 'crypto'],
    contentMd: `## 1. Copy the server IP from the dashboard

Open **Broker Accounts → + Connect Account → Binance Futures** and click **Copy** next to the displayed **Server IP**.

## 2. Create a restricted API Key in Binance

1. Open **API Management** in Binance and click **Create API → System generated**.
2. Select **Restrict access to trusted IPs only** and paste the server IP you copied.
3. Enable **only Enable Reading** and **Enable Futures**. Leave **Withdraw** and **Transfer** unchecked.
4. Save and copy your **API Key** and **API Secret**.

> [!perhatian] One-Way Mode is required
> Set your USD-M Futures Position Mode to **One-Way Mode** rather than Hedge Mode before executing signals.

## 3. Finish linking in the dashboard

Enter your **Account Name**, **API Key**, **API Secret**, **Execution Mode**, **Risk per Trade**, **Leverage**, and **Margin Mode** between Isolated or Cross, accept the Trading Risk Disclaimer, and click **Connect Binance Futures**.

::preview[crypto-binance]`,
  },
  {
    slug: 'bybit-futures',
    brokerType: 'bybit_futures',
    group: 'crypto',
    name: 'Bybit Futures',
    methodLabel: 'API Key with IP Whitelist for Linear Perpetual',
    readMinutes: 4,
    summary: 'Create a Read-Write Bybit API Key with server IP protection, Contract Trade permission, and One-Way Mode.',
    menuPath: 'Broker Accounts → + Connect Account → Bybit Futures',
    prerequisites: [
      'Active Bybit account funded for Linear Perpetual trading',
      'Linear Perpetual Position Mode set to One-Way Mode',
    ],
    keywords: ['bybit', 'bybit futures', 'linear perpetual', 'contract trade', 'api key', 'whitelist', 'one-way', 'crypto'],
    contentMd: `## 1. Copy the server IP from the dashboard

Open **Broker Accounts → + Connect Account → Bybit Futures** and copy the **Server IP** shown at the top of the form.

## 2. Create an API Key in Bybit

1. Open **API Management** in Bybit and choose **System-generated API Keys** with **Read-Write** access.
2. Choose **Only IPs with permissions granted** and paste the server IP.
3. Check **only Contract Trade** for **Orders & Positions**, keeping **Withdraw** and **Transfer** off.
4. Copy your **API Key** and **API Secret**.

> [!perhatian] Confirm One-Way Mode
> Make sure your Linear Perpetual contracts use **One-Way Mode** so signal orders execute cleanly.

## 3. Save in the dashboard

Paste your **API Key** and **API Secret**, pick **Execution Mode**, **Risk per Trade**, **Leverage**, and **Margin Mode**, accept the Trading Risk Disclaimer, and submit.

::preview[crypto-bybit]`,
  },
  {
    slug: 'okx-futures',
    brokerType: 'okx_futures',
    group: 'crypto',
    name: 'OKX Futures',
    methodLabel: 'V5 API Key, Passphrase, and IP Allowlist',
    readMinutes: 4,
    summary: 'Create an OKX V5 API Key with Passphrase, server IP allowlist, and the required Margin and One-Way Mode.',
    menuPath: 'Broker Accounts → + Connect Account → OKX Futures',
    prerequisites: [
      'OKX Account Mode set to Single-currency Margin or Multi-currency Margin',
      'Position Mode set to One-Way Mode',
    ],
    keywords: ['okx', 'okx futures', 'v5 api', 'passphrase', 'allowlist', 'single-currency', 'multi-currency', 'one-way', 'crypto'],
    contentMd: `## 1. Copy the server IP from the dashboard

Open **Broker Accounts → + Connect Account → OKX Futures** and copy the **Server IP** shown at the top.

## 2. Create a V5 API Key and Passphrase in OKX

1. Open the **API** menu in OKX and select **API Trading**.
2. Create a dedicated **Passphrase** for this key and store it carefully.
3. Paste the server IP into **IP address allowlist**.
4. Check **only Read and Trade**, leaving **Withdraw** disabled.
5. Copy your **API Key** and **API Secret**.

> [!perhatian] Check Account Mode and Position Mode
> OKX requires **Single-currency Margin** or **Multi-currency Margin** rather than Simple Mode, along with **One-Way Mode** for positions.

## 3. Connect in the dashboard

Fill in **Account Name**, **API Key**, **API Secret**, and **API Passphrase**, configure **Execution Mode**, **Risk per Trade**, **Leverage**, and **Margin Mode**, accept the Trading Risk Disclaimer, and click **Connect OKX Futures**.

::preview[crypto-okx]`,
  },
]

export function getBrokerGuides(lang: PublicLang): BrokerSubGuide[] {
  return lang === 'en' ? BROKER_GUIDES_EN : BROKER_GUIDES_ID
}

export function getBrokerGroups(lang: PublicLang): BrokerGuideGroupMeta[] {
  return lang === 'en' ? BROKER_GROUPS_EN : BROKER_GROUPS_ID
}

export function findBrokerGuide(lang: PublicLang, slug?: string): BrokerSubGuide | undefined {
  if (!slug) return undefined
  const clean = slug.trim().toLowerCase()
  const aliases: Record<string, string> = {
    metatrader: 'mt5',
    'metatrader-5': 'mt5',
    binance: 'binance-futures',
    binance_futures: 'binance-futures',
    bybit: 'bybit-futures',
    bybit_futures: 'bybit-futures',
    okx: 'okx-futures',
    okx_futures: 'okx-futures',
    'match-trader': 'matchtrader',
  }
  const normalized = aliases[clean] ?? clean
  return getBrokerGuides(lang).find((item) => item.slug === normalized)
}

export type BrokerSearchHit = {
  guide: BrokerSubGuide
  snippet: string | null
}

/** Mengindeks sub-tutorial broker agar muncul saat user mencari istilah khusus broker di halaman hub. */
export function searchBrokerGuides(guides: BrokerSubGuide[], rawQuery: string): BrokerSearchHit[] {
  const needle = rawQuery.trim().toLowerCase()
  if (needle === '') return []

  const hits: BrokerSearchHit[] = []
  for (const guide of guides) {
    const plainBody = stripMarkdownForSearch(guide.contentMd)
    const directMatch =
      guide.name.toLowerCase().includes(needle) ||
      guide.methodLabel.toLowerCase().includes(needle) ||
      guide.summary.toLowerCase().includes(needle) ||
      guide.keywords.some((word) => word.toLowerCase().includes(needle)) ||
      guide.prerequisites.some((item) => item.toLowerCase().includes(needle))

    const bodyIdx = plainBody.toLowerCase().indexOf(needle)
    if (!directMatch && bodyIdx === -1) continue

    let snippet: string | null = null
    if (bodyIdx !== -1) {
      const start = Math.max(0, bodyIdx - 48)
      const end = Math.min(plainBody.length, bodyIdx + needle.length + 96)
      const prefix = start > 0 ? '…' : ''
      const suffix = end < plainBody.length ? '…' : ''
      snippet = `${prefix}${plainBody.slice(start, end).trim()}${suffix}`
    }

    hits.push({ guide, snippet })
  }

  return hits
}
