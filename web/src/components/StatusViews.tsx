import { type ReactNode, useEffect, useState } from 'react'
import type { ApiError } from '../lib/api'

export function Skeleton({ lines = 3, label }: { lines?: number; label: string }) {
  return (
    <div className="skeleton" aria-busy="true">
      <span className="visually-hidden">{label}…</span>
      {Array.from({ length: lines }, (_, index) => (
        // Placeholder bars have no identity of their own, so the index is the right key.
        // biome-ignore lint/suspicious/noArrayIndexKey: static placeholder list
        <div key={index} className="skeleton-bar" />
      ))}
    </div>
  )
}

/** Shows a note once something has been loading for longer than `afterMs`. */
export function SlowHint({ active, afterMs = 1500 }: { active: boolean; afterMs?: number }) {
  const [slow, setSlow] = useState(false)

  useEffect(() => {
    if (!active) {
      setSlow(false)
      return
    }
    const timer = setTimeout(() => setSlow(true), afterMs)
    return () => clearTimeout(timer)
  }, [active, afterMs])

  if (!slow) return null
  return (
    <p className="hint" role="status">
      Still loading… the server is slow to answer.
    </p>
  )
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <p className="empty-title">{title}</p>
      {children ? <p className="muted">{children}</p> : null}
    </div>
  )
}

export function ErrorState({
  title,
  error,
  onRetry,
  retrying = false,
}: {
  title: string
  error: ApiError
  onRetry?: () => void
  retrying?: boolean
}) {
  return (
    <div className="error-box" role="alert">
      <p className="error-title">{title}</p>
      <p>{error.message}</p>
      {onRetry ? (
        <button type="button" className="button secondary" onClick={onRetry} disabled={retrying}>
          {retrying ? 'Retrying…' : 'Try again'}
        </button>
      ) : null}
    </div>
  )
}
