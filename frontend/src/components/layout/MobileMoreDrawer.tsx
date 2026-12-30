import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  BarChart3,
  BookOpen,
  Bug,
  CreditCard,
  HelpCircle,
  Info,
  Link2,
  LogOut,
  MessageSquareText,
  Radio,
  Settings,
  ShieldCheck,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react'
import { Badge, Button, MobileMenuGroup, MobileMenuRow } from '@/components/ui'
import { useSignOut } from '@/features/auth/hooks/use-auth'
import { useUpdateNotes } from '@/features/releases/updateNotesContext'
import { isNativeConnectorApp, openExternalSafe, publicSiteUrl } from '@/lib/platform'
import { tierLabel } from '@/lib/tier'
import type { User } from '@/types/api'

type MobileMoreDrawerProps = {
  open: boolean
  onClose: () => void
  user: User
  /** Saat invite only atau native app, menu Subscription disembunyikan. */
  inviteOnly?: boolean
  hideOnboarding?: boolean
  onStartTour?: () => void
}

export function MobileMoreDrawer({
  open,
  onClose,
  user,
  inviteOnly = false,
  hideOnboarding = false,
  onStartTour,
}: MobileMoreDrawerProps) {
  const signOut = useSignOut()
  const navigate = useNavigate()
  const { hasUnread, latestVersion, openNotes } = useUpdateNotes()

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, onClose])

  if (!open) return null

  const go = (path: string) => {
    onClose()
    navigate(path)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center lg:hidden">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/50 backdrop-blur-sm transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Bottom Sheet Modal */}
      <div className="relative z-10 flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border-t border-border bg-card shadow-2xl animate-in slide-in-from-bottom duration-200">
        {/* Handle Bar */}
        <div className="flex w-full justify-center pt-3 pb-1">
          <div className="h-1.5 w-10 rounded-full bg-muted-foreground/30" />
        </div>

        {/* Drawer Header */}
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div className="min-w-0">
            <h3 className="truncate text-base font-bold tracking-tight text-foreground">
              Semua Fitur & Menu
            </h3>
            <p className="truncate text-xs text-muted-foreground">
              Akses cepat seluruh modul operasional ILA Platform
            </p>
          </div>
          <button
            type="button"
            aria-label="Tutup menu"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary text-muted-foreground transition-colors hover:bg-secondary/80 hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Drawer Body Links */}
        <div className="space-y-4 overflow-y-auto px-4 py-4 pb-[calc(1.75rem+env(safe-area-inset-bottom))]">
          <MobileMenuGroup title="Trading">
            <MobileMenuRow
              icon={Radio}
              label="Radar & Sinyal"
              description="Watchlist pair, struktur pasar, & sinyal ILA realtime"
              onClick={() => go('/sinyal')}
            />
            <MobileMenuRow
              icon={BarChart3}
              label="Posisi & Eksekusi"
              description="Posisi berjalan, riwayat order, & evaluasi setup"
              onClick={() => go('/posisi')}
            />
            <MobileMenuRow
              icon={Wallet}
              label="Akun Trading"
              description="Koneksi MT5/broker, risiko, & pengaturan pair per akun"
              onClick={() => go('/akun')}
            />
          </MobileMenuGroup>

          <MobileMenuGroup title="Analisis">
            <MobileMenuRow
              icon={BookOpen}
              label="Jurnal"
              description="Catatan trade, kalender P&L, & evaluasi"
              onClick={() => go('/jurnal')}
            />
            <MobileMenuRow
              icon={MessageSquareText}
              label="ILA AI"
              description="Asisten analisis New ILA 2.0 & data akun"
              onClick={() => go('/asisten')}
            />
          </MobileMenuGroup>

          <MobileMenuGroup title="Akun & Bantuan">
            {!inviteOnly && (
              <MobileMenuRow
                icon={CreditCard}
                label="Langganan"
                description="Kelola paket langganan & riwayat tagihan"
                onClick={() => go('/langganan')}
              />
            )}
            {!isNativeConnectorApp() && user.can_generate_invites && (
              <MobileMenuRow
                icon={Link2}
                label="Link Undangan"
                description="Buat, pantau pemakaian, dan cabut tautan undangan"
                onClick={() => go('/undangan')}
              />
            )}
            <MobileMenuRow
              icon={Settings}
              label="Pengaturan"
              description={
                isNativeConnectorApp()
                  ? 'Profil, notifikasi aplikasi & Telegram, keamanan'
                  : 'Profil, notifikasi push/Telegram, keamanan'
              }
              onClick={() => go('/pengaturan')}
            />
            <MobileMenuRow
              icon={ShieldCheck}
              label="Keamanan Akun"
              description="Kata sandi, verifikasi 2FA, & sesi perangkat"
              onClick={() => go('/pengaturan/keamanan')}
            />
            {!hideOnboarding && (
              <MobileMenuRow
                icon={Sparkles}
                label="Onboarding"
                description="Daftar langkah persiapan awal akun"
                onClick={() => go('/mulai')}
              />
            )}
            {latestVersion && (
              <MobileMenuRow
                icon={Info}
                label={hasUnread ? `Update Notes · v${latestVersion} (New)` : `Update Notes · v${latestVersion}`}
                description="Ringkasan fitur baru dan peningkatan terbaru ILA Platform"
                onClick={() => {
                  onClose()
                  openNotes()
                }}
              />
            )}
            <MobileMenuRow
              icon={BookOpen}
              label="Pusat Bantuan"
              description="Panduan fitur dashboard, konektor MT5, & solusi kendala"
              external
              onClick={() => {
                onClose()
                openExternalSafe(publicSiteUrl('/bantuan'))
              }}
            />
            {onStartTour && (
              <MobileMenuRow
                icon={HelpCircle}
                label="Tur Interaktif"
                description="Putar ulang tur pengenalan menu dashboard"
                onClick={() => {
                  onClose()
                  onStartTour()
                }}
              />
            )}
            <MobileMenuRow
              icon={Bug}
              label="Laporkan Bug"
              description="Kirim laporan kendala ke tim teknis"
              onClick={() => go('/laporkan-bug')}
            />
          </MobileMenuGroup>

          {/* Sesi Pengguna & Tombol Keluar */}
          <div className="space-y-3 rounded-2xl border border-border bg-secondary/30 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-bold text-foreground">{user.name}</p>
                <p className="truncate text-[11px] text-muted-foreground">{user.email}</p>
              </div>
              <Badge variant="muted" className="shrink-0">
                {tierLabel(user.tier)}
              </Badge>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="w-full gap-2 text-xs text-rose-600 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300"
              onClick={() => {
                onClose()
                signOut()
              }}
            >
              <LogOut className="h-3.5 w-3.5" />
              Keluar dari Sesi
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
