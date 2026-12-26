import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Plus, Trash2 } from 'lucide-react'
import type { BoardConfig } from '@/types'

export default function ConfigPage() {
  const qc = useQueryClient()
  const [stageName, setStageName] = useState('')
  const [stageColor, setStageColor] = useState('#2563eb')
  const [stageClosed, setStageClosed] = useState(false)

  const [prioName, setPrioName] = useState('')
  const [prioColor, setPrioColor] = useState('#d97706')
  const [prioSla, setPrioSla] = useState('24')

  const [catName, setCatName] = useState('')
  const [catColor, setCatColor] = useState('#0d9488')

  const { data: cfg } = useQuery<BoardConfig>({
    queryKey: ['board-config'],
    queryFn: async () => (await fetch('/api/v1/config/board')).json(),
  })

  const refresh = () => qc.invalidateQueries({ queryKey: ['board-config'] })

  const addStage = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/v1/config/stages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: stageName, colorHex: stageColor, sortOrder: 0, isDefaultInbox: false, isClosedStage: stageClosed }),
      })
      if (!res.ok) throw new Error('Gagal menambah kolom')
    },
    onSuccess: () => {
      toast.success('Kolom board ditambahkan')
      setStageName('')
      setStageClosed(false)
      refresh()
    },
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

  const addPrio = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/v1/config/priorities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: prioName, colorHex: prioColor, slaHours: Number(prioSla) || 24 }),
      })
      if (!res.ok) throw new Error('Gagal menambah prioritas')
    },
    onSuccess: () => { toast.success('Prioritas ditambahkan'); setPrioName(''); refresh() },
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

  const addCat = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/v1/config/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: catName, colorHex: catColor }),
      })
      if (!res.ok) throw new Error('Gagal menambah kategori')
    },
    onSuccess: () => { toast.success('Kategori ditambahkan'); setCatName(''); refresh() },
  })

  const delCat = useMutation({
    mutationFn: async (id: string) => {
      await fetch(`/api/v1/config/categories/${id}`, { method: 'DELETE' })
    },
    onSuccess: () => { toast.success('Kategori dihapus'); refresh() },
  })

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      {/* Kolom Board */}
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 shadow-xs space-y-4">
        <div>
          <h2 className="text-sm font-bold">Kolom Kanban (Workflow Stages)</h2>
          <p className="text-xs text-[var(--muted-foreground)]">Atur kolom board seperti list di Trello.</p>
        </div>
        <div className="space-y-2">
          {cfg?.stages.map((s) => (
            <div key={s.id} className="flex items-center justify-between rounded-xl border border-[var(--border)] px-3 py-2 text-xs">
              <div className="flex items-center gap-2 font-semibold">
                <span className="h-3 w-3 rounded-full" style={{ backgroundColor: s.colorHex }} />
                <span>{s.name}</span>
                {s.isDefaultInbox && <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] text-blue-700">Inbox</span>}
                {s.isClosedStage && <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] text-emerald-700">Closed</span>}
              </div>
              <button type="button" onClick={() => delStage.mutate(s.id)} className="cursor-pointer text-slate-400 hover:text-[var(--destructive)]">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
        <form onSubmit={(e) => { e.preventDefault(); addStage.mutate() }} className="space-y-2.5 border-t border-[var(--border)] pt-3">
          <div className="flex gap-2">
            <input type="color" value={stageColor} onChange={(e) => setStageColor(e.target.value)} className="h-9 w-10 cursor-pointer rounded border border-slate-300 p-0.5" />
            <input type="text" value={stageName} onChange={(e) => setStageName(e.target.value)} placeholder="Nama kolom baru..." required className="flex-1 rounded-xl border border-slate-300 px-3 py-1.5 text-xs" />
          </div>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={stageClosed} onChange={(e) => setStageClosed(e.target.checked)} />
            Tandai sebagai kolom selesai (Closed)
          </label>
          <button type="submit" className="inline-flex w-full cursor-pointer items-center justify-center gap-1 rounded-xl bg-[var(--primary)] py-2 text-xs font-semibold text-white">
            <Plus className="h-3.5 w-3.5" /> Tambah Kolom
          </button>
        </form>
      </div>

      {/* Prioritas & SLA */}
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 shadow-xs space-y-4">
        <div>
          <h2 className="text-sm font-bold">Prioritas &amp; SLA</h2>
          <p className="text-xs text-[var(--muted-foreground)]">Target jam penyelesaian otomatis saat tiket dibuat.</p>
        </div>
        <div className="space-y-2">
          {cfg?.priorities.map((p) => (
            <div key={p.id} className="flex items-center justify-between rounded-xl border border-[var(--border)] px-3 py-2 text-xs">
              <div className="flex items-center gap-2 font-semibold">
                <span className="h-3 w-3 rounded-full" style={{ backgroundColor: p.colorHex }} />
                <span>{p.name}</span>
                <span className="text-[11px] font-normal text-[var(--muted-foreground)]">({p.slaHours} jam)</span>
              </div>
              <button type="button" onClick={() => delPrio.mutate(p.id)} className="cursor-pointer text-slate-400 hover:text-[var(--destructive)]">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
        <form onSubmit={(e) => { e.preventDefault(); addPrio.mutate() }} className="space-y-2.5 border-t border-[var(--border)] pt-3">
          <div className="flex gap-2">
            <input type="color" value={prioColor} onChange={(e) => setPrioColor(e.target.value)} className="h-9 w-10 cursor-pointer rounded border border-slate-300 p-0.5" />
            <input type="text" value={prioName} onChange={(e) => setPrioName(e.target.value)} placeholder="Nama prioritas..." required className="flex-1 rounded-xl border border-slate-300 px-3 py-1.5 text-xs" />
            <input type="number" min="1" value={prioSla} onChange={(e) => setPrioSla(e.target.value)} className="w-20 rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums" title="SLA (Jam)" />
          </div>
          <button type="submit" className="inline-flex w-full cursor-pointer items-center justify-center gap-1 rounded-xl bg-[var(--primary)] py-2 text-xs font-semibold text-white">
            <Plus className="h-3.5 w-3.5" /> Tambah Prioritas
          </button>
        </form>
      </div>

      {/* Kategori Issue */}
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 shadow-xs space-y-4">
        <div>
          <h2 className="text-sm font-bold">Kategori / Label Issue</h2>
          <p className="text-xs text-[var(--muted-foreground)]">Pilihan kategori saat Client atau Support membuat tiket.</p>
        </div>
        <div className="space-y-2">
          {cfg?.categories.map((c) => (
            <div key={c.id} className="flex items-center justify-between rounded-xl border border-[var(--border)] px-3 py-2 text-xs">
              <div className="flex items-center gap-2 font-semibold">
                <span className="h-3 w-3 rounded-full" style={{ backgroundColor: c.colorHex }} />
                <span>{c.name}</span>
              </div>
              <button type="button" onClick={() => delCat.mutate(c.id)} className="cursor-pointer text-slate-400 hover:text-[var(--destructive)]">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
        <form onSubmit={(e) => { e.preventDefault(); addCat.mutate() }} className="space-y-2.5 border-t border-[var(--border)] pt-3">
          <div className="flex gap-2">
            <input type="color" value={catColor} onChange={(e) => setCatColor(e.target.value)} className="h-9 w-10 cursor-pointer rounded border border-slate-300 p-0.5" />
            <input type="text" value={catName} onChange={(e) => setCatName(e.target.value)} placeholder="Nama kategori..." required className="flex-1 rounded-xl border border-slate-300 px-3 py-1.5 text-xs" />
          </div>
          <button type="submit" className="inline-flex w-full cursor-pointer items-center justify-center gap-1 rounded-xl bg-[var(--primary)] py-2 text-xs font-semibold text-white">
            <Plus className="h-3.5 w-3.5" /> Tambah Kategori
          </button>
        </form>
      </div>
    </div>
  )
}
