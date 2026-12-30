import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import LandingPage from '@/pages/public/LandingPage'
import { PublicLayout } from '@/pages/public/PublicLayout'
import { inviteRequestApi } from '@/lib/invite-api'
import { PUBLIC_LANG_STORAGE_KEY, setPublicLang } from '@/lib/public-lang'
import { publicContentApi } from '@/lib/system-api'
import type { PublicStatus } from '@/types/system'

function makePublicStatus(
  mode: string,
  message = '',
  overrides: Partial<PublicStatus> = {},
): PublicStatus {
  return {
    mode,
    message,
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
    social_links: {
      discord: 'https://discord.gg/imaginary',
      x: 'https://x.com/imaginaryliq',
      telegram: 'https://t.me/imaginaryliq',
    },
    ...overrides,
  }
}

const EMPTY_SIGNAL_PREVIEW = {
  generated_at: '2026-11-08T12:00:00Z',
  market: {
    open: false,
    label: 'Tutup',
    next_label: 'Buka',
    next_change_pair: { wib: '05:00 WIB', ny: '17:00 NY', utc: '22:00 UTC' },
  },
  items: [],
}

function renderPublicLanding() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: 0 } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route element={<PublicLayout />}>
            <Route index element={<LandingPage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('LandingPage & PublicLayout', () => {
  afterEach(() => {
    window.localStorage.clear()
    setPublicLang('en')
    vi.restoreAllMocks()
  })

  it('menampilkan susunan beranda baru dalam EN default, toggle ke ID, storyline ILA, form undangan, sosmed, dan menyembunyikan harga/trial', async () => {
    vi.spyOn(publicContentApi, 'status').mockResolvedValue(makePublicStatus('normal'))
    vi.spyOn(publicContentApi, 'signalPreview').mockResolvedValue(EMPTY_SIGNAL_PREVIEW)

    const { container } = renderPublicLanding()

    const h1List = container.querySelectorAll('h1')
    expect(h1List).toHaveLength(1)
    expect(h1List[0]).toHaveTextContent(/Signals, auto trade, and AI for trading\./i)

    // Storyline ILA 1.0 -> 3.0 tampil di beranda.
    expect(screen.getAllByText('ILA 1.0').length).toBeGreaterThan(0)
    expect(screen.getAllByText('ILA 2.0').length).toBeGreaterThan(0)
    expect(screen.getAllByText('ILA 2.1').length).toBeGreaterThan(0)
    expect(screen.getAllByText('ILA 3.0').length).toBeGreaterThan(0)

    // Bagian lama yang diminta dihapus tidak muncul lagi.
    expect(screen.queryByText(/Pantau setup, eksekusi/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Dua mesin analisis/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Pilih paket sesuai/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Cakupan pantauan dan/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Mulai Trial 7 Hari/i)).not.toBeInTheDocument()
    expect(
      screen.queryByText(/ILA reads price direction and timing through ICT, MMXM, and Quarterly Theory\./i),
    ).not.toBeInTheDocument()

    // Disclaimer risiko tetap hadir (default EN) dan tidak ada janji keuntungan.
    expect(
      screen.getByText(/Trading forex and derivatives carries a high risk of loss/i),
    ).toBeInTheDocument()
    expect(screen.queryByText(/guaranteed profit/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/win rate/i)).not.toBeInTheDocument()

    // Tautan sosmed dari status publik tampil.
    const discordLinks = await screen.findAllByRole('link', { name: 'Discord' })
    expect(discordLinks[0]).toHaveAttribute('href', 'https://discord.gg/imaginary')
    expect(screen.getAllByRole('link', { name: 'X' })[0]).toHaveAttribute(
      'href',
      'https://x.com/imaginaryliq',
    )
    expect(screen.getAllByRole('link', { name: 'Telegram' })[0]).toHaveAttribute(
      'href',
      'https://t.me/imaginaryliq',
    )

    // Saat invite_only aktif, menu Harga disembunyikan dari navigasi & footer.
    const hrefs = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'))
    expect(hrefs).not.toContain('/harga')
    expect(hrefs).toContain('/legal/tos')
    expect(hrefs).toContain('/legal/privacy')
    expect(hrefs).toContain('/legal/risk')
    expect(hrefs).toContain('/legal/refund')
    expect(hrefs).toContain('/legal/fair_use')
    expect(hrefs).toContain('/app/login')

    // Urutan section utama: Hero -> 3 Layanan -> Storyline -> Core -> Request Access -> Market Direction.
    const html = container.innerHTML
    const posServices = html.indexOf('id="cara-kerja"')
    const posStoryline = html.indexOf('id="evolusi-ila"')
    const posCore = html.indexOf('The core behind ILA.')
    const posAjukan = html.indexOf('id="ajukan-akses"')
    const posPantauan = html.indexOf('id="arah-pasar"')
    expect(posServices).toBeGreaterThan(-1)
    expect(posStoryline).toBeGreaterThan(posServices)
    expect(posCore).toBeGreaterThan(posStoryline)
    expect(posAjukan).toBeGreaterThan(posCore)
    expect(posPantauan).toBeGreaterThan(posAjukan)

    // Urutan navbar menempatkan Help paling kanan setelah About.
    const desktopNavLinks = Array.from(container.querySelectorAll('header nav a')).map((a) =>
      a.textContent?.trim(),
    )
    expect(desktopNavLinks[desktopNavLinks.length - 2]).toBe('About')
    expect(desktopNavLinks[desktopNavLinks.length - 1]).toBe('Help')

    // Overview 3 layanan & Core ILA (ICT, MMXM, Quarterly Theory) tampil rapi.
    expect(screen.getAllByText('ILA Signal').length).toBeGreaterThan(0)
    expect(screen.getByText('ILA Auto Trade')).toBeInTheDocument()
    expect(screen.getAllByText('ILA AI').length).toBeGreaterThan(0)
    expect(screen.getByText('ICT')).toBeInTheDocument()
    expect(screen.getByText('MMXM')).toBeInTheDocument()
    expect(screen.getByText('Quarterly Theory')).toBeInTheDocument()

    // Toggle ke ID lewat navbar langsung mengubah copy dan menyimpan ke localStorage.
    const toIdBtn = screen.getAllByRole('button', { name: /Ubah bahasa ke Bahasa Indonesia/i })[0]
    expect(toIdBtn).toBeDefined()
    fireEvent.click(toIdBtn!)
    expect(window.localStorage.getItem(PUBLIC_LANG_STORAGE_KEY)).toBe('id')
    expect(document.documentElement.lang).toBe('id')
    expect(
      screen.getByText(/Perdagangan mata uang dan derivatif memiliki risiko kerugian tinggi/i),
    ).toBeInTheDocument()

    // Kembalikan ke EN
    const toEnBtn = screen.getAllByRole('button', { name: /Switch language to English/i })[0]
    expect(toEnBtn).toBeDefined()
    fireEvent.click(toEnBtn!)
    expect(window.localStorage.getItem(PUBLIC_LANG_STORAGE_KEY)).toBe('en')
    expect(document.documentElement.lang).toBe('en')

    // Header pada posisi atas landing page menyatu transparan tanpa border bawah
    // dengan logo mode gelap tampil, lalu cross-fade ke logo terang saat di-scroll.
    const header = container.querySelector('header')
    expect(header?.className).toContain('border-transparent')
    expect(header?.className).toContain('bg-transparent')

    const headerLogos = Array.from(header?.querySelectorAll('img') ?? [])
    const lightLogo = headerLogos.find((img) => img.getAttribute('src')?.includes('logo-light'))
    const darkLogo = headerLogos.find((img) => img.getAttribute('src')?.includes('logo-dark'))
    expect(darkLogo?.className).toContain('opacity-100')
    expect(lightLogo?.className).toContain('opacity-0')

    Object.defineProperty(window, 'scrollY', { value: 640, configurable: true })
    fireEvent.scroll(window)
    expect(header?.className).toContain('bg-white/95')
    expect(lightLogo?.className).toContain('opacity-100')
    expect(darkLogo?.className).toContain('opacity-0')

    // Saat memasuki zona gelap Hero 5 & 6 (#dark-cta-band), navbar beralih gelap kembali.
    const darkBand = container.querySelector('#dark-cta-band')
    expect(darkBand).not.toBeNull()
    vi.spyOn(darkBand!, 'getBoundingClientRect').mockReturnValue({
      top: 40,
      bottom: 620,
      height: 580,
      left: 0,
      right: 1200,
      width: 1200,
      x: 0,
      y: 40,
      toJSON: () => ({}),
    })
    fireEvent.scroll(window)
    expect(header?.className).toContain('bg-[#050507]/80')
    expect(darkLogo?.className).toContain('opacity-100')
    expect(lightLogo?.className).toContain('opacity-0')

    // Setelah melewati zona gelap menuju footer terang, navbar kembali putih.
    vi.spyOn(darkBand!, 'getBoundingClientRect').mockReturnValue({
      top: -820,
      bottom: -240,
      height: 580,
      left: 0,
      right: 1200,
      width: 1200,
      x: 0,
      y: -820,
      toJSON: () => ({}),
    })
    fireEvent.scroll(window)
    expect(header?.className).toContain('bg-white/95')
    expect(lightLogo?.className).toContain('opacity-100')
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true })
  })

  it('mengirim form pengajuan akses tanpa kredensial dan menampilkan konfirmasi', async () => {
    vi.spyOn(publicContentApi, 'status').mockResolvedValue(makePublicStatus('normal'))
    vi.spyOn(publicContentApi, 'signalPreview').mockResolvedValue(EMPTY_SIGNAL_PREVIEW)
    const submitSpy = vi.spyOn(inviteRequestApi, 'submit').mockResolvedValue(undefined)

    renderPublicLanding()

    fireEvent.change(screen.getByLabelText(/^Name/i), {
      target: { value: 'Ryan Trader' },
    })
    fireEvent.change(screen.getByLabelText(/^Email/i), {
      target: { value: 'ryan@example.com' },
    })
    fireEvent.change(screen.getByLabelText(/Telegram \/ Discord/i), {
      target: { value: '@ryantrader' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Request Access/i }))

    expect(await screen.findByText(/Access request received/i)).toBeInTheDocument()
    const lockedButton = screen.getByRole('button', { name: /Request Submitted/i })
    expect(lockedButton).toBeDisabled()
    expect(submitSpy).toHaveBeenCalledWith({
      name: 'Ryan Trader',
      email: 'ryan@example.com',
      contact: '@ryantrader',
      note: undefined,
      website: '',
    })

    // Muat ulang komponen: status "Request Submitted" tetap terkunci dari localStorage.
    const { unmount } = renderPublicLanding()
    expect(screen.getAllByRole('button', { name: /Request Submitted/i })[0]).toBeDisabled()
    unmount()
  })

  it('menampilkan banner pemeliharaan saat mode sistem bukan normal', async () => {
    vi.spyOn(publicContentApi, 'status').mockResolvedValue(
      makePublicStatus(
        'maintenance',
        'Sedang pemeliharaan terjadwal; entry baru ditahan sementara.',
      ),
    )
    vi.spyOn(publicContentApi, 'signalPreview').mockResolvedValue(EMPTY_SIGNAL_PREVIEW)

    renderPublicLanding()

    expect(
      await screen.findByText(/Sedang pemeliharaan terjadwal; entry baru ditahan sementara\./i),
    ).toBeInTheDocument()
  })

  it('menempatkan section harga di posisi 3 sebelum storyline saat mode akses open', async () => {
    vi.spyOn(publicContentApi, 'status').mockResolvedValue(
      makePublicStatus('normal', '', { invite_only: false, access_mode: 'open' }),
    )
    vi.spyOn(publicContentApi, 'signalPreview').mockResolvedValue(EMPTY_SIGNAL_PREVIEW)

    const { container } = renderPublicLanding()

    await screen.findByText(/Start free\. Upgrade when you need auto trade\./i)

    const html = container.innerHTML
    const posServices = html.indexOf('id="cara-kerja"')
    const posPricing = html.indexOf('id="paket-harga"')
    const posStoryline = html.indexOf('id="evolusi-ila"')
    const posCore = html.indexOf('The core behind ILA.')
    const posMarket = html.indexOf('id="arah-pasar"')

    expect(posServices).toBeGreaterThan(-1)
    expect(posPricing).toBeGreaterThan(posServices)
    expect(posStoryline).toBeGreaterThan(posPricing)
    expect(posCore).toBeGreaterThan(posStoryline)
    expect(posMarket).toBeGreaterThan(posCore)
  })
})
