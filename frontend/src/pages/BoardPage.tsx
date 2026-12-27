import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Archive, CheckSquare, Columns3, LayoutList, Mail, MessageCircle, MessageSquare, Paperclip, Plus, RotateCcw, Search, Trash2, Upload, UserCheck } from 'lucide-react'
import { FormModal } from '@/shared/components/FormModal'
import { SearchableSelect } from '@/shared/components/SearchableSelect'
import type { AuthUser, BoardConfig, ClientOrg, TicketCard } from '@/types'

async function compressImageIfNeeded(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = reject
      el.src = URL.createObjectURL(file)
    })
    const maxDim = 1600
    let { width, height } = img
    if (width > maxDim || height > maxDim) {
      const ratio = Math.min(maxDim / width, maxDim / height)
      width = Math.round(width * ratio)
      height = Math.round(height * ratio)
    }
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    canvas.getContext('2d')?.drawImage(img, 0, 0, width, height)
    URL.revokeObjectURL(img.src)

    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/webp', 0.8))
    if (!blob || blob.size >= file.size) return file
    const baseName = file.name.replace(/\.[^.]+$/, '')
    return new File([blob], `${baseName}.webp`, { type: 'image/webp' })
  } catch {
    return file
  }
}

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
    waitingSinceUtc?: string
    followUpStep?: number
    waitingReason?: string
    reporterName?: string
    reporterEmail?: string
    reporterWhatsApp?: string
    isArchived?: boolean
    archivedAtUtc?: string
    archivedByName?: string
    archiveReason?: string
  }
  client?: { name: string; contactPerson: string; contactEmail: string; contactWhatsApp: string }
  checklists: Array<{ id: string; title: string; isCompleted: boolean }>
  comments: Array<{ id: string; authorName: string; authorRole: string; isInternalNote: boolean; body: string; createdAtUtc: string }>
  activities: Array<{ id: string; actorName: string; actionText: string; createdAtUtc: string }>
  attachments?: Array<{ id: string; fileName: string; contentType: string; sizeBytes: number; uploadedByName: string; createdAtUtc: string }>
}

export default function BoardPage({ user }: { user: AuthUser }) {
  const isClient = user.isClientScope
  const hasPerm = (p: string) => user.permissions?.includes(p) ?? false
  const canArchive = !isClient && hasPerm('ticket.archive')
  const canHardDelete = !isClient && hasPerm('ticket.delete_permanent')
  const canEdit = !isClient && hasPerm('ticket.edit')
  const canMove = !isClient && hasPerm('ticket.move')
  const canAssign = !isClient && hasPerm('ticket.assign')
  const canInternalNote = !isClient && hasPerm('ticket.internal_note')
  const canDeleteAtt = !isClient && hasPerm('ticket.attachment_delete')
  const canCreate = hasPerm('ticket.create')
  const qc = useQueryClient()

  const [viewMode, setViewMode] = useState<'board' | 'list' | 'archive'>(isClient ? 'list' : 'board')
  const [search, setSearch] = useState('')
  const [clientFilter, setClientFilter] = useState('')
  const [assigneeFilter, setAssigneeFilter] = useState('')
  const [draggingId, setDraggingId] = useState<string | null>(null)

  const [archiveTarget, setArchiveTarget] = useState<{ id: string; ticketKey: string; title: string } | null>(null)
  const [archiveReason, setArchiveReason] = useState('')
  const [permDeleteTarget, setPermDeleteTarget] = useState<{ id: string; ticketKey: string; title: string } | null>(null)

  // Create Ticket Modal state
  const [createOpen, setCreateOpen] = useState(false)
  const [newClientId, setNewClientId] = useState('')
  const [newStageId, setNewStageId] = useState('')
  const [newPriorityId, setNewPriorityId] = useState('')
  const [newCategoryId, setNewCategoryId] = useState('')
  const [newAssigneeId, setNewAssigneeId] = useState('')
  const [newTitle, setNewTitle] = useState('')
  const [newDesc, setNewDesc] = useState('')
  const [newReporterName, setNewReporterName] = useState('')
  const [newReporterEmail, setNewReporterEmail] = useState('')
  const [newReporterWa, setNewReporterWa] = useState('')
  const [newFiles, setNewFiles] = useState<File[]>([])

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
    queryKey: ['tickets', viewMode === 'archive' ? 'archived' : 'active', clientFilter, assigneeFilter, search],
    queryFn: async () => {
      const p = new URLSearchParams()
      p.set('archived', viewMode === 'archive' ? 'true' : 'false')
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
          reporterName: newReporterName,
          reporterEmail: newReporterEmail,
          reporterWhatsApp: newReporterWa,
        }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.message || 'Gagal membuat tiket')
      }
      const created = await res.json()
      if (newFiles.length > 0 && created?.id) {
        const fd = new FormData()
        for (const f of newFiles) {
          fd.append('files', await compressImageIfNeeded(f))
        }
        const upRes = await fetch(`/api/v1/tickets/${created.id}/attachments`, { method: 'POST', body: fd })
        if (!upRes.ok) {
          const upErr = await upRes.json().catch(() => ({}))
          toast.warning(upErr.message || 'Tiket tersimpan, namun sebagian lampiran gagal diunggah.')
        }
      }
      return created
    },
    onSuccess: () => {
      toast.success('Tiket berhasil dibuat')
      setCreateOpen(false)
      setNewTitle('')
      setNewDesc('')
      setNewReporterName('')
      setNewReporterEmail('')
      setNewReporterWa('')
      setNewFiles([])
      qc.invalidateQueries({ queryKey: ['tickets'] })
    },
    onError: (err: Error) => toast.error(err.message),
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

  const followUpMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/v1/tickets/${selectedId}/followup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: '' }),
      })
      if (!res.ok) throw new Error('Gagal mencatat follow-up')
    },
    onSuccess: () => {
      toast.success('Follow-up / Notify Client tercatat')
      qc.invalidateQueries({ queryKey: ['ticket-detail', selectedId] })
      qc.invalidateQueries({ queryKey: ['tickets'] })
    },
  })

  const uploadAttachmentMutation = useMutation({
    mutationFn: async (files: FileList) => {
      const fd = new FormData()
      for (const f of Array.from(files)) {
        fd.append('files', await compressImageIfNeeded(f))
      }
      const res = await fetch(`/api/v1/tickets/${selectedId}/attachments`, { method: 'POST', body: fd })
      if (!res.ok) {
        const e = await res.json().catch(() => ({}))
        throw new Error(e.message || 'Gagal mengunggah lampiran')
      }
    },
    onSuccess: () => {
      toast.success('Lampiran diunggah')
      qc.invalidateQueries({ queryKey: ['ticket-detail', selectedId] })
      qc.invalidateQueries({ queryKey: ['tickets'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const deleteAttachmentMutation = useMutation({
    mutationFn: async (attId: string) => {
      await fetch(`/api/v1/attachments/${attId}`, { method: 'DELETE' })
    },
    onSuccess: () => {
      toast.success('Lampiran dihapus')
      qc.invalidateQueries({ queryKey: ['ticket-detail', selectedId] })
      qc.invalidateQueries({ queryKey: ['tickets'] })
    },
  })

  const archiveMutation = useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const res = await fetch(`/api/v1/tickets/${id}/archive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      })
      if (!res.ok) throw new Error('Gagal mengarsipkan tiket')
    },
    onSuccess: () => {
      toast.success('Tiket dipindahkan ke Arsip')
      setArchiveTarget(null)
      setArchiveReason('')
      setSelectedId(null)
      qc.invalidateQueries({ queryKey: ['tickets'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const restoreMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/v1/tickets/${id}/restore`, { method: 'POST' })
      if (!res.ok) throw new Error('Gagal memulihkan tiket')
    },
    onSuccess: () => {
      toast.success('Tiket dipulihkan ke Board')
      setSelectedId(null)
      qc.invalidateQueries({ queryKey: ['tickets'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const permanentDeleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/v1/tickets/${id}/permanent`, { method: 'DELETE' })
      if (!res.ok) {
        const e = await res.json().catch(() => ({}))
        throw new Error(e.message || 'Gagal menghapus permanen')
      }
    },
    onSuccess: () => {
      toast.success('Tiket dan seluruh file lampiran dihapus permanen')
      setPermDeleteTarget(null)
      setSelectedId(null)
      qc.invalidateQueries({ queryKey: ['tickets'] })
    },
    onError: (e: Error) => toast.error(e.message),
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
                  options={[{ value: '', label: 'Semua Project' }, ...clients.map((c) => ({ value: c.id, label: c.name }))]}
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
              {(canArchive || canHardDelete) && (
                <button
                  type="button"
                  onClick={() => setViewMode('archive')}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                    viewMode === 'archive' ? 'bg-slate-800 text-white' : 'text-[var(--muted-foreground)]'
                  }`}
                >
                  <Archive className="h-3.5 w-3.5" /> Arsip
                </button>
              )}
            </div>
          )}
          {canCreate && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[var(--primary-hover)]"
            >
              <Plus className="h-4 w-4" /> {isClient ? 'Laporkan Issue' : 'Buat Tiket'}
            </button>
          )}
        </div>
      </div>

      {/* Create Ticket Modal (2-col + sidebar matching Detail Tiket) */}
      <FormModal
        open={createOpen}
        title={isClient ? 'Laporkan Issue Baru' : 'Buat Tiket Support'}
        subtitle={isClient ? 'Sampaikan kendala Anda untuk segera ditangani tim support.' : 'Buat tiket atas nama client dan tugaskan ke tim teknis.'}
        size="xl"
        onClose={() => setCreateOpen(false)}
        onSubmit={(e) => {
          e.preventDefault()
          createMutation.mutate()
        }}
        submitLabel="Kirim Tiket"
        isPending={createMutation.isPending}
      >
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Left 2 cols: Judul, Deskripsi, Kontak Pelapor */}
          <div className="space-y-4 lg:col-span-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold">Judul Kendala</label>
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Ringkasan masalah yang dialami..."
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-medium focus:border-[var(--primary)] focus:outline-none"
                required
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold">Deskripsi &amp; Kronologi</label>
              <textarea
                rows={4}
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Jelaskan langkah kejadian, modul terkait, atau pesan error..."
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-[var(--primary)] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold">
                Lampiran File &amp; Video (Opsional · File maks {cfg?.maxAttachmentSizeMb ?? 5} MB, Video MP4/WebM maks {cfg?.maxVideoSizeMb ?? 20} MB)
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-50">
                  <Upload className="h-3.5 w-3.5" /> Pilih File
                  <input
                    type="file"
                    multiple
                    accept=".png,.jpg,.jpeg,.webp,.gif,.pdf,.xlsx,.xls,.csv,.txt,.log,.zip,.mp4,.webm"
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files) setNewFiles((prev) => [...prev, ...Array.from(e.target.files!)])
                    }}
                  />
                </label>
                {newFiles.map((f, idx) => (
                  <span key={`${f.name}-${idx}`} className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px]">
                    <Paperclip className="h-3 w-3 text-slate-400" />
                    <span className="max-w-40 truncate">{f.name}</span>
                    <button type="button" onClick={() => setNewFiles((prev) => prev.filter((_, i) => i !== idx))} className="cursor-pointer text-slate-400 hover:text-[var(--destructive)]">
                      ×
                    </button>
                  </span>
                ))}
              </div>
            </div>

            {!isClient && (() => {
              const selectedProj = activeClients.find((c) => c.id === (newClientId || activeClients[0]?.id))
              const projPics = selectedProj?.pics && selectedProj.pics.length > 0
                ? selectedProj.pics
                : selectedProj && (selectedProj.contactPerson || selectedProj.contactEmail || selectedProj.contactWhatsApp)
                  ? [{ name: selectedProj.contactPerson, role: '', email: selectedProj.contactEmail, whatsApp: selectedProj.contactWhatsApp, isPrimary: true }]
                  : []
              return (
                <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase text-[var(--muted-foreground)]">
                      Kontak Pelapor (Wajib isi Email atau No. WA)
                    </span>
                    {projPics.length === 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setNewReporterName(projPics[0].name || '')
                          setNewReporterEmail(projPics[0].email || '')
                          setNewReporterWa(projPics[0].whatsApp || '')
                        }}
                        className="cursor-pointer rounded-lg border border-[var(--border)] bg-white px-2.5 py-1 text-[11px] font-semibold text-[var(--primary)] hover:bg-blue-50"
                      >
                        Isi dari PIC Project
                      </button>
                    )}
                  </div>
                  {projPics.length > 1 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-[var(--muted-foreground)]">Pilih PIC Project:</span>
                      {projPics.map((pic, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => {
                            setNewReporterName(pic.name || '')
                            setNewReporterEmail(pic.email || '')
                            setNewReporterWa(pic.whatsApp || '')
                          }}
                          className="cursor-pointer rounded-lg border border-[var(--border)] bg-white px-2.5 py-1 text-[11px] font-semibold text-[var(--primary)] hover:bg-blue-50"
                        >
                          {pic.name || `PIC #${i + 1}`}{pic.role ? ` (${pic.role})` : ''}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs font-semibold">Nama Pelapor</label>
                      <input type="text" value={newReporterName} onChange={(e) => setNewReporterName(e.target.value)} placeholder="Nama user pelapor" className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs" />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold">Email Pelapor</label>
                      <input type="email" value={newReporterEmail} onChange={(e) => setNewReporterEmail(e.target.value)} placeholder="user@project.com" className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs" />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold">No. WhatsApp Pelapor</label>
                      <input type="text" value={newReporterWa} onChange={(e) => setNewReporterWa(e.target.value)} placeholder="62812xxxx" className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono" />
                    </div>
                  </div>
                </div>
              )
            })()}
          </div>

          {/* Right Sidebar: Client, Kolom, Assignee, Prioritas, Kategori */}
          <div className="space-y-3.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
            {!isClient && (
              <div>
                <label className="mb-1 block text-[11px] font-bold uppercase text-[var(--muted-foreground)]">Project</label>
                <SearchableSelect
                  value={newClientId || activeClients[0]?.id || ''}
                  onChange={setNewClientId}
                  size="sm"
                  options={activeClients.map((c) => ({ value: c.id, label: c.name, description: `Kode: ${c.code}` }))}
                />
              </div>
            )}
            {!isClient && (
              <div>
                <label className="mb-1 block text-[11px] font-bold uppercase text-[var(--muted-foreground)]">Kolom Awal</label>
                <SearchableSelect
                  value={newStageId || stages.find((s) => s.isDefaultInbox)?.id || stages[0]?.id || ''}
                  onChange={setNewStageId}
                  searchable={false}
                  size="sm"
                  options={stages.map((s) => ({ value: s.id, label: s.name }))}
                />
              </div>
            )}
            {!isClient && (
              <div>
                <label className="mb-1 block text-[11px] font-bold uppercase text-[var(--muted-foreground)]">Assignee (PIC)</label>
                <SearchableSelect
                  value={newAssigneeId}
                  onChange={setNewAssigneeId}
                  size="sm"
                  options={[{ value: '', label: 'Belum ditugaskan' }, ...assignees.map((a) => ({ value: a.id, label: a.fullName, badge: a.role }))]}
                />
              </div>
            )}
            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-[var(--muted-foreground)]">Prioritas SLA</label>
              <SearchableSelect
                value={newPriorityId || priorities[1]?.id || priorities[0]?.id || ''}
                onChange={setNewPriorityId}
                searchable={false}
                size="sm"
                options={priorities.map((p) => ({ value: p.id, label: `${p.name} (${p.slaHours}j)` }))}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-[var(--muted-foreground)]">Kategori Issue</label>
              <SearchableSelect
                value={newCategoryId}
                onChange={setNewCategoryId}
                size="sm"
                options={[{ value: '', label: 'Pilih kategori...' }, ...categories.map((c) => ({ value: c.id, label: c.name }))]}
              />
            </div>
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

              {/* Attachments */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-bold">
                    <Paperclip className="h-4 w-4 text-[var(--primary)]" /> Lampiran ({detail.attachments?.length ?? 0})
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border)] bg-white px-2.5 py-1 text-[11px] font-semibold hover:bg-[var(--muted)]">
                    <Upload className="h-3 w-3" /> Tambah File
                    <input
                      type="file"
                      multiple
                      accept=".png,.jpg,.jpeg,.webp,.gif,.pdf,.xlsx,.xls,.csv,.txt,.log,.zip,.mp4,.webm"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files?.length) uploadAttachmentMutation.mutate(e.target.files)
                      }}
                    />
                  </label>
                </div>
                {(detail.attachments?.length ?? 0) > 0 && (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {detail.attachments!.map((att) => {
                      const isImg = att.contentType.startsWith('image/')
                      const isVid = att.contentType.startsWith('video/')
                      const url = `/api/v1/attachments/${att.id}`
                      return (
                        <div key={att.id} className={`rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2 text-xs ${isVid ? 'sm:col-span-2 space-y-2' : 'flex items-center justify-between gap-2'}`}>
                          {isVid && (
                            <video src={url} controls preload="metadata" className="max-h-52 w-full rounded-lg bg-black" />
                          )}
                          <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
                            <a href={url} target="_blank" rel="noreferrer" className="flex min-w-0 flex-1 items-center gap-2 hover:text-[var(--primary)]">
                              {isImg ? (
                                <img src={url} alt={att.fileName} className="h-9 w-9 shrink-0 rounded-lg object-cover border border-[var(--border)]" />
                              ) : (
                                <Paperclip className="h-4 w-4 shrink-0 text-slate-400" />
                              )}
                              <span className="min-w-0">
                                <span className="block truncate font-semibold">{att.fileName}</span>
                                <span className="block text-[10px] text-[var(--muted-foreground)]">{(att.sizeBytes / 1024).toFixed(0)} KB</span>
                              </span>
                            </a>
                            {canDeleteAtt && (
                              <button type="button" onClick={() => deleteAttachmentMutation.mutate(att.id)} className="cursor-pointer p-1 text-slate-400 hover:text-[var(--destructive)]" title="Hapus lampiran">
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Checklist */}
              {!isClient && detail.ticket.waitingSinceUtc && (() => {
                const waRaw = (detail.ticket.reporterWhatsApp || detail.client?.contactWhatsApp || '').replace(/[^0-9]/g, '')
                const waNum = waRaw.startsWith('0') ? '62' + waRaw.slice(1) : waRaw
                const emailTo = detail.ticket.reporterEmail || detail.client?.contactEmail || ''
                const msg = `Halo ${detail.ticket.reporterName || detail.client?.contactPerson || 'Bapak/Ibu'},\n\nUpdate tiket [${detail.ticket.ticketKey}] - ${detail.ticket.title}:\n${
                  detail.ticket.waitingReason === 'PostReleaseNotify'
                    ? 'Perbaikan untuk kendala tersebut sudah selesai dan sudah naik ke server Production. Mohon bantuannya untuk dicek kembali.'
                    : 'Mohon konfirmasi atau informasi tambahan terkait kendala di atas agar dapat kami proses lebih lanjut.'
                }\n\nTerima kasih,\nTim Support eProperty`
                const waHref = waNum ? `https://wa.me/${waNum}?text=${encodeURIComponent(msg)}` : ''
                const mailHref = emailTo ? `mailto:${emailTo}?subject=${encodeURIComponent(`[${detail.ticket.ticketKey}] ${detail.ticket.title}`)}&body=${encodeURIComponent(msg)}` : ''

                return (
                  <div className="space-y-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-bold text-amber-900">
                          {detail.ticket.waitingReason === 'PostReleaseNotify'
                            ? (detail.ticket.followUpStep === 0 ? 'Sudah Naik Production — Perlu Notify Client' : 'Menunggu Konfirmasi Post-Release (24j)')
                            : `Waiting Client — Tahap FU ${detail.ticket.followUpStep ?? 0}`}
                        </div>
                        <div className="text-[11px] text-amber-800">
                          Pelapor: {detail.ticket.reporterName || detail.client?.contactPerson || '-'} · WA: {waNum || '-'} · Email: {emailTo || '-'}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {waHref && (
                          <a
                            href={waHref}
                            target="_blank"
                            rel="noreferrer"
                            onClick={() => followUpMutation.mutate()}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                          >
                            <MessageCircle className="h-3.5 w-3.5" /> Kirim WA
                          </a>
                        )}
                        {mailHref && (
                          <a
                            href={mailHref}
                            onClick={() => followUpMutation.mutate()}
                            className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                          >
                            <Mail className="h-3.5 w-3.5" /> Kirim Email
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => followUpMutation.mutate()}
                          disabled={followUpMutation.isPending}
                          className="cursor-pointer rounded-lg bg-amber-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
                        >
                          {detail.ticket.waitingReason === 'PostReleaseNotify' && detail.ticket.followUpStep === 0
                            ? 'Catat Notify'
                            : (detail.ticket.followUpStep ?? 0) === 0 ? 'Catat FU 1'
                            : (detail.ticket.followUpStep ?? 0) === 1 ? 'Catat FU 2'
                            : 'Catat Closing Notice'}
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })()}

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
                    {canInternalNote ? (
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

            {/* Right Sidebar: Stage, Assignee, Priority, Category, Archive/Delete, Activity */}
            <div className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
              {detail.ticket.isArchived && (
                <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <div className="font-bold">Tiket di Arsip</div>
                  {detail.ticket.archiveReason && <div>Alasan: {detail.ticket.archiveReason}</div>}
                  <div className="text-[11px] text-amber-700">
                    Oleh {detail.ticket.archivedByName || '-'} · {detail.ticket.archivedAtUtc ? new Date(detail.ticket.archivedAtUtc).toLocaleString('id-ID') : ''}
                  </div>
                  <div className="flex flex-col gap-1.5 pt-1">
                    {canArchive && (
                      <button
                        type="button"
                        onClick={() => restoreMutation.mutate(detail.ticket.id)}
                        disabled={restoreMutation.isPending}
                        className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-2xs ring-1 ring-slate-200 hover:bg-slate-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" /> Pulihkan ke Board
                      </button>
                    )}
                    {canHardDelete && (
                      <button
                        type="button"
                        onClick={() => setPermDeleteTarget({ id: detail.ticket.id, ticketKey: detail.ticket.ticketKey, title: detail.ticket.title })}
                        className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Hapus Permanen
                      </button>
                    )}
                  </div>
                </div>
              )}

              {!isClient && (
                <>
                  <div>
                    <label className="mb-1 block text-[11px] font-bold uppercase text-[var(--muted-foreground)]">Kolom / Status</label>
                    <SearchableSelect
                      value={editStageId}
                      onChange={setEditStageId}
                      searchable={false}
                      size="sm"
                      disabled={!canMove}
                      options={stages.map((s) => ({ value: s.id, label: s.name }))}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-bold uppercase text-[var(--muted-foreground)]">Assignee (Dikerjakan Oleh)</label>
                    <SearchableSelect
                      value={editAssigneeId}
                      onChange={setEditAssigneeId}
                      size="sm"
                      disabled={!canAssign}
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
                      disabled={!canEdit}
                      options={priorities.map((p) => ({ value: p.id, label: p.name }))}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-bold uppercase text-[var(--muted-foreground)]">Kategori</label>
                    <SearchableSelect
                      value={editCategoryId}
                      onChange={setEditCategoryId}
                      size="sm"
                      disabled={!canEdit}
                      options={[{ value: '', label: 'Tanpa Kategori' }, ...categories.map((c) => ({ value: c.id, label: c.name }))]}
                    />
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => updateMutation.mutate()}
                      disabled={updateMutation.isPending}
                      className="w-full cursor-pointer rounded-xl bg-[var(--primary)] py-2 text-xs font-semibold text-white hover:bg-[var(--primary-hover)]"
                    >
                      Simpan Perubahan
                    </button>
                  )}
                  {!detail.ticket.isArchived && canArchive && (
                    <button
                      type="button"
                      onClick={() => setArchiveTarget({ id: detail.ticket.id, ticketKey: detail.ticket.ticketKey, title: detail.ticket.title })}
                      className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      <Archive className="h-3.5 w-3.5" /> Arsipkan Tiket
                    </button>
                  )}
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

      {/* Archive Confirmation Modal */}
      <FormModal
        open={Boolean(archiveTarget)}
        title={`Arsipkan Tiket — ${archiveTarget?.ticketKey ?? ''}`}
        subtitle="Tiket akan dipindahkan ke tab Arsip dan tidak tampil di Board utama."
        icon={Archive}
        size="sm"
        onClose={() => { setArchiveTarget(null); setArchiveReason('') }}
        onSubmit={(e) => {
          e.preventDefault()
          if (archiveTarget) archiveMutation.mutate({ id: archiveTarget.id, reason: archiveReason })
        }}
        submitLabel="Arsipkan"
        isPending={archiveMutation.isPending}
      >
        <div className="space-y-3">
          <p className="text-xs text-[var(--muted-foreground)]">
            Tiket: <strong className="text-[var(--foreground)]">{archiveTarget?.title}</strong>
          </p>
          <div>
            <label className="mb-1 block text-xs font-semibold">Alasan Arsip (Opsional)</label>
            <input
              type="text"
              value={archiveReason}
              onChange={(e) => setArchiveReason(e.target.value)}
              placeholder="Contoh: Issue tidak jelas, duplikat, atau spam"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>
      </FormModal>

      {/* Permanent Delete Confirmation Modal */}
      <FormModal
        open={Boolean(permDeleteTarget)}
        title={`Hapus Permanen — ${permDeleteTarget?.ticketKey ?? ''}`}
        subtitle="Tindakan ini tidak dapat dibatalkan!"
        icon={Trash2}
        size="sm"
        onClose={() => setPermDeleteTarget(null)}
        onSubmit={(e) => {
          e.preventDefault()
          if (permDeleteTarget) permanentDeleteMutation.mutate(permDeleteTarget.id)
        }}
        submitLabel="Hapus Permanen"
        isPending={permanentDeleteMutation.isPending}
      >
        <div className="space-y-2 text-xs text-rose-800">
          <p>
            Yakin menghapus permanen tiket <strong>{permDeleteTarget?.title}</strong>?
          </p>
          <p className="rounded-lg bg-rose-50 p-2.5 text-rose-700">
            Seluruh data tiket, checklist, komentar, riwayat aktivitas, dan <strong>file lampiran fisik</strong> di server akan dihapus bersih dari database dan disk.
          </p>
        </div>
      </FormModal>

      {/* Main Board, List, or Archive */}
      {isLoading ? (
        <div className="text-sm text-[var(--muted-foreground)]">Memuat board...</div>
      ) : viewMode === 'archive' && !isClient ? (
        <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-xs">
          <div className="border-b border-[var(--border)] bg-slate-50 px-5 py-3 text-xs text-slate-600">
            Menampilkan tiket yang diarsipkan. Anda dapat memulihkan tiket ke Board atau menghapusnya secara permanen beserta seluruh file lampirannya.
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--border)] bg-[var(--muted)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                <tr>
                  <th className="px-5 py-3">Key</th>
                  <th className="px-5 py-3">Project</th>
                  <th className="px-5 py-3">Judul Issue</th>
                  <th className="px-5 py-3">Alasan Arsip</th>
                  <th className="px-5 py-3">Diarsipkan</th>
                  <th className="px-5 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {tickets.length === 0 ? (
                  <tr><td colSpan={6} className="px-5 py-8 text-center text-[var(--muted-foreground)]">Belum ada tiket di arsip.</td></tr>
                ) : tickets.map((t) => (
                  <tr key={t.id} onClick={() => setSelectedId(t.id)} className="cursor-pointer hover:bg-[var(--surface)]">
                    <td className="px-5 py-3 font-mono text-xs font-semibold text-[var(--primary)]">{t.ticketKey}</td>
                    <td className="px-5 py-3 text-xs font-semibold">{t.clientName}</td>
                    <td className="px-5 py-3 font-medium">
                      <div>{t.title}</div>
                      {t.attachmentCount > 0 && (
                        <span className="text-[11px] text-[var(--muted-foreground)]">{t.attachmentCount} lampiran</span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-xs text-[var(--muted-foreground)]">{t.archiveReason || '-'}</td>
                    <td className="px-5 py-3 text-xs text-[var(--muted-foreground)]">
                      <div>{t.archivedByName || '-'}</div>
                      <div className="text-[10px]">{t.archivedAtUtc ? new Date(t.archivedAtUtc).toLocaleString('id-ID') : ''}</div>
                    </td>
                    <td className="px-5 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex gap-1.5">
                        {canArchive && (
                          <button
                            type="button"
                            onClick={() => restoreMutation.mutate(t.id)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                            title="Pulihkan ke Board"
                          >
                            <RotateCcw className="h-3.5 w-3.5" /> Pulihkan
                          </button>
                        )}
                        {canHardDelete && (
                          <button
                            type="button"
                            onClick={() => setPermDeleteTarget({ id: t.id, ticketKey: t.ticketKey, title: t.title })}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                            title="Hapus Permanen"
                          >
                            <Trash2 className="h-3.5 w-3.5" /> Hapus Permanen
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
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
                        {t.followUpBadge && (
                          <span className={`rounded px-1.5 py-0.5 font-semibold ${t.isFollowUpDue ? 'bg-amber-100 text-amber-800' : 'bg-purple-50 text-purple-700'}`}>
                            {t.followUpBadge}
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
                          {t.attachmentCount > 0 && (
                            <span className="inline-flex items-center gap-1">
                              <Paperclip className="h-3 w-3" /> {t.attachmentCount}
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
                  <th className="px-5 py-3">Project</th>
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
