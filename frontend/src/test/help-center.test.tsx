import { describe, expect, it, vi, afterEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { HelpCenterView } from '@/features/help/HelpCenterView'
import { HelpTimezoneView } from '@/features/help/HelpTimezoneView'
import { stripMarkdownForSearch } from '@/features/help/helpTopics'
import LegalCenterPage from '@/pages/public/legal/LegalCenterPage'
import { MarkdownView } from '@/pages/public/legal/MarkdownView'
import { outlineFromBlocks, parseMarkdown } from '@/pages/public/legal/markdown-parse'
import { renderInlineBlock } from '@/pages/public/legal/markdown-inline'
import { publicContentApi } from '@/lib/system-api'

function renderWithRouter(ui: React.ReactElement, initialEntry: string) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Pusat Bantuan & Panduan terpadu', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('menemukan panduan dari isi langkah saat mencari istilah Equity Awal dan menampilkan cuplikan', async () => {
    vi.spyOn(publicContentApi, 'faq').mockResolvedValue([])

    renderWithRouter(<HelpCenterView surface="app" />, '/panduan')

    const searchInput = screen.getByLabelText(/cari panduan dan pertanyaan umum/i)
    fireEvent.change(searchInput, { target: { value: 'Equity Awal' } })

    expect(await screen.findByText('Risiko, Lot, & Proteksi Posisi')).toBeInTheDocument()
    expect(await screen.findByText(/Menampilkan \d+ panduan yang cocok/i)).toBeInTheDocument()
  })

  it('menyelesaikan alias slug lama /bantuan/strategi dan /panduan/strategi tanpa 404', () => {
    renderWithRouter(<HelpCenterView surface="public" />, '/bantuan/strategi')
    expect(
      screen.getByRole('heading', { level: 1, name: /Radar & (Sinyal|Signals)/i }),
    ).toBeInTheDocument()

    renderWithRouter(<HelpCenterView surface="app" />, '/panduan/strategi')
    expect(screen.getByRole('heading', { level: 1, name: 'Radar & Sinyal' })).toBeInTheDocument()
    expect(
      screen.getByRole('heading', {
        level: 2,
        name: /Bedanya Riwayat Setup Sinyal dan halaman Posisi & Eksekusi/i,
      }),
    ).toBeInTheDocument()
  })

  it('menampilkan jalur menu, tombol aksi dashboard, dan navigasi Prev/Next di mode app', () => {
    renderWithRouter(<HelpCenterView surface="app" />, '/panduan/radar-sinyal')

    expect(screen.getAllByText('Trading → Radar & Sinyal').length).toBeGreaterThanOrEqual(1)
    const actionLink = screen.getByRole('link', { name: /Buka Radar & Sinyal/i })
    expect(actionLink).toHaveAttribute('href', '/sinyal')

    const adjacentNav = screen.getByRole('navigation', {
      name: /Panduan sebelumnya dan berikutnya/i,
    })
    expect(within(adjacentNav).getByRole('link', { name: /Mulai Cepat/i })).toHaveAttribute(
      'href',
      '/panduan/memulai',
    )
    expect(
      within(adjacentNav).getByRole('link', { name: /Akun Trading & Konektor/i }),
    ).toHaveAttribute('href', '/panduan/akun-broker')
  })

  it('merender tabel zona waktu dalam wadah overflow-x-auto agar aman di mobile', async () => {
    vi.spyOn(publicContentApi, 'status').mockResolvedValue({
      time_pair: { wib: '19:00', ny: '08:00' },
      market: {
        label: 'Pasar buka',
        next_label: 'Tutup sesi New York',
        next_change_pair: { wib: '04:00', ny: '17:00' },
      },
    } as Awaited<ReturnType<typeof publicContentApi.status>>)

    const { container } = renderWithRouter(
      <HelpTimezoneView surface="app" />,
      '/panduan/zona-waktu',
    )

    expect(
      screen.getByRole('heading', { level: 1, name: /Kenapa ada dua jam di dashboard/i }),
    ).toBeInTheDocument()
    const scrollWrapper = container.querySelector('.overflow-x-auto')
    expect(scrollWrapper).not.toBeNull()
    expect(await screen.findByText(/Saat ini 08:00 NY/i)).toBeInTheDocument()
  })

  it('merender tautan aman dan inline code serta memblokir tautan javascript:', () => {
    const safeNodes = renderInlineBlock(
      'Baca [Kebijakan](/legal/refund) atau ketik `Equity Awal` dan [bahaya](javascript:alert(1)).',
      'uji',
      { tone: 'adaptive' },
    )
    const { container } = render(<p>{safeNodes}</p>)

    const link = screen.getByRole('link', { name: 'Kebijakan' })
    expect(link).toHaveAttribute('href', '/legal/refund')
    expect(container.querySelector('code')?.textContent).toBe('Equity Awal')
    expect(screen.queryByRole('link', { name: 'bahaya' })).toBeNull()
    expect(container.textContent).toContain('bahaya')
  })

  it('menampilkan direktori 7 sub-tutorial broker di halaman Akun Trading & Konektor', () => {
    renderWithRouter(<HelpCenterView surface="app" />, '/panduan/akun-broker')

    expect(
      screen.getByRole('heading', { level: 2, name: /Pilih panduan koneksi sesuai broker Anda/i }),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /MetaTrader 5/i })).toHaveAttribute(
      'href',
      '/panduan/akun-broker/mt5',
    )
    expect(screen.getByRole('link', { name: /MetaTrader 4/i })).toHaveAttribute(
      'href',
      '/panduan/akun-broker/mt4',
    )
    expect(screen.getByRole('link', { name: /cTrader/i })).toHaveAttribute(
      'href',
      '/panduan/akun-broker/ctrader',
    )
    expect(screen.getByRole('link', { name: /Match-Trader/i })).toHaveAttribute(
      'href',
      '/panduan/akun-broker/matchtrader',
    )
    expect(screen.getByRole('link', { name: /Binance Futures/i })).toHaveAttribute(
      'href',
      '/panduan/akun-broker/binance-futures',
    )
    expect(screen.getByRole('link', { name: /Bybit Futures/i })).toHaveAttribute(
      'href',
      '/panduan/akun-broker/bybit-futures',
    )
    expect(screen.getByRole('link', { name: /OKX Futures/i })).toHaveAttribute(
      'href',
      '/panduan/akun-broker/okx-futures',
    )
  })

  it('merender halaman sub-tutorial MT5 lengkap dengan breadcrumb 3 tingkat dan navigasi broker', () => {
    renderWithRouter(<HelpCenterView surface="app" />, '/panduan/akun-broker/mt5')

    expect(
      screen.getByRole('heading', { level: 1, name: /Cara Menghubungkan MetaTrader 5/i }),
    ).toBeInTheDocument()
    expect(screen.getAllByText('https://api.ilatrading.com').length).toBeGreaterThanOrEqual(1)

    const breadcrumb = screen.getByRole('navigation', { name: /Jejak navigasi/i })
    expect(
      within(breadcrumb).getByRole('link', { name: /Akun Trading & Konektor/i }),
    ).toHaveAttribute('href', '/panduan/akun-broker')

    const adjacent = screen.getByRole('navigation', {
      name: /Panduan broker sebelumnya dan berikutnya/i,
    })
    expect(within(adjacent).getByRole('link', { name: /MetaTrader 4/i })).toHaveAttribute(
      'href',
      '/panduan/akun-broker/mt4',
    )
  })

  it('merender halaman sub-tutorial MT4 lengkap dengan langkah MQL4 dan 1 klik Desktop', () => {
    renderWithRouter(<HelpCenterView surface="app" />, '/panduan/akun-broker/mt4')

    expect(
      screen.getByRole('heading', { level: 1, name: /Cara Menghubungkan MetaTrader 4/i }),
    ).toBeInTheDocument()
    expect(screen.getAllByText(/ILAConnector\.ex4/i).length).toBeGreaterThanOrEqual(1)
  })

  it('menemukan sub-tutorial OKX Futures saat mencari kata Passphrase di hub', async () => {
    vi.spyOn(publicContentApi, 'faq').mockResolvedValue([])

    renderWithRouter(<HelpCenterView surface="app" />, '/panduan')

    const searchInput = screen.getByLabelText(/cari panduan dan pertanyaan umum/i)
    fireEvent.change(searchInput, { target: { value: 'Passphrase' } })

    expect(await screen.findByRole('link', { name: /Koneksi OKX Futures/i })).toHaveAttribute(
      'href',
      '/panduan/akun-broker/okx-futures',
    )
  })

  it('merender potongan UI dashboard pada panduan risiko dan sub-panduan MT5 dengan badge Contoh tampilan', () => {
    renderWithRouter(<HelpCenterView surface="app" />, '/panduan/risiko-proteksi')

    expect(screen.getAllByText('Contoh tampilan').length).toBe(2)
    expect(
      screen.getByText(/Pilih basis Dinamis atau Equity Awal sesuai gaya akun Anda/i),
    ).toBeInTheDocument()

    renderWithRouter(<HelpCenterView surface="app" />, '/panduan/akun-broker/mt5')

    expect(screen.getByText('Hubungkan Akun → Wizard MetaTrader 5')).toBeInTheDocument()
    expect(
      screen.getByText(/Status otomatis berubah hijau begitu EA tersambung/i),
    ).toBeInTheDocument()
  })

  it('menghapus penanda ::preview[...] dari teks pencarian agar tidak bocor ke cuplikan', () => {
    const cleaned = stripMarkdownForSearch(
      '## 1. Judul\n\nParagraf pembuka.\n\n::preview[risk-basis]\n\nParagraf penutup.',
    )
    expect(cleaned).not.toContain('::preview')
    expect(cleaned).not.toContain('risk-basis')
    expect(cleaned).toBe('1. Judul Paragraf pembuka. Paragraf penutup.')
  })

  it('menerapkan min-w-0 pada article Pusat Bantuan agar tabel tidak memicu overflow mobile', () => {
    const { container } = renderWithRouter(
      <HelpCenterView surface="app" />,
      '/panduan/risiko-proteksi',
    )
    const article = container.querySelector('article')
    expect(article).not.toBeNull()
    expect(article?.className).toContain('min-w-0')
  })

  it('mendeduplikasi ID heading H2 secara identik antara outlineFromBlocks dan MarkdownView', () => {
    const md = '## Ketentuan\n\nIsi satu.\n\n## Ketentuan\n\nIsi dua.'
    const blocks = parseMarkdown(md)
    const outline = outlineFromBlocks(blocks)
    expect(outline.map((item) => item.id)).toEqual(['ketentuan', 'ketentuan-2'])

    const { container } = render(<MarkdownView source={md} blocks={blocks} tone="adaptive" />)
    const headingIds = Array.from(container.querySelectorAll('h2')).map((el) => el.id)
    expect(headingIds).toEqual(['ketentuan', 'ketentuan-2'])
  })

  it('merender LegalCenterPage tanpa scrollbar vertikal tab, dengan breadcrumb aria-current, prose 68ch, dan Prev/Next', () => {
    const { container } = renderWithRouter(<LegalCenterPage />, '/legal/privacy')

    const tabNav = screen.getByRole('navigation', { name: /^(Legal documents|Dokumen legal)$/i })
    expect(tabNav.className).toContain('overflow-y-hidden')
    expect(tabNav.className).toContain('scrollbar-none')
    expect(tabNav.innerHTML).not.toContain('-bottom-px')

    const breadcrumb = screen.getByRole('navigation', { name: /Breadcrumb|Jejak navigasi/i })
    expect(breadcrumb.querySelector('[aria-current="page"]')).not.toBeNull()

    const adjacent = screen.getByRole('navigation', {
      name: /Adjacent legal documents|Dokumen legal sebelumnya dan berikutnya/i,
    })
    expect(within(adjacent).getAllByRole('link').length).toBeGreaterThanOrEqual(1)

    expect(container.querySelector('article')?.className).toContain('min-w-0')
    expect(container.querySelector('h2')?.className).toContain('scroll-mt-44')
    expect(container.querySelector('p.max-w-\\[68ch\\]')).not.toBeNull()
  })

  it('menemukan topik, sub-bagian, dan FAQ terkait saat mencari keyword telegram lengkap dengan highlight dan deep-link', async () => {
    vi.spyOn(publicContentApi, 'faq').mockResolvedValue([
      {
        id: 'faq-tg-1',
        category: 'Notifikasi',
        question: 'Bagaimana cara menyambungkan bot Telegram?',
        answer_md: 'Buka Pengaturan lalu klik Hubungkan Telegram.',
        sort_order: 1,
        is_active: true,
        updated_at: '2026-12-24T00:00:00Z',
      },
    ])

    const { container } = renderWithRouter(<HelpCenterView surface="app" />, '/panduan')

    const searchInput = screen.getByLabelText(/cari panduan dan pertanyaan umum/i)
    fireEvent.change(searchInput, { target: { value: 'telegram' } })

    // Tunggu debounce selesai & panel Hasil pencarian aktif
    expect(
      await screen.findByRole('heading', { level: 2, name: /Hasil pencarian/i }),
    ).toBeInTheDocument()

    // Topik utama yang membahas Telegram muncul terurut
    expect(screen.getByRole('link', { name: /Solusi Kendala Umum/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Mulai Cepat/i })).toBeInTheDocument()

    // Deep-link langsung ke sub-bagian H2 Telegram
    const sectionLink = screen.getByRole('link', {
      name: /4\. Notifikasi Telegram belum masuk/i,
    })
    expect(sectionLink).toHaveAttribute('href', '/panduan/kendala#4-notifikasi-telegram-belum-masuk')

    // FAQ terpadu juga tampil dan terhitung
    expect(await screen.findByText(/Menampilkan \d+ panduan dan 1 FAQ yang cocok/i)).toBeInTheDocument()
    expect(container.textContent).toContain('Bagaimana cara menyambungkan bot Telegram?')

    // Kata kunci tersorot <mark>
    expect(container.querySelectorAll('mark').length).toBeGreaterThan(0)
  })

  it('mendukung chip pencarian populer dan toleransi typo ringan seperti telegrm', async () => {
    vi.spyOn(publicContentApi, 'faq').mockResolvedValue([])

    renderWithRouter(<HelpCenterView surface="app" />, '/panduan')

    const searchInput = screen.getByLabelText(/cari panduan dan pertanyaan umum/i)
    fireEvent.change(searchInput, { target: { value: 'telegrm' } })
    expect(screen.getByText('Mencari...')).toBeInTheDocument()
    expect(
      await screen.findByRole('heading', { level: 2, name: /Hasil pencarian/i }),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Solusi Kendala Umum/i })).toBeInTheDocument()

    // Reset lalu klik chip populer Telegram (langsung instan tanpa menunggu debounce)
    fireEvent.click(screen.getByRole('button', { name: /Hapus pencarian/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Telegram' }))
    expect(searchInput).toHaveValue('Telegram')
    expect(screen.getByRole('link', { name: /Mulai Cepat/i })).toBeInTheDocument()
  })

  it('merender panduan baru VPS Windows (termasuk AWS) dan Kamus Istilah Trading', () => {
    renderWithRouter(<HelpCenterView surface="public" />, '/bantuan/vps-windows')
    expect(
      screen.getByRole('heading', { level: 1, name: /VPS Windows|Windows VPS/i }),
    ).toBeInTheDocument()

    renderWithRouter(<HelpCenterView surface="public" />, '/bantuan/kamus-istilah')
    expect(
      screen.getByRole('heading', { level: 1, name: /Kamus Istilah|Glossary/i }),
    ).toBeInTheDocument()
  })

  it('merender panduan Limit Penggunaan ILA AI di /panduan/limit-ila-ai dan /bantuan/limit-ila-ai', () => {
    const first = renderWithRouter(<HelpCenterView surface="app" />, '/panduan/limit-ila-ai')
    expect(
      screen.getByRole('heading', { level: 1, name: /Limit Penggunaan ILA AI/i }),
    ).toBeInTheDocument()
    expect(screen.getByText(/siklus 24 jam dinamis/i)).toBeInTheDocument()
    first.unmount()

    renderWithRouter(<HelpCenterView surface="public" />, '/bantuan/limit-ila-ai')
    expect(
      screen.getByRole('heading', { level: 1, name: /Limit Penggunaan ILA AI|ILA AI Usage Limits/i }),
    ).toBeInTheDocument()
  })
})
