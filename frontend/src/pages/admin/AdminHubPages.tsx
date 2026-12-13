import { lazy } from 'react'
import { AdminTabbedHub } from '@/features/admin/components/AdminTabbedHub'

const AdminHealthPage = lazy(() => import('@/pages/admin/AdminHealthPage'))
const AdminEnginePage = lazy(() => import('@/pages/admin/AdminEnginePage'))
const AdminRunnerPage = lazy(() => import('@/pages/admin/AdminRunnerPage'))
const AdminBrokerHealthPage = lazy(() => import('@/pages/admin/AdminBrokerHealthPage'))
const AdminMaintenancePage = lazy(() => import('@/pages/admin/AdminMaintenancePage'))
const AdminSettingsPage = lazy(() => import('@/pages/admin/AdminSettingsPage'))
const AdminDiscordPage = lazy(() => import('@/pages/admin/AdminDiscordPage'))
const AdminInvoicesPage = lazy(() => import('@/pages/admin/AdminInvoicesPage'))
const AdminPlansPage = lazy(() => import('@/pages/admin/AdminPlansPage'))
const AdminPaymentSandboxPage = lazy(() => import('@/pages/admin/AdminPaymentSandboxPage'))
const AdminCouponsPage = lazy(() => import('@/pages/admin/AdminCouponsPage'))
const AdminCreditCodesPage = lazy(() => import('@/pages/admin/AdminCreditCodesPage'))
const AdminTrialsPage = lazy(() => import('@/pages/admin/AdminTrialsPage'))
const AdminPageContentPage = lazy(() => import('@/pages/admin/AdminPageContentPage'))
const AdminCmsPage = lazy(() => import('@/pages/admin/AdminCmsPage'))
const AdminLegalPage = lazy(() => import('@/pages/admin/AdminLegalPage'))
const AdminBugReportsPage = lazy(() => import('@/pages/admin/AdminBugReportsPage'))
const AdminSupportPage = lazy(() => import('@/pages/admin/AdminSupportPage'))
const AdminAuditPage = lazy(() => import('@/pages/admin/AdminAuditPage'))
const AdminRbacPage = lazy(() => import('@/pages/admin/AdminRbacPage'))

export function AdminSystemHealthHub() {
  return (
    <AdminTabbedHub
      title="Kesehatan Sistem"
      description="Pantau kondisi keseluruhan platform, telemetri engine, proses Runner, dan koneksi broker."
      tabs={[
        { id: 'ringkasan', label: 'Ringkasan', permission: 'system.view', render: () => <AdminHealthPage /> },
        { id: 'engine', label: 'Engine', permission: 'system.view', render: () => <AdminEnginePage /> },
        { id: 'runner', label: 'Runner', permission: 'system.view', render: () => <AdminRunnerPage /> },
        { id: 'broker', label: 'Broker', permission: 'system.view', render: () => <AdminBrokerHealthPage /> },
      ]}
    />
  )
}

export function AdminSystemControlHub() {
  return (
    <AdminTabbedHub
      title="Kontrol Sistem"
      description="Atur mode operasional platform dan override flag sistem secara aman dengan konfirmasi."
      tabs={[
        { id: 'mode', label: 'Mode Pemeliharaan', permission: 'system.maintenance', render: () => <AdminMaintenancePage /> },
        { id: 'flags', label: 'System Flags & ILA 3.0', permission: 'system.settings', render: () => <AdminSettingsPage /> },
        { id: 'discord', label: 'Discord Signal', permission: 'system.settings', render: () => <AdminDiscordPage /> },
      ]}
    />
  )
}

export function AdminBillingHub() {
  return (
    <AdminTabbedHub
      title="Tagihan & Paket"
      description="Kelola daftar invoice pelanggan, konfigurasi paket, serta uji coba payment gateway sandbox."
      tabs={[
        { id: 'tagihan', label: 'Tagihan', permission: 'billing.view', render: () => <AdminInvoicesPage /> },
        { id: 'paket', label: 'Paket & Harga', permission: 'billing.plan', render: () => <AdminPlansPage /> },
        { id: 'sandbox', label: 'Sandbox Pembayaran', permission: 'billing.view', render: () => <AdminPaymentSandboxPage /> },
      ]}
    />
  )
}

export function AdminPromoHub() {
  return (
    <AdminTabbedHub
      title="Promo & Trial"
      description="Atur kupon promo, kode kredit kompensasi, dan pemberian uji coba gratis pelanggan."
      tabs={[
        { id: 'kupon', label: 'Kupon', permission: 'billing.voucher', render: () => <AdminCouponsPage /> },
        { id: 'kredit', label: 'Kode Kredit', permission: 'billing.voucher', render: () => <AdminCreditCodesPage /> },
        { id: 'trial', label: 'Uji Coba', permission: 'user.tier', render: () => <AdminTrialsPage /> },
      ]}
    />
  )
}

export function AdminContentHub() {
  return (
    <AdminTabbedHub
      title="Konten & Legal"
      description="Kelola konten halaman publik, FAQ, pengumuman, dan versi dokumen legal tanpa deploy ulang."
      tabs={[
        { id: 'halaman', label: 'Halaman Publik', permission: 'cms.view', render: () => <AdminPageContentPage /> },
        { id: 'blok', label: 'Blok & FAQ', permission: 'cms.view', render: () => <AdminCmsPage /> },
        { id: 'legal', label: 'Dokumen Legal', permission: 'cms.view', render: () => <AdminLegalPage /> },
      ]}
    />
  )
}

export function AdminSupportHub() {
  return (
    <AdminTabbedHub
      title="Dukungan & Bug"
      description="Triage laporan bug dari pengguna dan catat riwayat percakapan dukungan pelanggan."
      tabs={[
        { id: 'bug', label: 'Laporan Bug', permission: 'user.view', render: () => <AdminBugReportsPage /> },
        { id: 'dukungan', label: 'Jurnal Dukungan', permission: 'user.view', render: () => <AdminSupportPage /> },
      ]}
    />
  )
}

export function AdminAuditAccessHub() {
  return (
    <AdminTabbedHub
      title="Audit & Akses"
      description="Periksa rekam jejak tindakan staf serta kelola role dan izin akses panel admin."
      tabs={[
        { id: 'audit', label: 'Jejak Audit', permission: 'audit.view', render: () => <AdminAuditPage /> },
        { id: 'rbac', label: 'Role & Izin', permission: 'role.view', render: () => <AdminRbacPage /> },
      ]}
    />
  )
}
