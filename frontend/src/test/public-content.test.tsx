import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { ScrollToTop } from '@/app/ScrollToTop'
import { PublicContentPage } from '@/pages/public/ContentPage'
import FeaturesPage from '@/pages/public/FeaturesPage'
import LegalCenterPage from '@/pages/public/legal/LegalCenterPage'
import { setPublicLang } from '@/lib/public-lang'
import { publicContentApi } from '@/lib/system-api'
import type { PageContent } from '@/types/system'

/** Halaman contoh: dua bagian berbeda jenis agar bentuk render ikut teruji. */
function makePage(): PageContent {
  return {
    slug: 'fitur',
    eyebrow: 'Fitur',
    title: 'Yang dikerjakan sistem, dan yang tidak.',
    lead: 'Penjelasan pembuka halaman fitur.',
    meta_title: 'Fitur',
    meta_description: 'Deskripsi',
    is_published: true,
    updated_at: '2026-11-08T00:00:00Z',
    sections: [
      {
        key: 'kemampuan',
        kind: 'features',
        eyebrow: '',
        title: 'Kemampuan utama',
        lead: 'Batasan ditulis apa adanya.',
        body: '',
        layout: '',
        sort_order: 1,
        is_published: true,
        items: [
          {
            label: 'Pemetaan likuiditas',
            value: 'Menandai area acuan rencana.',
            note: 'Data lampau tidak menjamin pembalikan harga.',
            icon: 'layers',
            href: '',
            sort_order: 1,
          },
        ],
      },
      {
        key: 'batasan',
        kind: 'callout',
        eyebrow: '',
        title: 'Yang tidak dilakukan sistem',
        lead: '',
        body: 'Tidak menjamin hasil dan tidak mengelola dana Anda.',
        layout: '',
        sort_order: 2,
        is_published: true,
        items: [],
      },
    ],
  }
}

function renderWithProviders(ui: ReactNode, initial = '/fitur') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 0 } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initial]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Halaman publik berbasis konten server', () => {
  afterEach(() => {
    setPublicLang('en')
    vi.restoreAllMocks()
  })

  it('merender judul dan bagian dari server, bukan dari teks tetap', async () => {
    const page = makePage()
    vi.spyOn(publicContentApi, 'page').mockResolvedValue({
      ...page,
      slug: 'tentang',
      title: 'Judul dari panel admin',
    })

    const { container } = renderWithProviders(
      <PublicContentPage slug="tentang" fallbackTitle="Tentang" />,
      '/tentang',
    )

    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(
      'Judul dari panel admin',
    )
    // Judul bagian tampil sebagai heading; daftar isi hero memuat teks yang sama.
    expect(screen.getAllByText('Kemampuan utama').length).toBeGreaterThan(0)
    // Batasan tiap fitur wajib ikut tampil (plans/10 §4).
    expect(screen.getByText('Data lampau tidak menjamin pembalikan harga.')).toBeInTheDocument()
    // Di dalam bagian callout, judul hanya tampil sekali (bukan diulang di kotaknya).
    const callout = container.querySelector('#batasan')
    expect(callout?.querySelectorAll('h2')).toHaveLength(1)
  })

  it('menampilkan keadaan kosong bila halaman belum disiapkan', async () => {
    vi.spyOn(publicContentApi, 'page').mockRejectedValue(new Error('404'))

    renderWithProviders(<PublicContentPage slug="tentang" fallbackTitle="Tentang" />, '/tentang')

    expect(await screen.findByText(/This page is currently being prepared/i)).toBeInTheDocument()
  })

  it('merender dokumen legal versi EN dengan governing-language notice lalu beralih ke ID', async () => {
    renderWithProviders(<LegalCenterPage />, '/legal/refund')

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Refund Policy' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/This English translation is provided for convenience/i),
    ).toBeInTheDocument()
    expect(screen.getByText(/Platform Errors Only, Never Trading Outcomes/i)).toBeInTheDocument()

    act(() => {
      setPublicLang('id')
    })

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Kebijakan Pengembalian Dana' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByText(/This English translation is provided for convenience/i),
    ).not.toBeInTheDocument()
  })

  it('merender FeaturesPage langsung dari kode dengan komponen interaktif, link disclaimer risiko, dan tanpa jaminan hasil', async () => {
    const pageSpy = vi.spyOn(publicContentApi, 'page')
    vi.spyOn(publicContentApi, 'status').mockResolvedValue({
      mode: 'normal',
      message: '',
      server_time: '2026-11-08T12:00:00Z',
      time_pair: { wib: '19:00 WIB', ny: '07:00 NY', utc: '12:00 UTC' },
      market: {
        open: false,
        label: 'Tutup',
        next_change: '2026-11-08T22:00:00Z',
        next_label: 'Buka',
        next_change_pair: { wib: '05:00 WIB', ny: '17:00 NY', utc: '22:00 UTC' },
      },
      invite_only: true,
    })

    renderWithProviders(<FeaturesPage />, '/fitur')

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'From radar to protected order.',
    )
    expect(pageSpy).not.toHaveBeenCalled()

    // Interaksi tab Radar Cycle (Scalping -> Micro M15/M1).
    fireEvent.click(screen.getByRole('tab', { name: 'Scalping' }))
    expect(screen.getByText('Micro')).toBeInTheDocument()

    // Interaksi tombol simulasi Telegram 1-Tap.
    fireEvent.click(screen.getByRole('button', { name: /Execute 0\.25 lot/i }))
    expect(screen.getByText(/Order sent to MT5/i)).toBeInTheDocument()

    // Interaksi tab Jurnal -> Unexecuted.
    fireEvent.click(screen.getByRole('tab', { name: 'Unexecuted' }))
    expect(screen.getByText(/Connector offline/i)).toBeInTheDocument()

    // Link ke halaman Disclaimer Risiko dan Pusat Bantuan dapat diklik.
    const riskLink = screen.getByRole('link', { name: /Trading Risk Disclaimer/i })
    expect(riskLink).toHaveAttribute('href', '/legal/risk')
    expect(screen.getByRole('link', { name: /Risk & protection guide/i })).toHaveAttribute(
      'href',
      '/bantuan/risiko-proteksi',
    )

    // Beralih ke Bahasa Indonesia tanpa fetch CMS dan tanpa jaminan hasil.
    act(() => {
      setPublicLang('id')
    })
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Dari radar sampai order terproteksi.',
    )
    expect(screen.getByRole('link', { name: /Disclaimer Risiko Trading/i })).toHaveAttribute(
      'href',
      '/legal/risk',
    )
    expect(screen.queryByText(/profit pasti/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/dijamin untung/i)).not.toBeInTheDocument()
  })
})

describe('ScrollToTop', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  function Harness() {
    const navigate = useNavigate()
    return (
      <>
        <ScrollToTop />
        <button type="button" onClick={() => navigate('/harga')}>
          ke harga
        </button>
      </>
    )
  }

  it('mengembalikan gulir ke puncak saat alamat berubah tanpa anchor', async () => {
    const scrollTo = vi.fn()
    Object.defineProperty(window, 'scrollTo', { value: scrollTo, configurable: true })

    renderWithProviders(<Harness />, '/fitur')

    // Panggilan pertama terjadi saat halaman dibuka.
    await waitFor(() => expect(scrollTo).toHaveBeenCalled())
    scrollTo.mockClear()

    fireEvent.click(screen.getByRole('button', { name: 'ke harga' }))

    await waitFor(() => expect(scrollTo).toHaveBeenCalledTimes(1))
    const arg = scrollTo.mock.calls[0]?.[0] as { top?: number; behavior?: string }
    expect(arg.top).toBe(0)
    expect(arg.behavior).toBe('instant')
  })

  it('tidak menggulir ke puncak bila tujuan berupa anchor', async () => {
    const scrollTo = vi.fn()
    Object.defineProperty(window, 'scrollTo', { value: scrollTo, configurable: true })

    renderWithProviders(<ScrollToTop />, '/legal/tos#pasal-1')

    await waitFor(() => expect(scrollTo).not.toHaveBeenCalled())
  })
})
