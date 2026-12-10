import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'

/** Confirmação em faixa (parar ou apagar): foco vai para Cancelar, Esc cancela. */
export function ConfirmBar({
  label,
  confirmLabel,
  onConfirm,
  onCancel,
  children,
}: {
  label: string
  confirmLabel: string
  onConfirm: () => void
  onCancel: () => void
  children: ReactNode
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const from = document.activeElement as HTMLElement | null
    cancel.current?.focus()
    return () => {
      if (from?.isConnected) from.focus()
    }
  }, [])
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return
    e.stopPropagation()
    onCancel()
  }
  return (
    <div className="term-confirm" role="alertdialog" aria-label={label} onKeyDown={onKeyDown}>
      <span>{children}</span>
      <button type="button" className="primary" onClick={onConfirm}>
        {confirmLabel}
      </button>
      <button ref={cancel} type="button" className="ghost" onClick={onCancel}>
        Cancelar
      </button>
    </div>
  )
}
