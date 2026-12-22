import { describe, expect, it, vi, afterEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { HelpCenterView } from '@/features/help/HelpCenterView'
import { HelpTimezoneView } from '@/features/help/HelpTimezoneView'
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

    expect(screen.getByText('Risiko, Lot, & Proteksi Posisi')).toBeInTheDocument()
    expect(screen.getByText(/Menampilkan 1 panduan yang cocok/i)).toBeInTheDocument()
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

    expect(screen.getByText('Trading → Radar & Sinyal')).toBeInTheDocument()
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
      within(adjacentNav).getByRole('link', { name: /Akun Broker & Konektor/i }),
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
})
