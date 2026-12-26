import { useEffect, useId, type ComponentType, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

type ModalSize = 'sm' | 'md' | 'lg' | 'xl' | 'full'

const SIZE_CLASSES: Record<ModalSize, string> = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-3xl',
  full: 'max-w-[min(94vw,72rem)]',
}

interface FormModalProps {
  open: boolean
  title: string
  subtitle?: string
  icon?: ComponentType<{ className?: string }>
  size?: ModalSize
  onClose: () => void
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void
  submitLabel?: string
  cancelLabel?: string
  isPending?: boolean
  hideFooter?: boolean
  children: ReactNode
}

export function FormModal({
  open,
  title,
  subtitle,
  icon: Icon,
  size = 'md',
  onClose,
  onSubmit,
  submitLabel = 'Simpan',
  cancelLabel = 'Batal',
  isPending = false,
  hideFooter = false,
  children,
}: FormModalProps) {
  const titleId = useId()

  useEffect(() => {
    if (!open) return

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!event.defaultPrevented && event.key === 'Escape' && !isPending) {
        onClose()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [open, isPending, onClose])

  if (!open) return null

  const footer = !hideFooter && (
    <div className="flex items-center justify-end gap-2.5 border-t border-slate-200/80 bg-slate-50/80 px-6 py-4">
      <button
        type="button"
        disabled={isPending}
        onClick={onClose}
        className="cursor-pointer rounded-xl border border-slate-300/90 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {cancelLabel}
      </button>
      {onSubmit && (
        <button
          type="submit"
          disabled={isPending}
          className="cursor-pointer rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[var(--primary-hover)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isPending ? 'Menyimpan...' : submitLabel}
        </button>
      )}
    </div>
  )

  const body = <div className="max-h-[calc(100vh-13rem)] overflow-y-auto px-6 py-5">{children}</div>

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget && !isPending) {
          onClose()
        }
      }}
      className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
    >
      <div
        className={`w-full ${SIZE_CLASSES[size]} overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_24px_60px_-15px_rgba(11,31,68,0.28)] ring-1 ring-slate-900/5`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200/80 bg-gradient-to-r from-slate-50/90 to-white px-6 py-4">
          <div className="flex min-w-0 items-center gap-3">
            {Icon && (
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-600/10 text-[var(--primary)]">
                <Icon className="h-4 w-4" />
              </div>
            )}
            <div className="min-w-0">
              <h2 id={titleId} className="truncate text-base font-semibold text-slate-900">
                {title}
              </h2>
              {subtitle && (
                <p className="mt-0.5 truncate text-xs text-[var(--muted-foreground)]">{subtitle}</p>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={isPending}
            onClick={onClose}
            aria-label="Tutup modal"
            className="shrink-0 cursor-pointer rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {onSubmit ? (
          <form onSubmit={onSubmit}>
            {body}
            {footer}
          </form>
        ) : (
          <>
            {body}
            {footer}
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
