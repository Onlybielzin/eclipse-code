import { useEffect, useId, useState, type CSSProperties, type ReactNode } from 'react'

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
 * Espalhe `props` no elemento e renderize `tip` dentro dele. Sem texto, não faz nada.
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
    tip: (
      <span role="tooltip" id={id} className="tip" style={pos ?? undefined} hidden={!open}>
        {text}
      </span>
    ),
  }
}
