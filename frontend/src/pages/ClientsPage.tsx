import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Building2, Pencil, Plus, Star, Trash2, UserPlus } from 'lucide-react'
import { FormModal } from '@/shared/components/FormModal'
import { SearchableSelect } from '@/shared/components/SearchableSelect'
import type { ClientOrg, ProjectPic } from '@/types'

const emptyPic = (isPrimary = false): ProjectPic => ({
  name: '',
  role: '',
  email: '',
  whatsApp: '',
  isPrimary,
})

export default function ClientsPage() {
  const qc = useQueryClient()
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<ClientOrg | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ClientOrg | null>(null)

  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [isActive, setIsActive] = useState(true)
  const [pics, setPics] = useState<ProjectPic[]>([emptyPic(true)])

  const { data: projects = [], isLoading } = useQuery<ClientOrg[]>({
    queryKey: ['clients'],
    queryFn: async () => (await fetch('/api/v1/clients')).json(),
  })

  const openCreate = () => {
    setEditing(null)
    setCode('')
    setName('')
    setIsActive(true)
    setPics([emptyPic(true)])
    setModalOpen(true)
  }

  const openEdit = (p: ClientOrg) => {
    setEditing(p)
    setCode(p.code)
    setName(p.name)
    setIsActive(p.isActive)
    const existingPics = p.pics && p.pics.length > 0
      ? p.pics
      : (p.contactPerson || p.contactEmail || p.contactWhatsApp)
        ? [{ name: p.contactPerson, role: '', email: p.contactEmail, whatsApp: p.contactWhatsApp ?? '', isPrimary: true }]
        : [emptyPic(true)]
    setPics(existingPics)
    setModalOpen(true)
  }

  const updatePic = (idx: number, patch: Partial<ProjectPic>) => {
    setPics((prev) => prev.map((item, i) => (i === idx ? { ...item, ...patch } : item)))
  }

  const setPrimaryPic = (idx: number) => {
    setPics((prev) => prev.map((item, i) => ({ ...item, isPrimary: i === idx })))
  }

  const removePic = (idx: number) => {
    setPics((prev) => {
      const next = prev.filter((_, i) => i !== idx)
      if (next.length > 0 && !next.some((x) => x.isPrimary)) next[0] = { ...next[0], isPrimary: true }
      return next.length > 0 ? next : [emptyPic(true)]
    })
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      const url = editing ? `/api/v1/clients/${editing.id}` : '/api/v1/clients'
      const method = editing ? 'PUT' : 'POST'
      const primary = pics.find((x) => x.isPrimary) ?? pics[0]
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          name,
          contactPerson: primary?.name ?? '',
          contactEmail: primary?.email ?? '',
          contactWhatsApp: primary?.whatsApp ?? '',
          isActive,
          pics,
        }),
      })
      if (!res.ok) throw new Error('Gagal menyimpan project')
      return res.json()
    },
    onSuccess: () => {
      toast.success(editing ? 'Project diperbarui' : 'Project ditambahkan')
      setModalOpen(false)
      qc.invalidateQueries({ queryKey: ['clients'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/v1/clients/${id}`, { method: 'DELETE' })
      if (!res.ok) {
        const e = await res.json().catch(() => ({}))
        throw new Error(e.message || 'Gagal menghapus project')
      }
    },
    onSuccess: () => {
      toast.success('Project dihapus')
      setDeleteTarget(null)
      qc.invalidateQueries({ queryKey: ['clients'] })
    },
    onError: (err: Error) => {
      toast.error(err.message)
      setDeleteTarget(null)
    },
  })

  return (
    <div className="space-y-5">
      <div className="flex justify-end">
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--primary-hover)]"
        >
          <Plus className="h-4 w-4" /> Tambah Project
        </button>
      </div>

      <FormModal
        open={modalOpen}
        title={editing ? 'Edit Project' : 'Tambah Project'}
        subtitle="Kelola identitas project dan daftar PIC (bisa lebih dari 1 PIC)."
        icon={Building2}
        size="lg"
        onClose={() => setModalOpen(false)}
        onSubmit={(e) => {
          e.preventDefault()
          saveMutation.mutate()
        }}
        isPending={saveMutation.isPending}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold">Kode Project</label>
              <input type="text" value={code} onChange={(e) => setCode(e.target.value)} placeholder="PRJ-03" className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm" />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold">Status Langganan</label>
              <SearchableSelect
                value={isActive ? 'active' : 'inactive'}
                onChange={(v) => setIsActive(v === 'active')}
                searchable={false}
                options={[
                  { value: 'active', label: 'Aktif' },
                  { value: 'inactive', label: 'Berhenti Langganan' },
                ]}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-semibold">Nama Project</label>
              <input type="text" value={name} onChange={(e) => setName(e.target.value)} required placeholder="Contoh: Apartemen Graha Sejahtera" className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm" />
            </div>
          </div>

          <div className="space-y-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                Daftar PIC Project ({pics.length})
              </span>
              <button
                type="button"
                onClick={() => setPics((prev) => [...prev, emptyPic(false)])}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-[var(--primary)] shadow-2xs ring-1 ring-slate-200 hover:bg-slate-50"
              >
                <UserPlus className="h-3.5 w-3.5" /> Tambah PIC
              </button>
            </div>

            <div className="space-y-2.5">
              {pics.map((pic, idx) => (
                <div key={idx} className="space-y-2 rounded-xl border border-[var(--border)] bg-white p-3">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setPrimaryPic(idx)}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        pic.isPrimary ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      <Star className={`h-3 w-3 ${pic.isPrimary ? 'fill-amber-500 text-amber-500' : ''}`} />
                      {pic.isPrimary ? 'PIC Utama' : `Jadikan PIC Utama (#${idx + 1})`}
                    </button>
                    {pics.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removePic(idx)}
                        className="cursor-pointer rounded-lg p-1 text-slate-400 hover:text-[var(--destructive)]"
                        title="Hapus PIC"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <input
                      type="text"
                      value={pic.name}
                      onChange={(e) => updatePic(idx, { name: e.target.value })}
                      placeholder="Nama PIC"
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      value={pic.role}
                      onChange={(e) => updatePic(idx, { role: e.target.value })}
                      placeholder="Jabatan / Divisi (opsional)"
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                    />
                    <input
                      type="email"
                      value={pic.email}
                      onChange={(e) => updatePic(idx, { email: e.target.value })}
                      placeholder="Email PIC"
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      value={pic.whatsApp}
                      onChange={(e) => updatePic(idx, { whatsApp: e.target.value })}
                      placeholder="No. WhatsApp (62812xxxx)"
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </FormModal>

      <FormModal
        open={Boolean(deleteTarget)}
        title="Hapus Project"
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
        <p className="text-sm">Yakin ingin menghapus project <strong>{deleteTarget?.name}</strong>?</p>
      </FormModal>

      <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-xs">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-[var(--border)] bg-[var(--muted)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
            <tr>
              <th className="px-5 py-3">Kode</th>
              <th className="px-5 py-3">Nama Project</th>
              <th className="px-5 py-3">PIC Project</th>
              <th className="px-5 py-3">Email Utama</th>
              <th className="px-5 py-3">WhatsApp Utama</th>
              <th className="px-5 py-3">Status</th>
              <th className="px-5 py-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {isLoading ? (
              <tr><td colSpan={7} className="px-5 py-8 text-center text-[var(--muted-foreground)]">Memuat...</td></tr>
            ) : projects.map((p) => {
              const allPics = p.pics ?? []
              const extraCount = Math.max(0, allPics.length - 1)
              return (
                <tr key={p.id} className="hover:bg-[var(--surface)]">
                  <td className="px-5 py-3 font-mono text-xs">{p.code}</td>
                  <td className="px-5 py-3 font-semibold">{p.name}</td>
                  <td className="px-5 py-3 text-xs">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium">{p.contactPerson || '-'}</span>
                      {extraCount > 0 && (
                        <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700" title={allPics.map((x) => x.name).join(', ')}>
                          +{extraCount} PIC
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-5 py-3 text-xs text-[var(--muted-foreground)]">{p.contactEmail || '-'}</td>
                  <td className="px-5 py-3 font-mono text-xs text-[var(--muted-foreground)]">{p.contactWhatsApp || '-'}</td>
                  <td className="px-5 py-3">
                    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${p.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
                      {p.isActive ? 'Aktif' : 'Berhenti Langganan'}
                    </span>
                  </td>
                  <td className="px-5 py-3 text-right">
                    <div className="inline-flex gap-1.5">
                      <button type="button" onClick={() => openEdit(p)} className="cursor-pointer rounded-lg border border-[var(--border)] p-1.5 text-slate-600 hover:text-[var(--primary)]">
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" onClick={() => setDeleteTarget(p)} className="cursor-pointer rounded-lg border border-[var(--border)] p-1.5 text-slate-600 hover:text-[var(--destructive)]">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
