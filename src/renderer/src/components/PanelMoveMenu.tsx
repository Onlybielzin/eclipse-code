import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import {
  isPanelId,
  moveToSide,
  moveWithin,
  readLayout,
  saveLayout,
  sideOf,
  type PanelId,
  type PanelLayout,
} from '../store/panelLayout'
import { MoreIcon } from './icons'
import { useTooltip } from './tooltip'

type Ctx = {
  layout: PanelLayout
  apply: (id: PanelId, next: (l: PanelLayout) => PanelLayout) => void
  /** Falso no celular: layout fixo, sem menu Mover. */
  movable: boolean
  /** Verdadeiro enquanto um bloco é arrastado: a coluna vazia vira alvo. */
  dragging: boolean
  setDragging: (v: boolean) => void
}
const PanelLayoutContext = createContext<Ctx | null>(null)

/** Layout dos blocos: guardado em localStorage; o botão Mover do bloco devolve o foco depois. */
export function PanelLayoutProvider({
  layout: fixed,
  children,
}: {
  /** Celular: layout fixo (o padrão) e sem menu Mover (o menu nem é renderizado). */
  layout?: PanelLayout
  children: ReactNode
}) {
  const [stored, setStored] = useState(readLayout)
  const refocus = useRef<PanelId | null>(null)
  const layout = fixed ?? stored
  const apply = useCallback((id: PanelId, next: (l: PanelLayout) => PanelLayout) => {
    refocus.current = id
    setStored((l) => {
      const out = next(l)
      if (out !== l) saveLayout(out)
      return out
    })
  }, [])
  // Trocar de coluna remonta o bloco: o foco volta para o botão Mover dele.
  useEffect(() => {
    const id = refocus.current
    refocus.current = null
    if (id) document.querySelector<HTMLElement>(`[data-move-for="${id}"]`)?.focus()
  }, [stored])
  const movable = fixed === undefined
  const [dragging, setDragging] = useState(false)
  const value = useMemo(
    () => ({ layout, apply, movable, dragging, setDragging }),
    [layout, apply, movable, dragging],
  )
  return <PanelLayoutContext.Provider value={value}>{children}</PanelLayoutContext.Provider>
}

export function usePanelLayout(): PanelLayout | null {
  return useContext(PanelLayoutContext)?.layout ?? null
}

/** Layout e gravação para arrastar o bloco; nulo no celular (layout fixo). */
export function usePanelMove(): Pick<Ctx, 'layout' | 'apply' | 'dragging' | 'setDragging'> | null {
  const ctx = useContext(PanelLayoutContext)
  return ctx?.movable ? ctx : null
}

/** Menu "Mover" do cabeçalho de um bloco: lado, subir e descer, com o motivo quando não dá. */
export function PanelMoveMenu({ id, title }: { id: string; title: string }) {
  const ctx = useContext(PanelLayoutContext)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<CSSProperties>({})
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const popId = useId()
  const moveTip = useTooltip('Mover bloco', { focusable: false })
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (!pop.current?.contains(t) && !btn.current?.contains(t)) setOpen(false)
    }
    // A posição é fixa e calculada ao abrir: rolar a coluna do botão ou redimensionar fecha o menu.
    // Rolagem de outro lugar (o chat do Líder desce a cada mensagem) não fecha.
    const onMove = () => setOpen(false)
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && btn.current && e.target.contains(btn.current)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onMove)
    pop.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onMove)
    }
  }, [open])
  if (!ctx || !ctx.movable || !isPanelId(id)) return null
  const { layout, apply } = ctx
  const side = sideOf(layout, id)
  const list = layout[side]
  const at = list.indexOf(id)
  const items = [
    side === 'left'
      ? { label: 'Mover para a direita', run: () => apply(id, (l) => moveToSide(l, id, 'right')) }
      : { label: 'Mover para a esquerda', run: () => apply(id, (l) => moveToSide(l, id, 'left')) },
    {
      label: 'Subir',
      why: at === 0 ? 'Já é o primeiro da coluna' : null,
      run: () => apply(id, (l) => moveWithin(l, id, -1)),
    },
    {
      label: 'Descer',
      why: at === list.length - 1 ? 'Já é o último da coluna' : null,
      run: () => apply(id, (l) => moveWithin(l, id, 1)),
    },
  ]
  const close = (refocus: boolean) => {
    setOpen(false)
    if (refocus) btn.current?.focus()
  }
  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      close(true)
    } else if (e.key === 'Tab') close(true)
    else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault()
      const els = [...(pop.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
      const i = els.indexOf(document.activeElement as HTMLElement)
      const next =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? els.length - 1
            : i + (e.key === 'ArrowDown' ? 1 : -1)
      els[(next + els.length) % els.length]?.focus()
    }
  }
  return (
    <span className="pm-wrap">
      <button
        ref={btn}
        type="button"
        className="pm-btn"
        data-move-for={id}
        aria-label={`Mover o bloco ${title}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? popId : undefined}
        {...moveTip.props}
        onClick={() => {
          if (open) return close(false)
          const r = btn.current?.getBoundingClientRect()
          if (r) {
            setPos(
              r.top > window.innerHeight / 2
                ? { bottom: window.innerHeight - r.top + 4, right: window.innerWidth - r.right }
                : { top: r.bottom + 4, right: window.innerWidth - r.right },
            )
          }
          setOpen(true)
        }}
      >
        <MoreIcon size={14} />
        {moveTip.tip}
      </button>
      {open && (
        <div
          ref={pop}
          id={popId}
          className="pm-pop"
          role="menu"
          aria-label={`Mover ${title}`}
          style={pos}
          onKeyDown={onKeyDown}
        >
          {items.map((it) => (
            <MenuItem
              key={it.label}
              label={it.label}
              why={'why' in it ? (it.why ?? null) : null}
              onRun={() => {
                it.run()
                setOpen(false)
              }}
            />
          ))}
        </div>
      )}
    </span>
  )
}

/** Item do menu: o motivo de estar desabilitado vira descrição, e o nome fica só o rótulo. */
function MenuItem({ label, why, onRun }: { label: string; why: string | null; onRun: () => void }) {
  const whyId = useId()
  const labelId = useId()
  return (
    <button
      type="button"
      role="menuitem"
      className="pm-item"
      aria-disabled={why ? true : undefined}
      aria-labelledby={labelId}
      aria-describedby={why ? whyId : undefined}
      onClick={() => {
        if (!why) onRun()
      }}
    >
      <span id={labelId}>{label}</span>
      {why && (
        <span className="pm-why" id={whyId}>
          {why}
        </span>
      )}
    </button>
  )
}
