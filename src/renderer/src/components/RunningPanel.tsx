import { useMemo } from 'react'
import { SUBTASK_STATE_LABELS, type SubtaskState, type TaskWorkflowStatus } from '@shared/domain'
import type { RunningTask } from '@shared/running'
import { orderRunning, stopReason } from '../store/running'
import { useAppState, useStore } from '../store/context'
import { SidePanel } from './SidePanels'

const STATUS_COLOR: Record<TaskWorkflowStatus, string> = {
  a_fazer: 'var(--st-gray)',
  esperando_outra: 'var(--st-gray)',
  em_andamento: 'var(--st-blue)',
  pergunta: 'var(--st-pink)',
  em_revisao: 'var(--st-violet)',
  pronto_lancar: 'var(--st-teal)',
  subiu: 'var(--st-green)',
  personalizado: 'var(--st-amber)',
  em_espera: 'var(--st-gray)',
  lancado: 'var(--st-green)',
  cancelado: 'var(--st-red)',
}

const dotClass = (state: SubtaskState): string =>
  state === 'working' ? 'work' : state === 'input_required' ? 'q' : 'idle'

function RunningRow({
  item,
  watched,
  current,
}: {
  item: RunningTask
  watched: boolean
  current: boolean
}) {
  const store = useStore()
  const reason = watched ? stopReason(item) : null
  const starLabel = watched ? 'Deixar de acompanhar' : 'Acompanhar'
  return (
    <li
      className={`rt${reason ? ' stopped' : ''}${current ? ' cur' : ''}`}
      data-testid={`running-row-${item.taskId}`}
    >
      <button
        type="button"
        className={`rt-star${watched ? ' on' : ''}`}
        aria-pressed={watched}
        aria-label={`${starLabel}: ${item.taskName}`}
        onClick={() => store.toggleWatch(item.taskId)}
      >
        <span aria-hidden="true">{watched ? '★' : '☆'}</span>
      </button>
      <button
        type="button"
        className="rt-main"
        aria-current={current ? 'true' : undefined}
        onClick={() => void store.goToTask(item.projectId, item.taskId)}
      >
        <span className="rt-top">
          <span className="rt-name">{item.taskName}</span>
          <span className="rt-st" style={{ color: STATUS_COLOR[item.workflowStatus] }}>
            {item.statusName}
          </span>
        </span>
        <span className="rt-proj">{item.projectName}</span>
        <span className="rt-agents">
          <span className={`ag lead ${item.leader === 'working' ? 'work' : 'idle'}`}>
            <i aria-hidden="true" />
            {item.leader === 'working' ? 'Líder trabalhando' : 'Líder parado'}
          </span>
          {item.members.map((m) => (
            <span key={m.subtaskId} className={`ag ${dotClass(m.state)}`}>
              <i aria-hidden="true" />
              {m.role} {SUBTASK_STATE_LABELS[m.state]}
            </span>
          ))}
        </span>
        {reason && <span className="rt-why">{reason}</span>}
      </button>
    </li>
  )
}

/** "Rodando agora": tarefas ativas de todos os projetos, acompanhadas (estrela) primeiro. */
export function RunningPanel({
  collapsed,
  onToggle,
}: {
  collapsed: boolean
  onToggle: () => void
}) {
  const running = useAppState((s) => s.running)
  const watched = useAppState((s) => s.watched)
  const projectId = useAppState((s) => s.projectId)
  const selectedTaskId = useAppState((s) => s.selectedTaskId)
  const list = useMemo(() => orderRunning(running, watched), [running, watched])
  return (
    <SidePanel
      id="running"
      title="Rodando agora"
      count={list.length}
      countLabel={`${list.length} tarefas rodando`}
      collapsed={collapsed}
      onToggle={onToggle}
    >
      {list.length === 0 ? (
        <p className="side-empty">Nenhum agente rodando agora.</p>
      ) : (
        <ul className="side-list rt-list" aria-label="Tarefas rodando">
          {list.map((t) => (
            <RunningRow
              key={t.taskId}
              item={t}
              watched={watched.includes(t.taskId)}
              current={t.projectId === projectId && t.taskId === selectedTaskId}
            />
          ))}
        </ul>
      )}
    </SidePanel>
  )
}
