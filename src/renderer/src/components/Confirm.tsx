import { useId, useRef } from 'react'
import { Scrim, useDialog } from './Modal'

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
  const dialog = useDialog<HTMLDivElement>(onCancel, cancel)
  return (
    <Scrim>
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
    </Scrim>
  )
}
