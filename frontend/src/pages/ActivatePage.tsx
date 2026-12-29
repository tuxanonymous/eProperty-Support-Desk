import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import { QRCodeSVG } from 'qrcode.react'
import { Check, CheckCircle2, Copy, ShieldCheck, X } from 'lucide-react'
import { toast } from 'sonner'
import { evaluatePassword } from '@/shared/lib/passwordPolicy'

interface ActivateInfo {
  username: string
  fullName: string
  email: string
  emailConfirmed: boolean
  mfaEnabled: boolean
  mfaSecret: string
  otpAuthUri: string
}

export default function ActivatePage() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [enableMfa, setEnableMfa] = useState(false)
  const [totpCode, setTotpCode] = useState('')
  const [done, setDone] = useState(false)

  const pwdEval = evaluatePassword(newPassword)
  const hasNewPassword = newPassword.length > 0
  const passwordsMatch = newPassword === confirmPassword
  const passwordValidOrEmpty = !hasNewPassword || (pwdEval.isValid && passwordsMatch)

  const { data: info, isLoading, error } = useQuery<ActivateInfo>({
    queryKey: ['activate-info', token],
    enabled: Boolean(token),
    retry: false,
    queryFn: async () => {
      const res = await fetch(`/api/v1/auth/activate-info?token=${encodeURIComponent(token)}`)
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.message || 'Token aktivasi tidak valid')
      return json
    },
  })

  const activateMutation = useMutation({
    mutationFn: async () => {
      if (hasNewPassword && !pwdEval.isValid) {
        throw new Error('Password baru belum memenuhi syarat keamanan (minimal 8 karakter, huruf besar, huruf kecil, angka, dan simbol).')
      }
      if (hasNewPassword && !passwordsMatch) {
        throw new Error('Konfirmasi password baru tidak sama.')
      }
      if (enableMfa && totpCode.trim().length !== 6) {
        throw new Error('Masukkan kode 6 digit dari Authenticator App untuk mengaktifkan MFA.')
      }
      const res = await fetch('/api/v1/auth/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          newPassword: newPassword.trim() || null,
          enableMfa,
          totpCode: enableMfa ? totpCode.trim() : null,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.message || 'Aktivasi gagal')
      return json
    },
    onSuccess: (d) => {
      toast.success(d.message || 'Akun aktif')
      setDone(true)
    },
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--surface)] p-4">
      <div className="w-full max-w-lg rounded-2xl border border-[var(--border)] bg-[var(--card)] p-8 shadow-sm">
        <div className="mb-6 space-y-1">
          <img src="/logo-eproperty-dark.png" alt="eProperty" className="h-8 w-auto object-contain" />
          <h1 className="pt-1 text-base font-bold tracking-tight">Aktivasi Akun</h1>
          <p className="text-xs text-[var(--muted-foreground)]">eProperty Support Desk</p>
        </div>

        {!token ? (
          <div className="rounded-xl bg-rose-50 p-4 text-xs text-rose-700">Token aktivasi tidak ditemukan di URL.</div>
        ) : isLoading ? (
          <div className="py-8 text-center text-sm text-[var(--muted-foreground)]">Memverifikasi tautan aktivasi...</div>
        ) : error ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-rose-50 p-4 text-xs text-rose-700">{(error as Error).message}</div>
            <Link to="/" className="inline-block text-xs font-semibold text-[var(--primary)] hover:underline">
              Kembali ke halaman Login
            </Link>
          </div>
        ) : done ? (
          <div className="space-y-4 text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600" />
            <div className="text-sm font-bold">
              {enableMfa ? 'Email Terkonfirmasi & MFA Aktif' : 'Email Terkonfirmasi & Akun Aktif'}
            </div>
            <p className="text-xs text-[var(--muted-foreground)]">
              {enableMfa ? (
                <>Akun <strong>{info?.username}</strong> siap digunakan. Gunakan username, password, dan kode 6 digit Authenticator saat login.</>
              ) : (
                <>Akun <strong>{info?.username}</strong> siap digunakan. Anda dapat langsung login menggunakan username dan password. MFA dapat diaktifkan kapan saja di menu profil.</>
              )}
            </p>
            <Link
              to="/"
              className="inline-flex rounded-xl bg-[var(--primary)] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[var(--primary-hover)]"
            >
              Lanjut ke Login
            </Link>
          </div>
        ) : info && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              activateMutation.mutate()
            }}
            className="space-y-5"
          >
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5 text-xs">
              <div><strong>Nama:</strong> {info.fullName}</div>
              <div><strong>Username:</strong> <code>{info.username}</code></div>
              <div><strong>Email:</strong> {info.email}</div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1.5 block text-xs font-semibold">Password Baru (Opsional)</label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Kosongkan jika tetap memakai password dari Admin"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                />
              </div>

              {hasNewPassword && (
                <>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold">Konfirmasi Password Baru</label>
                    <input
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Ulangi password baru"
                      required
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-xs">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                      Syarat Password
                    </div>
                    {pwdEval.checks.map((c) => (
                      <div key={c.key} className={`flex items-center gap-1.5 ${c.met ? 'text-emerald-700' : 'text-slate-500'}`}>
                        {c.met ? <Check className="h-3.5 w-3.5 shrink-0" /> : <X className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
                        <span>{c.label}</span>
                      </div>
                    ))}
                    <div className={`flex items-center gap-1.5 ${passwordsMatch ? 'text-emerald-700' : 'text-rose-600'}`}>
                      {passwordsMatch ? <Check className="h-3.5 w-3.5 shrink-0" /> : <X className="h-3.5 w-3.5 shrink-0" />}
                      <span>Konfirmasi password cocok</span>
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={enableMfa}
                  onChange={(e) => setEnableMfa(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[var(--primary)]"
                />
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold">
                    <ShieldCheck className="h-4 w-4 text-[var(--primary)]" />
                    Aktifkan MFA / Authenticator App (Opsional)
                  </div>
                  <p className="text-[11px] text-[var(--muted-foreground)]">
                    Biarkan tidak dicentang jika ingin langsung konfirmasi email dan login tanpa kode Authenticator.
                  </p>
                </div>
              </label>

              {enableMfa && (
                <div className="space-y-3 border-t border-[var(--border)] pt-3">
                  <p className="text-[11px] text-[var(--muted-foreground)]">
                    Buka <strong>Google Authenticator</strong> atau <strong>Microsoft Authenticator</strong>, lalu scan QR code berikut:
                  </p>
                  <div className="flex justify-center rounded-xl bg-white p-4">
                    <QRCodeSVG value={info.otpAuthUri} size={168} />
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-white px-3 py-2 text-[11px]">
                    <span className="truncate font-mono">{info.mfaSecret}</span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(info.mfaSecret)
                        toast.success('Secret key disalin')
                      }}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-semibold text-[var(--primary)]"
                    >
                      <Copy className="h-3 w-3" /> Salin
                    </button>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold">Masukkan Kode 6 Digit Authenticator</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value)}
                      placeholder="123456"
                      required={enableMfa}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-center font-mono text-base tracking-[0.35em]"
                    />
                  </div>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={activateMutation.isPending || !passwordValidOrEmpty}
              className="w-full cursor-pointer rounded-xl bg-[var(--primary)] py-2.5 text-sm font-semibold text-white hover:bg-[var(--primary-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {activateMutation.isPending
                ? 'Mengaktifkan...'
                : enableMfa
                  ? 'Konfirmasi Email & Aktifkan MFA'
                  : 'Konfirmasi Email & Aktifkan Akun'}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
