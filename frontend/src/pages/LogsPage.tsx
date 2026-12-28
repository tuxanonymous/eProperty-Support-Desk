import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { RefreshCw, ScrollText, Search, Trash2 } from 'lucide-react'
import { SearchableSelect } from '@/shared/components/SearchableSelect'

interface SystemLogRow {
  id: string
  createdAtUtc: string
  category: string
  level: string
  actorName: string
  target: string
  message: string
}

const LEVEL_STYLES: Record<string, string> = {
  Success: 'bg-emerald-50 text-emerald-700',
  Error: 'bg-rose-50 text-rose-700',
  Info: 'bg-blue-50 text-blue-700',
}

export default function LogsPage({ canClear }: { canClear: boolean }) {
  const qc = useQueryClient()
  const [category, setCategory] = useState('')
  const [level, setLevel] = useState('')
  const [search, setSearch] = useState('')

  const { data: logs = [], isLoading, isFetching, refetch } = useQuery<SystemLogRow[]>({
    queryKey: ['system-logs', category, level, search],
    queryFn: async () => {
      const p = new URLSearchParams()
      if (category) p.set('category', category)
      if (level) p.set('level', level)
      if (search.trim()) p.set('search', search.trim())
      const res = await fetch(`/api/v1/logs?${p.toString()}`)
      return res.json()
    },
  })

  const clearMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/v1/logs', { method: 'DELETE' })
      if (!res.ok) throw new Error('Gagal membersihkan log')
    },
    onSuccess: () => {
      toast.success('Log aktivitas dibersihkan')
      qc.invalidateQueries({ queryKey: ['system-logs'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari actor, target, atau pesan..."
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--card)] py-2 pl-9 pr-3 text-xs focus:border-[var(--primary)] focus:outline-none"
            />
          </div>
          <div className="w-40">
            <SearchableSelect
              value={category}
              onChange={setCategory}
              searchable={false}
              size="sm"
              options={[
                { value: '', label: 'Semua Kategori' },
                { value: 'Email', label: 'Email' },
                { value: 'WhatsApp', label: 'WhatsApp' },
                { value: 'Ticket', label: 'Tiket' },
                { value: 'Backup', label: 'Backup Agent' },
                { value: 'Auth', label: 'Auth / Login' },
                { value: 'Config', label: 'Konfigurasi' },
              ]}
            />
          </div>
          <div className="w-36">
            <SearchableSelect
              value={level}
              onChange={setLevel}
              searchable={false}
              size="sm"
              options={[
                { value: '', label: 'Semua Level' },
                { value: 'Success', label: 'Success' },
                { value: 'Info', label: 'Info' },
                { value: 'Error', label: 'Error' },
              ]}
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => refetch()}
            disabled={isFetching}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold hover:bg-[var(--muted)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} /> Refresh
          </button>
          {canClear && logs.length > 0 && (
            <button
              type="button"
              onClick={() => clearMutation.mutate()}
              disabled={clearMutation.isPending}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
            >
              <Trash2 className="h-3.5 w-3.5" /> Bersihkan Log
            </button>
          )}
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--border)] bg-[var(--muted)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
              <tr>
                <th className="px-4 py-3">Waktu</th>
                <th className="px-4 py-3">Kategori</th>
                <th className="px-4 py-3">Level</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Target</th>
                <th className="px-4 py-3">Detail / Pesan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {isLoading ? (
                <tr><td colSpan={6} className="px-5 py-8 text-center text-[var(--muted-foreground)]">Memuat log...</td></tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-xs text-[var(--muted-foreground)]">
                    <ScrollText className="mx-auto mb-2 h-6 w-6 opacity-40" />
                    Belum ada log aktivitas.
                  </td>
                </tr>
              ) : logs.map((l) => (
                <tr key={l.id} className="hover:bg-[var(--surface)]">
                  <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] text-[var(--muted-foreground)]">
                    {new Date(l.createdAtUtc).toLocaleString('id-ID')}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">{l.category}</span>
                  </td>
                  <td className="px-4 py-2.5">
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${LEVEL_STYLES[l.level] ?? 'bg-slate-100 text-slate-700'}`}>
                      {l.level}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-xs font-medium">{l.actorName || '-'}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-[var(--muted-foreground)]">{l.target || '-'}</td>
                  <td className="max-w-md break-words px-4 py-2.5 text-xs text-[var(--foreground)]">{l.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
