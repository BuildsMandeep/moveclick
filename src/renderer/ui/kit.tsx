// Small building blocks shared by every screen.

import { useEffect, useId, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { errorText } from '../lib/errors'
import type { Tone } from '../lib/format'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'confirm'

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-pointer text-pointer-ink hover:brightness-110 disabled:brightness-100',
  secondary: 'bg-surface text-ink border border-line hover:bg-sunken',
  ghost: 'text-ink hover:bg-sunken',
  danger: 'bg-surface text-danger border border-line hover:bg-danger-soft hover:border-danger/40',
  confirm: 'bg-confirm-strong text-white hover:brightness-110 dark:text-[#2a1d00]'
}

export function Button({
  variant = 'secondary',
  size = 'md',
  className = '',
  busy,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md'; busy?: boolean }) {
  const pad = size === 'sm' ? 'h-7 px-2.5 text-[13px]' : 'h-9 px-3.5'
  return (
    <button
      type="button"
      {...rest}
      disabled={rest.disabled || busy}
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-[background-color,filter] disabled:cursor-not-allowed disabled:opacity-50 ${pad} ${VARIANTS[variant]} ${className}`}
    >
      {busy && <Spinner />}
      {children}
    </button>
  )
}

export function Spinner({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={`size-3.5 animate-spin ${className}`} aria-hidden>
      <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeOpacity=".25" strokeWidth="2" />
      <path d="M14 8a6 6 0 0 0-6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

const TONE_DOT: Record<Tone, string> = {
  neutral: 'bg-muted/60',
  pointer: 'bg-pointer',
  confirm: 'bg-confirm-strong',
  ok: 'bg-ok',
  danger: 'bg-danger'
}
const TONE_PILL: Record<Tone, string> = {
  neutral: 'bg-sunken text-muted',
  pointer: 'bg-pointer-soft text-pointer',
  confirm: 'bg-confirm-soft text-confirm',
  ok: 'bg-ok-soft text-ok',
  danger: 'bg-danger-soft text-danger'
}

export function Dot({ tone, pulse }: { tone: Tone; pulse?: boolean }) {
  return <span aria-hidden className={`inline-block size-2 shrink-0 rounded-full ${TONE_DOT[tone]} ${pulse ? 'pulse' : ''}`} />
}

export function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${TONE_PILL[tone]}`}>{children}</span>
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-xl border border-line-soft bg-surface shadow-card ${className}`}>{children}</section>
}

/** A message box. `tone` picks the colour; `action` sits on the right. */
export function Callout({ tone, title, children, action }: { tone: Tone; title?: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={`flex items-start gap-3 rounded-lg px-3.5 py-3 ${TONE_PILL[tone]}`} role={tone === 'danger' ? 'alert' : 'status'}>
      <div className="min-w-0 flex-1 text-[13px] leading-snug">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={title ? 'mt-0.5 text-ink/80' : 'text-ink/85'}>{children}</div>}
      </div>
      {action}
    </div>
  )
}

export function PageHeader({ title, children, actions }: { title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex items-end justify-between gap-4">
      <div>
        <h1 className="text-[22px] leading-tight font-semibold tracking-[-0.01em]">{title}</h1>
        {children && <p className="mt-1 max-w-[60ch] text-muted">{children}</p>}
      </div>
      {actions && <div className="flex gap-2">{actions}</div>}
    </header>
  )
}

/** A labelled row in a settings form. */
export function Field({ label, hint, children, htmlFor }: { label: string; hint?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="grid grid-cols-[minmax(0,220px)_minmax(0,1fr)] items-start gap-x-8 gap-y-1 py-4 first:pt-0 last:pb-0">
      <div className="pt-2">
        <label htmlFor={htmlFor} className="font-medium">
          {label}
        </label>
        {hint && <p className="mt-0.5 text-[13px] text-muted">{hint}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

const inputBase =
  'h-9 rounded-lg border border-line bg-surface px-3 text-ink placeholder:text-muted/70 focus:border-pointer focus:outline-none focus:ring-2 focus:ring-pointer/25 disabled:opacity-60'
export const inputClass = `${inputBase} w-full`

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative mt-1.5 inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${checked ? 'bg-pointer' : 'bg-line'}`}
    >
      <span className={`inline-block size-[18px] rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-[18px]' : 'translate-x-[2px]'}`} />
    </button>
  )
}

/**
 * A number input that saves when the user leaves it or presses Return, and only if the value is a
 * whole number inside [min, max]. Otherwise it shows why and keeps the last saved value.
 */
export function NumberField({
  value,
  min,
  max,
  unit,
  onCommit,
  id
}: {
  value: number
  min: number
  max: number
  unit?: string
  onCommit: (v: number) => Promise<void>
  id?: string
}) {
  const [text, setText] = useState(String(value))
  const [problem, setProblem] = useState<string>()
  useEffect(() => setText(String(value)), [value])

  const commit = async (): Promise<void> => {
    const n = Number(text.trim())
    if (!Number.isInteger(n) || n < min || n > max) {
      setProblem(`Enter a whole number from ${min} to ${max}.`)
      return
    }
    setProblem(undefined)
    if (n === value) return
    try {
      await onCommit(n)
    } catch (e) {
      setProblem(errorText(e))
      setText(String(value))
    }
  }

  return (
    <div>
      <div className="flex items-center gap-2">
        <input
          id={id}
          inputMode="numeric"
          className={`${inputBase} w-28 tabular-nums`}
          value={text}
          aria-invalid={!!problem}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
        />
        {unit && <span className="text-muted">{unit}</span>}
      </div>
      {problem && <p className="mt-1.5 text-[13px] text-danger">{problem}</p>}
    </div>
  )
}

/** Tabs inside a page. */
export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { id: T; label: string; badge?: ReactNode }[] }) {
  const id = useId()
  return (
    <div role="tablist" aria-label="Sections" className="mb-6 flex gap-1 border-b border-line">
      {items.map((it) => (
        <button
          key={it.id}
          id={`${id}-${it.id}`}
          type="button"
          role="tab"
          aria-selected={value === it.id}
          onClick={() => onChange(it.id)}
          className={`-mb-px inline-flex items-center gap-2 border-b-2 px-3 pt-1 pb-2.5 font-medium transition-colors ${
            value === it.id ? 'border-pointer text-ink' : 'border-transparent text-muted hover:text-ink'
          }`}
        >
          {it.label}
          {it.badge}
        </button>
      ))}
    </div>
  )
}

/** Runs an async action, tracking busy state and its error message. */
export function useAction<A extends unknown[]>(fn: (...args: A) => Promise<unknown>) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const run = async (...args: A): Promise<boolean> => {
    setBusy(true)
    setError(undefined)
    try {
      await fn(...args)
      return true
    } catch (e) {
      setError(errorText(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  return { run, busy, error, setError }
}
