import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Search, X } from 'lucide-react'

export interface SelectOption {
  value: string
  label: string
  description?: string
  badge?: string
  disabled?: boolean
}

interface SearchableSelectProps {
  value: string
  onChange: (value: string) => void
  options: SelectOption[]
  placeholder?: string
  searchPlaceholder?: string
  searchable?: boolean
  emptyMessage?: string
  disabled?: boolean
  required?: boolean
  ariaLabel?: string
  size?: 'sm' | 'md'
  className?: string
}

interface PopoverCoords {
  left: number
  width: number
  top?: number
  bottom?: number
}

function computePopoverCoords(trigger: HTMLElement): PopoverCoords {
  const rect = trigger.getBoundingClientRect()
  const width = Math.min(Math.max(rect.width, 300), window.innerWidth - 24)
  const left = Math.min(rect.left, Math.max(12, window.innerWidth - width - 12))
  const spaceBelow = window.innerHeight - rect.bottom
  const spaceAbove = rect.top
  const placeAbove = spaceBelow < 260 && spaceAbove > spaceBelow

  if (placeAbove) {
    return { left, width, bottom: window.innerHeight - rect.top + 6 }
  }
  return { left, width, top: rect.bottom + 6 }
}

export function SearchableSelect({
  value,
  onChange,
  options,
  placeholder = 'Pilih opsi',
  searchPlaceholder = 'Cari pilihan...',
  searchable = true,
  emptyMessage = 'Tidak ada pilihan yang cocok.',
  disabled = false,
  required = false,
  ariaLabel,
  size = 'md',
  className = '',
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [coords, setCoords] = useState<PopoverCoords>({ left: 12, width: 240, top: 0 })

  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value],
  )

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!searchable || !q) return options
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        opt.value.toLowerCase().includes(q) ||
        (opt.badge?.toLowerCase().includes(q) ?? false) ||
        (opt.description?.toLowerCase().includes(q) ?? false),
    )
  }, [options, query, searchable])

  const safeActiveIndex =
    filteredOptions.length > 0 ? Math.min(activeIndex, filteredOptions.length - 1) : -1

  const openPopover = () => {
    if (disabled || !triggerRef.current) return
    setCoords(computePopoverCoords(triggerRef.current))
    setQuery('')
    const selectedIdx = options.findIndex((opt) => opt.value === value)
    setActiveIndex(selectedIdx >= 0 ? selectedIdx : 0)
    setOpen(true)
  }

  const closePopover = (restoreFocus = false) => {
    setOpen(false)
    if (restoreFocus) {
      triggerRef.current?.focus()
    }
  }

  const selectOption = (nextValue: string) => {
    onChange(nextValue)
    closePopover(true)
  }

  useEffect(() => {
    if (!open) return

    if (searchable) {
      const raf = window.requestAnimationFrame(() => {
        searchInputRef.current?.focus()
      })
      return () => window.cancelAnimationFrame(raf)
    }
  }, [open, searchable])

  useEffect(() => {
    if (!open) return

    const updatePosition = () => {
      if (triggerRef.current) {
        setCoords(computePopoverCoords(triggerRef.current))
      }
    }

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null
      if (
        target &&
        !triggerRef.current?.contains(target) &&
        !popoverRef.current?.contains(target)
      ) {
        setOpen(false)
      }
    }

    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    document.addEventListener('mousedown', handleMouseDown)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
      document.removeEventListener('mousedown', handleMouseDown)
    }
  }, [open])

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        openPopover()
      }
      return
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((prev) =>
        filteredOptions.length > 0 ? Math.min(prev + 1, filteredOptions.length - 1) : 0,
      )
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((prev) => Math.max(prev - 1, 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (
        safeActiveIndex >= 0 &&
        filteredOptions[safeActiveIndex] &&
        !filteredOptions[safeActiveIndex].disabled
      ) {
        selectOption(filteredOptions[safeActiveIndex].value)
      }
    } else if (event.key === 'Escape') {
      event.preventDefault()
      closePopover(true)
    }
  }

  const sizeClass = size === 'sm' ? 'px-3 py-1.5 text-xs' : 'px-3 py-2 text-sm'

  return (
    <div className={`relative ${className}`}>
      {required && (
        <input
          tabIndex={-1}
          aria-hidden="true"
          required
          value={value}
          onChange={() => {}}
          className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
        />
      )}

      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => (open ? closePopover(false) : openPopover())}
        onKeyDown={handleKeyDown}
        className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-slate-300/90 bg-white text-left transition-all hover:border-slate-400 focus:border-[var(--primary)] focus:ring-2 focus:ring-blue-100 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 ${sizeClass}`}
      >
        <span className="flex min-w-0 items-center gap-2">
          {selectedOption ? (
            <>
              <span className="whitespace-normal break-words text-left font-medium leading-snug text-slate-900">{selectedOption.label}</span>
              {selectedOption.badge && (
                <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                  {selectedOption.badge}
                </span>
              )}
            </>
          ) : (
            <span className="truncate text-[var(--muted-foreground)]">{placeholder}</span>
          )}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-slate-500 transition-transform duration-150 ${
            open ? 'rotate-180 text-[var(--primary)]' : ''
          }`}
        />
      </button>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            onKeyDown={handleKeyDown}
            style={{
              left: coords.left,
              width: coords.width,
              top: coords.top,
              bottom: coords.bottom,
            }}
            className="fixed z-[110] rounded-2xl border border-slate-200/90 bg-white/95 p-1.5 text-slate-900 shadow-[0_20px_48px_-12px_rgba(11,31,68,0.22)] ring-1 ring-slate-900/5 backdrop-blur-2xl"
          >
            {searchable && (
              <div className="relative mb-1.5 border-b border-slate-100 pb-1.5">
                <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value)
                    setActiveIndex(0)
                  }}
                  placeholder={searchPlaceholder}
                  aria-label={searchPlaceholder}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/80 py-1.5 pr-7 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[var(--primary)] focus:bg-white focus:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Hapus pencarian pilihan"
                    onClick={() => {
                      setQuery('')
                      setActiveIndex(0)
                      searchInputRef.current?.focus()
                    }}
                    className="absolute top-2 right-2 cursor-pointer rounded p-0.5 text-slate-400 hover:bg-slate-200/60 hover:text-slate-700"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            )}

            <div
              role="listbox"
              aria-label={ariaLabel ?? placeholder}
              className="max-h-60 space-y-0.5 overflow-y-auto"
            >
              {filteredOptions.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-[var(--muted-foreground)]">
                  {emptyMessage}
                </div>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const isSelected = opt.value === value
                  const isHighlighted = idx === safeActiveIndex
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      disabled={opt.disabled}
                      aria-selected={isSelected}
                      onMouseEnter={() => !opt.disabled && setActiveIndex(idx)}
                      onClick={() => !opt.disabled && selectOption(opt.value)}
                      className={`flex w-full items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left transition-colors ${
                        opt.disabled
                          ? 'cursor-not-allowed text-slate-400 opacity-50'
                          : isSelected
                            ? 'cursor-pointer bg-blue-50 text-[#1d4ed8]'
                            : isHighlighted
                              ? 'cursor-pointer bg-slate-100/90 text-slate-900'
                              : 'cursor-pointer text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="whitespace-normal break-words text-xs font-semibold leading-snug">{opt.label}</span>
                          {opt.badge && (
                            <span
                              className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                isSelected
                                  ? 'bg-blue-100 text-[#1d4ed8]'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {opt.badge}
                            </span>
                          )}
                        </span>
                        {opt.description && (
                          <span className="mt-0.5 block truncate text-[11px] text-[var(--muted-foreground)]">
                            {opt.description}
                          </span>
                        )}
                      </span>
                      {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--primary)]" />}
                    </button>
                  )
                })
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
