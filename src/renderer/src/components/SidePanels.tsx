import {
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { PROVIDER_LABELS, type Role } from '@shared/domain'
import { sortTeamRoles } from '../store/format'
import { useAppState } from '../store/context'
import { ChevronDownIcon, ChevronRightIcon } from './icons'
import { useTooltip } from './tooltip'
import { plural } from './plural'
import { RunningPanel } from './RunningPanel'

/** Secoes do rodape da coluna esquerda. Estado recolhido salvo por secao. */
export type SidePanelId = 'running' | 'team'

const PANELS_KEY = 'eclipse.sidePanels.collapsed'

function readCollapsed(): Partial<Record<SidePanelId, boolean>> {
  try {
    const raw = globalThis.localStorage?.getItem(PANELS_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (typeof parsed !== 'object' || parsed === null) return {}
    const out: Partial<Record<SidePanelId, boolean>> = {}
    for (const id of ['running', 'team'] as const) {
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
  children,
}: {
  id: string
  title: string
  count: number | string
  countLabel: string
  collapsed: boolean
  onToggle: () => void
  /** Botao ao lado do cabecalho (fora do botao que recolhe). */
  action?: ReactNode
  children: ReactNode
}) {
  const bodyId = useId()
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
  // Alca no topo do corpo: o bloco fica embaixo da coluna, entao puxar para cima cresce.
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Home') {
      e.preventDefault()
      change(null)
      return
    }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    change((height ?? DEFAULT_H) + (e.key === 'ArrowUp' ? STEP_H : -STEP_H))
  }
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    drag.current = {
      y: e.clientY,
      h: height ?? e.currentTarget.nextElementSibling?.clientHeight ?? DEFAULT_H,
    }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  const onMove = (e: PointerEvent) => {
    if (drag.current) change(drag.current.h + drag.current.y - e.clientY)
  }
  return (
    <section ref={rootRef} className="side-panel" aria-label={title} data-testid={`panel-${id}`}>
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
          <span className="side-count" aria-hidden="true" data-testid={`panel-${id}-count`}>
            {count}
          </span>
          <span className="sr-only">{countLabel}</span>
        </button>
        {action}
      </div>
      {!collapsed && (
        <>
          <div
            className="side-resize"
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
          <div
            className="side-body"
            id={bodyId}
            style={height === null ? undefined : { height, maxHeight: height }}
          >
            {children}
          </div>
        </>
      )}
    </section>
  )
}

function TeamRow({ role }: { role: Role }) {
  const { props, tip } = useTooltip(role.description)
  return (
    <li className="side-row static" data-testid={`team-row-${role.id}`} {...props}>
      <span className="side-name">{role.name}</span>
      {role.isLead && <span className="side-tag">Líder</span>}
      <span className="side-meta">
        {PROVIDER_LABELS[role.provider]}
        {role.model ? ` · ${role.model}` : ''}
      </span>
      {tip}
    </li>
  )
}

/**
 * Rodape da coluna esquerda: "Seguindo" (tarefas escolhidas, de todos os projetos) e "Time" (papeis do projeto).
 */
export function SidePanels() {
  const roles = useAppState((s) => s.roles)
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const team = useMemo(() => sortTeamRoles(Object.values(roles)), [roles])

  const toggle = (id: SidePanelId) =>
    setCollapsed((c) => {
      const next = { ...c, [id]: !c[id] }
      saveCollapsed(next)
      return next
    })

  return (
    <div className="side-panels">
      <RunningPanel collapsed={collapsed.running === true} onToggle={() => toggle('running')} />
      <SidePanel
        id="team"
        title="Time"
        count={team.length}
        countLabel={plural(team.length, 'agente', 'agentes')}
        collapsed={collapsed.team === true}
        onToggle={() => toggle('team')}
      >
        {team.length === 0 ? (
          <p className="side-empty">Nenhum agente neste projeto.</p>
        ) : (
          <ul className="side-list" aria-label="Agentes do projeto">
            {team.map((role) => (
              <TeamRow key={role.id} role={role} />
            ))}
          </ul>
        )}
      </SidePanel>
    </div>
  )
}
