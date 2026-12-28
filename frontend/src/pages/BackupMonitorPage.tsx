import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Link } from 'react-router-dom'
import { Copy, DatabaseBackup, HardDrive, Play, Plus, RefreshCw, Server, Settings, Trash2, UploadCloud } from 'lucide-react'
import { FormModal } from '@/shared/components/FormModal'
import { SearchableSelect } from '@/shared/components/SearchableSelect'
import type { AuthUser, BoardConfig, ClientOrg } from '@/types'

interface BackupLogItem {
  id: string
  databaseName: string
  status: string
  backupType: string
  startTimeUtc: string
  durationSec: number
  fileSizeBytes: number
  errorMessage: string
}

interface BackupCommandItem {
  id: string
  commandType: string
  status: string
  createdByName: string
  resultMessage: string
  createdAtUtc: string
  executedAtUtc?: string
}

interface BackupNodeRow {
  id: string
  clientId?: string
  projectName: string
  projectCode: string
  serverName: string
  apiKey: string
  agentVersion: string
  driveFreeSpaceGb: number
  driveTotalSpaceGb: number
  lastBackupStatus: string
  lastBackupTimeUtc?: string
  lastErrorMessage: string
  lastHeartbeatUtc?: string
  isOnline: boolean
  recentLogs: BackupLogItem[]
  recentCommands: BackupCommandItem[]
}

export default function BackupMonitorPage({ user }: { user: AuthUser }) {
  const qc = useQueryClient()
  const canControl = user.permissions?.includes('backup.control') ?? false

  const [createOpen, setCreateOpen] = useState(false)
  const [serverName, setServerName] = useState('')
  const [clientId, setClientId] = useState('')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<BackupNodeRow | null>(null)

  const { data: nodes = [], isLoading, isFetching, refetch } = useQuery<BackupNodeRow[]>({
    queryKey: ['backup-agents'],
    queryFn: async () => (await fetch('/api/v1/backup-agents')).json(),
  })

  const { data: projects = [] } = useQuery<ClientOrg[]>({
    queryKey: ['clients'],
    queryFn: async () => (await fetch('/api/v1/clients')).json(),
  })

  const { data: cfg } = useQuery<BoardConfig>({
    queryKey: ['board-config'],
    queryFn: async () => (await fetch('/api/v1/config/board')).json(),
  })

  const createMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/v1/backup-agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serverName,
          clientId: clientId || null,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || 'Gagal mendaftarkan server')
      return data
    },
    onSuccess: () => {
      toast.success('Server Backup Agent terdaftar — salin API Key ke konfigurasi Agent')
      setCreateOpen(false)
      setServerName('')
      setClientId('')
      qc.invalidateQueries({ queryKey: ['backup-agents'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const commandMutation = useMutation({
    mutationFn: async ({ nodeId, commandType }: { nodeId: string; commandType: 'RunBackup' | 'SelfUpdate' }) => {
      const res = await fetch(`/api/v1/backup-agents/${nodeId}/commands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ commandType }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || 'Gagal mengirim perintah')
      return data
    },
    onSuccess: (_, vars) => {
      toast.success(`Perintah ${vars.commandType === 'RunBackup' ? 'Backup Sekarang' : 'Update Agent'} masuk antrean (dieksekusi saat heartbeat berikutnya)`)
      qc.invalidateQueries({ queryKey: ['backup-agents'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/v1/backup-agents/${id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Gagal menghapus node')
    },
    onSuccess: () => {
      toast.success('Server agent dihapus')
      setDeleteTarget(null)
      qc.invalidateQueries({ queryKey: ['backup-agents'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const baseUrl = (cfg?.publicBaseUrl || window.location.origin).replace(/\/$/, '')
  const heartbeatUrl = `${baseUrl}/api/v1/backup-agents/heartbeat`

  const onlineCount = nodes.filter((n) => n.isOnline).length
  const failedCount = nodes.filter((n) => n.lastBackupStatus === 'Failed').length

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full border border-[var(--border)] bg-[var(--card)] px-3 py-1 font-semibold">
            Total Server: {nodes.length}
          </span>
          <span className="rounded-full bg-emerald-50 px-3 py-1 font-semibold text-emerald-700">
            Online: {onlineCount}
          </span>
          {failedCount > 0 && (
            <span className="rounded-full bg-rose-50 px-3 py-1 font-semibold text-rose-700">
              Backup Gagal: {failedCount}
            </span>
          )}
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
          {canControl && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--primary-hover)]"
            >
              <Plus className="h-4 w-4" /> Daftarkan Server
            </button>
          )}
        </div>
      </div>

      {/* Heartbeat Endpoint Info */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-100 bg-blue-50/60 px-4 py-2.5 text-xs text-slate-700">
        <div>
          <strong>Heartbeat URL untuk dipasang di eProperty-Backup-Agent:</strong>{' '}
          <code className="rounded bg-white px-2 py-0.5 font-mono text-[11px] text-[var(--primary)]">{heartbeatUrl}</code>
        </div>
        <div className="flex items-center gap-3">
          <Link to="/config/server" className="inline-flex items-center gap-1 font-semibold text-slate-600 hover:text-[var(--primary)]">
            <Settings className="h-3.5 w-3.5" /> Atur Domain/IP
          </Link>
          <button
            type="button"
            onClick={() => { navigator.clipboard.writeText(heartbeatUrl); toast.success('Heartbeat URL disalin') }}
            className="inline-flex cursor-pointer items-center gap-1 font-semibold text-[var(--primary)] hover:underline"
          >
            <Copy className="h-3.5 w-3.5" /> Salin URL
          </button>
        </div>
      </div>

      {/* Create Server Modal */}
      <FormModal
        open={createOpen}
        title="Daftarkan Server Backup Agent"
        subtitle="Buat API Key unik untuk dipasang di eProperty-Backup-Agent pada server client."
        icon={Server}
        size="sm"
        onClose={() => setCreateOpen(false)}
        onSubmit={(e) => {
          e.preventDefault()
          createMutation.mutate()
        }}
        submitLabel="Generate API Key"
        isPending={createMutation.isPending}
      >
        <div className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-semibold">Project Terkait</label>
            <SearchableSelect
              value={clientId}
              onChange={setClientId}
              options={[{ value: '', label: 'Internal / Tanpa Project' }, ...projects.map((p) => ({ value: p.id, label: `${p.name} (${p.code})` }))]}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold">Nama Server</label>
            <input
              type="text"
              value={serverName}
              onChange={(e) => setServerName(e.target.value)}
              placeholder="Contoh: SVR-GRIYAHARMONI-DB01"
              required
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
            />
          </div>
        </div>
      </FormModal>

      <FormModal
        open={Boolean(deleteTarget)}
        title="Hapus Server Backup Agent"
        icon={Trash2}
        size="sm"
        onClose={() => setDeleteTarget(null)}
        onSubmit={(e) => {
          e.preventDefault()
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id)
        }}
        submitLabel="Hapus"
        isPending={deleteMutation.isPending}
      >
        <p className="text-sm">Yakin menghapus server <strong>{deleteTarget?.serverName}</strong>? API Key-nya tidak akan berlaku lagi.</p>
      </FormModal>

      {/* Nodes List */}
      {isLoading ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-8 text-center text-sm text-[var(--muted-foreground)]">
          Memuat status backup agent...
        </div>
      ) : nodes.length === 0 ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-10 text-center text-xs text-[var(--muted-foreground)]">
          <DatabaseBackup className="mx-auto mb-2 h-8 w-8 opacity-40" />
          Belum ada server Backup Agent yang terdaftar. Klik <strong>Daftarkan Server</strong> untuk membuat API Key.
        </div>
      ) : (
        <div className="space-y-4">
          {nodes.map((n) => {
            const usedPct = n.driveTotalSpaceGb > 0
              ? Math.min(100, Math.round(((n.driveTotalSpaceGb - n.driveFreeSpaceGb) / n.driveTotalSpaceGb) * 100))
              : 0
            const lowDisk = n.driveTotalSpaceGb > 0 && n.driveFreeSpaceGb < 15
            const isExpanded = expandedId === n.id
            return (
              <div key={n.id} className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-4 p-5">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`h-2.5 w-2.5 rounded-full ${n.isOnline ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                      <span className="text-sm font-bold">{n.serverName}</span>
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                        {n.projectName}
                      </span>
                      {n.agentVersion && (
                        <span className="rounded-md bg-blue-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700">
                          v{n.agentVersion}
                        </span>
                      )}
                      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        n.lastBackupStatus === 'Failed'
                          ? 'bg-rose-50 text-rose-700'
                          : n.lastBackupStatus === 'Success'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-amber-50 text-amber-700'
                      }`}>
                        Backup: {n.lastBackupStatus}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--muted-foreground)]">
                      <span>
                        API Key: <code className="font-mono text-slate-700">{n.apiKey}</code>{' '}
                        <button
                          type="button"
                          onClick={() => { navigator.clipboard.writeText(n.apiKey); toast.success('API Key disalin') }}
                          className="cursor-pointer font-semibold text-[var(--primary)] hover:underline"
                        >
                          Salin
                        </button>
                      </span>
                      <span>
                        Heartbeat: {n.lastHeartbeatUtc ? new Date(n.lastHeartbeatUtc).toLocaleString('id-ID') : 'Belum pernah terhubung'}
                      </span>
                    </div>
                    {n.lastErrorMessage && (
                      <div className="text-xs font-medium text-rose-600">Error: {n.lastErrorMessage}</div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {n.driveTotalSpaceGb > 0 && (
                      <div className="w-40 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[11px]">
                        <div className="flex items-center justify-between font-semibold">
                          <span className="flex items-center gap-1"><HardDrive className="h-3 w-3" /> Disk</span>
                          <span className={lowDisk ? 'text-rose-600' : 'text-slate-700'}>
                            {n.driveFreeSpaceGb} / {n.driveTotalSpaceGb} GB free
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-200">
                          <div className={`h-full rounded-full ${lowDisk ? 'bg-rose-500' : 'bg-[var(--primary)]'}`} style={{ width: `${usedPct}%` }} />
                        </div>
                      </div>
                    )}

                    {canControl && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => commandMutation.mutate({ nodeId: n.id, commandType: 'RunBackup' })}
                          disabled={commandMutation.isPending}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-xl bg-[var(--primary)] px-3 py-2 text-xs font-semibold text-white hover:bg-[var(--primary-hover)]"
                          title="Antrekan perintah backup manual sekarang"
                        >
                          <Play className="h-3.5 w-3.5" /> Backup
                        </button>
                        <button
                          type="button"
                          onClick={() => commandMutation.mutate({ nodeId: n.id, commandType: 'SelfUpdate' })}
                          disabled={commandMutation.isPending}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          title="Antrekan perintah cek & update versi Agent"
                        >
                          <UploadCloud className="h-3.5 w-3.5" /> Update
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(n)}
                          className="cursor-pointer rounded-xl border border-[var(--border)] p-2 text-slate-500 hover:text-[var(--destructive)]"
                          title="Hapus server"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : n.id)}
                      className="cursor-pointer rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-semibold hover:bg-[var(--muted)]"
                    >
                      {isExpanded ? 'Tutup Log' : `Log (${n.recentLogs.length})`}
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="space-y-4 border-t border-[var(--border)] bg-[var(--surface)]/70 p-5">
                    {n.recentCommands.length > 0 && (
                      <div>
                        <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                          Antrean Perintah Remote Terakhir
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {n.recentCommands.map((cmd) => (
                            <span key={cmd.id} className="rounded-lg border border-[var(--border)] bg-white px-3 py-1.5 text-xs">
                              <strong>{cmd.commandType}</strong> ·{' '}
                              <span className={cmd.status === 'Completed' ? 'text-emerald-700 font-semibold' : cmd.status === 'Failed' ? 'text-rose-600 font-semibold' : 'text-amber-700 font-semibold'}>
                                {cmd.status}
                              </span>
                              {cmd.resultMessage ? ` — ${cmd.resultMessage}` : ''}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    <div>
                      <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                        Riwayat Backup Database
                      </div>
                      <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-white">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-[var(--border)] bg-[var(--muted)]/60 text-[11px] uppercase text-[var(--muted-foreground)]">
                            <tr>
                              <th className="px-3.5 py-2">Waktu</th>
                              <th className="px-3.5 py-2">Database</th>
                              <th className="px-3.5 py-2">Tipe</th>
                              <th className="px-3.5 py-2">Status</th>
                              <th className="px-3.5 py-2">Durasi</th>
                              <th className="px-3.5 py-2">Ukuran</th>
                              <th className="px-3.5 py-2">Catatan</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border)]">
                            {n.recentLogs.length === 0 ? (
                              <tr><td colSpan={7} className="px-4 py-6 text-center text-[var(--muted-foreground)]">Belum ada log backup.</td></tr>
                            ) : n.recentLogs.map((l) => (
                              <tr key={l.id}>
                                <td className="whitespace-nowrap px-3.5 py-2 font-mono text-[11px] text-[var(--muted-foreground)]">
                                  {new Date(l.startTimeUtc).toLocaleString('id-ID')}
                                </td>
                                <td className="px-3.5 py-2 font-semibold">{l.databaseName}</td>
                                <td className="px-3.5 py-2">{l.backupType}</td>
                                <td className="px-3.5 py-2">
                                  <span className={`font-semibold ${l.status === 'Failed' ? 'text-rose-600' : 'text-emerald-700'}`}>
                                    {l.status}
                                  </span>
                                </td>
                                <td className="px-3.5 py-2 tabular-nums">{l.durationSec}d</td>
                                <td className="px-3.5 py-2 tabular-nums">{(l.fileSizeBytes / 1048576).toFixed(1)} MB</td>
                                <td className="px-3.5 py-2 text-rose-600">{l.errorMessage || '-'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
