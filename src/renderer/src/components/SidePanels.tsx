import { useId, useMemo, useState, type ReactNode } from 'react'
import { PROVIDER_LABELS } from '@shared/domain'
import { sortTeamRoles } from '../store/format'
import { useAppState } from '../store/context'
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
  return (
    <section className="side-panel" aria-label={title} data-testid={`panel-${id}`}>
      <div className="side-headrow">
        <button
          type="button"
          className="side-head"
          aria-expanded={!collapsed}
          aria-controls={bodyId}
          onClick={onToggle}
        >
          <span className="side-chev" aria-hidden="true">
            {collapsed ? '›' : '⌄'}
          </span>
          <span className="side-title">{title}</span>
          <span className="side-count" aria-label={countLabel} data-testid={`panel-${id}-count`}>
            {count}
          </span>
        </button>
        {action}
      </div>
      {!collapsed && (
        <div className="side-body" id={bodyId}>
          {children}
        </div>
      )}
    </section>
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
        countLabel={`${team.length} agentes`}
        collapsed={collapsed.team === true}
        onToggle={() => toggle('team')}
      >
        {team.length === 0 ? (
          <p className="side-empty">Nenhum agente neste projeto.</p>
        ) : (
          <ul className="side-list" aria-label="Agentes do projeto">
            {team.map((role) => (
              <li
                key={role.id}
                className="side-row static"
                data-testid={`team-row-${role.id}`}
                title={role.description || undefined}
              >
                <span className="side-name">{role.name}</span>
                {role.isLead && <span className="side-tag">Líder</span>}
                <span className="side-meta">
                  {PROVIDER_LABELS[role.provider]}
                  {role.model ? ` · ${role.model}` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </SidePanel>
    </div>
  )
}
