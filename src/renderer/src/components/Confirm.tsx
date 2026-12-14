import { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Caixa de confirmação própria: foco em Cancelar, Tab dá a volta no diálogo, Esc cancela de qualquer
 * lugar e o foco volta a quem abriu. Fica no body: um contêiner com `container-type` viraria a
 * referência do `position: fixed` e o véu não cobriria a janela.
 */
export function Confirm({
  title,
  body,
  confirmLabel,
  cancelLabel,
  danger,
  onConfirm,
  onCancel,
}: {
  title: string
  body: string
  confirmLabel: string
  cancelLabel: string
  danger?: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const id = useId()
  const cancel = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDivElement>(null)
  const onCancelRef = useRef(onCancel)
  onCancelRef.current = onCancel
  useEffect(() => {
    const from = document.activeElement as HTMLElement | null
    cancel.current?.focus()
    // Captura na janela: roda antes dos atalhos da página atrás, que não recebem a tecla.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onCancelRef.current()
        return
      }
      if (e.key !== 'Tab' || !dialog.current) return
      const items = Array.from(dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE))
      const first = items[0]
      const last = items[items.length - 1]
      if (!first || !last) return
      const at = document.activeElement
      const outside = !dialog.current.contains(at)
      if (outside || (e.shiftKey && at === first) || (!e.shiftKey && at === last)) {
        e.preventDefault()
        const target = outside ? (cancel.current ?? first) : e.shiftKey ? last : first
        target.focus()
      }
    }
    window.addEventListener('keydown', onKey, true)
    // Ao fechar, o foco volta ao que abriu a pergunta (se ele ainda existe).
    return () => {
      window.removeEventListener('keydown', onKey, true)
      if (from?.isConnected) from.focus()
    }
  }, [])
  return createPortal(
    // O clique no véu não tira o foco do diálogo (e não cancela: a ação pede um botão).
    <div
      className="ui-scrim"
      onMouseDown={(e) => e.target === e.currentTarget && e.preventDefault()}
    >
      <div
        ref={dialog}
        className="tm-confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-t`}
        aria-describedby={`${id}-d`}
      >
        <h3 id={`${id}-t`}>{title}</h3>
        <p id={`${id}-d`}>{body}</p>
        <div className="tm-acts">
          <button ref={cancel} type="button" className="ui-btn" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="button" className={danger ? 'danger' : 'primary'} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
