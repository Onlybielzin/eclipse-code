import { useEffect, useId, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

type TipProps = {
  tabIndex?: 0
  'aria-describedby'?: string
  onMouseEnter: (e: React.MouseEvent<HTMLElement>) => void
  onMouseLeave: () => void
  onFocus: (e: React.FocusEvent<HTMLElement>) => void
  onBlur: () => void
}

/**
 * Dica própria (role=tooltip): aparece no hover e no foco, some com Esc. Substitui o title= nativo.
 * Espalhe `props` no elemento e renderize `tip` dentro dele (sai por portal no body). Sem texto, não faz nada.
 */
export function useTooltip(
  text: string | null | undefined,
  {
    focusable = true,
    placement = 'top',
  }: { focusable?: boolean; placement?: 'top' | 'bottom' } = {},
): { props: Partial<TipProps>; tip: ReactNode } {
  const id = useId()
  const [pos, setPos] = useState<CSSProperties | null>(null)
  const open = pos !== null
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPos(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])
  if (!text) return { props: {}, tip: null }
  const show = (el: HTMLElement) => {
    const r = el.getBoundingClientRect()
    // Acima do elemento: os blocos ficam no pé da coluna. Abaixo: elementos no topo da janela.
    if (placement === 'bottom') {
      // 288 = largura máxima da dica (280) + margem; evita sair pela direita.
      setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - 288)), top: r.bottom + 4 })
    } else {
      setPos({ left: Math.max(8, r.left), bottom: window.innerHeight - r.top + 4 })
    }
  }
  return {
    props: {
      ...(focusable ? { tabIndex: 0 as const } : {}),
      'aria-describedby': id,
      onMouseEnter: (e) => show(e.currentTarget),
      onMouseLeave: () => setPos(null),
      onFocus: (e) => show(e.currentTarget),
      onBlur: () => setPos(null),
    },
    // Portal no body: o painel do meio é contêiner (container-type) e viraria a referência do
    // position: fixed da dica. Fechada, a dica não existe no DOM.
    tip: open
      ? createPortal(
          <span role="tooltip" id={id} className="tip" style={pos}>
            {text}
          </span>,
          document.body,
        )
      : null,
  }
}

/** Texto cortado com a leitura completa numa dica própria (no lugar de title=). Só o foco por mouse e teclado. */
export function Tip({
  text,
  className,
  children,
  focusable = false,
}: {
  text: string | null | undefined
  className?: string
  children: ReactNode
  focusable?: boolean
}) {
  const { props, tip } = useTooltip(text, { focusable })
  return (
    <span className={className} {...props}>
      {children}
      {tip}
    </span>
  )
}
