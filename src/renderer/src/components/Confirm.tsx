import { useEffect, useRef } from 'react'

/** Caixa de confirmação própria: foco em Cancelar, Esc cancela. */
export function Confirm({
  title,
  body,
  confirmLabel,
  cancelLabel,
  danger,
  fixed,
  onConfirm,
  onCancel,
}: {
  title: string
  body: string
  confirmLabel: string
  cancelLabel: string
  danger?: boolean
  /** Fora da página (posição na janela): para a pergunta de sair com alteração. */
  fixed?: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const from = document.activeElement as HTMLElement | null
    cancel.current?.focus()
    // Ao fechar, o foco volta ao que abriu a pergunta (se ele ainda existe).
    return () => {
      if (from?.isConnected) from.focus()
    }
  }, [])
  return (
    <div
      className={`tm-confirm${fixed ? ' fixed' : ''}`}
      role="alertdialog"
      aria-labelledby="tm-confirm-t"
      aria-describedby="tm-confirm-d"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        onCancel()
      }}
    >
      <h3 id="tm-confirm-t">{title}</h3>
      <p id="tm-confirm-d">{body}</p>
      <div className="tm-acts">
        <button ref={cancel} type="button" className="tm-btn" onClick={onCancel}>
          {cancelLabel}
        </button>
        <button
          type="button"
          className={`tm-btn solid${danger ? ' danger' : ''}`}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  )
}
