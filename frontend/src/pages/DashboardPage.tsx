import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Clock, FolderKanban, Ticket } from 'lucide-react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { SearchableSelect } from '@/shared/components/SearchableSelect'
import type { AuthUser, ClientOrg } from '@/types'

interface DashboardData {
  month: string
  summary: {
    totalPeriod: number
    closedPeriod: number
    canceledPeriod: number
    openTotal: number
    waitingClientTotal: number
    overdueTotal: number
    slaCompliancePct: number
    avgResolutionHours: number
  }
  dailyTrend: Array<{ day: string; created: number; closed: number }>
  stageBreakdown: Array<{ id: string; name: string; colorHex: string; isClosedStage: boolean; count: number }>
  priorityBreakdown: Array<{ id: string; name: string; colorHex: string; count: number }>
  topCategories: Array<{ name: string; colorHex: string; count: number }>
  picWorkload: Array<{ assigneeId: string; assigneeName: string; openCount: number; closedPeriodCount: number; overdueCount: number }>
  overdueTickets: Array<{
    id: string
    ticketKey: string
    title: string
    clientName: string
    stageName: string
    priorityName: string
    priorityColor: string
    assigneeName: string
    dueDateUtc: string
    overdueHours: number
  }>
}

function currentMonthValue() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

const TOOLTIP_STYLE = {
  backgroundColor: '#0f172a',
  border: 'none',
  borderRadius: '10px',
  color: '#f8fafc',
  fontSize: '12px',
  padding: '8px 12px',
  boxShadow: '0 10px 25px -5px rgba(15, 23, 42, 0.35)',
}

export default function DashboardPage({ user }: { user: AuthUser }) {
  const isClient = user.isClientScope
  const [month, setMonth] = useState(currentMonthValue())
  const [clientId, setClientId] = useState('')

  const { data: projects = [] } = useQuery<ClientOrg[]>({
    queryKey: ['clients'],
    queryFn: async () => (await fetch('/api/v1/clients')).json(),
    enabled: !isClient,
  })

  const { data, isLoading } = useQuery<DashboardData>({
    queryKey: ['dashboard', month, clientId],
    queryFn: async () => {
      const p = new URLSearchParams({ month })
      if (clientId) p.set('clientId', clientId)
      const res = await fetch(`/api/v1/dashboard?${p.toString()}`)
      return res.json()
    },
  })

  const s = data?.summary
  const totalCat = data?.topCategories.reduce((sum, x) => sum + x.count, 0) ?? 0

  return (
    <div className="space-y-6">
      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-[var(--muted-foreground)]">
          Ringkasan performa layanan support, tren harian, dan kepatuhan SLA secara real-time.
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-xs font-medium"
          />
          {!isClient && (
            <div className="w-56">
              <SearchableSelect
                value={clientId}
                onChange={setClientId}
                size="sm"
                options={[{ value: '', label: 'Semua Project' }, ...projects.map((c) => ({ value: c.id, label: c.name }))]}
              />
            </div>
          )}
        </div>
      </div>

      {isLoading || !s ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-8 text-center text-sm text-[var(--muted-foreground)]">
          Memuat statistik dashboard...
        </div>
      ) : (
        <>
          {/* KPI Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs text-[var(--muted-foreground)]">
                <span>Tiket Bulan Ini</span>
                <span className="rounded-lg bg-blue-50 p-1.5 text-blue-600"><Ticket className="h-4 w-4" /></span>
              </div>
              <div className="mt-2 text-2xl font-bold tabular-nums">{s.totalPeriod}</div>
              <div className="mt-1 text-[11px] text-[var(--muted-foreground)]">Dibatalkan: {s.canceledPeriod}</div>
            </div>

            <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs text-[var(--muted-foreground)]">
                <span>Tiket Aktif (Open)</span>
                <span className="rounded-lg bg-indigo-50 p-1.5 text-indigo-600"><FolderKanban className="h-4 w-4" /></span>
              </div>
              <div className="mt-2 text-2xl font-bold tabular-nums">{s.openTotal}</div>
              <div className="mt-1 text-[11px] text-[var(--muted-foreground)]">Waiting Client: {s.waitingClientTotal}</div>
            </div>

            <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs text-[var(--muted-foreground)]">
                <span>Selesai Bulan Ini</span>
                <span className="rounded-lg bg-emerald-50 p-1.5 text-emerald-600"><CheckCircle2 className="h-4 w-4" /></span>
              </div>
              <div className="mt-2 text-2xl font-bold text-emerald-700 tabular-nums">{s.closedPeriod}</div>
              <div className="mt-1 text-[11px] text-[var(--muted-foreground)]">Rata-rata: {s.avgResolutionHours} jam</div>
            </div>

            <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs text-[var(--muted-foreground)]">
                <span>Kepatuhan SLA</span>
                <span className="rounded-lg bg-sky-50 p-1.5 text-sky-600"><Clock className="h-4 w-4" /></span>
              </div>
              <div className="mt-2 text-2xl font-bold text-[var(--primary)] tabular-nums">{s.slaCompliancePct}%</div>
              <div className="mt-1 text-[11px] text-[var(--muted-foreground)]">Target tepat waktu periode ini</div>
            </div>

            <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs text-[var(--muted-foreground)]">
                <span>Overdue (Lewat SLA)</span>
                <span className={`rounded-lg p-1.5 ${s.overdueTotal > 0 ? 'bg-rose-50 text-rose-600' : 'bg-slate-100 text-slate-400'}`}>
                  <AlertTriangle className="h-4 w-4" />
                </span>
              </div>
              <div className={`mt-2 text-2xl font-bold tabular-nums ${s.overdueTotal > 0 ? 'text-rose-600' : 'text-slate-700'}`}>
                {s.overdueTotal}
              </div>
              <div className="mt-1 text-[11px] text-[var(--muted-foreground)]">Tiket aktif melewati batas SLA</div>
            </div>
          </div>

          {/* Smooth Area Chart: Tren Tiket Masuk vs Selesai Harian */}
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 shadow-xs">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold">Tren Tiket Masuk vs Selesai Harian</h3>
                <p className="text-[11px] text-[var(--muted-foreground)]">Pergerakan volume tiket sepanjang bulan {data.month}</p>
              </div>
              <div className="flex items-center gap-4 text-xs">
                <span className="flex items-center gap-1.5 font-medium">
                  <span className="h-2.5 w-2.5 rounded-full bg-blue-600" /> Tiket Masuk
                </span>
                <span className="flex items-center gap-1.5 font-medium">
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> Tiket Selesai
                </span>
              </div>
            </div>
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data.dailyTrend ?? []} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
                  <defs>
                    <linearGradient id="gradCreated" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#2563eb" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#2563eb" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="gradClosed" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={TOOLTIP_STYLE}
                    labelFormatter={(label) => `Tanggal ${label} (${data.month})`}
                  />
                  <Area type="monotone" dataKey="created" name="Tiket Masuk" stroke="#2563eb" strokeWidth={2.5} fill="url(#gradCreated)" />
                  <Area type="monotone" dataKey="closed" name="Tiket Selesai" stroke="#10b981" strokeWidth={2.5} fill="url(#gradClosed)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Rounded Bar Chart (Kanban) + Donut Chart (Modul/Kategori) & Priorities */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 shadow-xs lg:col-span-7">
              <h3 className="mb-1 text-sm font-bold">Distribusi Tiket per Kolom Kanban</h3>
              <p className="mb-4 text-[11px] text-[var(--muted-foreground)]">Jumlah tiket aktif &amp; selesai pada setiap tahap workflow</p>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.stageBreakdown} margin={{ top: 8, right: 8, left: -20, bottom: 24 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="name"
                      interval={0}
                      angle={-20}
                      textAnchor="end"
                      height={54}
                      tick={{ fontSize: 10, fill: '#475569' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: 'rgba(148, 163, 184, 0.12)' }} />
                    <Bar dataKey="count" name="Jumlah Tiket" radius={[8, 8, 0, 0]} maxBarSize={38}>
                      {data.stageBreakdown.map((st) => (
                        <Cell key={st.id} fill={st.colorHex} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="space-y-5 lg:col-span-5">
              {/* Donut Chart: Top Modul / Kategori */}
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 shadow-xs">
                <h3 className="mb-1 text-sm font-bold">Proporsi Modul / Kategori Issue</h3>
                <p className="mb-3 text-[11px] text-[var(--muted-foreground)]">Distribusi kendala berdasarkan modul bulan ini</p>
                {data.topCategories.length === 0 ? (
                  <div className="py-10 text-center text-xs text-[var(--muted-foreground)]">Belum ada tiket pada periode ini.</div>
                ) : (
                  <div className="grid grid-cols-1 items-center gap-3 sm:grid-cols-2">
                    <div className="relative h-44 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={data.topCategories}
                            dataKey="count"
                            nameKey="name"
                            cx="50%"
                            cy="50%"
                            innerRadius={48}
                            outerRadius={72}
                            paddingAngle={3}
                            stroke="none"
                          >
                            {data.topCategories.map((c) => (
                              <Cell key={c.name} fill={c.colorHex} />
                            ))}
                          </Pie>
                          <Tooltip contentStyle={TOOLTIP_STYLE} />
                        </PieChart>
                      </ResponsiveContainer>
                      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                        <span className="text-xl font-bold tabular-nums">{totalCat}</span>
                        <span className="text-[10px] text-[var(--muted-foreground)]">Tiket</span>
                      </div>
                    </div>
                    <div className="space-y-2">
                      {data.topCategories.map((c) => (
                        <div key={c.name} className="flex items-center justify-between gap-2 text-xs">
                          <span className="flex min-w-0 items-center gap-2">
                            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: c.colorHex }} />
                            <span className="truncate font-medium">{c.name}</span>
                          </span>
                          <span className="shrink-0 font-bold tabular-nums">
                            {c.count} <span className="font-normal text-[var(--muted-foreground)]">({Math.round((c.count / Math.max(1, totalCat)) * 100)}%)</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Priority Cards */}
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 shadow-xs">
                <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-[var(--muted-foreground)]">Prioritas Bulan Ini</h3>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {data.priorityBreakdown.map((pr) => (
                    <div key={pr.id} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2.5 text-center">
                      <div className="text-[11px] font-bold" style={{ color: pr.colorHex }}>{pr.name}</div>
                      <div className="mt-0.5 text-lg font-bold tabular-nums">{pr.count}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* PIC Workload & Overdue Tickets */}
          {!isClient && (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-xs">
                <div className="border-b border-[var(--border)] px-5 py-3.5 text-sm font-bold">Beban Kerja PIC / Developer</div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-[var(--muted)]/70 text-[11px] font-semibold uppercase text-[var(--muted-foreground)]">
                    <tr>
                      <th className="px-4 py-2.5">Nama PIC</th>
                      <th className="px-4 py-2.5 text-right">Aktif</th>
                      <th className="px-4 py-2.5 text-right">Selesai Bln Ini</th>
                      <th className="px-4 py-2.5 text-right">Overdue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {data.picWorkload.length === 0 ? (
                      <tr><td colSpan={4} className="px-4 py-6 text-center text-[var(--muted-foreground)]">Belum ada assignment PIC.</td></tr>
                    ) : data.picWorkload.map((w) => (
                      <tr key={w.assigneeId} className="hover:bg-[var(--surface)]">
                        <td className="px-4 py-2.5 font-semibold">{w.assigneeName}</td>
                        <td className="px-4 py-2.5 text-right font-bold tabular-nums">{w.openCount}</td>
                        <td className="px-4 py-2.5 text-right text-emerald-700 tabular-nums">{w.closedPeriodCount}</td>
                        <td className={`px-4 py-2.5 text-right font-semibold tabular-nums ${w.overdueCount > 0 ? 'text-rose-600' : 'text-slate-400'}`}>
                          {w.overdueCount}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-xs">
                <div className="border-b border-[var(--border)] px-5 py-3.5 text-sm font-bold">Tiket Overdue (Prioritas Tindak Lanjut)</div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-[var(--muted)]/70 text-[11px] font-semibold uppercase text-[var(--muted-foreground)]">
                    <tr>
                      <th className="px-4 py-2.5">Key</th>
                      <th className="px-4 py-2.5">Project &amp; Judul</th>
                      <th className="px-4 py-2.5">PIC</th>
                      <th className="px-4 py-2.5 text-right">Lewat</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {data.overdueTickets.length === 0 ? (
                      <tr><td colSpan={4} className="px-4 py-6 text-center text-emerald-700">Tidak ada tiket overdue saat ini.</td></tr>
                    ) : data.overdueTickets.map((t) => (
                      <tr key={t.id} className="hover:bg-[var(--surface)]">
                        <td className="px-4 py-2.5 font-mono font-semibold text-[var(--primary)]">{t.ticketKey}</td>
                        <td className="px-4 py-2.5">
                          <div className="font-semibold">{t.clientName}</div>
                          <div className="truncate max-w-52 text-[var(--muted-foreground)]">{t.title}</div>
                        </td>
                        <td className="px-4 py-2.5">{t.assigneeName}</td>
                        <td className="px-4 py-2.5 text-right font-bold text-rose-600 tabular-nums">+{t.overdueHours}j</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
