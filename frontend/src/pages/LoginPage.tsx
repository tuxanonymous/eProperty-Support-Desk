import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { BrandMonogram } from '@/shared/components/BrandMonogram'

export default function LoginPage() {
  const qc = useQueryClient()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')

  const loginMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      })
      if (!res.ok) throw new Error('Username atau password salah.')
      return res.json()
    },
    onSuccess: () => {
      toast.success('Login berhasil')
      qc.invalidateQueries({ queryKey: ['auth-me'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--brand-dark)] p-4">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[var(--card)] p-8 shadow-2xl">
        <div className="flex items-center gap-3">
          <BrandMonogram size={42} />
          <div>
            <h1 className="text-lg font-bold text-[var(--foreground)]">eProperty TicketDesk</h1>
            <p className="text-xs text-[var(--muted-foreground)]">Kanban Support &amp; Portal Pelaporan Issue</p>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            loginMutation.mutate()
          }}
          className="mt-6 space-y-4"
        >
          <div>
            <label className="mb-1.5 block text-xs font-semibold">Username</label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="admin / budi / sari / client"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-[var(--primary)] focus:outline-none"
              required
              autoFocus
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold">Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-[var(--primary)] focus:outline-none"
              required
            />
          </div>
          <button
            type="submit"
            disabled={loginMutation.isPending}
            className="w-full cursor-pointer rounded-xl bg-[var(--primary)] py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[var(--primary-hover)] disabled:opacity-50"
          >
            {loginMutation.isPending ? 'Memverifikasi...' : 'Masuk'}
          </button>
        </form>

        <div className="mt-5 space-y-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-[11px] text-[var(--muted-foreground)]">
          <div><strong>Admin:</strong> <code>admin</code> / <code>Admin@123!</code></div>
          <div><strong>Support / Dev:</strong> <code>budi</code> / <code>Support@123!</code> · <code>sari</code> / <code>Dev@123!</code></div>
          <div><strong>Client Portal:</strong> <code>client</code> / <code>Client@123!</code></div>
        </div>
      </div>
    </div>
  )
}
