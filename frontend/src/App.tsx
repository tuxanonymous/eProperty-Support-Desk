import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { Building2, ChevronDown, ChevronRight, Columns3, DatabaseBackup, Download, FileBarChart2, Flag, Kanban, LayoutDashboard, LogOut, Mail, Menu, PanelLeftClose, PanelLeftOpen, ScrollText, Server, ShieldCheck, SlidersHorizontal, Tag, Users, X } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { toast } from 'sonner'
import { FormModal } from '@/shared/components/FormModal'
import { BrandMonogram } from '@/shared/components/BrandMonogram'
import type { AuthUser } from './types'
import LoginPage from './pages/LoginPage'
import ActivatePage from './pages/ActivatePage'
import DashboardPage from './pages/DashboardPage'
import BoardPage from './pages/BoardPage'
import ReportsPage from './pages/ReportsPage'
import BackupMonitorPage from './pages/BackupMonitorPage'
import ClientsPage from './pages/ClientsPage'
import UsersPage from './pages/UsersPage'
import ConfigPage from './pages/ConfigPage'
import LogsPage from './pages/LogsPage'

const PAGE_TITLES: Record<string, { title: string; subtitle: string }> = {
  '/': { title: 'Ticket Board', subtitle: 'Kelola issue project, drag-and-drop antar kolom, dan assignment tim' },
  '/dashboard': { title: 'Dashboard', subtitle: 'Ringkasan performa support, kepatuhan SLA, dan beban kerja tim' },
  '/reports': { title: 'Report Bulanan', subtitle: 'Laporan bulanan layanan support per Project, export PDF/Excel, dan kirim ke Email/WA' },
  '/backups': { title: 'Backup Monitor', subtitle: 'Pantau kesehatan disk, log backup SQL Server, dan kontrol remote eProperty-Backup-Agent' },
  '/clients': { title: 'Master Project', subtitle: 'Kelola daftar project, multi-PIC, dan status langganan' },
  '/users': { title: 'Manajemen User', subtitle: 'Kelola akun Internal eProperty, user per Project, dan Role RBAC' },
  '/config': { title: 'Konfigurasi Sistem', subtitle: 'Atur kolom board, prioritas SLA, dan kategori secara dinamis' },
  '/config/stages': { title: 'Konfigurasi · Kolom Kanban', subtitle: 'Atur alur kolom Kanban, deskripsi fungsi, dan interval follow-up' },
  '/config/priorities': { title: 'Konfigurasi · Prioritas & SLA', subtitle: 'Atur tingkat prioritas dan target SLA penanganan tiket' },
  '/config/categories': { title: 'Konfigurasi · Kategori & Upload', subtitle: 'Atur kategori/modul issue dan batas ukuran file lampiran & video' },
  '/config/notifications': { title: 'Konfigurasi · Email & WhatsApp', subtitle: 'Atur server SMTP Email dan WhatsApp Gateway untuk pengiriman notifikasi & report' },
  '/config/server': { title: 'Konfigurasi · Server & Backup', subtitle: 'Atur domain/IP publik sistem untuk endpoint Backup Agent & tautan email' },
  '/logs': { title: 'Log Aktivitas', subtitle: 'Pantau riwayat pengiriman Email, WhatsApp, login, perubahan tiket, dan konfigurasi' },
}

export default function App() {
  const qc = useQueryClient()
  const location = useLocation()
  const navigate = useNavigate()
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [configOpen, setConfigOpen] = useState(true)
  const [mfaModalOpen, setMfaModalOpen] = useState(false)
  const [mfaSetupData, setMfaSetupData] = useState<{ mfaSecret: string; otpAuthUri: string } | null>(null)
  const [mfaCodeInput, setMfaCodeInput] = useState('')
  const [installPrompt, setInstallPrompt] = useState<{ prompt: () => Promise<void> } | null>(null)

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault()
      setInstallPrompt(e as unknown as { prompt: () => Promise<void> })
    }
    window.addEventListener('beforeinstallprompt', handler)
    return () => window.removeEventListener('beforeinstallprompt', handler)
  }, [])

  const { data: user, isLoading } = useQuery<AuthUser | null>({
    queryKey: ['auth-me'],
    queryFn: async () => {
      const res = await fetch('/api/v1/auth/me')
      if (res.status === 401) return null
      if (!res.ok) throw new Error('Auth error')
      return res.json()
    },
    retry: false,
  })

  const logoutMutation = useMutation({
    mutationFn: async () => { await fetch('/api/v1/auth/logout', { method: 'POST' }) },
    onSuccess: () => { qc.setQueryData(['auth-me'], null); qc.clear() },
  })

  const openMfaModal = async () => {
    setMfaCodeInput('')
    setMfaModalOpen(true)
    if (!user?.mfaEnabled) {
      const res = await fetch('/api/v1/auth/mfa/setup', { method: 'POST' })
      if (res.ok) setMfaSetupData(await res.json())
    }
  }

  const toggleMfaMutation = useMutation({
    mutationFn: async () => {
      const endpoint = user?.mfaEnabled ? '/api/v1/auth/mfa/disable' : '/api/v1/auth/mfa/enable'
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ totpCode: mfaCodeInput.trim() }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || 'Kode MFA tidak valid')
      return data
    },
    onSuccess: () => {
      toast.success(user?.mfaEnabled ? 'MFA dinonaktifkan' : 'MFA berhasil diaktifkan')
      setMfaModalOpen(false)
      setMfaCodeInput('')
      qc.invalidateQueries({ queryKey: ['auth-me'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  if (location.pathname === '/activate') {
    return <ActivatePage />
  }

  if (isLoading) {
    return <div className="flex min-h-screen items-center justify-center text-sm text-[var(--muted-foreground)]">Memuat sesi...</div>
  }

  if (!user) return <LoginPage />

  const isClient = user.isClientScope
  const hasPerm = (p: string) => user.permissions?.includes(p) ?? false
  const canClients = !isClient && (hasPerm('client.view') || hasPerm('client.manage'))
  const canUsersOrRoles = hasPerm('user.manage') || hasPerm('role.manage')
  const canConfig = hasPerm('config.manage')
  const canLogs = hasPerm('log.view') || canConfig
  const canDashboard = isClient || hasPerm('dashboard.view')
  const canReports = isClient || hasPerm('report.view')
  const canBackups = !isClient && (hasPerm('backup.view') || hasPerm('backup.control'))

  const navItems = [
    ...(canDashboard ? [{ to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, end: false }] : []),
    { to: '/', label: isClient ? 'Tiket Saya' : 'Ticket Board', icon: Kanban, end: true },
    ...(canReports ? [{ to: '/reports', label: 'Report Bulanan', icon: FileBarChart2, end: false }] : []),
    ...(canBackups ? [{ to: '/backups', label: 'Backup Monitor', icon: DatabaseBackup, end: false }] : []),
    ...(canClients ? [{ to: '/clients', label: 'Master Project', icon: Building2, end: false }] : []),
    ...(canUsersOrRoles ? [{ to: '/users', label: 'Manajemen User', icon: Users, end: false }] : []),
    ...(canLogs ? [{ to: '/logs', label: 'Log Aktivitas', icon: ScrollText, end: false }] : []),
  ]

  const configSubItems = [
    { to: '/config/stages', label: 'Kolom Kanban', icon: Columns3 },
    { to: '/config/priorities', label: 'Prioritas & SLA', icon: Flag },
    { to: '/config/categories', label: 'Kategori & Upload', icon: Tag },
    { to: '/config/notifications', label: 'Email & WhatsApp', icon: Mail },
    { to: '/config/server', label: 'Server & Backup', icon: Server },
  ]
  const isConfigActive = location.pathname.startsWith('/config')

  const meta = PAGE_TITLES[location.pathname] ?? PAGE_TITLES['/']

  const renderSidebar = (isMobile = false) => (
    <div className="flex h-full flex-col bg-[var(--brand-dark)] text-[var(--brand-soft-text)]">
      <div className="flex h-16 items-center justify-between border-b border-white/10 px-4">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {(!collapsed || isMobile) ? (
            <div className="min-w-0 py-1">
              <img src="/logo-eproperty-white.png" alt="eProperty" className="h-[26px] w-auto object-contain" />
              <div className="mt-0.5 truncate text-[11px] font-medium tracking-wide text-[var(--brand-sky)]">Support Desk</div>
            </div>
          ) : (
            <div className="mx-auto">
              <BrandMonogram size={34} />
            </div>
          )}
        </div>
        {isMobile && (
          <button type="button" onClick={() => setMobileOpen(false)} className="cursor-pointer rounded-lg p-1.5 text-slate-300 hover:bg-white/10">
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      <nav className="flex-1 space-y-1 p-3">
        {navItems.map((item) => {
          const Icon = item.icon
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={() => setMobileOpen(false)}
              title={collapsed && !isMobile ? item.label : undefined}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] font-medium transition-colors cursor-pointer ${
                  isActive ? 'bg-[var(--primary)] text-white shadow-sm' : 'text-[var(--brand-soft-text)] hover:bg-white/10 hover:text-white'
                } ${collapsed && !isMobile ? 'justify-center px-2' : ''}`
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              {(!collapsed || isMobile) && <span className="truncate">{item.label}</span>}
            </NavLink>
          )
        })}

        {canConfig && (
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => {
                if (collapsed && !isMobile) {
                  navigate('/config/stages')
                } else {
                  setConfigOpen((v) => !v)
                }
              }}
              title={collapsed && !isMobile ? 'Konfigurasi' : undefined}
              className={`flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2.5 text-[13px] font-medium transition-colors ${
                isConfigActive ? 'bg-[var(--primary)]/90 text-white shadow-sm' : 'text-[var(--brand-soft-text)] hover:bg-white/10 hover:text-white'
              } ${collapsed && !isMobile ? 'justify-center px-2' : ''}`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <SlidersHorizontal className="h-4 w-4 shrink-0" />
                {(!collapsed || isMobile) && <span className="truncate">Konfigurasi</span>}
              </span>
              {(!collapsed || isMobile) && (
                configOpen ? <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-80" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-80" />
              )}
            </button>

            {configOpen && (!collapsed || isMobile) && (
              <div className="ml-3 space-y-0.5 border-l border-white/10 pl-2.5">
                {configSubItems.map((sub) => {
                  const SubIcon = sub.icon
                  return (
                    <NavLink
                      key={sub.to}
                      to={sub.to}
                      onClick={() => setMobileOpen(false)}
                      className={({ isActive }) =>
                        `flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
                          isActive ? 'bg-white/15 text-white' : 'text-slate-300 hover:bg-white/10 hover:text-white'
                        }`
                      }
                    >
                      <SubIcon className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{sub.label}</span>
                    </NavLink>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </nav>

      <div className="border-t border-white/10 bg-[var(--brand-dark-subtle)] px-4 py-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          {(!collapsed || isMobile) && (
            <div className="min-w-0">
              <div className="truncate font-semibold text-white">{user.fullName}</div>
              <div className="truncate text-[11px] text-slate-400">{isClient ? user.clientName : user.role}</div>
            </div>
          )}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={openMfaModal}
              title={user.mfaEnabled ? 'MFA Aktif (Klik untuk kelola)' : 'Aktifkan MFA'}
              className={`cursor-pointer rounded-lg p-1.5 hover:bg-white/10 ${user.mfaEnabled ? 'text-emerald-400' : 'text-slate-300 hover:text-white'}`}
            >
              <ShieldCheck className="h-4 w-4" />
            </button>
            <button type="button" onClick={() => logoutMutation.mutate()} title="Keluar" className="cursor-pointer rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white">
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  )

  return (
    <div className="flex min-h-screen bg-[var(--surface)] text-[var(--foreground)]">
      <aside className={`hidden lg:block shrink-0 transition-all duration-200 print:hidden ${collapsed ? 'w-[72px]' : 'w-64'}`}>
        <div className="sticky top-0 h-screen">{renderSidebar(false)}</div>
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs" onClick={() => setMobileOpen(false)} />
          <div className="relative z-10 w-72 max-w-[85vw]">{renderSidebar(true)}</div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-[var(--border)] bg-white/95 px-4 backdrop-blur md:px-8 print:hidden">
          <div className="flex items-center gap-3 min-w-0">
            <button type="button" onClick={() => setMobileOpen(true)} className="cursor-pointer rounded-xl border border-[var(--border)] p-2 text-slate-600 lg:hidden">
              <Menu className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              className="hidden cursor-pointer rounded-xl border border-[var(--border)] p-2 text-slate-600 hover:bg-[var(--muted)] lg:inline-flex"
            >
              {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </button>
            <div className="min-w-0">
              <div className="truncate text-sm font-bold md:text-base">{meta.title}</div>
              <div className="hidden truncate text-xs text-[var(--muted-foreground)] sm:block">{meta.subtitle}</div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {installPrompt && (
              <button
                type="button"
                onClick={async () => {
                  await installPrompt.prompt()
                  setInstallPrompt(null)
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--primary-hover)]"
              >
                <Download className="h-3.5 w-3.5" /> Install App
              </button>
            )}
            <span className="hidden rounded-full border border-[var(--border)] bg-[var(--muted)] px-3 py-1 text-xs font-medium text-[var(--muted-foreground)] sm:inline-flex">
              {isClient ? `Portal Client · ${user.clientName ?? ''}` : `${user.role} Workspace`}
            </span>
          </div>
        </header>

        <main className="flex-1 p-4 md:p-8">
          <div className="mx-auto max-w-[1400px]">
            <Routes>
              <Route path="/" element={<BoardPage user={user} />} />
              {canDashboard && <Route path="/dashboard" element={<DashboardPage user={user} />} />}
              {canReports && <Route path="/reports" element={<ReportsPage user={user} />} />}
              {canBackups && <Route path="/backups" element={<BackupMonitorPage user={user} />} />}
              {canClients && <Route path="/clients" element={<ClientsPage />} />}
              {canUsersOrRoles && <Route path="/users" element={<UsersPage user={user} />} />}
              {canLogs && <Route path="/logs" element={<LogsPage canClear={canConfig} />} />}
              {canConfig && (
                <>
                  <Route path="/config" element={<Navigate to="/config/stages" replace />} />
                  <Route path="/config/stages" element={<ConfigPage section="stages" />} />
                  <Route path="/config/priorities" element={<ConfigPage section="priorities" />} />
                  <Route path="/config/categories" element={<ConfigPage section="categories" />} />
                  <Route path="/config/notifications" element={<ConfigPage section="notifications" />} />
                  <Route path="/config/server" element={<ConfigPage section="server" />} />
                </>
              )}
            </Routes>
          </div>
        </main>
      </div>

      <FormModal
        open={mfaModalOpen}
        title={user.mfaEnabled ? 'Keamanan Akun — MFA Aktif' : 'Aktifkan MFA (Authenticator App)'}
        icon={ShieldCheck}
        size="sm"
        onClose={() => setMfaModalOpen(false)}
        onSubmit={(e) => {
          e.preventDefault()
          toggleMfaMutation.mutate()
        }}
        submitLabel={user.mfaEnabled ? 'Nonaktifkan MFA' : 'Verifikasi & Aktifkan'}
        isPending={toggleMfaMutation.isPending}
      >
        <div className="space-y-3">
          {!user.mfaEnabled && mfaSetupData && (
            <>
              <p className="text-xs text-[var(--muted-foreground)]">
                Scan QR code ini di <strong>Google / Microsoft Authenticator</strong>, lalu masukkan kode 6 digit di bawah:
              </p>
              <div className="flex justify-center rounded-xl border border-[var(--border)] bg-white p-3">
                <QRCodeSVG value={mfaSetupData.otpAuthUri} size={156} />
              </div>
              <div className="rounded-lg bg-[var(--surface)] px-3 py-1.5 text-center font-mono text-[11px] text-slate-700">
                {mfaSetupData.mfaSecret}
              </div>
            </>
          )}
          {user.mfaEnabled && (
            <p className="text-xs text-[var(--muted-foreground)]">
              Masukkan kode 6 digit dari Authenticator App Anda untuk menonaktifkan MFA.
            </p>
          )}
          <input
            type="text"
            inputMode="numeric"
            maxLength={6}
            value={mfaCodeInput}
            onChange={(e) => setMfaCodeInput(e.target.value)}
            placeholder="Kode 6 digit"
            required
            className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-center font-mono text-base tracking-[0.35em]"
          />
        </div>
      </FormModal>
    </div>
  )
}
