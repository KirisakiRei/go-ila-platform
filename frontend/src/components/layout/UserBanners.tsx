import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { accountFlowApi } from '@/lib/auth-api'
import { useSafeBillingHidden } from '@/lib/billing-visibility'
import { publicContentApi } from '@/lib/system-api'
import { Alert } from '@/components/ui'

/**
 * UserBanners menampilkan pemberitahuan di atas konten dashboard.
 *
 * Menampilkan pengingat perpanjangan langganan (H-7 atau H-N sesuai flag / masa tenggang / berakhir)
 * dengan tautan langsung ke checkout, serta pengumuman aktif dari platform.
 */
export function UserBanners() {
  const banner = useQuery({ queryKey: ['me', 'banner'], queryFn: accountFlowApi.banner })
  const announcements = useQuery({ queryKey: ['public', 'announcements'], queryFn: publicContentApi.announcements })
  const hideBilling = useSafeBillingHidden()

  const showSubscriptionBanner = Boolean(!hideBilling && banner.data && banner.data.state !== 'normal')
  const announcementItems = announcements.data ?? []

  if (!showSubscriptionBanner && announcementItems.length === 0) return null

  const renewPath =
    banner.data?.plan_code && banner.data.plan_code !== 'free' && banner.data.plan_code !== 'pioneer'
      ? `/langganan/bayar?paket=${encodeURIComponent(banner.data.plan_code)}`
      : '/langganan'

  const subBannerText =
    banner.data?.state === 'ending'
      ? banner.data.days_left >= 1
        ? `Paket Anda berakhir ${banner.data.days_left} hari lagi.`
        : 'Paket Anda berakhir hari ini.'
      : banner.data
        ? `${banner.data.title}. ${banner.data.message}`
        : ''

  return (
    <div className="space-y-2">
      {showSubscriptionBanner && banner.data && (
        <Alert variant={banner.data.state === 'expired' ? 'destructive' : 'warning'}>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <span className="leading-relaxed">
              <strong className="font-semibold">{subBannerText}</strong>
            </span>
            <Link
              to={renewPath}
              className="inline-flex shrink-0 items-center gap-1 self-start rounded-md border border-current/25 bg-background/70 px-2.5 py-1 text-xs font-semibold text-foreground transition-colors hover:bg-background active:scale-[0.97] sm:self-auto"
            >
              Perpanjang
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </Alert>
      )}

      {announcementItems.map((announcement) => (
        <Alert
          key={`announcement-${announcement.id}`}
          variant={announcement.level === 'critical' ? 'destructive' : 'info'}
        >
          {announcement.title} — {announcement.body}
        </Alert>
      ))}
    </div>
  )
}
