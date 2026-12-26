import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Plus, UserPlus } from 'lucide-react'
import { FormModal } from '@/shared/components/FormModal'
import { SearchableSelect } from '@/shared/components/SearchableSelect'
import type { ClientOrg } from '@/types'

interface UserRow {
  id: string
  username: string
  fullName: string
  email: string
  role: string
  clientId?: string
  clientName?: string
  isActive: boolean
}

export default function UsersPage() {
  const qc = useQueryClient()
  const [modalOpen, setModalOpen] = useState(false)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('Support')
  const [clientId, setClientId] = useState('')

  const { data: users = [], isLoading } = useQuery<UserRow[]>({
    queryKey: ['users'],
    queryFn: async () => (await fetch('/api/v1/users')).json(),
  })

  const { data: clients = [] } = useQuery<ClientOrg[]>({
    queryKey: ['clients'],
    queryFn: async () => (await fetch('/api/v1/clients')).json(),
  })

  const createMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/v1/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          password,
          fullName,
          email,
          role,
          clientId: role === 'Client' ? (clientId || clients[0]?.id) : null,
        }),
      })
      if (!res.ok) {
        const e = await res.json().catch(() => ({}))
        throw new Error(e.message || 'Gagal membuat user')
      }
      return res.json()
    },
    onSuccess: () => {
      toast.success('User ditambahkan')
      setModalOpen(false)
      setUsername('')
      setPassword('')
      setFullName('')
      setEmail('')
      qc.invalidateQueries({ queryKey: ['users'] })
      qc.invalidateQueries({ queryKey: ['board-config'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  return (
    <div className="space-y-5">
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--primary-hover)]"
        >
          <Plus className="h-4 w-4" /> Tambah User
        </button>
      </div>

      <FormModal
        open={modalOpen}
        title="Tambah Akun Pengguna"
        subtitle="Buat akun tim (Admin/Support/Developer) untuk assignment tiket, atau akun Client Portal."
        icon={UserPlus}
        onClose={() => setModalOpen(false)}
        onSubmit={(e) => {
          e.preventDefault()
          createMutation.mutate()
        }}
        isPending={createMutation.isPending}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-semibold">Username</label>
            <input type="text" value={username} onChange={(e) => setUsername(e.target.value)} required className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold">Password</label>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold">Nama Lengkap</label>
            <input type="text" value={fullName} onChange={(e) => setFullName(e.target.value)} required className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold">Role</label>
            <SearchableSelect
              value={role}
              onChange={setRole}
              searchable={false}
              options={[
                { value: 'Admin', label: 'Admin' },
                { value: 'Support', label: 'Support' },
                { value: 'Developer', label: 'Developer' },
                { value: 'Client', label: 'Client (Portal)' },
              ]}
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-xs font-semibold">Email</label>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm" />
          </div>
          {role === 'Client' && (
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-semibold">Terikat ke Client</label>
              <SearchableSelect
                value={clientId || clients[0]?.id || ''}
                onChange={setClientId}
                options={clients.map((c) => ({ value: c.id, label: c.name }))}
              />
            </div>
          )}
        </div>
      </FormModal>

      <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-xs">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-[var(--border)] bg-[var(--muted)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
            <tr>
              <th className="px-5 py-3">Username</th>
              <th className="px-5 py-3">Nama Lengkap</th>
              <th className="px-5 py-3">Role</th>
              <th className="px-5 py-3">Client Terkait</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {isLoading ? (
              <tr><td colSpan={4} className="px-5 py-8 text-center text-[var(--muted-foreground)]">Memuat...</td></tr>
            ) : users.map((u) => (
              <tr key={u.id} className="hover:bg-[var(--surface)]">
                <td className="px-5 py-3 font-mono text-xs font-semibold">{u.username}</td>
                <td className="px-5 py-3 font-medium">{u.fullName}</td>
                <td className="px-5 py-3">
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">{u.role}</span>
                </td>
                <td className="px-5 py-3 text-xs text-[var(--muted-foreground)]">{u.clientName ?? '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
