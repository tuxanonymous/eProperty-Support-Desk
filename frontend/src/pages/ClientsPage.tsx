import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Building2, Pencil, Plus, Trash2 } from 'lucide-react'
import { FormModal } from '@/shared/components/FormModal'
import { SearchableSelect } from '@/shared/components/SearchableSelect'
import type { ClientOrg } from '@/types'

export default function ClientsPage() {
  const qc = useQueryClient()
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<ClientOrg | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ClientOrg | null>(null)

  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [contactPerson, setContactPerson] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [isActive, setIsActive] = useState(true)

  const { data: clients = [], isLoading } = useQuery<ClientOrg[]>({
    queryKey: ['clients'],
    queryFn: async () => (await fetch('/api/v1/clients')).json(),
  })

  const openCreate = () => {
    setEditing(null)
    setCode('')
    setName('')
    setContactPerson('')
    setContactEmail('')
    setIsActive(true)
    setModalOpen(true)
  }

  const openEdit = (c: ClientOrg) => {
    setEditing(c)
    setCode(c.code)
    setName(c.name)
    setContactPerson(c.contactPerson)
    setContactEmail(c.contactEmail)
    setIsActive(c.isActive)
    setModalOpen(true)
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      const url = editing ? `/api/v1/clients/${editing.id}` : '/api/v1/clients'
      const method = editing ? 'PUT' : 'POST'
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, name, contactPerson, contactEmail, isActive }),
      })
      if (!res.ok) throw new Error('Gagal menyimpan client')
      return res.json()
    },
    onSuccess: () => {
      toast.success(editing ? 'Client diperbarui' : 'Client ditambahkan')
      setModalOpen(false)
      qc.invalidateQueries({ queryKey: ['clients'] })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/v1/clients/${id}`, { method: 'DELETE' })
      if (!res.ok) {
        const e = await res.json().catch(() => ({}))
        throw new Error(e.message || 'Gagal menghapus client')
      }
    },
    onSuccess: () => {
      toast.success('Client dihapus')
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
          <Plus className="h-4 w-4" /> Tambah Client
        </button>
      </div>

      <FormModal
        open={modalOpen}
        title={editing ? 'Edit Client' : 'Tambah Client'}
        icon={Building2}
        onClose={() => setModalOpen(false)}
        onSubmit={(e) => {
          e.preventDefault()
          saveMutation.mutate()
        }}
        isPending={saveMutation.isPending}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-semibold">Kode</label>
            <input type="text" value={code} onChange={(e) => setCode(e.target.value)} placeholder="CL-03" className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm" />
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
            <label className="mb-1.5 block text-xs font-semibold">Nama Client / Perusahaan</label>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} required className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold">PIC</label>
            <input type="text" value={contactPerson} onChange={(e) => setContactPerson(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold">Email PIC</label>
            <input type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm" />
          </div>
        </div>
      </FormModal>

      <FormModal
        open={Boolean(deleteTarget)}
        title="Hapus Client"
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
        <p className="text-sm">Yakin ingin menghapus client <strong>{deleteTarget?.name}</strong>?</p>
      </FormModal>

      <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-xs">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-[var(--border)] bg-[var(--muted)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
            <tr>
              <th className="px-5 py-3">Kode</th>
              <th className="px-5 py-3">Nama Client</th>
              <th className="px-5 py-3">PIC</th>
              <th className="px-5 py-3">Email</th>
              <th className="px-5 py-3">Status</th>
              <th className="px-5 py-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {isLoading ? (
              <tr><td colSpan={6} className="px-5 py-8 text-center text-[var(--muted-foreground)]">Memuat...</td></tr>
            ) : clients.map((c) => (
              <tr key={c.id} className="hover:bg-[var(--surface)]">
                <td className="px-5 py-3 font-mono text-xs">{c.code}</td>
                <td className="px-5 py-3 font-semibold">{c.name}</td>
                <td className="px-5 py-3 text-xs">{c.contactPerson || '-'}</td>
                <td className="px-5 py-3 text-xs text-[var(--muted-foreground)]">{c.contactEmail || '-'}</td>
                <td className="px-5 py-3">
                  <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${c.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
                    {c.isActive ? 'Aktif' : 'Berhenti Langganan'}
                  </span>
                </td>
                <td className="px-5 py-3 text-right">
                  <div className="inline-flex gap-1.5">
                    <button type="button" onClick={() => openEdit(c)} className="cursor-pointer rounded-lg border border-[var(--border)] p-1.5 text-slate-600 hover:text-[var(--primary)]">
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" onClick={() => setDeleteTarget(c)} className="cursor-pointer rounded-lg border border-[var(--border)] p-1.5 text-slate-600 hover:text-[var(--destructive)]">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
