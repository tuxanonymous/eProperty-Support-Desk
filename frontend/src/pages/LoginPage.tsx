import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ShieldCheck } from 'lucide-react'
import { BrandMonogram } from '@/shared/components/BrandMonogram'

export default function LoginPage() {
  const qc = useQueryClient()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [mfaStep, setMfaStep] = useState(false)
  const [err, setErr] = useState('')

  const loginMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, totpCode: mfaStep ? totpCode : null }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || 'Username atau password salah')
      return data
    },
    onSuccess: (data) => {
      if (data?.requiresMfa) {
        setErr('')
        setMfaStep(true)
        return
      }
      setErr('')
      qc.invalidateQueries({ queryKey: ['auth-me'] })
    },
    onError: (e: Error) => setErr(e.message),
  })

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--surface)] p-4">
      <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--card)] p-8 shadow-sm">
        <div className="mb-6 flex items-center gap-3">
          <BrandMonogram size={42} />
          <div>
            <h1 className="text-xl font-bold tracking-tight">eProperty Support Desk</h1>
            <p className="text-xs text-[var(--muted-foreground)]">Support Ticketing &amp; Client Portal</p>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            loginMutation.mutate()
          }}
          className="space-y-4"
        >
          {err && <div className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">{err}</div>}

          {!mfaStep ? (
            <>
              <div>
                <label className="mb-1.5 block text-xs font-semibold">Username</label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-[var(--primary)] focus:outline-none"
                  placeholder="tuxdev"
                  required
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
            </>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-2 rounded-xl bg-blue-50 p-3 text-xs text-blue-800">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span>Masukkan kode 6 digit dari Authenticator App untuk akun <strong>{username}</strong>.</span>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold">Kode MFA (6 Digit)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  autoFocus
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="123456"
                  required
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-center font-mono text-base tracking-[0.35em] focus:border-[var(--primary)] focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => { setMfaStep(false); setTotpCode(''); setErr('') }}
                className="cursor-pointer text-xs font-semibold text-[var(--muted-foreground)] hover:underline"
              >
                ← Kembali ganti akun
              </button>
            </div>
          )}

          <button
            type="submit"
            disabled={loginMutation.isPending}
            className="w-full cursor-pointer rounded-xl bg-[var(--primary)] py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[var(--primary-hover)] disabled:opacity-50"
          >
            {loginMutation.isPending ? 'Memverifikasi...' : mfaStep ? 'Verifikasi MFA & Masuk' : 'Masuk'}
          </button>
        </form>

        <div className="mt-5 space-y-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-[11px] text-[var(--muted-foreground)]">
          <div><strong>Super User:</strong> <code>tuxdev</code> / <code>Admin@123!</code></div>
        </div>
      </div>
    </div>
  )
}
