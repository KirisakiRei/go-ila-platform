import { lazy } from 'react'
import { AdminTabbedHub } from '@/features/admin/components/AdminTabbedHub'

const AdminMaintenancePage = lazy(() => import('@/pages/admin/AdminMaintenancePage'))
const AdminSettingsPage = lazy(() => import('@/pages/admin/AdminSettingsPage'))
const AdminBackupPage = lazy(() => import('@/pages/admin/AdminBackupPage'))
const AdminShowcasePanel = lazy(() =>
  import('@/features/admin/components/AdminShowcasePanel').then((m) => ({
    default: m.AdminShowcasePanel,
  })),
)
const AdminInvoicesPage = lazy(() => import('@/pages/admin/AdminInvoicesPage'))
const AdminPlansPage = lazy(() => import('@/pages/admin/AdminPlansPage'))
const AdminPaymentSandboxPage = lazy(() => import('@/pages/admin/AdminPaymentSandboxPage'))
const AdminCouponsPage = lazy(() => import('@/pages/admin/AdminCouponsPage'))
const AdminCreditCodesPage = lazy(() => import('@/pages/admin/AdminCreditCodesPage'))
const AdminPageContentPage = lazy(() => import('@/pages/admin/AdminPageContentPage'))
const AdminCmsPage = lazy(() => import('@/pages/admin/AdminCmsPage'))
const AdminLegalPage = lazy(() => import('@/pages/admin/AdminLegalPage'))
const AdminBugReportsPage = lazy(() => import('@/pages/admin/AdminBugReportsPage'))
const AdminSupportPage = lazy(() => import('@/pages/admin/AdminSupportPage'))
const AdminAuditPage = lazy(() => import('@/pages/admin/AdminAuditPage'))
const AdminRoleTab = lazy(() =>
  import('@/pages/admin/AdminRbacPage').then((m) => ({ default: m.RoleTab })),
)
const AdminUserRoleTab = lazy(() =>
  import('@/pages/admin/AdminRbacPage').then((m) => ({ default: m.UserRoleTab })),
)

export function AdminSystemControlHub() {
  return (
    <AdminTabbedHub
      title="Kontrol & Flags"
      description="Atur mode operasional platform, toggle strategi ILA 3.0, flag sistem, dan sandbox payment gateway."
      tabs={[
        { id: 'mode', label: 'Mode Pemeliharaan', permission: 'system.maintenance', render: () => <AdminMaintenancePage /> },
        { id: 'flags', label: 'System Flags & ILA 3.0', permission: 'system.settings', render: () => <AdminSettingsPage /> },
        { id: 'showcase', label: 'Live Showcase', permission: 'system.settings', render: () => <AdminShowcasePanel /> },
        { id: 'sandbox', label: 'Sandbox Pembayaran', permission: 'billing.view', render: () => <AdminPaymentSandboxPage /> },
        { id: 'backup', label: 'Backup & Restore', permission: 'system.backup', render: () => <AdminBackupPage /> },
      ]}
    />
  )
}

export function AdminBillingHub() {
  return (
    <AdminTabbedHub
      title="Tagihan & Paket"
      description="Kelola daftar invoice pelanggan dan konfigurasi harga paket langganan produksi."
      tabs={[
        { id: 'tagihan', label: 'Tagihan', permission: 'billing.view', render: () => <AdminInvoicesPage /> },
        { id: 'paket', label: 'Paket & Harga', permission: 'billing.plan', render: () => <AdminPlansPage /> },
      ]}
    />
  )
}

export function AdminPromoHub() {
  return (
    <AdminTabbedHub
      title="Promo & Voucher"
      description="Kelola voucher promo, promo akses gratis bersyarat, dan kode kredit kompensasi."
      tabs={[
        { id: 'kupon', label: 'Kupon & Voucher', permission: 'billing.voucher', render: () => <AdminCouponsPage /> },
        { id: 'kredit', label: 'Kode Kredit', permission: 'billing.voucher', render: () => <AdminCreditCodesPage /> },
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
      title="Audit & Tim"
      description="Periksa jejak aktivitas staf serta kelola role, izin akses, dan daftar akun pengelola panel admin."
      tabs={[
        { id: 'audit', label: 'Jejak Audit', permission: 'audit.view', render: () => <AdminAuditPage /> },
        { id: 'role', label: 'Role & Izin', permission: 'role.view', render: () => <AdminRoleTab /> },
        { id: 'staf', label: 'Staf Admin', permission: 'role.view', render: () => <AdminUserRoleTab /> },
      ]}
    />
  )
}
