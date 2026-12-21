import { useEffect, useRef, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'

/** Diálogos abertos, do mais antigo ao mais novo: só o de cima trata Esc e Tab. */
const stack: object[] = []

/**
 * Mecanismo único de diálogo: foco inicial, Tab que dá a volta, Esc que fecha só o de cima e foco
 * devolvido a quem abriu. Foco inicial: `initial`, senão `[data-autofocus]`, senão o primeiro item.
 */
export function useDialog<T extends HTMLElement>(
  onClose: () => void,
  initial?: RefObject<HTMLElement | null>,
) {
  const dialog = useRef<T>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  useEffect(() => {
    const token = {}
    stack.push(token)
    const from = document.activeElement as HTMLElement | null
    const items = () => Array.from(dialog.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
    const first = initial?.current ?? dialog.current?.querySelector<HTMLElement>('[data-autofocus]')
    ;(first ?? items()[0])?.focus()
    // Captura na janela: roda antes dos atalhos da página atrás, que não recebem a tecla.
    const onKey = (e: KeyboardEvent) => {
      if (stack.at(-1) !== token) return
      if (e.key === 'Escape') {
        // Combobox com a lista aberta: o Esc fecha só a lista (o campo trata a tecla).
        if ((e.target as Element | null)?.matches?.('[role="combobox"][aria-expanded="true"]'))
          return
        e.preventDefault()
        e.stopPropagation()
        onCloseRef.current()
        return
      }
      if (e.key !== 'Tab' || !dialog.current) return
      const all = items()
      const head = all[0]
      const last = all[all.length - 1]
      if (!head || !last) return
      const at = document.activeElement
      const outside = !dialog.current.contains(at)
      if (outside || (e.shiftKey && at === head) || (!e.shiftKey && at === last)) {
        e.preventDefault()
        ;(outside ? (initial?.current ?? head) : e.shiftKey ? last : head).focus()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      stack.splice(stack.indexOf(token), 1)
      if (from?.isConnected) from.focus()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só na abertura
  }, [])
  return dialog
}

/**
 * Véu e portal no body: um contêiner com `container-type` viraria a referência do `position: fixed`
 * e o véu não cobriria a janela. `onDismiss` fecha no clique no véu; sem ele o clique é ignorado.
 */
export function Scrim({ children, onDismiss }: { children: ReactNode; onDismiss?: () => void }) {
  return createPortal(
    <div
      className="ui-scrim"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (onDismiss) onDismiss()
        else e.preventDefault()
      }}
    >
      {children}
    </div>,
    document.body,
  )
}
