import { useMemo } from 'react'
import type { RunningTask } from '@shared/running'
import { STATE_ICON_CLASS } from '../store/format'
import { orderFollowed, stopReason } from '../store/running'
import { useAppState, useStore } from '../store/context'
import { FollowMenu } from './FollowMenu'
import { PinIcon } from './FollowStar'
import { plural } from './plural'
import { SidePanel } from './SidePanels'

/** Membros rodando agora (working/submitted), como a lista de tarefas mostra. */
const runningMembers = (t: RunningTask) =>
  t.members.filter((m) => m.state === 'working' || m.state === 'submitted')

function FollowRow({ item, current }: { item: RunningTask; current: boolean }) {
  const store = useStore()
  const reason = stopReason(item)
  const project = useAppState((s) => s.projects.find((p) => p.id === item.projectId))
  const colored = project && (project.textColor || project.bgColor)
  return (
    <li
      className={`rt${reason ? ' stopped' : ''}${current ? ' cur' : ''}`}
      data-testid={`running-row-${item.taskId}`}
    >
      <button
        type="button"
        className="rt-main"
        aria-current={current ? 'true' : undefined}
        onClick={() => void store.goToTask(item.projectId, item.taskId)}
      >
        <span className="rt-line">
          <span className={`rt-dot ${reason ? 'stop' : 'run'}`} aria-hidden="true" />
          <span className="rt-name">{item.taskName}</span>
        </span>
        <span className="rt-line rt-sub">
          {colored ? (
            <span
              className="rt-proj tag"
              style={{
                color: project.textColor ?? undefined,
                background: project.bgColor ?? undefined,
              }}
            >
              {item.projectName}
            </span>
          ) : (
            <span className="rt-proj">{item.projectName}</span>
          )}
          <span className={`rt-detail ${reason ? 'stop' : 'run'}`}>
            <span className="sr-only">{reason ? 'Parada' : 'Rodando'}</span>
            {reason ?? (item.leader === 'working' ? 'Líder trabalhando' : 'Rodando')}
          </span>
        </span>
        {!reason &&
          runningMembers(item).map((m) => (
            <span key={m.subtaskId} className="rt-line rt-member">
              <i className={`ic ${STATE_ICON_CLASS[m.state]}`} aria-hidden="true" />
              <span className="rt-member-t">
                {m.role} · {m.title}
              </span>
            </span>
          ))}
      </button>
      <button
        type="button"
        className="rt-unfollow"
        aria-label={`Deixar de seguir: ${item.taskName}`}
        onClick={() => store.toggleWatch(item.taskId)}
      >
        <PinIcon filled />
      </button>
    </li>
  )
}

/** "Seguindo": so as tarefas escolhidas (estrela), de qualquer projeto; paradas primeiro. */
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
  const list = useMemo(() => orderFollowed(running, watched), [running, watched])
  const stopped = list.filter((t) => stopReason(t) !== null).length
  return (
    <SidePanel
      id="running"
      title="Seguindo"
      count={stopped > 0 ? `${stopped} ${stopped === 1 ? 'parada' : 'paradas'}` : list.length}
      countLabel={`${plural(list.length, 'tarefa seguida', 'tarefas seguidas')}, ${plural(stopped, 'parada', 'paradas')}`}
      collapsed={collapsed}
      onToggle={onToggle}
      action={<FollowMenu />}
    >
      {list.length === 0 ? (
        <p className="side-empty">
          Siga uma tarefa pelo alfinete na lista ou pelo botão + para acompanhar aqui.
        </p>
      ) : (
        <ul className="side-list rt-list" aria-label="Tarefas seguidas">
          {list.map((t) => (
            <FollowRow
              key={t.taskId}
              item={t}
              current={t.projectId === projectId && t.taskId === selectedTaskId}
            />
          ))}
        </ul>
      )}
    </SidePanel>
  )
}
