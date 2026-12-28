import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Building2, CheckCircle2, Clock, Download, FileText, Mail, MessageCircle, Printer, Send, Ticket, Users } from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { BrandMonogram } from '@/shared/components/BrandMonogram'
import { FormModal } from '@/shared/components/FormModal'
import { SearchableSelect } from '@/shared/components/SearchableSelect'
import type { AuthUser, ClientOrg, ProjectPic } from '@/types'

interface MonthlyReportData {
  projectId: string
  projectCode: string
  projectName: string
  pics: ProjectPic[]
  period: string
  periodLabel: string
  totalTickets: number
  closedTickets: number
  openTickets: number
  canceledTickets: number
  slaCompliancePct: number
  avgResolutionHours: number
  byCategory: Array<{ name: string; count: number }>
  rows: Array<{
    ticketKey: string
    title: string
    categoryName: string
    priorityName: string
    priorityColor: string
    stageName: string
    stageColor: string
    isClosed?: boolean
    isCanceled?: boolean
    assigneeName: string
    reporterName: string
    createdAtUtc: string
    resolvedAtUtc?: string
    slaStatus: string
  }>
}

const MODULE_PALETTE = ['#2563eb', '#0d9488', '#7c3aed', '#ea580c', '#db2777', '#0284c7', '#ca8a04', '#475569']

function currentMonthValue() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

export default function ReportsPage({ user }: { user: AuthUser }) {
  const isClient = user.isClientScope
  const canSend = !isClient && (user.permissions?.includes('report.send') ?? false)
  const [month, setMonth] = useState(currentMonthValue())
  const [clientId, setClientId] = useState(user.clientId ?? '')
  const [slaFilter, setSlaFilter] = useState<'ALL' | 'On Time' | 'Overdue'>('ALL')

  const [sendModal, setSendModal] = useState<'email' | 'wa' | null>(null)
  const [targetAddr, setTargetAddr] = useState('')

  const { data: projects = [] } = useQuery<ClientOrg[]>({
    queryKey: ['clients'],
    queryFn: async () => (await fetch('/api/v1/clients')).json(),
    enabled: !isClient,
  })

  useEffect(() => {
    if (!isClient && !clientId && projects.length > 0) {
      setClientId(projects[0].id)
    }
  }, [isClient, clientId, projects])

  const activeClientId = isClient ? (user.clientId ?? '') : clientId

  const { data: report, isLoading } = useQuery<MonthlyReportData>({
    queryKey: ['monthly-report', activeClientId, month],
    enabled: Boolean(activeClientId),
    queryFn: async () => {
      const p = new URLSearchParams({ month })
      if (!isClient && activeClientId) p.set('clientId', activeClientId)
      const res = await fetch(`/api/v1/reports/monthly?${p.toString()}`)
      if (!res.ok) throw new Error('Gagal memuat report')
      return res.json()
    },
  })

  const filteredRows = useMemo(() => {
    if (!report) return []
    if (slaFilter === 'ALL') return report.rows
    return report.rows.filter((r) => r.slaStatus === slaFilter)
  }, [report, slaFilter])

  const prioritySummary = useMemo(() => {
    if (!report) return []
    const map = new Map<string, { name: string; color: string; count: number }>()
    for (const r of report.rows) {
      const existing = map.get(r.priorityName)
      if (existing) existing.count += 1
      else map.set(r.priorityName, { name: r.priorityName, color: r.priorityColor, count: 1 })
    }
    return Array.from(map.values())
  }, [report])

  const sendMutation = useMutation({
    mutationFn: async () => {
      const endpoint = sendModal === 'email' ? '/api/v1/reports/monthly/send-email' : '/api/v1/reports/monthly/send-wa'
      const body = sendModal === 'email'
        ? { clientId: activeClientId, month, toEmail: targetAddr }
        : { clientId: activeClientId, month, toNumber: targetAddr }
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || 'Gagal mengirim report')
      return data
    },
    onSuccess: (d) => {
      toast.success(d.message)
      setSendModal(null)
      setTargetAddr('')
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const exportCsv = () => {
    if (!report) return
    const header = ['Ticket Key', 'Judul', 'Kategori', 'Prioritas', 'Status', 'PIC', 'Pelapor', 'Tanggal Masuk', 'Tanggal Selesai', 'Status SLA']
    const esc = (v: string) => `"${(v ?? '').replace(/"/g, '""')}"`
    const lines = [
      header.join(','),
      ...report.rows.map((r) => [
        r.ticketKey,
        r.title,
        r.categoryName,
        r.priorityName,
        r.stageName,
        r.assigneeName,
        r.reporterName,
        new Date(r.createdAtUtc).toLocaleString('id-ID'),
        r.resolvedAtUtc ? new Date(r.resolvedAtUtc).toLocaleString('id-ID') : '-',
        r.slaStatus,
      ].map(esc).join(',')),
    ]
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `Report_${report.projectCode}_${report.period}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const onTimeCount = report?.rows.filter((r) => r.slaStatus === 'On Time').length ?? 0
  const overdueCount = report?.rows.filter((r) => r.slaStatus === 'Overdue').length ?? 0
  const completionRate = report && report.totalTickets > 0 ? Math.round((report.closedTickets / report.totalTickets) * 100) : 0
  const primaryPic = report?.pics?.find((p) => p.isPrimary) ?? report?.pics?.[0]
  const docNumber = report ? `RPT/${report.projectCode}/${report.period.replace('-', '')}` : ''

  return (
    <div className="space-y-5">
      {/* Toolbar (hidden when printing) */}
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-2.5">
          {!isClient && (
            <div className="w-64">
              <SearchableSelect
                value={clientId}
                onChange={setClientId}
                size="sm"
                options={projects.map((p) => ({ value: p.id, label: p.name, description: p.code }))}
              />
            </div>
          )}
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-xs font-medium"
          />
          <select
            value={slaFilter}
            onChange={(e) => setSlaFilter(e.target.value as 'ALL' | 'On Time' | 'Overdue')}
            className="rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-xs font-medium"
          >
            <option value="ALL">Semua SLA</option>
            <option value="On Time">On Time Saja</option>
            <option value="Overdue">Overdue Saja</option>
          </select>
        </div>

        {report && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={exportCsv}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold hover:bg-[var(--muted)]"
            >
              <Download className="h-3.5 w-3.5" /> Export Excel (CSV)
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold hover:bg-[var(--muted)]"
            >
              <Printer className="h-3.5 w-3.5" /> Cetak / PDF
            </button>
            {canSend && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setTargetAddr(primaryPic?.email ?? '')
                    setSendModal('email')
                  }}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--primary)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--primary-hover)]"
                >
                  <Mail className="h-3.5 w-3.5" /> Kirim Email
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTargetAddr(primaryPic?.whatsApp ?? '')
                    setSendModal('wa')
                  }}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <MessageCircle className="h-3.5 w-3.5" /> Kirim WA
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Send Email / WA Modal */}
      <FormModal
        open={Boolean(sendModal)}
        title={sendModal === 'email' ? `Kirim Report Bulanan ke Email` : `Kirim Report Bulanan ke WhatsApp`}
        subtitle={`${report?.projectName ?? ''} · ${report?.periodLabel ?? ''}`}
        icon={Send}
        size="sm"
        onClose={() => setSendModal(null)}
        onSubmit={(e) => {
          e.preventDefault()
          sendMutation.mutate()
        }}
        submitLabel="Kirim Sekarang"
        isPending={sendMutation.isPending}
      >
        <div className="space-y-3">
          {report && report.pics.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-[var(--muted-foreground)]">Pilih dari PIC Project:</div>
              <div className="flex flex-wrap gap-1.5">
                {report.pics.map((pic, i) => {
                  const val = sendModal === 'email' ? pic.email : pic.whatsApp
                  if (!val) return null
                  return (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setTargetAddr(val)}
                      className="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--primary)] hover:bg-blue-50"
                    >
                      {pic.name || `PIC #${i + 1}`} ({val})
                    </button>
                  )
                })}
              </div>
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs font-semibold">
              {sendModal === 'email' ? 'Email Tujuan' : 'No. WhatsApp Tujuan'}
            </label>
            <input
              type={sendModal === 'email' ? 'email' : 'text'}
              value={targetAddr}
              onChange={(e) => setTargetAddr(e.target.value)}
              placeholder={sendModal === 'email' ? 'pic@project.co.id' : '62812xxxx'}
              required
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
            />
          </div>
        </div>
      </FormModal>

      {/* Executive Client Report Sheet */}
      {!activeClientId ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-8 text-center text-sm text-[var(--muted-foreground)]">
          Belum ada Project terdaftar.
        </div>
      ) : isLoading || !report ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-8 text-center text-sm text-[var(--muted-foreground)]">
          Memuat laporan bulanan...
        </div>
      ) : (
        <div className="space-y-6 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 shadow-xs md:p-8 print:border-0 print:p-0 print:shadow-none">
          {/* Letterhead / Kop Laporan */}
          <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-slate-900/10 pb-5">
            <div className="flex items-center gap-3.5">
              <BrandMonogram size={44} />
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--primary)]">eProperty Support Desk</div>
                <h2 className="text-xl font-bold tracking-tight text-slate-900">Laporan Layanan Support Bulanan</h2>
                <div className="text-xs text-[var(--muted-foreground)]">Service Level &amp; Issue Resolution Report</div>
              </div>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-right text-xs">
              <div className="font-mono text-[11px] font-semibold text-[var(--primary)]">{docNumber}</div>
              <div className="mt-0.5 font-bold text-slate-900">Periode: {report.periodLabel}</div>
              <div className="text-[11px] text-[var(--muted-foreground)]">Tanggal Cetak: {new Date().toLocaleDateString('id-ID')}</div>
            </div>
          </div>

          {/* Client & PIC Info + Executive Summary */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 lg:col-span-5">
              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                <Building2 className="h-3.5 w-3.5 text-[var(--primary)]" /> Ditujukan Kepada
              </div>
              <div className="text-sm font-bold text-slate-900">{report.projectName}</div>
              <div className="mb-2.5 font-mono text-[11px] text-[var(--muted-foreground)]">Kode Project: {report.projectCode}</div>
              {report.pics.length > 0 && (
                <div className="space-y-1 border-t border-[var(--border)] pt-2 text-xs">
                  <div className="flex items-center gap-1 font-semibold text-slate-700">
                    <Users className="h-3 w-3 text-slate-400" /> PIC Terdaftar:
                  </div>
                  {report.pics.map((p, idx) => (
                    <div key={idx} className="text-[11px] text-[var(--muted-foreground)]">
                      <span className="font-medium text-slate-800">{p.name}</span>
                      {p.role ? ` (${p.role})` : ''} · {p.email || p.whatsApp || '-'}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-blue-100 bg-blue-50/60 p-4 lg:col-span-7">
              <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-blue-800">
                <FileText className="h-3.5 w-3.5" /> Ringkasan Eksekutif
              </div>
              <p className="text-xs leading-relaxed text-slate-700">
                Selama periode <strong>{report.periodLabel}</strong>, tim support menerima total <strong>{report.totalTickets} tiket</strong> untuk{' '}
                <strong>{report.projectName}</strong>. Sebanyak <strong>{report.closedTickets} tiket ({completionRate}%)</strong> telah selesai ditangani,{' '}
                <strong>{report.openTickets} tiket</strong> masih dalam proses penanganan, dan <strong>{report.canceledTickets} tiket</strong> dibatalkan.
                Tingkat kepatuhan SLA tercatat sebesar <strong>{report.slaCompliancePct}%</strong> ({onTimeCount} tepat waktu, {overdueCount} melewati SLA)
                dengan rata-rata waktu penyelesaian <strong>{report.avgResolutionHours} jam</strong>.
                {report.byCategory.length > 0 && (
                  <> Modul dengan laporan terbanyak adalah <strong>{report.byCategory[0].name}</strong> ({report.byCategory[0].count} tiket).</>
                )}
              </p>
            </div>
          </div>

          {/* 5 KPI Cards */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--muted-foreground)]">
                <span>Total Tiket</span>
                <Ticket className="h-3.5 w-3.5 text-blue-600" />
              </div>
              <div className="mt-1 text-2xl font-bold tabular-nums">{report.totalTickets}</div>
              <div className="text-[10px] text-[var(--muted-foreground)]">Batal: {report.canceledTickets}</div>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--muted-foreground)]">
                <span>Selesai</span>
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              </div>
              <div className="mt-1 text-2xl font-bold text-emerald-700 tabular-nums">{report.closedTickets}</div>
              <div className="text-[10px] text-emerald-700">{completionRate}% penyelesaian</div>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--muted-foreground)]">
                <span>Dalam Proses</span>
                <Clock className="h-3.5 w-3.5 text-indigo-600" />
              </div>
              <div className="mt-1 text-2xl font-bold text-indigo-700 tabular-nums">{report.openTickets}</div>
              <div className="text-[10px] text-[var(--muted-foreground)]">Aktif berjalan</div>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
              <div className="text-[11px] text-[var(--muted-foreground)]">Kepatuhan SLA</div>
              <div className="mt-1 text-2xl font-bold text-[var(--primary)] tabular-nums">{report.slaCompliancePct}%</div>
              <div className="text-[10px] text-[var(--muted-foreground)]">{onTimeCount} On Time · {overdueCount} Overdue</div>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
              <div className="text-[11px] text-[var(--muted-foreground)]">Rata-rata Selesai</div>
              <div className="mt-1 text-2xl font-bold tabular-nums">{report.avgResolutionHours}j</div>
              <div className="text-[10px] text-[var(--muted-foreground)]">Dari masuk hingga closed</div>
            </div>
          </div>

          {/* Visual Breakdown: Donut Chart (Modul) & Rounded Bar Chart (Prioritas + SLA) */}
          {report.rows.length > 0 && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)]/60 p-4">
                <div className="mb-3 text-xs font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                  Ringkasan per Modul / Kategori
                </div>
                <div className="grid grid-cols-1 items-center gap-3 sm:grid-cols-2">
                  <div className="relative h-44 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={report.byCategory}
                          dataKey="count"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={46}
                          outerRadius={70}
                          paddingAngle={3}
                          stroke="none"
                          isAnimationActive={false}
                        >
                          {report.byCategory.map((c, idx) => (
                            <Cell key={c.name} fill={MODULE_PALETTE[idx % MODULE_PALETTE.length]} />
                          ))}
                        </Pie>
                        <Tooltip />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                      <span className="text-xl font-bold tabular-nums">{report.totalTickets}</span>
                      <span className="text-[10px] text-[var(--muted-foreground)]">Tiket</span>
                    </div>
                  </div>
                  <div className="space-y-2">
                    {report.byCategory.map((c, idx) => {
                      const pct = Math.round((c.count / Math.max(1, report.totalTickets)) * 100)
                      const color = MODULE_PALETTE[idx % MODULE_PALETTE.length]
                      return (
                        <div key={c.name} className="flex items-center justify-between gap-2 text-xs">
                          <span className="flex min-w-0 items-center gap-2">
                            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                            <span className="truncate font-medium">{c.name}</span>
                          </span>
                          <span className="shrink-0 font-semibold tabular-nums">
                            {c.count} <span className="font-normal text-[var(--muted-foreground)]">({pct}%)</span>
                          </span>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>

              <div className="flex flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--surface)]/60 p-4">
                <div>
                  <div className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                    Distribusi Tingkat Prioritas
                  </div>
                  <div className="h-40 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={prioritySummary} margin={{ top: 18, right: 8, left: -24, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                        <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} tickLine={false} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                        <Tooltip cursor={{ fill: 'rgba(148, 163, 184, 0.12)' }} />
                        <Bar dataKey="count" name="Jumlah Tiket" radius={[8, 8, 0, 0]} maxBarSize={40} isAnimationActive={false}>
                          <LabelList dataKey="count" position="top" style={{ fontSize: 11, fontWeight: 700, fill: '#0f172a' }} />
                          {prioritySummary.map((p) => (
                            <Cell key={p.name} fill={p.color} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Segmented SLA Bar */}
                <div className="mt-3 border-t border-[var(--border)] pt-3">
                  <div className="mb-1.5 flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-700">Rasio Kepatuhan SLA</span>
                    <span className="text-[var(--muted-foreground)]">
                      <strong className="text-emerald-700">{onTimeCount} On Time</strong> · <strong className="text-rose-600">{overdueCount} Overdue</strong>
                    </span>
                  </div>
                  <div className="flex h-2.5 overflow-hidden rounded-full bg-slate-200">
                    {onTimeCount + overdueCount > 0 && (
                      <>
                        <div
                          className="bg-emerald-500"
                          style={{ width: `${Math.round((onTimeCount / (onTimeCount + overdueCount)) * 100)}%` }}
                        />
                        <div
                          className="bg-rose-500"
                          style={{ width: `${Math.round((overdueCount / (onTimeCount + overdueCount)) * 100)}%` }}
                        />
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Detailed Ticket Table */}
          <div>
            <div className="mb-2.5 flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                Rincian Tiket Periode {report.periodLabel} ({filteredRows.length})
              </h3>
            </div>
            <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--border)] bg-[var(--muted)]/70 text-[11px] font-semibold uppercase text-[var(--muted-foreground)]">
                  <tr>
                    <th className="px-3.5 py-2.5">Key</th>
                    <th className="px-3.5 py-2.5">Judul Issue &amp; Pelapor</th>
                    <th className="px-3.5 py-2.5">Modul</th>
                    <th className="px-3.5 py-2.5">Prioritas</th>
                    <th className="px-3.5 py-2.5">Status</th>
                    <th className="px-3.5 py-2.5">PIC</th>
                    <th className="px-3.5 py-2.5">Masuk / Selesai</th>
                    <th className="px-3.5 py-2.5">SLA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {filteredRows.length === 0 ? (
                    <tr><td colSpan={8} className="px-4 py-8 text-center text-[var(--muted-foreground)]">Tidak ada tiket yang sesuai filter pada periode ini.</td></tr>
                  ) : filteredRows.map((r) => (
                    <tr key={r.ticketKey} className="hover:bg-[var(--surface)]/60">
                      <td className="whitespace-nowrap px-3.5 py-2.5 font-mono font-semibold text-[var(--primary)]">{r.ticketKey}</td>
                      <td className="px-3.5 py-2.5">
                        <div className="font-medium text-slate-900">{r.title}</div>
                        {r.reporterName && <div className="text-[10px] text-[var(--muted-foreground)]">Pelapor: {r.reporterName}</div>}
                      </td>
                      <td className="px-3.5 py-2.5 text-slate-700">{r.categoryName}</td>
                      <td className="px-3.5 py-2.5">
                        <span className="inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold text-white" style={{ backgroundColor: r.priorityColor }}>
                          {r.priorityName}
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5">
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: r.stageColor }} />
                          {r.stageName}
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5">{r.assigneeName}</td>
                      <td className="whitespace-nowrap px-3.5 py-2.5 text-[11px] text-[var(--muted-foreground)]">
                        <div>M: {new Date(r.createdAtUtc).toLocaleDateString('id-ID')}</div>
                        {r.resolvedAtUtc && (
                          <div className="text-emerald-700">S: {new Date(r.resolvedAtUtc).toLocaleDateString('id-ID')}</div>
                        )}
                      </td>
                      <td className="px-3.5 py-2.5">
                        <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          r.slaStatus === 'Overdue'
                            ? 'bg-rose-50 text-rose-700'
                            : r.slaStatus === 'On Time'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-600'
                        }`}>
                          {r.slaStatus}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Document Footer */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--border)] pt-4 text-[11px] text-[var(--muted-foreground)]">
            <div>Dokumen ini dihasilkan otomatis oleh <strong>eProperty Support Desk</strong>.</div>
            <div className="text-right">
              <div>Disiapkan oleh: <strong>Tim Support eProperty</strong></div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
