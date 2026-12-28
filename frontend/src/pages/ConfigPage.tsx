import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Columns3, Flag, Globe, Mail, MessageCircle, Pencil, Plus, Search, Send, SlidersHorizontal, Tag, Trash2 } from 'lucide-react'
import { FormModal } from '@/shared/components/FormModal'
import type { BoardConfig, BoardStage, CategoryConfig, PriorityConfig } from '@/types'

export type ConfigTab = 'stages' | 'priorities' | 'categories' | 'notifications' | 'server'

interface NotificationSettings {
  emailEnabled: boolean
  smtpHost: string
  smtpPort: number
  smtpUseSsl: boolean
  smtpUser: string
  hasSmtpPassword: boolean
  smtpFromName: string
  smtpFromEmail: string
  waEnabled: boolean
  waProvider: string
  waBaseUrl: string
  hasWaApiKey: boolean
  waSenderNumber: string
}

export default function ConfigPage({ section = 'stages' }: { section?: ConfigTab }) {
  const qc = useQueryClient()
  const activeTab = section
  const [catSearch, setCatSearch] = useState('')

  // Stage modal (create / edit)
  const [stageModal, setStageModal] = useState<{ open: boolean; editing: BoardStage | null }>({ open: false, editing: null })
  const [stageName, setStageName] = useState('')
  const [stageDesc, setStageDesc] = useState('')
  const [stageColor, setStageColor] = useState('#2563eb')
  const [stageOrder, setStageOrder] = useState('1')
  const [stageInbox, setStageInbox] = useState(false)
  const [stageClosed, setStageClosed] = useState(false)

  // Priority modal (create / edit)
  const [prioModal, setPrioModal] = useState<{ open: boolean; editing: PriorityConfig | null }>({ open: false, editing: null })
  const [prioName, setPrioName] = useState('')
  const [prioColor, setPrioColor] = useState('#d97706')
  const [prioSla, setPrioSla] = useState('24')

  // Category modal (create / edit)
  const [catModal, setCatModal] = useState<{ open: boolean; editing: CategoryConfig | null }>({ open: false, editing: null })
  const [catName, setCatName] = useState('')
  const [catColor, setCatColor] = useState('#0d9488')
  const [fuHoursInput, setFuHoursInput] = useState('')
  const [maxMbInput, setMaxMbInput] = useState('')
  const [maxVidMbInput, setMaxVidMbInput] = useState('')
  const [publicUrlInput, setPublicUrlInput] = useState<string | null>(null)

  // Notification (Email & WA) state
  const [emailEnabled, setEmailEnabled] = useState(false)
  const [smtpHost, setSmtpHost] = useState('')
  const [smtpPort, setSmtpPort] = useState('587')
  const [smtpUseSsl, setSmtpUseSsl] = useState(true)
  const [smtpUser, setSmtpUser] = useState('')
  const [smtpPassword, setSmtpPassword] = useState('')
  const [smtpFromName, setSmtpFromName] = useState('eProperty Support Desk')
  const [smtpFromEmail, setSmtpFromEmail] = useState('')
  const [waEnabled, setWaEnabled] = useState(false)
  const [waProvider, setWaProvider] = useState('Custom')
  const [waBaseUrl, setWaBaseUrl] = useState('')
  const [waApiKey, setWaApiKey] = useState('')
  const [waSenderNumber, setWaSenderNumber] = useState('')
  const [testEmailTo, setTestEmailTo] = useState('')
  const [testWaTo, setTestWaTo] = useState('')

  const { data: cfg, isLoading } = useQuery<BoardConfig>({
    queryKey: ['board-config'],
    queryFn: async () => (await fetch('/api/v1/config/board')).json(),
  })

  const { data: notifCfg } = useQuery<NotificationSettings>({
    queryKey: ['notif-config'],
    queryFn: async () => (await fetch('/api/v1/config/notifications')).json(),
    enabled: activeTab === 'notifications',
  })

  useEffect(() => {
    if (!notifCfg) return
    setEmailEnabled(notifCfg.emailEnabled)
    setSmtpHost(notifCfg.smtpHost ?? '')
    setSmtpPort(String(notifCfg.smtpPort ?? 587))
    setSmtpUseSsl(notifCfg.smtpUseSsl)
    setSmtpUser(notifCfg.smtpUser ?? '')
    setSmtpFromName(notifCfg.smtpFromName ?? 'eProperty Support Desk')
    setSmtpFromEmail(notifCfg.smtpFromEmail ?? '')
    setWaEnabled(notifCfg.waEnabled)
    setWaProvider(notifCfg.waProvider ?? 'Custom')
    setWaBaseUrl(notifCfg.waBaseUrl ?? '')
    setWaSenderNumber(notifCfg.waSenderNumber ?? '')
  }, [notifCfg])

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['board-config'] })
    qc.invalidateQueries({ queryKey: ['tickets'] })
  }

  const filteredCategories = useMemo(() => {
    const list = cfg?.categories ?? []
    const q = catSearch.trim().toLowerCase()
    return q ? list.filter((c) => c.name.toLowerCase().includes(q)) : list
  }, [cfg?.categories, catSearch])

  const openStageCreate = () => {
    setStageName('')
    setStageDesc('')
    setStageColor('#2563eb')
    setStageOrder(String((cfg?.stages.length ?? 0) + 1))
    setStageInbox(false)
    setStageClosed(false)
    setStageModal({ open: true, editing: null })
  }

  const openStageEdit = (s: BoardStage) => {
    setStageName(s.name)
    setStageDesc(s.description ?? '')
    setStageColor(s.colorHex)
    setStageOrder(String(s.sortOrder))
    setStageInbox(s.isDefaultInbox)
    setStageClosed(s.isClosedStage)
    setStageModal({ open: true, editing: s })
  }

  const saveStage = useMutation({
    mutationFn: async () => {
      const editing = stageModal.editing
      const url = editing ? `/api/v1/config/stages/${editing.id}` : '/api/v1/config/stages'
      const res = await fetch(url, {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: stageName,
          description: stageDesc,
          colorHex: stageColor,
          sortOrder: Number(stageOrder) || 1,
          isDefaultInbox: stageInbox,
          isClosedStage: stageClosed,
        }),
      })
      if (!res.ok) throw new Error('Gagal menyimpan kolom')
    },
    onSuccess: () => {
      toast.success(stageModal.editing ? 'Kolom diperbarui' : 'Kolom ditambahkan')
      setStageModal({ open: false, editing: null })
      refresh()
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const delStage = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/v1/config/stages/${id}`, { method: 'DELETE' })
      if (!res.ok) {
        const e = await res.json().catch(() => ({}))
        throw new Error(e.message || 'Gagal menghapus kolom')
      }
    },
    onSuccess: () => { toast.success('Kolom dihapus'); refresh() },
    onError: (e: Error) => toast.error(e.message),
  })

  const openPrioCreate = () => {
    setPrioName('')
    setPrioColor('#d97706')
    setPrioSla('24')
    setPrioModal({ open: true, editing: null })
  }

  const openPrioEdit = (p: PriorityConfig) => {
    setPrioName(p.name)
    setPrioColor(p.colorHex)
    setPrioSla(String(p.slaHours))
    setPrioModal({ open: true, editing: p })
  }

  const savePrio = useMutation({
    mutationFn: async () => {
      const editing = prioModal.editing
      const url = editing ? `/api/v1/config/priorities/${editing.id}` : '/api/v1/config/priorities'
      const res = await fetch(url, {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: prioName, colorHex: prioColor, slaHours: Number(prioSla) || 24 }),
      })
      if (!res.ok) throw new Error('Gagal menyimpan prioritas')
    },
    onSuccess: () => {
      toast.success(prioModal.editing ? 'Prioritas diperbarui' : 'Prioritas ditambahkan')
      setPrioModal({ open: false, editing: null })
      refresh()
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const delPrio = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/v1/config/priorities/${id}`, { method: 'DELETE' })
      if (!res.ok) {
        const e = await res.json().catch(() => ({}))
        throw new Error(e.message || 'Gagal menghapus prioritas')
      }
    },
    onSuccess: () => { toast.success('Prioritas dihapus'); refresh() },
    onError: (e: Error) => toast.error(e.message),
  })

  const openCatCreate = () => {
    setCatName('')
    setCatColor('#0d9488')
    setCatModal({ open: true, editing: null })
  }

  const openCatEdit = (c: CategoryConfig) => {
    setCatName(c.name)
    setCatColor(c.colorHex)
    setCatModal({ open: true, editing: c })
  }

  const saveCat = useMutation({
    mutationFn: async () => {
      const editing = catModal.editing
      const url = editing ? `/api/v1/config/categories/${editing.id}` : '/api/v1/config/categories'
      const res = await fetch(url, {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: catName, colorHex: catColor }),
      })
      if (!res.ok) throw new Error('Gagal menyimpan kategori')
    },
    onSuccess: () => {
      toast.success(catModal.editing ? 'Kategori diperbarui' : 'Kategori ditambahkan')
      setCatModal({ open: false, editing: null })
      refresh()
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const delCat = useMutation({
    mutationFn: async (id: string) => {
      await fetch(`/api/v1/config/categories/${id}`, { method: 'DELETE' })
    },
    onSuccess: () => { toast.success('Kategori dihapus'); refresh() },
  })

  const saveFollowUpHours = useMutation({
    mutationFn: async () => {
      const val = Number(fuHoursInput || cfg?.followUpIntervalHours || 24)
      const res = await fetch('/api/v1/config/followup', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ intervalHours: val }),
      })
      if (!res.ok) throw new Error('Gagal menyimpan interval follow-up')
    },
    onSuccess: () => { toast.success('Interval follow-up diperbarui'); setFuHoursInput(''); refresh() },
  })

  const saveMaxMb = useMutation({
    mutationFn: async () => {
      const val = Number(maxMbInput || cfg?.maxAttachmentSizeMb || 5)
      const vidVal = Number(maxVidMbInput || cfg?.maxVideoSizeMb || 20)
      const res = await fetch('/api/v1/config/attachments', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxSizeMb: val, maxVideoSizeMb: vidVal }),
      })
      if (!res.ok) throw new Error('Gagal menyimpan batas lampiran')
    },
    onSuccess: () => { toast.success('Batas ukuran lampiran diperbarui'); setMaxMbInput(''); setMaxVidMbInput(''); refresh() },
  })

  const savePublicUrl = useMutation({
    mutationFn: async () => {
      const val = (publicUrlInput ?? cfg?.publicBaseUrl ?? '').trim()
      const res = await fetch('/api/v1/config/public-url', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ publicBaseUrl: val }),
      })
      if (!res.ok) throw new Error('Gagal menyimpan URL Publik')
    },
    onSuccess: () => { toast.success('URL Publik sistem diperbarui'); setPublicUrlInput(null); refresh() },
  })

  const saveNotifications = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/v1/config/notifications', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          emailEnabled,
          smtpHost,
          smtpPort: Number(smtpPort || 587),
          smtpUseSsl,
          smtpUser,
          smtpPassword,
          smtpFromName,
          smtpFromEmail,
          waEnabled,
          waProvider,
          waBaseUrl,
          waApiKey,
          waSenderNumber,
        }),
      })
      if (!res.ok) throw new Error('Gagal menyimpan pengaturan Email & WhatsApp')
    },
    onSuccess: () => {
      toast.success('Pengaturan Email & WhatsApp disimpan')
      setSmtpPassword('')
      setWaApiKey('')
      qc.invalidateQueries({ queryKey: ['notif-config'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const testEmail = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/v1/config/notifications/test-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toEmail: testEmailTo }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || 'Gagal kirim test email')
      return data
    },
    onSuccess: (d) => toast.success(d.message),
    onError: (e: Error) => toast.error(e.message),
  })

  const testWa = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/v1/config/notifications/test-wa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toNumber: testWaTo }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || 'Gagal kirim test WhatsApp')
      return data
    },
    onSuccess: (d) => toast.success(d.message),
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <div className="space-y-5">
      {/* Header Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs font-semibold text-[var(--muted-foreground)]">
          {activeTab === 'stages' && `Total ${cfg?.stages.length ?? 0} kolom Kanban aktif`}
          {activeTab === 'priorities' && `Total ${cfg?.priorities.length ?? 0} level prioritas & SLA`}
          {activeTab === 'categories' && `Total ${cfg?.categories.length ?? 0} kategori / modul issue`}
          {activeTab === 'notifications' && 'Konfigurasi gateway pengiriman report & notifikasi otomatis'}
          {activeTab === 'server' && 'Konfigurasi domain/IP publik sistem untuk Backup Agent & layanan server'}
        </div>

        {activeTab === 'stages' && (
          <button type="button" onClick={openStageCreate} className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-[var(--primary-hover)]">
            <Plus className="h-4 w-4" /> Tambah Kolom
          </button>
        )}
        {activeTab === 'priorities' && (
          <button type="button" onClick={openPrioCreate} className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-[var(--primary-hover)]">
            <Plus className="h-4 w-4" /> Tambah Prioritas
          </button>
        )}
        {activeTab === 'categories' && (
          <button type="button" onClick={openCatCreate} className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-[var(--primary-hover)]">
            <Plus className="h-4 w-4" /> Tambah Kategori
          </button>
        )}
      </div>

      {/* Modals */}
      <FormModal
        open={stageModal.open}
        title={stageModal.editing ? 'Edit Kolom Kanban' : 'Tambah Kolom Kanban'}
        subtitle="Kolom ini menentukan tahapan alur kerja tiket di papan Kanban."
        icon={SlidersHorizontal}
        size="sm"
        onClose={() => setStageModal({ open: false, editing: null })}
        onSubmit={(e) => { e.preventDefault(); saveStage.mutate() }}
        submitLabel="Simpan"
        isPending={saveStage.isPending}
      >
        <div className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-semibold">Warna &amp; Nama Kolom</label>
            <div className="flex gap-2">
              <input type="color" value={stageColor} onChange={(e) => setStageColor(e.target.value)} className="h-10 w-11 cursor-pointer rounded-xl border border-slate-300 p-0.5" />
              <input type="text" value={stageName} onChange={(e) => setStageName(e.target.value)} placeholder="Contoh: Review Internal" required className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-sm" />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold">Deskripsi Singkat / Tujuan Kolom</label>
            <input type="text" value={stageDesc} onChange={(e) => setStageDesc(e.target.value)} placeholder="Contoh: Tiket sedang diuji sebelum rilis ke client" className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold">Urutan Tampil</label>
            <input type="number" min="1" value={stageOrder} onChange={(e) => setStageOrder(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm tabular-nums" />
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-xs">
            <input type="checkbox" checked={stageInbox} onChange={(e) => setStageInbox(e.target.checked)} />
            Jadikan kolom default tiket baru (Inbox)
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-xs">
            <input type="checkbox" checked={stageClosed} onChange={(e) => setStageClosed(e.target.checked)} />
            Tandai sebagai kolom selesai (Closed)
          </label>
        </div>
      </FormModal>

      <FormModal
        open={prioModal.open}
        title={prioModal.editing ? 'Edit Prioritas & SLA' : 'Tambah Prioritas & SLA'}
        subtitle="Menentukan tingkat urgensi dan target jam penyelesaian otomatis."
        icon={Flag}
        size="sm"
        onClose={() => setPrioModal({ open: false, editing: null })}
        onSubmit={(e) => { e.preventDefault(); savePrio.mutate() }}
        submitLabel="Simpan"
        isPending={savePrio.isPending}
      >
        <div className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-semibold">Warna &amp; Nama Prioritas</label>
            <div className="flex gap-2">
              <input type="color" value={prioColor} onChange={(e) => setPrioColor(e.target.value)} className="h-10 w-11 cursor-pointer rounded-xl border border-slate-300 p-0.5" />
              <input type="text" value={prioName} onChange={(e) => setPrioName(e.target.value)} placeholder="Contoh: Urgent" required className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-sm" />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold">Target SLA (Jam)</label>
            <input type="number" min="1" value={prioSla} onChange={(e) => setPrioSla(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm tabular-nums" />
          </div>
        </div>
      </FormModal>

      <FormModal
        open={catModal.open}
        title={catModal.editing ? 'Edit Kategori Issue' : 'Tambah Kategori Issue'}
        subtitle="Kategori atau modul aplikasi yang dipilih saat membuat tiket."
        icon={Tag}
        size="sm"
        onClose={() => setCatModal({ open: false, editing: null })}
        onSubmit={(e) => { e.preventDefault(); saveCat.mutate() }}
        submitLabel="Simpan"
        isPending={saveCat.isPending}
      >
        <div>
          <label className="mb-1 block text-xs font-semibold">Warna &amp; Nama Kategori</label>
          <div className="flex gap-2">
            <input type="color" value={catColor} onChange={(e) => setCatColor(e.target.value)} className="h-10 w-11 cursor-pointer rounded-xl border border-slate-300 p-0.5" />
            <input type="text" value={catName} onChange={(e) => setCatName(e.target.value)} placeholder="Contoh: Fixed Asset" required className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-sm" />
          </div>
        </div>
      </FormModal>

      {/* Tab Content */}
      {isLoading ? (
        <div className="text-sm text-[var(--muted-foreground)]">Memuat konfigurasi...</div>
      ) : activeTab === 'stages' ? (
        <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-xs">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--border)] bg-[var(--muted)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
              <tr>
                <th className="px-5 py-3 w-20">Urutan</th>
                <th className="px-5 py-3">Nama Kolom</th>
                <th className="px-5 py-3">Fungsi &amp; Peran Kolom</th>
                <th className="px-5 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {cfg?.stages.map((s) => (
                <tr key={s.id} className="hover:bg-[var(--surface)]">
                  <td className="px-5 py-3 font-mono text-xs text-[var(--muted-foreground)]">#{s.sortOrder}</td>
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-2.5 font-semibold">
                      <span className="h-3 w-3 rounded-full" style={{ backgroundColor: s.colorHex }} />
                      <span>{s.name}</span>
                    </div>
                  </td>
                  <td className="px-5 py-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      {s.isDefaultInbox && <span className="rounded-full bg-blue-50 px-2.5 py-0.5 font-semibold text-blue-700">Default Inbox</span>}
                      {s.isClosedStage && <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-semibold text-emerald-700">Closed Stage</span>}
                      {s.isWaitingClientStage && <span className="rounded-full bg-purple-50 px-2.5 py-0.5 font-semibold text-purple-700">Waiting &amp; Timer</span>}
                      {!s.isDefaultInbox && !s.isClosedStage && !s.isWaitingClientStage && <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-medium text-slate-600">Tahap Proses</span>}
                      {s.description && <span className="text-[var(--muted-foreground)]">{s.description}</span>}
                    </div>
                  </td>
                  <td className="px-5 py-3 text-right">
                    <div className="inline-flex gap-1.5">
                      <button type="button" onClick={() => openStageEdit(s)} className="cursor-pointer rounded-lg border border-[var(--border)] p-1.5 text-slate-600 hover:text-[var(--primary)]" title="Edit">
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" onClick={() => delStage.mutate(s.id)} className="cursor-pointer rounded-lg border border-[var(--border)] p-1.5 text-slate-600 hover:text-[var(--destructive)]" title="Hapus">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] bg-[var(--surface)]/70 px-5 py-3.5 text-xs">
            <div>
              <span className="font-semibold text-[var(--foreground)]">Aturan Follow-Up &amp; Post-Release (Waiting Client):</span>{' '}
              <span className="text-[var(--muted-foreground)]">Timer peringatan <code>FU 1 → FU 2 → Closing Notice</code> atau <code>Post-Release 24j</code>.</span>
            </div>
            <form
              onSubmit={(e) => { e.preventDefault(); saveFollowUpHours.mutate() }}
              className="flex items-center gap-2"
            >
              <span>Interval (Jam):</span>
              <input
                type="number"
                min="1"
                max="720"
                value={fuHoursInput || String(cfg?.followUpIntervalHours ?? 24)}
                onChange={(e) => setFuHoursInput(e.target.value)}
                className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs tabular-nums"
              />
              <button type="submit" className="cursor-pointer rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-white">
                Simpan
              </button>
            </form>
          </div>
        </div>
      ) : activeTab === 'priorities' ? (
        <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-xs">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--border)] bg-[var(--muted)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
              <tr>
                <th className="px-5 py-3">Tingkat Prioritas</th>
                <th className="px-5 py-3">Target SLA</th>
                <th className="px-5 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {cfg?.priorities.map((p) => (
                <tr key={p.id} className="hover:bg-[var(--surface)]">
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-2.5 font-semibold">
                      <span className="h-3 w-3 rounded-full" style={{ backgroundColor: p.colorHex }} />
                      <span>{p.name}</span>
                    </div>
                  </td>
                  <td className="px-5 py-3 font-mono text-xs tabular-nums">{p.slaHours} jam</td>
                  <td className="px-5 py-3 text-right">
                    <div className="inline-flex gap-1.5">
                      <button type="button" onClick={() => openPrioEdit(p)} className="cursor-pointer rounded-lg border border-[var(--border)] p-1.5 text-slate-600 hover:text-[var(--primary)]" title="Edit">
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" onClick={() => delPrio.mutate(p.id)} className="cursor-pointer rounded-lg border border-[var(--border)] p-1.5 text-slate-600 hover:text-[var(--destructive)]" title="Hapus">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : activeTab === 'notifications' ? (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Email SMTP Card */}
            <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 shadow-xs">
              <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                    <Mail className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-sm font-bold">Email Server (SMTP)</div>
                    <div className="text-[11px] text-[var(--muted-foreground)]">Digunakan untuk kirim report &amp; notifikasi Close Email</div>
                  </div>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold">
                  <input type="checkbox" checked={emailEnabled} onChange={(e) => setEmailEnabled(e.target.checked)} />
                  Aktif
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold">SMTP Host</label>
                  <input type="text" value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} placeholder="smtp.gmail.com" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">Port</label>
                  <input type="number" value={smtpPort} onChange={(e) => setSmtpPort(e.target.value)} placeholder="587" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs" />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold">Email Pengirim (From Email)</label>
                  <input type="email" value={smtpFromEmail} onChange={(e) => setSmtpFromEmail(e.target.value)} placeholder="support@eproperty.id" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">Nama Pengirim</label>
                  <input type="text" value={smtpFromName} onChange={(e) => setSmtpFromName(e.target.value)} placeholder="eProperty Support" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">SMTP Username</label>
                  <input type="text" value={smtpUser} onChange={(e) => setSmtpUser(e.target.value)} placeholder="support@eproperty.id" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs" />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold">SMTP Password / App Password</label>
                  <input
                    type="password"
                    value={smtpPassword}
                    onChange={(e) => setSmtpPassword(e.target.value)}
                    placeholder={notifCfg?.hasSmtpPassword ? 'Tersimpan (kosongkan jika tidak diubah)' : 'Masukkan password SMTP'}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--muted-foreground)]">
                <input type="checkbox" checked={smtpUseSsl} onChange={(e) => setSmtpUseSsl(e.target.checked)} />
                Gunakan SSL / TLS (STARTTLS)
              </label>

              <div className="border-t border-[var(--border)] pt-3">
                <div className="mb-1.5 text-[11px] font-bold uppercase text-[var(--muted-foreground)]">Test Kirim Email</div>
                <div className="flex gap-2">
                  <input
                    type="email"
                    value={testEmailTo}
                    onChange={(e) => setTestEmailTo(e.target.value)}
                    placeholder="email-tujuan@domain.com"
                    className="flex-1 rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => testEmail.mutate()}
                    disabled={testEmail.isPending}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--muted)]"
                  >
                    <Send className="h-3.5 w-3.5" /> {testEmail.isPending ? 'Mengirim...' : 'Test Email'}
                  </button>
                </div>
              </div>
            </div>

            {/* WhatsApp Gateway Card */}
            <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 shadow-xs">
              <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                    <MessageCircle className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-sm font-bold">WhatsApp Gateway</div>
                    <div className="text-[11px] text-[var(--muted-foreground)]">Digunakan untuk kirim report &amp; follow-up WA ke PIC Project</div>
                  </div>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold">
                  <input type="checkbox" checked={waEnabled} onChange={(e) => setWaEnabled(e.target.checked)} />
                  Aktif
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold">Tipe Gateway</label>
                  <select
                    value={waProvider}
                    onChange={(e) => setWaProvider(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  >
                    <option value="Custom">Custom / Self-Hosted REST</option>
                    <option value="Fonnte">Fonnte</option>
                    <option value="Wablas">Wablas</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">Nomor / Session Pengirim</label>
                  <input type="text" value={waSenderNumber} onChange={(e) => setWaSenderNumber(e.target.value)} placeholder="62812xxxx" className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs" />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold">Endpoint URL Gateway</label>
                  <input type="url" value={waBaseUrl} onChange={(e) => setWaBaseUrl(e.target.value)} placeholder="http://localhost:3001/api/send-message" className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs" />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold">API Key / Token</label>
                  <input
                    type="password"
                    value={waApiKey}
                    onChange={(e) => setWaApiKey(e.target.value)}
                    placeholder={notifCfg?.hasWaApiKey ? 'Tersimpan (kosongkan jika tidak diubah)' : 'Masukkan token gateway (opsional)'}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="border-t border-[var(--border)] pt-3">
                <div className="mb-1.5 text-[11px] font-bold uppercase text-[var(--muted-foreground)]">Test Kirim WhatsApp</div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={testWaTo}
                    onChange={(e) => setTestWaTo(e.target.value)}
                    placeholder="62812xxxx"
                    className="flex-1 rounded-xl border border-slate-300 px-3 py-1.5 font-mono text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => testWa.mutate()}
                    disabled={testWa.isPending}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--muted)]"
                  >
                    <Send className="h-3.5 w-3.5" /> {testWa.isPending ? 'Mengirim...' : 'Test WA'}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => saveNotifications.mutate()}
              disabled={saveNotifications.isPending}
              className="cursor-pointer rounded-xl bg-[var(--primary)] px-5 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-[var(--primary-hover)] disabled:opacity-50"
            >
              {saveNotifications.isPending ? 'Menyimpan...' : 'Simpan Pengaturan Email & WhatsApp'}
            </button>
          </div>
        </div>
      ) : activeTab === 'server' ? (
        <div className="max-w-2xl rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 shadow-xs">
          <div className="mb-4 flex items-center gap-2.5 border-b border-[var(--border)] pb-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <Globe className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-bold">URL Publik Sistem (Domain / IP)</div>
              <div className="text-[11px] text-[var(--muted-foreground)]">
                Dipakai untuk Heartbeat URL Backup Agent &amp; tautan aktivasi akun di email. Kosongkan untuk otomatis mengikuti host browser.
              </div>
            </div>
          </div>

          <form onSubmit={(e) => { e.preventDefault(); savePublicUrl.mutate() }} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-semibold">Public Base URL</label>
              <input
                type="url"
                value={publicUrlInput ?? (cfg?.publicBaseUrl ?? '')}
                onChange={(e) => setPublicUrlInput(e.target.value)}
                placeholder="https://support.epro.co.id atau http://103.133.21.140:9090"
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-mono text-xs"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savePublicUrl.isPending}
                className="cursor-pointer rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--primary-hover)] disabled:opacity-50"
              >
                {savePublicUrl.isPending ? 'Menyimpan...' : 'Simpan Pengaturan Server'}
              </button>
            </div>
          </form>
        </div>
      ) : (
        <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-[var(--muted-foreground)]">
              Menampilkan <strong>{filteredCategories.length}</strong> modul / kategori issue
            </div>
            <div className="relative w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={catSearch}
                onChange={(e) => setCatSearch(e.target.value)}
                placeholder="Cari kategori..."
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] py-1.5 pl-8 pr-3 text-xs focus:border-[var(--primary)] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {filteredCategories.map((c) => (
              <div key={c.id} className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--surface)]/60 px-3.5 py-2.5 transition-colors hover:bg-[var(--surface)]">
                <div className="flex items-center gap-2.5 text-xs font-semibold">
                  <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: c.colorHex }} />
                  <span className="truncate">{c.name}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button type="button" onClick={() => openCatEdit(c)} className="cursor-pointer rounded-md p-1 text-slate-400 hover:bg-white hover:text-[var(--primary)]" title="Edit">
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" onClick={() => delCat.mutate(c.id)} className="cursor-pointer rounded-md p-1 text-slate-400 hover:bg-white hover:text-[var(--destructive)]" title="Hapus">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-4 text-xs">
            <div>
              <span className="font-semibold text-[var(--foreground)]">Batas Ukuran Lampiran Tiket:</span>{' '}
              <span className="text-[var(--muted-foreground)]">Gambar otomatis dikompres di browser sebelum upload; file identik dideduplikasi (SHA-256).</span>
            </div>
            <form onSubmit={(e) => { e.preventDefault(); saveMaxMb.mutate() }} className="flex flex-wrap items-center gap-2">
              <span>Maks File (MB):</span>
              <input
                type="number"
                min="1"
                max="25"
                value={maxMbInput || String(cfg?.maxAttachmentSizeMb ?? 5)}
                onChange={(e) => setMaxMbInput(e.target.value)}
                className="w-16 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs tabular-nums"
              />
              <span>Maks Video (MB):</span>
              <input
                type="number"
                min="5"
                max="100"
                value={maxVidMbInput || String(cfg?.maxVideoSizeMb ?? 20)}
                onChange={(e) => setMaxVidMbInput(e.target.value)}
                className="w-16 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs tabular-nums"
              />
              <button type="submit" className="cursor-pointer rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-white">
                Simpan
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
