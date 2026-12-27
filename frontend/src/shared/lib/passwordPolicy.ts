export interface PasswordCheckItem {
  key: string
  label: string
  met: boolean
}

export function evaluatePassword(password: string): {
  checks: PasswordCheckItem[]
  isValid: boolean
} {
  const checks: PasswordCheckItem[] = [
    { key: 'length', label: 'Minimal 8 karakter', met: password.length >= 8 },
    { key: 'upper', label: 'Minimal 1 huruf besar (A-Z)', met: /[A-Z]/.test(password) },
    { key: 'lower', label: 'Minimal 1 huruf kecil (a-z)', met: /[a-z]/.test(password) },
    { key: 'digit', label: 'Minimal 1 angka (0-9)', met: /\d/.test(password) },
    { key: 'symbol', label: 'Minimal 1 simbol (!@#$%...)', met: /[^A-Za-z0-9]/.test(password) },
  ]
  return {
    checks,
    isValid: checks.every((c) => c.met),
  }
}
