import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ArrowRight, X } from 'lucide-react'
import { accountFlowApi } from '@/lib/auth-api'
import { useSafeBillingHidden } from '@/lib/billing-visibility'
import { publicContentApi } from '@/lib/system-api'
import { Alert } from '@/components/ui'

const DISMISSED_ANNOUNCEMENTS_KEY = 'ila_dismissed_announcements'

function readDismissedIds(): string[] {
  try {
    const raw = sessionStorage.getItem(DISMISSED_ANNOUNCEMENTS_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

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
  const [dismissedIds, setDismissedIds] = useState<string[]>(readDismissedIds)

  const dismissAnnouncement = (id: string) => {
    setDismissedIds((prev) => {
      const next = prev.includes(id) ? prev : [...prev, id]
      try {
        sessionStorage.setItem(DISMISSED_ANNOUNCEMENTS_KEY, JSON.stringify(next))
      } catch {
        // Abaikan jika sessionStorage tidak tersedia.
      }
      return next
    })
  }

  const showSubscriptionBanner = Boolean(!hideBilling && banner.data && banner.data.state !== 'normal')
  const announcementItems = (announcements.data ?? []).filter(
    (item) => !dismissedIds.includes(String(item.id)),
  )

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
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1 self-start rounded-md border border-current/25 bg-background/85 px-3 py-1.5 text-xs font-semibold text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-background active:scale-[0.97] sm:self-auto"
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
          <div className="flex items-start justify-between gap-2">
            <span className="leading-relaxed">
              <strong className="font-semibold">{announcement.title}</strong> — {announcement.body}
            </span>
            <button
              type="button"
              onClick={() => dismissAnnouncement(String(announcement.id))}
              aria-label={`Tutup pengumuman ${announcement.title}`}
              className="-mr-1.5 -mt-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-current/75 transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] hover:bg-current/10 hover:text-current active:scale-[0.97]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </Alert>
      ))}
    </div>
  )
}
