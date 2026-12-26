import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

/**
 * Confirmação em faixa (parar, apagar ou voltar): foco vai para Cancelar, Esc cancela.
 * `extra` traz outras escolhas entre a confirmação e Cancelar. `busy`: a ação roda; nada reage.
 */
export function ConfirmBar({
  label,
  confirmLabel,
  onConfirm,
  onCancel,
  extra,
  busy = false,
  children,
}: {
  label: string
  confirmLabel: string
  onConfirm: () => void
  onCancel: () => void
  extra?: ReactNode
  busy?: boolean
  children: ReactNode
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  // Lido no render: o cleanup de outra confirmação que fecha no mesmo commit move o foco antes do efeito.
  const [from] = useState(() => document.activeElement as HTMLElement | null)
  useEffect(() => {
    cancel.current?.focus()
    return () => {
      if (from?.isConnected) from.focus()
    }
  }, [from])
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return
    e.stopPropagation()
    if (!busy) onCancel()
  }
  return (
    <div className="term-confirm" role="alertdialog" aria-label={label} onKeyDown={onKeyDown}>
      <span>{children}</span>
      <button
        type="button"
        className="primary"
        aria-disabled={busy || undefined}
        onClick={busy ? undefined : onConfirm}
      >
        {confirmLabel}
      </button>
      {extra}
      <button
        ref={cancel}
        type="button"
        className="ghost"
        aria-disabled={busy || undefined}
        onClick={busy ? undefined : onCancel}
      >
        Cancelar
      </button>
    </div>
  )
}
