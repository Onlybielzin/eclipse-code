import {
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { isLastInColumn, isPanelId, resizeSign } from '../store/panelLayout'
import { ChevronDownIcon, ChevronRightIcon } from './icons'
import { PanelMoveMenu, usePanelLayout } from './PanelMoveMenu'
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
  // Maximo: 60% da coluna onde o bloco mora. No rodape o pai e o .side-panels (altura = soma
  // dos blocos), entao mede a coluna acima dele; senao o teto cai a cada movimento.
  const maxH = () => {
    const root = rootRef.current
    const col = root?.closest('.side-panels')?.parentElement ?? root?.parentElement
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
      className={`side-panel${grow && !collapsed ? ' grow' : ''}${className ? ` ${className}` : ''}`}
      aria-label={title}
      data-testid={`panel-${id}`}
    >
      <div className="side-headrow">
        <button
          type="button"
          className="side-head"
          aria-expanded={!collapsed}
          aria-controls={bodyId}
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
