import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { Download, QrCode } from 'lucide-react'
import { Button, Skeleton } from '@/components/ui'
import { cn } from '@/lib/utils'
import { getChannelShortLabel } from '@/pages/components/checkout-payment'

/** Lencana singkat kanal bayar (QRIS / BCA / BRI / BSI / MDR / DANA / SPAY) agar langsung terbaca. */
export function PaymentChannelBadge({
  code,
  active = false,
  className,
}: {
  code?: string
  active?: boolean
  className?: string
}) {
  const label = getChannelShortLabel(code)
  return (
    <span
      className={cn(
        'flex h-9 w-11 shrink-0 items-center justify-center rounded-lg border font-mono text-[10.5px] font-bold tracking-tight transition-colors',
        active
          ? 'border-foreground bg-foreground text-background'
          : 'border-border bg-secondary/70 text-foreground',
        className,
      )}
    >
      {label}
    </span>
  )
}

type QrisCanvasProps = {
  value: string
  invoiceNumber: string
  size?: number
}

/** Merender string QRIS menjadi gambar QR di atas latar putih bersih agar mudah dipindai di mode gelap/terang. */
export function QrisCanvas({ value, invoiceNumber, size = 240 }: QrisCanvasProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    QRCode.toDataURL(value, {
      width: size * 2,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#09090b', light: '#ffffff' },
    })
      .then((url) => {
        if (!active) return
        setDataUrl(url)
        setFailed(false)
      })
      .catch(() => {
        if (!active) return
        setFailed(true)
      })
    return () => {
      active = false
    }
  }, [value, size])

  const handleDownloadQR = () => {
    if (!dataUrl) return
    const anchor = document.createElement('a')
    anchor.href = dataUrl
    anchor.download = `qris-${invoiceNumber}.png`
    document.body.appendChild(anchor)
    anchor.click()
    document.body.removeChild(anchor)
  }

  return (
    <div className="flex flex-col items-center gap-3">
      {/* Quiet zone putih murni wajib untuk kamera pemindai QRIS bahkan saat tema gelap aktif. */}
      <div className="rounded-2xl border border-border bg-white p-3.5 shadow-xs">
        {dataUrl ? (
          <img
            src={dataUrl}
            alt={`Kode QRIS untuk tagihan ${invoiceNumber}`}
            width={size}
            height={size}
            className="block rounded-lg"
            style={{ width: size, height: size }}
          />
        ) : failed ? (
          <div
            className="flex flex-col items-center justify-center gap-1.5 rounded-lg bg-zinc-100 p-4 text-center text-xs text-zinc-700"
            style={{ width: size, height: size }}
          >
            <QrCode className="h-6 w-6 text-zinc-500" />
            <span>QR gagal dirender. Silakan muat ulang halaman.</span>
          </div>
        ) : (
          <Skeleton className="rounded-lg" style={{ width: size, height: size }} />
        )}
      </div>
      {dataUrl && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={handleDownloadQR}
          className="gap-1.5 text-xs font-semibold"
        >
          <Download className="h-3.5 w-3.5" />
          Unduh QRIS
        </Button>
      )}
    </div>
  )
}
