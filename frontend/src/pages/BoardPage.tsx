import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { CheckSquare, Columns3, LayoutList, MessageSquare, Plus, Search, Trash2, UserCheck } from 'lucide-react'
import { FormModal } from '@/shared/components/FormModal'
import { SearchableSelect } from '@/shared/components/SearchableSelect'
import type { AuthUser, BoardConfig, ClientOrg, TicketCard } from '@/types'

interface TicketDetailResponse {
  ticket: {
    id: string
    ticketKey: string
    clientId: string
    stageId: string
    priorityId: string
    categoryId?: string
    assigneeId?: string
    title: string
    description: string
    dueDateUtc?: string
  }
  checklists: Array<{ id: string; title: string; isCompleted: boolean }>
  comments: Array<{ id: string; authorName: string; authorRole: string; isInternalNote: boolean; body: string; createdAtUtc: string }>
  activities: Array<{ id: string; actorName: string; actionText: string; createdAtUtc: string }>
}

export default function BoardPage({ user }: { user: AuthUser }) {
  const isClient = user.role === 'Client'
  const qc = useQueryClient()

  const [viewMode, setViewMode] = useState<'board' | 'list'>(isClient ? 'list' : 'board')
  const [search, setSearch] = useState('')
  const [clientFilter, setClientFilter] = useState('')
  const [assigneeFilter, setAssigneeFilter] = useState('')
  const [draggingId, setDraggingId] = useState<string | null>(null)

  // Create Ticket Modal state
  const [createOpen, setCreateOpen] = useState(false)
  const [newClientId, setNewClientId] = useState('')
  const [newStageId, setNewStageId] = useState('')
  const [newPriorityId, setNewPriorityId] = useState('')
  const [newCategoryId, setNewCategoryId] = useState('')
  const [newAssigneeId, setNewAssigneeId] = useState('')
  const [newTitle, setNewTitle] = useState('')
  const [newDesc, setNewDesc] = useState('')

  // Card Detail Modal state
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editDesc, setEditDesc] = useState('')
  const [editStageId, setEditStageId] = useState('')
  const [editPriorityId, setEditPriorityId] = useState('')
  const [editCategoryId, setEditCategoryId] = useState('')
  const [editAssigneeId, setEditAssigneeId] = useState('')
  const [newCheckTitle, setNewCheckTitle] = useState('')
  const [commentBody, setCommentBody] = useState('')
  const [isInternalNote, setIsInternalNote] = useState(false)

  const { data: cfg } = useQuery<BoardConfig>({
    queryKey: ['board-config'],
    queryFn: async () => (await fetch('/api/v1/config/board')).json(),
  })

  const { data: clients = [] } = useQuery<ClientOrg[]>({
    queryKey: ['clients'],
    queryFn: async () => (await fetch('/api/v1/clients')).json(),
  })

  const { data: tickets = [], isLoading } = useQuery<TicketCard[]>({
    queryKey: ['tickets', clientFilter, assigneeFilter, search],
    queryFn: async () => {
      const p = new URLSearchParams()
      if (clientFilter) p.set('clientId', clientFilter)
      if (assigneeFilter) p.set('assigneeId', assigneeFilter)
      if (search.trim()) p.set('search', search.trim())
      const res = await fetch(`/api/v1/tickets?${p.toString()}`)
      return res.json()
    },
  })

  const { data: detail } = useQuery<TicketDetailResponse>({
    queryKey: ['ticket-detail', selectedId],
    enabled: Boolean(selectedId),
    queryFn: async () => {
      const res = await fetch(`/api/v1/tickets/${selectedId}`)
      const json: TicketDetailResponse = await res.json()
      setEditTitle(json.ticket.title)
      setEditDesc(json.ticket.description)
      setEditStageId(json.ticket.stageId)
      setEditPriorityId(json.ticket.priorityId)
      setEditCategoryId(json.ticket.categoryId ?? '')
      setEditAssigneeId(json.ticket.assigneeId ?? '')
      return json
    },
  })

  const activeClients = clients.filter((c) => c.isActive)

  const createMutation = useMutation({
    mutationFn: async () => {
      const inbox = cfg?.stages.find((s) => s.isDefaultInbox) ?? cfg?.stages[0]
      const defPrio = cfg?.priorities[1] ?? cfg?.priorities[0]
      const res = await fetch('/api/v1/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: isClient ? user.clientId : (newClientId || activeClients[0]?.id),
          stageId: isClient ? null : (newStageId || inbox?.id || null),
          priorityId: newPriorityId || defPrio?.id,
          categoryId: newCategoryId || null,
          assigneeId: isClient || !newAssigneeId ? null : newAssigneeId,
          title: newTitle,
          description: newDesc,
        }),
      })
      if (!res.ok) throw new Error('Gagal membuat tiket')
      return res.json()
    },
    onSuccess: () => {
      toast.success('Tiket berhasil dibuat')
      setCreateOpen(false)
      setNewTitle('')
      setNewDesc('')
      qc.invalidateQueries({ queryKey: ['tickets'] })
    },
    onError: () => toast.error('Gagal membuat tiket'),
  })

  const moveMutation = useMutation({
    mutationFn: async ({ id, stageId, position }: { id: string; stageId: string; position: number }) => {
      const res = await fetch(`/api/v1/tickets/${id}/move`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stageId, position }),
      })
      if (!res.ok) throw new Error('Gagal memindahkan tiket')
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tickets'] })
      if (selectedId) qc.invalidateQueries({ queryKey: ['ticket-detail', selectedId] })
    },
  })

  const updateMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/v1/tickets/${selectedId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: editTitle,
          description: editDesc,
          stageId: editStageId,
          priorityId: editPriorityId,
          categoryId: editCategoryId || null,
          assigneeId: editAssigneeId || null,
        }),
      })
      if (!res.ok) throw new Error('Gagal memperbarui tiket')
    },
    onSuccess: () => {
      toast.success('Perubahan disimpan')
      qc.invalidateQueries({ queryKey: ['tickets'] })
      qc.invalidateQueries({ queryKey: ['ticket-detail', selectedId] })
    },
  })

  const addChecklistMutation = useMutation({
    mutationFn: async () => {
      await fetch(`/api/v1/tickets/${selectedId}/checklists`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: newCheckTitle }),
      })
    },
    onSuccess: () => {
      setNewCheckTitle('')
      qc.invalidateQueries({ queryKey: ['ticket-detail', selectedId] })
      qc.invalidateQueries({ queryKey: ['tickets'] })
    },
  })

  const toggleChecklistMutation = useMutation({
    mutationFn: async (itemId: string) => {
      await fetch(`/api/v1/checklists/${itemId}/toggle`, { method: 'PATCH' })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ticket-detail', selectedId] })
      qc.invalidateQueries({ queryKey: ['tickets'] })
    },
  })

  const deleteChecklistMutation = useMutation({
    mutationFn: async (itemId: string) => {
      await fetch(`/api/v1/checklists/${itemId}`, { method: 'DELETE' })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ticket-detail', selectedId] })
      qc.invalidateQueries({ queryKey: ['tickets'] })
    },
  })

  const commentMutation = useMutation({
    mutationFn: async () => {
      await fetch(`/api/v1/tickets/${selectedId}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: commentBody, isInternalNote }),
      })
    },
    onSuccess: () => {
      toast.success(isInternalNote ? 'Catatan internal ditambahkan' : 'Balasan terkirim')
      setCommentBody('')
      qc.invalidateQueries({ queryKey: ['ticket-detail', selectedId] })
      qc.invalidateQueries({ queryKey: ['tickets'] })
    },
  })

  const stages = cfg?.stages ?? []
  const priorities = cfg?.priorities ?? []
  const categories = cfg?.categories ?? []
  const assignees = cfg?.assignees ?? []

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative w-60">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari kode atau judul..."
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--card)] py-2 pl-9 pr-3 text-xs focus:border-[var(--primary)] focus:outline-none"
            />
          </div>
          {!isClient && (
            <>
              <div className="w-48">
                <SearchableSelect
                  value={clientFilter}
                  onChange={setClientFilter}
                  size="sm"
                  options={[{ value: '', label: 'Semua Client' }, ...clients.map((c) => ({ value: c.id, label: c.name }))]}
                />
              </div>
              <div className="w-48">
                <SearchableSelect
                  value={assigneeFilter}
                  onChange={setAssigneeFilter}
                  size="sm"
                  options={[{ value: '', label: 'Semua PIC' }, ...assignees.map((a) => ({ value: a.id, label: a.fullName }))]}
                />
              </div>
            </>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          {!isClient && (
            <div className="inline-flex rounded-xl border border-[var(--border)] bg-[var(--card)] p-1">
              <button
                type="button"
                onClick={() => setViewMode('board')}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  viewMode === 'board' ? 'bg-[var(--primary)] text-white' : 'text-[var(--muted-foreground)]'
                }`}
              >
                <Columns3 className="h-3.5 w-3.5" /> Board
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  viewMode === 'list' ? 'bg-[var(--primary)] text-white' : 'text-[var(--muted-foreground)]'
                }`}
              >
                <LayoutList className="h-3.5 w-3.5" /> List
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[var(--primary-hover)]"
          >
            <Plus className="h-4 w-4" /> {isClient ? 'Laporkan Issue' : 'Buat Tiket'}
          </button>
        </div>
      </div>

      {/* Create Ticket Modal */}
      <FormModal
        open={createOpen}
        title={isClient ? 'Laporkan Issue Baru' : 'Buat Tiket Support'}
        subtitle={isClient ? 'Sampaikan kendala Anda untuk segera ditangani tim support.' : 'Buat tiket atas nama client dan tugaskan ke tim teknis.'}
        size="lg"
        onClose={() => setCreateOpen(false)}
        onSubmit={(e) => {
          e.preventDefault()
          createMutation.mutate()
        }}
        submitLabel="Kirim Tiket"
        isPending={createMutation.isPending}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {!isClient && (
            <div>
              <label className="mb-1.5 block text-xs font-semibold">Client</label>
              <SearchableSelect
                value={newClientId || activeClients[0]?.id || ''}
                onChange={setNewClientId}
                options={activeClients.map((c) => ({ value: c.id, label: c.name, badge: c.code }))}
              />
            </div>
          )}
          <div>
            <label className="mb-1.5 block text-xs font-semibold">Kategori Issue</label>
            <SearchableSelect
              value={newCategoryId}
              onChange={setNewCategoryId}
              options={[{ value: '', label: 'Pilih kategori...' }, ...categories.map((c) => ({ value: c.id, label: c.name }))]}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold">Prioritas</label>
            <SearchableSelect
              value={newPriorityId || priorities[1]?.id || priorities[0]?.id || ''}
              onChange={setNewPriorityId}
              searchable={false}
              options={priorities.map((p) => ({ value: p.id, label: `${p.name} (SLA ${p.slaHours}j)` }))}
            />
          </div>
          {!isClient && (
            <>
              <div>
                <label className="mb-1.5 block text-xs font-semibold">Assign Ke (PIC)</label>
                <SearchableSelect
                  value={newAssigneeId}
                  onChange={setNewAssigneeId}
                  options={[{ value: '', label: 'Belum ditugaskan' }, ...assignees.map((a) => ({ value: a.id, label: a.fullName, badge: a.role }))]}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs font-semibold">Kolom Awal</label>
                <SearchableSelect
                  value={newStageId || stages.find((s) => s.isDefaultInbox)?.id || stages[0]?.id || ''}
                  onChange={setNewStageId}
                  searchable={false}
                  options={stages.map((s) => ({ value: s.id, label: s.name }))}
                />
              </div>
            </>
          )}
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-xs font-semibold">Judul Kendala</label>
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Ringkasan masalah yang dialami..."
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
              required
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-xs font-semibold">Deskripsi &amp; Kronologi</label>
            <textarea
              rows={3}
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Jelaskan langkah kejadian atau pesan error..."
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
            />
          </div>
        </div>
      </FormModal>

      {/* Trello-style Card Detail Modal */}
      <FormModal
        open={Boolean(selectedId)}
        title={detail ? `${detail.ticket.ticketKey} — Detail Tiket` : 'Memuat...'}
        size="xl"
        onClose={() => setSelectedId(null)}
        hideFooter
      >
        {detail && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            {/* Left 2 cols: Title, Desc, Checklist, Comments */}
            <div className="space-y-5 lg:col-span-2">
              {isClient ? (
                <div>
                  <h3 className="text-base font-bold">{detail.ticket.title}</h3>
                  <p className="mt-2 whitespace-pre-wrap rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5 text-xs">
                    {detail.ticket.description || 'Tidak ada deskripsi.'}
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <input
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold"
                  />
                  <textarea
                    rows={3}
                    value={editDesc}
                    onChange={(e) => setEditDesc(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              )}

              {/* Checklist */}
              {!isClient && (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold">
                    <CheckSquare className="h-4 w-4 text-[var(--primary)]" /> Checklist Pekerjaan
                  </div>
                  <div className="space-y-1.5">
                    {detail.checklists.map((chk) => (
                      <div key={chk.id} className="flex items-center justify-between rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs">
                        <label className="flex cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={chk.isCompleted}
                            onChange={() => toggleChecklistMutation.mutate(chk.id)}
                          />
                          <span className={chk.isCompleted ? 'line-through text-slate-400' : ''}>{chk.title}</span>
                        </label>
                        <button type="button" onClick={() => deleteChecklistMutation.mutate(chk.id)} className="cursor-pointer text-slate-400 hover:text-[var(--destructive)]">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                  <form
                    onSubmit={(e) => { e.preventDefault(); if (newCheckTitle.trim()) addChecklistMutation.mutate() }}
                    className="flex gap-2"
                  >
                    <input
                      type="text"
                      value={newCheckTitle}
                      onChange={(e) => setNewCheckTitle(e.target.value)}
                      placeholder="Tambah item checklist..."
                      className="flex-1 rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                    />
                    <button type="submit" className="cursor-pointer rounded-xl bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white">
                      Tambah
                    </button>
                  </form>
                </div>
              )}

              {/* Comments */}
              <div className="space-y-3 border-t border-[var(--border)] pt-4">
                <div className="flex items-center gap-1.5 text-xs font-bold">
                  <MessageSquare className="h-4 w-4 text-[var(--primary)]" /> Diskusi &amp; Catatan
                </div>
                <div className="max-h-52 space-y-2 overflow-y-auto">
                  {detail.comments.map((c) => (
                    <div key={c.id} className={`rounded-xl border p-3 text-xs ${c.isInternalNote ? 'border-amber-200 bg-amber-50' : 'border-[var(--border)] bg-white'}`}>
                      <div className="mb-1 flex items-center justify-between font-semibold">
                        <span>{c.authorName} ({c.authorRole}) {c.isInternalNote && '· Internal Note'}</span>
                        <span className="text-[11px] font-normal text-[var(--muted-foreground)]">{new Date(c.createdAtUtc).toLocaleString('id-ID')}</span>
                      </div>
                      <div className="whitespace-pre-wrap">{c.body}</div>
                    </div>
                  ))}
                </div>
                <form onSubmit={(e) => { e.preventDefault(); commentMutation.mutate() }} className="space-y-2">
                  <textarea
                    rows={2}
                    value={commentBody}
                    onChange={(e) => setCommentBody(e.target.value)}
                    placeholder="Tulis balasan..."
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                    required
                  />
                  <div className="flex items-center justify-between">
                    {!isClient ? (
                      <label className="flex cursor-pointer items-center gap-2 text-xs">
                        <input type="checkbox" checked={isInternalNote} onChange={(e) => setIsInternalNote(e.target.checked)} />
                        Catatan Internal (tersembunyi dari Client)
                      </label>
                    ) : <span />}
                    <button type="submit" className="cursor-pointer rounded-xl bg-[var(--primary)] px-4 py-1.5 text-xs font-semibold text-white">
                      Kirim
                    </button>
                  </div>
                </form>
              </div>
            </div>

            {/* Right Sidebar: Stage, Assignee, Priority, Category, Activity */}
            <div className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
              {!isClient && (
                <>
                  <div>
                    <label className="mb-1 block text-[11px] font-bold uppercase text-[var(--muted-foreground)]">Kolom / Status</label>
                    <SearchableSelect
                      value={editStageId}
                      onChange={setEditStageId}
                      searchable={false}
                      size="sm"
                      options={stages.map((s) => ({ value: s.id, label: s.name }))}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-bold uppercase text-[var(--muted-foreground)]">Assignee (Dikerjakan Oleh)</label>
                    <SearchableSelect
                      value={editAssigneeId}
                      onChange={setEditAssigneeId}
                      size="sm"
                      options={[{ value: '', label: 'Belum ditugaskan' }, ...assignees.map((a) => ({ value: a.id, label: a.fullName, badge: a.role }))]}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-bold uppercase text-[var(--muted-foreground)]">Prioritas</label>
                    <SearchableSelect
                      value={editPriorityId}
                      onChange={setEditPriorityId}
                      searchable={false}
                      size="sm"
                      options={priorities.map((p) => ({ value: p.id, label: p.name }))}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-bold uppercase text-[var(--muted-foreground)]">Kategori</label>
                    <SearchableSelect
                      value={editCategoryId}
                      onChange={setEditCategoryId}
                      size="sm"
                      options={[{ value: '', label: 'Tanpa Kategori' }, ...categories.map((c) => ({ value: c.id, label: c.name }))]}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => updateMutation.mutate()}
                    disabled={updateMutation.isPending}
                    className="w-full cursor-pointer rounded-xl bg-[var(--primary)] py-2 text-xs font-semibold text-white hover:bg-[var(--primary-hover)]"
                  >
                    Simpan Perubahan
                  </button>
                </>
              )}

              <div className="border-t border-[var(--border)] pt-3">
                <div className="mb-2 text-[11px] font-bold uppercase text-[var(--muted-foreground)]">Riwayat Aktivitas</div>
                <div className="max-h-40 space-y-2 overflow-y-auto text-[11px] text-[var(--muted-foreground)]">
                  {detail.activities.map((a) => (
                    <div key={a.id}>
                      <strong className="text-[var(--foreground)]">{a.actorName}</strong> {a.actionText}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </FormModal>

      {/* Main Board or List */}
      {isLoading ? (
        <div className="text-sm text-[var(--muted-foreground)]">Memuat board...</div>
      ) : viewMode === 'board' && !isClient ? (
        <div className="flex gap-4 overflow-x-auto pb-4">
          {stages.map((st) => {
            const colTickets = tickets.filter((t) => t.stageId === st.id)
            return (
              <div
                key={st.id}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (draggingId) {
                    moveMutation.mutate({ id: draggingId, stageId: st.id, position: colTickets.length + 1 })
                    setDraggingId(null)
                  }
                }}
                className="flex w-72 shrink-0 flex-col rounded-2xl border border-[var(--border)] bg-[var(--muted)]/70 p-3"
              >
                <div className="mb-3 flex items-center justify-between px-1">
                  <div className="flex items-center gap-2 text-xs font-bold">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: st.colorHex }} />
                    <span>{st.name}</span>
                  </div>
                  <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold shadow-2xs">{colTickets.length}</span>
                </div>

                <div className="flex-1 space-y-2.5">
                  {colTickets.map((t) => (
                    <div
                      key={t.id}
                      draggable
                      onDragStart={() => setDraggingId(t.id)}
                      onClick={() => setSelectedId(t.id)}
                      className="cursor-pointer space-y-2 rounded-xl border border-[var(--border)] bg-[var(--card)] p-3.5 shadow-2xs transition-all hover:border-[var(--primary)] hover:shadow-sm"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-semibold text-[var(--primary)]">{t.ticketKey}</span>
                        <span
                          className="rounded-full px-2 py-0.5 text-[10px] font-bold text-white"
                          style={{ backgroundColor: t.priorityColor }}
                        >
                          {t.priorityName}
                        </span>
                      </div>
                      <div className="text-xs font-semibold leading-snug text-[var(--foreground)]">{t.title}</div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700">{t.clientName}</span>
                        {t.categoryName && (
                          <span className="rounded px-1.5 py-0.5 font-medium text-white" style={{ backgroundColor: t.categoryColor ?? '#64748b' }}>
                            {t.categoryName}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between border-t border-[var(--border)] pt-2 text-[11px] text-[var(--muted-foreground)]">
                        <div className="flex items-center gap-2.5">
                          {t.checklistTotal > 0 && (
                            <span className="inline-flex items-center gap-1">
                              <CheckSquare className="h-3 w-3" /> {t.checklistDone}/{t.checklistTotal}
                            </span>
                          )}
                          {t.commentCount > 0 && (
                            <span className="inline-flex items-center gap-1">
                              <MessageSquare className="h-3 w-3" /> {t.commentCount}
                            </span>
                          )}
                        </div>
                        <span className="inline-flex items-center gap-1 font-medium text-[var(--foreground)]">
                          <UserCheck className="h-3 w-3 text-slate-400" /> {t.assigneeName ?? 'Unassigned'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--border)] bg-[var(--muted)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                <tr>
                  <th className="px-5 py-3">Key</th>
                  <th className="px-5 py-3">Client</th>
                  <th className="px-5 py-3">Judul Issue</th>
                  <th className="px-5 py-3">Kategori</th>
                  <th className="px-5 py-3">Prioritas</th>
                  <th className="px-5 py-3">Stage</th>
                  <th className="px-5 py-3">PIC</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {tickets.length === 0 ? (
                  <tr><td colSpan={7} className="px-5 py-8 text-center text-[var(--muted-foreground)]">Belum ada tiket.</td></tr>
                ) : tickets.map((t) => (
                  <tr key={t.id} onClick={() => setSelectedId(t.id)} className="cursor-pointer hover:bg-[var(--surface)]">
                    <td className="px-5 py-3 font-mono text-xs font-semibold text-[var(--primary)]">{t.ticketKey}</td>
                    <td className="px-5 py-3 text-xs font-semibold">{t.clientName}</td>
                    <td className="px-5 py-3 font-medium">{t.title}</td>
                    <td className="px-5 py-3 text-xs">{t.categoryName ?? '-'}</td>
                    <td className="px-5 py-3">
                      <span className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-white" style={{ backgroundColor: t.priorityColor }}>
                        {t.priorityName}
                      </span>
                    </td>
                    <td className="px-5 py-3">
                      <span className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-white" style={{ backgroundColor: t.stageColor }}>
                        {t.stageName}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-xs">{t.assigneeName ?? 'Unassigned'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
