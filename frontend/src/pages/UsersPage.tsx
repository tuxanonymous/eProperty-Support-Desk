import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Building2, Mail, Pencil, Plus, Shield, ShieldCheck, ShieldOff, Trash2, UserCog, UserPlus, Users } from 'lucide-react'
import { FormModal } from '@/shared/components/FormModal'
import { SearchableSelect } from '@/shared/components/SearchableSelect'
import type { AuthUser, ClientOrg, PermissionDef, RoleConfig } from '@/types'

interface UserRow {
  id: string
  username: string
  fullName: string
  email: string
  whatsApp: string
  role: string
  isClientScope?: boolean
  clientId?: string
  clientName?: string
  clientCode?: string
  isActive: boolean
  emailConfirmed?: boolean
  mfaEnabled?: boolean
}

export default function UsersPage({ user }: { user: AuthUser }) {
  const qc = useQueryClient()
  const canUsers = user.permissions?.includes('user.manage') ?? false
  const canRoles = user.permissions?.includes('role.manage') ?? false
  const [tab, setTab] = useState<'users' | 'roles'>(canUsers ? 'users' : 'roles')

  // User state
  const [modalOpen, setModalOpen] = useState(false)
  const [editingUser, setEditingUser] = useState<UserRow | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<UserRow | null>(null)

  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [whatsApp, setWhatsApp] = useState('')
  const [role, setRole] = useState('Support')
  const [clientId, setClientId] = useState('')
  const [isActive, setIsActive] = useState(true)
  const [syncToClient, setSyncToClient] = useState(true)

  // Role state
  const [roleModalOpen, setRoleModalOpen] = useState(false)
  const [editingRole, setEditingRole] = useState<RoleConfig | null>(null)
  const [deleteRoleTarget, setDeleteRoleTarget] = useState<RoleConfig | null>(null)
  const [roleName, setRoleName] = useState('')
  const [roleDesc, setRoleDesc] = useState('')
  const [roleClientScope, setRoleClientScope] = useState(false)
  const [rolePerms, setRolePerms] = useState<string[]>([])

  const { data: users = [], isLoading } = useQuery<UserRow[]>({
    queryKey: ['users'],
    queryFn: async () => (await fetch('/api/v1/users')).json(),
    enabled: canUsers,
  })

  const { data: roles = [], isLoading: rolesLoading } = useQuery<RoleConfig[]>({
    queryKey: ['roles'],
    queryFn: async () => (await fetch('/api/v1/roles')).json(),
    enabled: canUsers || canRoles,
  })

  const { data: permCatalog = [] } = useQuery<PermissionDef[]>({
    queryKey: ['perm-catalog'],
    queryFn: async () => (await fetch('/api/v1/roles/permissions-catalog')).json(),
    enabled: canRoles,
  })

  const { data: clients = [] } = useQuery<ClientOrg[]>({
    queryKey: ['clients'],
    queryFn: async () => (await fetch('/api/v1/clients')).json(),
    enabled: canUsers,
  })

  const selectedRoleObj = roles.find((r) => r.name === role)
  const isSelectedClientScope = selectedRoleObj?.isClientScope ?? role === 'Client'

  const openCreate = () => {
    setEditingUser(null)
    setUsername('')
    setPassword('')
    setFullName('')
    setEmail('')
    setWhatsApp('')
    setRole(roles.find((r) => r.name === 'Support')?.name ?? roles[0]?.name ?? 'Support')
    setClientId('')
    setIsActive(true)
    setModalOpen(true)
  }

  const openEdit = (u: UserRow) => {
    setEditingUser(u)
    setUsername(u.username)
    setPassword('')
    setFullName(u.fullName)
    setEmail(u.email ?? '')
    setWhatsApp(u.whatsApp ?? '')
    setRole(u.role)
    setClientId(u.clientId ?? '')
    setIsActive(u.isActive)
    setModalOpen(true)
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      const url = editingUser ? `/api/v1/users/${editingUser.id}` : '/api/v1/users'
      const method = editingUser ? 'PUT' : 'POST'
      const body = editingUser
        ? {
            password: password.trim() || null,
            fullName,
            email,
            whatsApp,
            role,
            clientId: isSelectedClientScope ? (clientId || clients[0]?.id) : null,
            isActive,
            syncToClient,
          }
        : {
            username,
            password,
            fullName,
            email,
            whatsApp,
            role,
            clientId: isSelectedClientScope ? (clientId || clients[0]?.id) : null,
            syncToClient,
          }

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const e = await res.json().catch(() => ({}))
        throw new Error(e.message || 'Gagal menyimpan user')
      }
      return res.json()
    },
    onSuccess: (data) => {
      if (editingUser) {
        toast.success('User diperbarui')
      } else if (data?.emailSent) {
        toast.success('User ditambahkan & email aktivasi + setup MFA terkirim')
      } else if (data?.emailError) {
        toast.warning(`User ditambahkan, namun email gagal dikirim: ${data.emailError}`)
      } else {
        toast.success('User ditambahkan')
      }
      setModalOpen(false)
      qc.invalidateQueries({ queryKey: ['users'] })
      qc.invalidateQueries({ queryKey: ['roles'] })
      qc.invalidateQueries({ queryKey: ['clients'] })
      qc.invalidateQueries({ queryKey: ['board-config'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const resendConfirmMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/v1/users/${id}/resend-confirmation`, { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || 'Gagal mengirim ulang email aktivasi')
      return data
    },
    onSuccess: (d) => toast.success(d.message),
    onError: (err: Error) => toast.error(err.message),
  })

  const resetMfaMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/v1/users/${id}/reset-mfa`, { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || 'Gagal reset MFA')
      return data
    },
    onSuccess: (d) => {
      toast.success(d.message)
      qc.invalidateQueries({ queryKey: ['users'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/v1/users/${id}`, { method: 'DELETE' })
      if (!res.ok) {
        const e = await res.json().catch(() => ({}))
        throw new Error(e.message || 'Gagal menghapus user')
      }
    },
    onSuccess: () => {
      toast.success('User dihapus')
      setDeleteTarget(null)
      qc.invalidateQueries({ queryKey: ['users'] })
      qc.invalidateQueries({ queryKey: ['roles'] })
      qc.invalidateQueries({ queryKey: ['board-config'] })
    },
    onError: (err: Error) => {
      toast.error(err.message)
      setDeleteTarget(null)
    },
  })

  // Role CRUD
  const openCreateRole = () => {
    setEditingRole(null)
    setRoleName('')
    setRoleDesc('')
    setRoleClientScope(false)
    setRolePerms(['ticket.create', 'ticket.edit', 'ticket.move'])
    setRoleModalOpen(true)
  }

  const openEditRole = (r: RoleConfig) => {
    setEditingRole(r)
    setRoleName(r.name)
    setRoleDesc(r.description ?? '')
    setRoleClientScope(r.isClientScope)
    setRolePerms(r.permissions ?? [])
    setRoleModalOpen(true)
  }

  const togglePerm = (key: string) => {
    setRolePerms((prev) => (prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key]))
  }

  const saveRoleMutation = useMutation({
    mutationFn: async () => {
      const url = editingRole ? `/api/v1/roles/${editingRole.id}` : '/api/v1/roles'
      const method = editingRole ? 'PUT' : 'POST'
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: roleName,
          description: roleDesc,
          isClientScope: roleClientScope,
          permissions: rolePerms,
        }),
      })
      if (!res.ok) {
        const e = await res.json().catch(() => ({}))
        throw new Error(e.message || 'Gagal menyimpan role')
      }
      return res.json()
    },
    onSuccess: () => {
      toast.success(editingRole ? 'Role & hak akses diperbarui' : 'Role baru ditambahkan')
      setRoleModalOpen(false)
      qc.invalidateQueries({ queryKey: ['roles'] })
      qc.invalidateQueries({ queryKey: ['users'] })
      qc.invalidateQueries({ queryKey: ['auth-me'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const deleteRoleMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/v1/roles/${id}`, { method: 'DELETE' })
      if (!res.ok) {
        const e = await res.json().catch(() => ({}))
        throw new Error(e.message || 'Gagal menghapus role')
      }
    },
    onSuccess: () => {
      toast.success('Role dihapus')
      setDeleteRoleTarget(null)
      qc.invalidateQueries({ queryKey: ['roles'] })
    },
    onError: (err: Error) => {
      toast.error(err.message)
      setDeleteRoleTarget(null)
    },
  })

  const groupedPerms = permCatalog.reduce<Record<string, PermissionDef[]>>((acc, p) => {
    ;(acc[p.group] ??= []).push(p)
    return acc
  }, {})

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-[var(--border)] bg-[var(--card)] p-1 shadow-xs">
          {canUsers && (
            <button
              type="button"
              onClick={() => setTab('users')}
              className={`inline-flex cursor-pointer items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold ${
                tab === 'users' ? 'bg-[var(--primary)] text-white' : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              <Users className="h-3.5 w-3.5" /> Daftar User <span className="opacity-80">{users.length}</span>
            </button>
          )}
          {canRoles && (
            <button
              type="button"
              onClick={() => setTab('roles')}
              className={`inline-flex cursor-pointer items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold ${
                tab === 'roles' ? 'bg-[var(--primary)] text-white' : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              <Shield className="h-3.5 w-3.5" /> Role &amp; Hak Akses (RBAC) <span className="opacity-80">{roles.length}</span>
            </button>
          )}
        </div>

        {tab === 'users' && canUsers && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--primary-hover)]"
          >
            <Plus className="h-4 w-4" /> Tambah User
          </button>
        )}
        {tab === 'roles' && canRoles && (
          <button
            type="button"
            onClick={openCreateRole}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--primary-hover)]"
          >
            <Plus className="h-4 w-4" /> Tambah Role
          </button>
        )}
      </div>

      {tab === 'users' && canUsers && (
        <>
          <FormModal
            open={modalOpen}
            title={editingUser ? `Edit User — ${editingUser.username}` : 'Tambah Akun Pengguna'}
            subtitle={editingUser ? 'Perbarui profil, role, status aktif, atau reset password.' : 'Buat akun tim internal atau akun Client Portal sesuai role RBAC.'}
            icon={editingUser ? UserCog : UserPlus}
            onClose={() => setModalOpen(false)}
            onSubmit={(e) => {
              e.preventDefault()
              saveMutation.mutate()
            }}
            submitLabel={editingUser ? 'Simpan Perubahan' : 'Simpan'}
            isPending={saveMutation.isPending}
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-semibold">Username</label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  disabled={Boolean(editingUser)}
                  required
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold">
                  {editingUser ? 'Password Baru (Opsional)' : 'Password'}
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={editingUser ? 'Kosongkan jika tidak diubah' : ''}
                  required={!editingUser}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                />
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
                  searchable={roles.length > 6}
                  options={roles.map((r) => ({
                    value: r.name,
                    label: r.isClientScope ? `${r.name} (Portal)` : r.name,
                  }))}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold">Email</label>
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm" />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold">No. WhatsApp</label>
                <input type="text" value={whatsApp} onChange={(e) => setWhatsApp(e.target.value)} placeholder="62812xxxx" className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono" />
              </div>
              {editingUser && (
                <div>
                  <label className="mb-1.5 block text-xs font-semibold">Status Akun</label>
                  <SearchableSelect
                    value={isActive ? 'active' : 'inactive'}
                    onChange={(v) => setIsActive(v === 'active')}
                    searchable={false}
                    options={[
                      { value: 'active', label: 'Aktif' },
                      { value: 'inactive', label: 'Nonaktif' },
                    ]}
                  />
                </div>
              )}
              {isSelectedClientScope && (
                <div className="space-y-2.5 sm:col-span-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold">Terikat ke Project</label>
                    <SearchableSelect
                      value={clientId || clients[0]?.id || ''}
                      onChange={setClientId}
                      options={clients.map((c) => ({ value: c.id, label: `${c.name} (${c.code})` }))}
                    />
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--muted-foreground)]">
                    <input type="checkbox" checked={syncToClient} onChange={(e) => setSyncToClient(e.target.checked)} />
                    Sinkronkan Email &amp; No. WhatsApp ini ke PIC Utama Master Project
                  </label>
                </div>
              )}
            </div>
          </FormModal>

          <FormModal
            open={Boolean(deleteTarget)}
            title="Hapus User"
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
            <p className="text-sm">
              Yakin ingin menghapus akun <strong>{deleteTarget?.fullName}</strong> (<code>{deleteTarget?.username}</code>)?
            </p>
          </FormModal>

          {isLoading ? (
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] px-5 py-8 text-center text-sm text-[var(--muted-foreground)]">
              Memuat...
            </div>
          ) : (() => {
            const internalUsers = users.filter((u) => !u.isClientScope)
            const projectUsers = users.filter((u) => u.isClientScope)
            const projectGroups = projectUsers.reduce<Record<string, { label: string; code?: string; rows: UserRow[] }>>((acc, u) => {
              const key = u.clientId ?? 'unassigned'
              if (!acc[key]) {
                acc[key] = {
                  label: u.clientName ?? 'Belum Terikat Project',
                  code: u.clientCode,
                  rows: [],
                }
              }
              acc[key].rows.push(u)
              return acc
            }, {})

            const renderUserTable = (rows: UserRow[]) => (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[var(--border)] bg-[var(--muted)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                    <tr>
                      <th className="px-5 py-3">Username</th>
                      <th className="px-5 py-3">Nama Lengkap</th>
                      <th className="px-5 py-3">Email</th>
                      <th className="px-5 py-3">WhatsApp</th>
                      <th className="px-5 py-3">Role</th>
                      <th className="px-5 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {rows.map((u) => (
                      <tr key={u.id} className="hover:bg-[var(--surface)]">
                        <td className="px-5 py-3 font-mono text-xs font-semibold">{u.username}</td>
                        <td className="px-5 py-3 font-medium">{u.fullName}</td>
                        <td className="px-5 py-3 text-xs text-[var(--muted-foreground)]">{u.email || '-'}</td>
                        <td className="px-5 py-3 font-mono text-xs text-[var(--muted-foreground)]">{u.whatsApp || '-'}</td>
                        <td className="px-5 py-3">
                          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">{u.role}</span>
                        </td>
                        <td className="px-5 py-3">
                          <div className="flex flex-wrap items-center gap-1">
                            <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${u.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
                              {u.isActive ? 'Aktif' : 'Nonaktif'}
                            </span>
                            {u.emailConfirmed === false && (
                              <span className="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                                Menunggu Email
                              </span>
                            )}
                            {u.mfaEnabled && (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
                                <ShieldCheck className="h-3 w-3" /> MFA
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-5 py-3 text-right">
                          <div className="inline-flex gap-1.5">
                            {u.email && (u.emailConfirmed === false || !u.mfaEnabled) && (
                              <button
                                type="button"
                                onClick={() => resendConfirmMutation.mutate(u.id)}
                                className="cursor-pointer rounded-lg border border-[var(--border)] p-1.5 text-slate-600 hover:text-blue-600"
                                title="Kirim Email Aktivasi & Setup MFA"
                              >
                                <Mail className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {u.mfaEnabled && (
                              <button
                                type="button"
                                onClick={() => resetMfaMutation.mutate(u.id)}
                                className="cursor-pointer rounded-lg border border-[var(--border)] p-1.5 text-slate-600 hover:text-amber-600"
                                title="Reset MFA User"
                              >
                                <ShieldOff className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button type="button" onClick={() => openEdit(u)} className="cursor-pointer rounded-lg border border-[var(--border)] p-1.5 text-slate-600 hover:text-[var(--primary)]" title="Edit">
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button type="button" onClick={() => setDeleteTarget(u)} className="cursor-pointer rounded-lg border border-[var(--border)] p-1.5 text-slate-600 hover:text-[var(--destructive)]" title="Hapus">
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )

            return (
              <div className="space-y-5">
                {/* Internal eProperty */}
                <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-xs">
                  <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--surface)] px-5 py-3">
                    <div className="flex items-center gap-2">
                      <Users className="h-4 w-4 text-[var(--primary)]" />
                      <span className="text-xs font-bold uppercase tracking-wider text-[var(--foreground)]">Internal eProperty</span>
                    </div>
                    <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700">
                      {internalUsers.length} user
                    </span>
                  </div>
                  {internalUsers.length === 0 ? (
                    <div className="px-5 py-6 text-center text-xs text-[var(--muted-foreground)]">Belum ada user internal.</div>
                  ) : renderUserTable(internalUsers)}
                </div>

                {/* User per Project */}
                <div className="space-y-4">
                  <div className="flex items-center gap-2 px-1">
                    <Building2 className="h-4 w-4 text-[var(--primary)]" />
                    <span className="text-xs font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                      User per Project ({Object.keys(projectGroups).length} project · {projectUsers.length} user)
                    </span>
                  </div>
                  {Object.keys(projectGroups).length === 0 ? (
                    <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] px-5 py-6 text-center text-xs text-[var(--muted-foreground)]">
                      Belum ada user portal project.
                    </div>
                  ) : (
                    Object.entries(projectGroups).map(([key, grp]) => (
                      <div key={key} className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-xs">
                        <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--surface)] px-5 py-3">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-[var(--foreground)]">{grp.label}</span>
                            {grp.code && (
                              <span className="rounded-md bg-slate-200/70 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-700">{grp.code}</span>
                            )}
                          </div>
                          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                            {grp.rows.length} user
                          </span>
                        </div>
                        {renderUserTable(grp.rows)}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )
          })()}
        </>
      )}

      {tab === 'roles' && canRoles && (
        <>
          <FormModal
            open={roleModalOpen}
            title={editingRole ? `Edit Role — ${editingRole.name}` : 'Tambah Role Baru'}
            subtitle="Tentukan nama role, scope data, dan hak akses (permissions) per fitur."
            icon={Shield}
            size="lg"
            onClose={() => setRoleModalOpen(false)}
            onSubmit={(e) => {
              e.preventDefault()
              saveRoleMutation.mutate()
            }}
            submitLabel={editingRole ? 'Simpan Perubahan' : 'Simpan Role'}
            isPending={saveRoleMutation.isPending}
          >
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold">Nama Role</label>
                  <input
                    type="text"
                    value={roleName}
                    onChange={(e) => setRoleName(e.target.value)}
                    disabled={Boolean(editingRole?.isSystem)}
                    required
                    placeholder="Contoh: QA Tester"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm disabled:bg-slate-100 disabled:text-slate-500"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold">Deskripsi</label>
                  <input
                    type="text"
                    value={roleDesc}
                    onChange={(e) => setRoleDesc(e.target.value)}
                    placeholder="Ringkasan tanggung jawab role ini..."
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                  />
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-xs">
                <input
                  type="checkbox"
                  checked={roleClientScope}
                  disabled={Boolean(editingRole?.isSystem)}
                  onChange={(e) => setRoleClientScope(e.target.checked)}
                />
                <span>
                  <strong>Client Portal Scope</strong> — user dengan role ini hanya melihat tiket milik Client-nya sendiri (tidak masuk daftar Assignee internal).
                </span>
              </label>

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-[var(--muted-foreground)]">Matriks Hak Akses ({rolePerms.length}/{permCatalog.length})</span>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setRolePerms(permCatalog.map((p) => p.key))} className="cursor-pointer text-[11px] font-semibold text-[var(--primary)] hover:underline">
                      Pilih Semua
                    </button>
                    <button type="button" onClick={() => setRolePerms([])} className="cursor-pointer text-[11px] font-semibold text-slate-500 hover:underline">
                      Kosongkan
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {Object.entries(groupedPerms).map(([group, defs]) => (
                    <div key={group} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
                      <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">{group}</div>
                      <div className="space-y-1.5">
                        {defs.map((p) => {
                          const lockedAdminPerm = editingRole?.name === 'Super User' && (p.key === 'role.manage' || p.key === 'user.manage')
                          return (
                            <label key={p.key} className="flex cursor-pointer items-center gap-2 text-xs">
                              <input
                                type="checkbox"
                                checked={rolePerms.includes(p.key)}
                                disabled={lockedAdminPerm}
                                onChange={() => togglePerm(p.key)}
                              />
                              <span>{p.label}</span>
                            </label>
                          )
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </FormModal>

          <FormModal
            open={Boolean(deleteRoleTarget)}
            title="Hapus Role"
            icon={Trash2}
            size="sm"
            onClose={() => setDeleteRoleTarget(null)}
            onSubmit={(e) => {
              e.preventDefault()
              if (deleteRoleTarget) deleteRoleMutation.mutate(deleteRoleTarget.id)
            }}
            submitLabel="Hapus"
            isPending={deleteRoleMutation.isPending}
          >
            <p className="text-sm">
              Yakin ingin menghapus role <strong>{deleteRoleTarget?.name}</strong>?
            </p>
          </FormModal>

          <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border)] bg-[var(--muted)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                  <tr>
                    <th className="px-5 py-3">Role</th>
                    <th className="px-5 py-3">Deskripsi</th>
                    <th className="px-5 py-3">Scope</th>
                    <th className="px-5 py-3">Hak Akses</th>
                    <th className="px-5 py-3">User</th>
                    <th className="px-5 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {rolesLoading ? (
                    <tr><td colSpan={6} className="px-5 py-8 text-center text-[var(--muted-foreground)]">Memuat...</td></tr>
                  ) : roles.map((r) => (
                    <tr key={r.id} className="hover:bg-[var(--surface)]">
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold">{r.name}</span>
                          {r.isSystem && (
                            <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700">System</span>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-3 text-xs text-[var(--muted-foreground)]">{r.description || '-'}</td>
                      <td className="px-5 py-3">
                        <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${r.isClientScope ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-700'}`}>
                          {r.isClientScope ? 'Client Portal' : 'Internal Tim'}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-xs text-[var(--muted-foreground)]">
                        {r.permissions?.length ?? 0} izin aktif
                      </td>
                      <td className="px-5 py-3 text-xs font-semibold">{r.userCount ?? 0}</td>
                      <td className="px-5 py-3 text-right">
                        <div className="inline-flex gap-1.5">
                          <button type="button" onClick={() => openEditRole(r)} className="cursor-pointer rounded-lg border border-[var(--border)] p-1.5 text-slate-600 hover:text-[var(--primary)]" title="Edit Role & Hak Akses">
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          {r.name !== 'Super User' && (
                            <button
                              type="button"
                              disabled={(r.userCount ?? 0) > 0}
                              onClick={() => setDeleteRoleTarget(r)}
                              className="cursor-pointer rounded-lg border border-[var(--border)] p-1.5 text-slate-600 hover:text-[var(--destructive)] disabled:cursor-not-allowed disabled:opacity-40"
                              title={(r.userCount ?? 0) > 0 ? 'Role masih digunakan oleh user aktif' : 'Hapus Role'}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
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
        </>
      )}
    </div>
  )
}
