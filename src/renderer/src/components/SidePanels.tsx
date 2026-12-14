import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import {
  dropIndex,
  isLastInColumn,
  isPanelId,
  moveTo,
  resizeSign,
  type PanelSide,
} from '../store/panelLayout'
import { ChevronDownIcon, ChevronRightIcon } from './icons'
import { PanelMoveMenu, usePanelLayout, usePanelMove } from './PanelMoveMenu'
import { RunningPanel } from './RunningPanel'

/** Secoes do rodape da coluna esquerda. Estado recolhido salvo por secao. */
export type SidePanelId = 'running' | 'tasks' | 'subtasks'
const COLLAPSIBLE: SidePanelId[] = ['running', 'tasks', 'subtasks']

const PANELS_KEY = 'eclipse.sidePanels.collapsed'

function readCollapsed(): Partial<Record<SidePanelId, boolean>> {
  try {
    const raw = globalThis.localStorage?.getItem(PANELS_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (typeof parsed !== 'object' || parsed === null) return {}
    const out: Partial<Record<SidePanelId, boolean>> = {}
    for (const id of COLLAPSIBLE) {
      const v = (parsed as Record<string, unknown>)[id]
      if (typeof v === 'boolean') out[id] = v
    }
    return out
  } catch {
    return {}
  }
}

function saveCollapsed(state: Partial<Record<SidePanelId, boolean>>): void {
  try {
    globalThis.localStorage?.setItem(PANELS_KEY, JSON.stringify(state))
  } catch {
    // armazenamento indisponivel: so perde a lembranca de recolhido/expandido
  }
}

/** Movimento (px) antes de o arraste começar: abaixo disso o toque ainda é um clique. */
const DRAG_START_PX = 5

/** Destino do arraste: coluna, posição final e onde desenhar a linha (coordenadas da janela). */
type DropTarget = { side: PanelSide; index: number; top: number; left: number; width: number }

function dropTargetAt(x: number, y: number, selfId: string): DropTarget | null {
  for (const col of document.querySelectorAll<HTMLElement>('.col[data-side]')) {
    const r = col.getBoundingClientRect()
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue
    const others = [...col.querySelectorAll<HTMLElement>('[data-panel-id]')]
      .filter((el) => el.dataset.panelId !== selfId)
      .map((el) => el.getBoundingClientRect())
    const index = dropIndex(
      others.map((b) => b.top + b.height / 2),
      y,
    )
    const top = others[index]?.top ?? others.at(-1)?.bottom ?? r.top
    return { side: col.dataset.side as PanelSide, index, top, left: r.left, width: r.width }
  }
  return null
}

const HEIGHTS_KEY = 'eclipse.sidePanels.height'
const MIN_H = 80
const DEFAULT_H = 220
const STEP_H = 16

/** Alturas salvas por bloco; leitura tolerante (lixo e fora da faixa sao ignorados). */
function readHeights(): Record<string, number> {
  try {
    const raw = globalThis.localStorage?.getItem(HEIGHTS_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (typeof parsed !== 'object' || parsed === null) return {}
    const out: Record<string, number> = {}
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= MIN_H) out[k] = v
    }
    return out
  } catch {
    return {}
  }
}

function saveHeight(id: string, height: number | null): void {
  try {
    const all = readHeights()
    if (height === null) delete all[id]
    else all[id] = height
    globalThis.localStorage?.setItem(HEIGHTS_KEY, JSON.stringify(all))
  } catch {
    // armazenamento indisponivel: so perde a lembranca da altura
  }
}

/** Secao recolhivel no estilo Outline/Timeline do VS Code: cabecalho pequeno e corpo compacto. */
export function SidePanel({
  id,
  title,
  count,
  countLabel,
  collapsed,
  onToggle,
  action,
  grow = false,
  fixedHeight = false,
  className,
  children,
}: {
  id: string
  title: string
  count?: number | string
  countLabel?: string
  collapsed: boolean
  onToggle: () => void
  /** Botao ao lado do cabecalho (fora do botao que recolhe). */
  action?: ReactNode
  /** Bloco principal da coluna: aberto, ocupa o resto da altura (sem alça de altura). */
  grow?: boolean
  /** Altura do conteúdo, sem alça nem limite (ex.: Cérebro). */
  fixedHeight?: boolean
  className?: string
  children: ReactNode
}) {
  const bodyId = useId()
  const layout = usePanelLayout()
  // Último da coluna: alça no topo (puxar para cima cresce). Os outros: alça na base (para baixo cresce).
  const handleOnTop = !layout || !isPanelId(id) || isLastInColumn(layout, id)
  const resizable = !grow && !fixedHeight
  const rootRef = useRef<HTMLElement>(null)
  const drag = useRef<{ y: number; h: number } | null>(null)
  const [height, setHeight] = useState<number | null>(() => readHeights()[id] ?? null)
  // Maximo: 60% da coluna onde o bloco mora (o pai direto pode ser um wrapper com a altura dos blocos).
  const maxH = () => {
    const root = rootRef.current
    const col = root?.closest('.col') ?? root?.parentElement
    return Math.max(MIN_H, Math.round((col?.clientHeight || window.innerHeight) * 0.6))
  }
  const change = (next: number | null) => {
    const value = next === null ? null : Math.min(maxH(), Math.max(MIN_H, Math.round(next)))
    setHeight(value)
    saveHeight(id, value)
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Home') {
      e.preventDefault()
      change(null)
      return
    }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    change((height ?? DEFAULT_H) + STEP_H * resizeSign(e.key, handleOnTop))
  }
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    drag.current = {
      y: e.clientY,
      h: height ?? document.getElementById(bodyId)?.clientHeight ?? DEFAULT_H,
    }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  const onMove = (e: PointerEvent) => {
    if (drag.current)
      change(
        drag.current.h + (handleOnTop ? drag.current.y - e.clientY : e.clientY - drag.current.y),
      )
  }
  const move = usePanelMove()
  const hintId = useId()
  const canDrag = move !== null && isPanelId(id)
  const press = useRef<{ x: number; y: number; started: boolean } | null>(null)
  const swallowClick = useRef(false)
  const [target, setTarget] = useState<DropTarget | null>(null)
  const [dragging, setDragging] = useState(false)
  const targetRef = useRef<DropTarget | null>(null)
  const headRef = useRef<HTMLDivElement>(null)
  const unlisten = useRef<(() => void) | null>(null)
  const endDrag = () => {
    unlisten.current?.()
    unlisten.current = null
    press.current = null
    targetRef.current = null
    setTarget(null)
    setDragging(false)
  }
  // Avisa a tela do início e do fim do arraste (a coluna vazia vira alvo); ao sumir, também encerra.
  const setDragFlag = move?.setDragging
  useEffect(() => {
    if (!dragging || !setDragFlag) return
    setDragFlag(true)
    return () => setDragFlag(false)
  }, [dragging, setDragFlag])
  useEffect(() => () => unlisten.current?.(), [])
  // Esc cancela o arraste em andamento.
  useEffect(() => {
    if (!dragging) return
    const onEsc = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') endDrag()
    }
    window.addEventListener('keydown', onEsc)
    return () => window.removeEventListener('keydown', onEsc)
  }, [dragging])
  const onHeadDown = (e: PointerEvent<HTMLDivElement>) => {
    endDrag()
    if (!canDrag || e.button !== 0) return
    const btn = (e.target as Element).closest('button')
    // A pega é o cabeçalho; os botões de ação (+, Mover) ficam de fora. O título que recolhe serve.
    if (btn && !btn.classList.contains('side-head')) return
    press.current = { x: e.clientX, y: e.clientY, started: false }
    // Ouvintes na janela: um movimento rápido que sai do cabeçalho antes dos 5 px não perde o arraste,
    // e soltar fora também chega aqui. Capturar o ponteiro já no toque desviaria o click do botão do título.
    const up = (ev: globalThis.PointerEvent) => onHeadUp(ev)
    window.addEventListener('pointermove', onHeadMove)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', endDrag)
    unlisten.current = () => {
      window.removeEventListener('pointermove', onHeadMove)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', endDrag)
    }
  }
  const onHeadMove = (e: globalThis.PointerEvent) => {
    const p = press.current
    if (!p) return
    // Sem botão apertado o toque já acabou (soltou fora): não há arraste.
    if (e.buttons === 0) {
      endDrag()
      return
    }
    if (!p.started) {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_START_PX) return
      p.started = true
      // Capturar só aqui: capturar no toque desvia o click do botão do título para o cabeçalho.
      headRef.current?.setPointerCapture?.(e.pointerId)
      setDragging(true)
    }
    const next = dropTargetAt(e.clientX, e.clientY, id)
    const prev = targetRef.current
    if (
      next?.side === prev?.side &&
      next?.index === prev?.index &&
      next?.top === prev?.top &&
      (next === null) === (prev === null)
    )
      return
    targetRef.current = next
    setTarget(next)
  }
  const onHeadUp = (e: globalThis.PointerEvent) => {
    // Solta a captura antes do clique, para o clique chegar ao botão e não ao cabeçalho.
    if (headRef.current?.hasPointerCapture?.(e.pointerId))
      headRef.current.releasePointerCapture(e.pointerId)
    const p = press.current
    const t = targetRef.current
    if (p?.started) {
      swallowClick.current = true
      setTimeout(() => (swallowClick.current = false), 0)
      if (t && move && isPanelId(id)) move.apply(id, (l) => moveTo(l, id, t.side, t.index))
    }
    endDrag()
  }
  const handle = resizable && (
    <div
      className={`side-resize${handleOnTop ? '' : ' bottom'}`}
      role="separator"
      aria-orientation="horizontal"
      aria-label={`Altura do bloco ${title}`}
      aria-valuenow={height ?? DEFAULT_H}
      aria-valuemin={MIN_H}
      aria-valuemax={maxH()}
      tabIndex={0}
      onKeyDown={onKey}
      onDoubleClick={() => change(null)}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
    />
  )
  return (
    <section
      ref={rootRef}
      data-panel-id={id}
      className={`side-panel${dragging ? ' dragging' : ''}${grow && !collapsed ? ' grow' : ''}${className ? ` ${className}` : ''}`}
      aria-label={title}
      data-testid={`panel-${id}`}
    >
      <div
        className={`side-headrow${canDrag ? ' draggable' : ''}`}
        ref={headRef}
        onPointerDown={onHeadDown}
        onLostPointerCapture={endDrag}
        onClickCapture={(e) => {
          if (!swallowClick.current) return
          e.preventDefault()
          e.stopPropagation()
        }}
      >
        <button
          type="button"
          className="side-head"
          aria-expanded={!collapsed}
          aria-controls={bodyId}
          aria-describedby={canDrag ? hintId : undefined}
          onClick={onToggle}
        >
          <span className="side-chev" aria-hidden="true">
            {collapsed ? <ChevronRightIcon size={12} /> : <ChevronDownIcon size={12} />}
          </span>
          <span className="side-title">{title}</span>
          {count !== undefined && (
            <span className="side-count" aria-hidden="true" data-testid={`panel-${id}-count`}>
              {count}
            </span>
          )}
          {countLabel && <span className="sr-only">{countLabel}</span>}
        </button>
        {canDrag && (
          <span className="sr-only" id={hintId}>
            Arraste para mover
          </span>
        )}
        {action}
        <PanelMoveMenu id={id} title={title} />
      </div>
      {!collapsed && (
        <>
          {handleOnTop && handle}
          <div
            className="side-body"
            id={bodyId}
            style={!resizable || height === null ? undefined : { height, maxHeight: height }}
          >
            {children}
          </div>
          {!handleOnTop && handle}
        </>
      )}
      {dragging &&
        target &&
        createPortal(
          <div
            className="panel-drop-line"
            aria-hidden="true"
            style={{ top: target.top, left: target.left, width: target.width }}
          />,
          document.body,
        )}
    </section>
  )
}

/**
 * Rodape da coluna esquerda: "Seguindo" (tarefas escolhidas, de todos os projetos).
 */
export function SidePanels() {
  const [collapsed, toggle] = useSidePanelCollapsed('running')
  return <RunningPanel collapsed={collapsed} onToggle={toggle} />
}

/** Recolhido ou aberto de um bloco, salvo em localStorage (um registro para todos os blocos). */
export function useSidePanelCollapsed(id: SidePanelId): [boolean, () => void] {
  const [all, setAll] = useState(readCollapsed)
  const toggle = () =>
    setAll((c) => {
      const next = { ...readCollapsed(), [id]: !c[id] }
      saveCollapsed(next)
      return next
    })
  return [all[id] === true, toggle]
}
