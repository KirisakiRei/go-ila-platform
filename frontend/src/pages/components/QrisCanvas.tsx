import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { Download, QrCode } from 'lucide-react'
import { Button, Skeleton } from '@/components/ui'
import { cn } from '@/lib/utils'
import { getChannelShortLabel } from '@/pages/components/checkout-payment'
import bcaLogo from '@/assets/payments/bca.svg'
import briLogo from '@/assets/payments/bri.svg'
import bsiLogo from '@/assets/payments/bsi.svg'
import mandiriLogo from '@/assets/payments/mandiri.svg'
import qrisLogo from '@/assets/payments/qris.svg'
import usdtLogo from '@/assets/payments/usdt.svg'

type ChannelLogoMeta = {
  src: string
  alt: string
  imgClass: string
}

function getChannelLogo(code?: string): ChannelLogoMeta | null {
  switch ((code ?? '').toUpperCase()) {
    case 'SP':
      return { src: qrisLogo, alt: 'QRIS', imgClass: 'h-4 w-auto max-w-[56px]' }
    case 'BC':
      return { src: bcaLogo, alt: 'BCA', imgClass: 'h-4 w-auto max-w-[58px]' }
    case 'BR':
      return { src: briLogo, alt: 'BRI', imgClass: 'h-4 w-auto max-w-[58px]' }
    case 'BV':
      return { src: bsiLogo, alt: 'BSI', imgClass: 'h-5 w-auto max-w-[54px]' }
    case 'M2':
      return { src: mandiriLogo, alt: 'Mandiri', imgClass: 'h-4 w-auto max-w-[64px]' }
    case 'CRYPTO_USDT_BEP20':
    case 'USDT_BEP20':
    case 'USDT':
      return { src: usdtLogo, alt: 'USDT', imgClass: 'h-5 w-5' }
    default:
      return null
  }
}

/** Logo resmi kanal bayar dalam bingkai putih bersih agar tetap kontras di mode terang maupun gelap. */
export function PaymentChannelBadge({
  code,
  active = false,
  className,
}: {
  code?: string
  active?: boolean
  className?: string
}) {
  const logo = getChannelLogo(code)
  if (logo) {
    return (
      <span
        className={cn(
          'inline-flex h-9 min-w-[54px] shrink-0 items-center justify-center rounded-lg border bg-white px-2.5 transition-colors',
          active
            ? 'border-foreground/35 shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
            : 'border-zinc-200 dark:border-zinc-700/80',
          className,
        )}
      >
        <img
          src={logo.src}
          alt={logo.alt}
          loading="lazy"
          decoding="async"
          className={cn('object-contain select-none', logo.imgClass)}
        />
      </span>
    )
  }

  const label = getChannelShortLabel(code)
  return (
    <span
      className={cn(
        'flex h-9 min-w-[46px] shrink-0 items-center justify-center rounded-lg border px-2 font-mono text-[10.5px] font-bold tracking-tight transition-colors',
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
