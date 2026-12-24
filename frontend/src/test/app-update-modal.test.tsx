import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { AppUpdateHeaderButton, AppUpdateModal } from '@/features/releases/AppUpdateModal'
import { resolveLegacyBridgeRedirect } from '@/lib/platform'

describe('AppUpdateModal', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    delete window.ILADesktop
    delete window.ILANative
    delete window.RekaviaDesktop
    delete window.RekaviaNative
    window.sessionStorage.clear()
  })

  it('menampilkan modal update Desktop saat status ready, bisa Update Sekarang atau Nanti Aja', async () => {
    vi.useFakeTimers()
    const restartToUpdate = vi.fn().mockResolvedValue({ ok: true })
    window.RekaviaDesktop = {
      isDesktopApp: () => true,
      getStatus: vi.fn(),
      setPaused: vi.fn(),
      upsertAccount: vi.fn(),
      deleteAccount: vi.fn(),
      getSettings: vi.fn(),
      setAutoStartup: vi.fn(),
      setStartMinimized: vi.fn(),
      createShortcuts: vi.fn(),
      openExternal: vi.fn(),
      quitApp: vi.fn(),
      getUpdateState: vi.fn().mockResolvedValue({
        current_version: '1.4.4',
        latest_version: '1.4.5',
        notes: 'Perbaikan inject MT5 dan heartbeat cepat.',
        status: 'ready',
        progress: 100,
      }),
      restartToUpdate,
    }

    render(<AppUpdateModal />)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(900)
    })

    expect(screen.getByText(/Pembaruan Tersedia — v1\.4\.5/)).toBeInTheDocument()
    expect(screen.getByText(/Perbaikan inject MT5/)).toBeInTheDocument()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Update Sekarang/i }))
    })
    expect(restartToUpdate).toHaveBeenCalledTimes(1)
  })

  it('menampilkan modal update Android saat status available dan menyimpan Nanti Aja di sessionStorage', async () => {
    vi.useFakeTimers()
    const downloadAndInstallUpdate = vi.fn().mockReturnValue('{}')
    window.RekaviaNative = {
      isAndroidApp: () => true,
      getStatusJson: () => '{}',
      startService: () => '{}',
      stopService: () => '{}',
      setPaused: () => '{}',
      upsertAccountJson: () => '{}',
      deleteAccount: () => '{}',
      isBatteryOptimizationIgnored: () => true,
      requestIgnoreBatteryOptimization: () => true,
      isAutoStartOnBoot: () => true,
      setAutoStartOnBoot: () => true,
      getUpdateStateJson: () =>
        JSON.stringify({
          current_version: '1.2.3',
          latest_version: '1.2.4',
          notes: 'Dukungan Manajemen Trade multi-tahap.',
          status: 'available',
          progress: 0,
        }),
      downloadAndInstallUpdate,
    }

    render(<AppUpdateModal />)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(900)
    })

    expect(screen.getByText(/Pembaruan Tersedia — v1\.2\.4/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Nanti Aja/i }))
    expect(screen.queryByText(/Pembaruan Tersedia — v1\.2\.4/)).not.toBeInTheDocument()
    expect(window.sessionStorage.getItem('ila:app-update-dismissed:android:1.2.4')).toBe('1')
  })

  it('tombol header Update Now muncul di aplikasi native dan dapat membuka kembali modal setelah Nanti Aja', async () => {
    vi.useFakeTimers()
    window.ILADesktop = {
      isDesktopApp: () => true,
      getStatus: vi.fn(),
      setPaused: vi.fn(),
      upsertAccount: vi.fn(),
      deleteAccount: vi.fn(),
      getSettings: vi.fn(),
      setAutoStartup: vi.fn(),
      setStartMinimized: vi.fn(),
      createShortcuts: vi.fn(),
      openExternal: vi.fn(),
      quitApp: vi.fn(),
      getUpdateState: vi.fn().mockResolvedValue({
        current_version: '1.4.11',
        latest_version: '1.4.12',
        notes: 'Migrasi domain ilatrading.com.',
        status: 'ready',
        progress: 100,
      }),
      restartToUpdate: vi.fn().mockResolvedValue({ ok: true }),
    }

    render(
      <>
        <AppUpdateHeaderButton />
        <AppUpdateModal />
      </>,
    )

    await act(async () => {
      await vi.advanceTimersByTimeAsync(900)
    })

    // Dismiss modal dulu
    fireEvent.click(screen.getByRole('button', { name: /Nanti Aja/i }))
    expect(screen.queryByText(/Pembaruan Tersedia — v1\.4\.12/)).not.toBeInTheDocument()

    // Klik tombol header Update Now -> modal terbuka lagi
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Update Now/i }))
    })
    expect(screen.getByText(/Pembaruan Tersedia — v1\.4\.12/)).toBeInTheDocument()
  })

  it('resolveLegacyBridgeRedirect menyelamatkan WebView2 lama di ilatrading.com sekali saja dan mengarahkan browser biasa dari rekavia.com', () => {
    // WebView2 tanpa bridge di ilatrading.com -> kembalikan ke rekavia.com dengan legacy_bridge=1
    expect(
      resolveLegacyBridgeRedirect({
        hostname: 'ilatrading.com',
        pathname: '/app/sinyal',
        search: '?pair=XAUUSD',
        hash: '',
        hasNativeBridge: false,
        isWebView2: true,
        alreadyBounced: false,
      }),
    ).toBe('https://rekavia.com/app/sinyal?pair=XAUUSD&legacy_bridge=1')

    // Jika sudah pernah bounce, jangan loop
    expect(
      resolveLegacyBridgeRedirect({
        hostname: 'ilatrading.com',
        pathname: '/app/sinyal',
        search: '',
        hash: '',
        hasNativeBridge: false,
        isWebView2: true,
        alreadyBounced: true,
      }),
    ).toBeNull()

    // Desktop v1.4.12 yang sudah punya bridge di ilatrading.com -> tetap di ilatrading.com
    expect(
      resolveLegacyBridgeRedirect({
        hostname: 'ilatrading.com',
        pathname: '/app/dashboard',
        search: '',
        hash: '',
        hasNativeBridge: true,
        isWebView2: true,
        alreadyBounced: false,
      }),
    ).toBeNull()

    // Browser biasa di rekavia.com -> redirect ke ilatrading.com
    expect(
      resolveLegacyBridgeRedirect({
        hostname: 'rekavia.com',
        pathname: '/app/dashboard',
        search: '',
        hash: '',
        hasNativeBridge: false,
        isWebView2: false,
        alreadyBounced: false,
      }),
    ).toBe('https://ilatrading.com/app/dashboard')
  })
})
