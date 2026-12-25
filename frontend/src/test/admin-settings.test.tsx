import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import AdminSettingsPage from '@/pages/admin/AdminSettingsPage'
import { adminSystemApi } from '@/lib/system-api'
import { adminCouponApi } from '@/lib/admin-api'
import type { SettingRow } from '@/types/system'

const SAMPLE_SETTINGS: SettingRow[] = [
  {
    key: 'ACCESS_MODE',
    label: 'Mode akses platform',
    help: 'Mengatur mode akses pendaftaran.',
    kind: 'string',
    value: 'pre_register',
    source: 'database',
    danger: true,
  },
  {
    key: 'LAUNCH_AT',
    label: 'Jadwal peluncuran',
    help: 'Waktu auto-launch.',
    kind: 'string',
    value: '2027-01-01T00:00:00+07:00',
    source: 'database',
    danger: false,
  },
  {
    key: 'PRE_REGISTER_COUPON_CODE',
    label: 'Voucher pre-register',
    help: 'Kode voucher.',
    kind: 'string',
    value: 'LAUNCH2027',
    source: 'env',
    danger: false,
  },
  {
    key: 'ILA3_UNDER_DEVELOPMENT',
    label: 'ILA 3.0 Under Development',
    help: 'Mengunci ILA 3.0.',
    kind: 'bool',
    value: 'true',
    source: 'database',
    danger: true,
  },
  {
    key: 'AUTO_EXECUTE',
    label: 'Eksekusi otomatis',
    help: 'Bila mati, seluruh eksekusi ditahan meski akun ber-mode auto.',
    kind: 'bool',
    value: 'true',
    source: 'database',
    danger: true,
  },
  {
    key: 'MAX_DAILY_TRADES',
    label: 'Maksimal trade harian',
    help: 'Batas jumlah entry per hari akuntansi (WIB).',
    kind: 'int',
    value: '2',
    source: 'env',
    danger: false,
    min: 1,
    max: 10,
  },
]

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <AdminSettingsPage />
    </QueryClientProvider>,
  )
}

describe('AdminSettingsPage (modal konfirmasi & read-only guard)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('menampilkan seluruh kartu read-only tanpa switch telanjang dan membuka modal untuk ubah AUTO_EXECUTE', async () => {
    vi.spyOn(adminSystemApi, 'settings').mockResolvedValue(SAMPLE_SETTINGS)
    const updateSpy = vi.spyOn(adminSystemApi, 'updateSetting').mockResolvedValue({
      ...SAMPLE_SETTINGS[4]!,
      value: 'false',
    })
    vi.spyOn(adminCouponApi, 'list').mockResolvedValue({ data: [], meta: { page: 1, per_page: 100, total: 0, total_pages: 0 } } as never)

    renderPage()

    expect(await screen.findByText('Eksekusi otomatis')).toBeInTheDocument()
    // Tidak boleh ada switch telanjang di permukaan halaman utama
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    expect(screen.getByText('4 override aktif')).toBeInTheDocument()

    // Klik Ubah pada kartu AUTO_EXECUTE -> modal muncul
    const ubahButtons = screen.getAllByRole('button', { name: 'Ubah' })
    fireEvent.click(ubahButtons[0]!)

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Ubah Eksekusi otomatis')).toBeInTheDocument()

    const submitBtn = within(dialog).getByRole('button', { name: 'Terapkan Perubahan' })
    expect(submitBtn).toBeDisabled()

    // Pilih Nonaktif -> label tombol berubah spesifik, masih disabled sebelum alasan & ketik ulang
    fireEvent.click(within(dialog).getByRole('radio', { name: /Nonaktif/i }))
    const turnOffBtn = within(dialog).getByRole('button', { name: 'Matikan Eksekusi Otomatis' })
    expect(turnOffBtn).toBeDisabled()

    // Isi alasan < 10 karakter -> masih disabled
    fireEvent.change(within(dialog).getByLabelText(/Alasan perubahan/i), {
      target: { value: 'singkat' },
    })
    fireEvent.change(within(dialog).getByPlaceholderText('AUTO_EXECUTE'), {
      target: { value: 'AUTO_EXECUTE' },
    })
    expect(turnOffBtn).toBeDisabled()

    // Isi alasan >= 10 karakter -> tombol aktif dan mengirim payload tepat
    fireEvent.change(within(dialog).getByLabelText(/Alasan perubahan/i), {
      target: { value: 'Menahan eksekusi sementara karena broker gangguan' },
    })
    expect(turnOffBtn).not.toBeDisabled()

    fireEvent.click(turnOffBtn)
    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith('AUTO_EXECUTE', {
        value: 'false',
        reason: 'Menahan eksekusi sementara karena broker gangguan',
        confirm: 'AUTO_EXECUTE',
      }),
    )
  })

  it('memproteksi perubahan Mode Akses dengan modal, alasan manual, dan ketik ulang ACCESS_MODE', async () => {
    vi.spyOn(adminSystemApi, 'settings').mockResolvedValue(SAMPLE_SETTINGS)
    const updateSpy = vi.spyOn(adminSystemApi, 'updateSetting').mockResolvedValue({
      ...SAMPLE_SETTINGS[0]!,
      value: 'open',
    })

    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Ubah Mode Akses' }))
    const dialog = await screen.findByRole('dialog')

    // Pilih Open (Publik)
    fireEvent.click(within(dialog).getByRole('radio', { name: /Open \(Publik\)/i }))
    const confirmBtn = within(dialog).getByRole('button', { name: 'Terapkan Mode Open (Publik)' })
    expect(confirmBtn).toBeDisabled()

    // Alasan tidak di-prefill (kosong)
    const reasonInput = within(dialog).getByLabelText(/Alasan perubahan/i) as HTMLInputElement
    expect(reasonInput.value).toBe('')

    fireEvent.change(reasonInput, {
      target: { value: 'Peluncuran resmi platform ke publik sudah siap' },
    })
    fireEvent.change(within(dialog).getByPlaceholderText('ACCESS_MODE'), {
      target: { value: 'ACCESS_MODE' },
    })
    expect(confirmBtn).not.toBeDisabled()

    fireEvent.click(confirmBtn)
    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith('ACCESS_MODE', {
        value: 'open',
        reason: 'Peluncuran resmi platform ke publik sudah siap',
        confirm: 'ACCESS_MODE',
      }),
    )
  })
})
