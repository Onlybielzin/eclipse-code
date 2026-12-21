import { useEffect, useState } from 'react'
import type { LeaderMode } from '@shared/ports'
import { useAppState, useStore } from '../store/context'
import {
  IDLE_ERROR,
  LIMIT_ERROR,
  dirtyMessage,
  limitWas,
  parseIdleHours,
  parseLimit,
} from './settingsLogic'
import { Row, SectionFoot, Segmented } from './settingsParts'

type Draft = { agents: string; members: string; idle: string; released: string; mode: LeaderMode }
const INITIAL: Draft = { agents: '', members: '', idle: '0', released: '24', mode: 'chat' }
const MODES = [
  { id: 'chat' as const, label: 'Chat' },
  { id: 'terminal' as const, label: 'Terminal' },
]

/** Seção "Limites e Líder": limites e modo do Líder. Texto e número passam pelo Salvar da seção. */
export function AgentsSettings({ onDirty }: { onDirty: (dirty: boolean) => void }) {
  const store = useStore()
  const hasProject = useAppState((s) => s.projectId !== null)
  const [draft, setDraft] = useState<Draft>(INITIAL)
  /** Valores como estão salvos no main: base do "Descartar" e do "Alterado: era". */
  const [saved, setSaved] = useState<Draft>(INITIAL)
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    store
      .loadAgentLimits()
      .then((limits) => {
        if (!alive) return
        const next: Draft = {
          agents: limits.maxLiveAgents === null ? '' : String(limits.maxLiveAgents),
          members:
            limits.maxLiveMembersPerTask === null ? '' : String(limits.maxLiveMembersPerTask),
          idle: String(limits.idleStandbyHours),
          released: String(limits.releasedDoneHours),
          mode: limits.leaderMode,
        }
        setDraft(next)
        setSaved(next)
        setLoaded(true)
      })
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      alive = false
    }
  }, [store])

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }))
  const changed = {
    agents: draft.agents.trim() !== saved.agents,
    members: draft.members.trim() !== saved.members,
    idle: draft.idle.trim() !== saved.idle,
    released: draft.released.trim() !== saved.released,
  }
  const count = Object.values(changed).filter(Boolean).length
  const dirty = count > 0
  useEffect(() => onDirty(dirty), [dirty, onDirty])

  const discard = () => {
    setDraft(saved)
    setError(null)
  }

  /** O modo do Líder é escolha de liga/desliga: vale na hora, com os limites já salvos. */
  const saveMode = async (mode: LeaderMode) => {
    setError(null)
    try {
      await store.saveAgentLimits({
        maxLiveAgents: parseLimit(saved.agents) ?? null,
        maxLiveMembersPerTask: parseLimit(saved.members) ?? null,
        idleStandbyHours: parseIdleHours(saved.idle) ?? 0,
        releasedDoneHours: parseIdleHours(saved.released) ?? 24,
        leaderMode: mode,
      })
      setSaved((s) => ({ ...s, mode }))
      setDraft((d) => ({ ...d, mode }))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const submit = async () => {
    const maxLiveAgents = parseLimit(draft.agents)
    const maxLiveMembersPerTask = parseLimit(draft.members)
    if (maxLiveAgents === undefined || maxLiveMembersPerTask === undefined) {
      setError(LIMIT_ERROR)
      return
    }
    const idleStandbyHours = parseIdleHours(draft.idle)
    if (idleStandbyHours === undefined) {
      setError(IDLE_ERROR)
      return
    }
    const releasedDoneHours = parseIdleHours(draft.released)
    if (releasedDoneHours === undefined) {
      setError(IDLE_ERROR)
      return
    }
    setSaving(true)
    setError(null)
    try {
      await store.saveAgentLimits({
        maxLiveAgents,
        maxLiveMembersPerTask,
        idleStandbyHours,
        releasedDoneHours,
        leaderMode: saved.mode,
      })
      const next: Draft = {
        agents: draft.agents.trim(),
        members: draft.members.trim(),
        idle: String(idleStandbyHours),
        released: String(releasedDoneHours),
        mode: saved.mode,
      }
      setSaved(next)
      setDraft(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const num = (key: 'agents' | 'members' | 'idle' | 'released', label: string, unit: string) => (
    <>
      <input
        className="field num"
        type="text"
        inputMode="numeric"
        autoComplete="off"
        spellCheck={false}
        aria-label={label}
        value={draft[key]}
        disabled={!loaded}
        onChange={(e) => set({ [key]: e.target.value })}
      />
      <span className="u">{unit}</span>
    </>
  )

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        if (dirty && !saving) void submit()
      }}
    >
      <div className="settings-teamlink">
        <p>Os agentes do projeto (nome, provedor, modelo e prompt) se configuram na página Time.</p>
        <button
          type="button"
          className="ui-btn"
          disabled={!hasProject}
          aria-describedby={hasProject ? undefined : 'agents-team-reason'}
          onClick={() => store.setTeamOpen(true)}
        >
          Abrir Time
        </button>
        {!hasProject && (
          <span id="agents-team-reason">Selecione um projeto para abrir o Time.</span>
        )}
      </div>
      <div className="settings-card">
        <Row
          label="Máximo de agentes vivos no app"
          hint="Conta Líderes e membros. Vazio significa sem limite."
          changed={changed.agents}
          was={limitWas(saved.agents)}
          control={num('agents', 'Máximo de agentes vivos no app', 'agentes')}
        />
        <Row
          label="Máximo de membros vivos por tarefa"
          hint="Vazio significa sem limite."
          changed={changed.members}
          was={limitWas(saved.members)}
          control={num('members', 'Máximo de membros vivos por tarefa', 'membros')}
        />
        <Row
          label="Colocar em espera após"
          hint="Tempo sem atividade até o agente ir para espera. Zero desliga."
          changed={changed.idle}
          was={saved.idle}
          control={num('idle', 'Horas sem atividade para colocar em espera', 'horas')}
        />
        <Row
          label="Concluir lançadas após"
          hint="Tempo em Lançada até a tarefa ser concluída. Zero nunca conclui."
          changed={changed.released}
          was={saved.released}
          control={num('released', 'Horas em Lançada para concluir a tarefa', 'horas')}
        />
        <Row
          label="Líder das tarefas novas"
          labelId="agents-leader-mode"
          hint="Vale para tarefas novas com Líder Claude, na hora. Cada tarefa pode trocar pelo botão na aba Líder."
          control={
            <Segmented
              labelledBy="agents-leader-mode"
              options={MODES}
              value={saved.mode}
              disabled={!loaded || saving}
              onChange={(mode) => void saveMode(mode)}
            />
          }
        />
      </div>
      {error && (
        <p className="modal-note bad" role="alert">
          {error}
        </p>
      )}
      {dirty ? (
        <SectionFoot
          name="Agentes"
          message={dirtyMessage(count)}
          saving={saving}
          onDiscard={discard}
          onSave={() => void submit()}
        />
      ) : (
        <p className="settings-note" role="status">
          {loaded
            ? `Limites salvos: ${saved.agents === '' ? 'sem limite de agentes' : `${saved.agents} agentes`}, ${saved.members === '' ? 'sem limite' : saved.members} por tarefa`
            : 'Carregando...'}
        </p>
      )}
    </form>
  )
}
