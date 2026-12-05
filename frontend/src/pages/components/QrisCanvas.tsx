import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { Building2, Download, QrCode, Smartphone } from 'lucide-react'
import { Button, Skeleton } from '@/components/ui'
import type { PaymentCategory } from '@/pages/components/checkout-payment'

export function PaymentCategoryIcon({
  category,
  className = 'h-4 w-4',
}: {
  category: PaymentCategory
  className?: string
}) {
  if (category === 'qris') return <QrCode className={className} />
  if (category === 'ewallet') return <Smartphone className={className} />
  return <Building2 className={className} />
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
