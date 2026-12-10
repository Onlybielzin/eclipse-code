import { useAppState, useStore } from '../store/context'
import { isFollowable } from '../store/followMenu'
import { TaskStatusIcon } from './TaskStatusMenu'

/** Botoes alternaveis dos status que aparecem no menu Seguir; valem na hora, neste aparelho. */
export function FollowStatusSettings() {
  const store = useStore()
  const defs = useAppState((s) => s.statusDefs)
  const selected = useAppState((s) => s.followStatuses)
  return (
    <div className="settings-card">
      <ul className="follow-status-list" aria-label="Status no menu Seguir">
        {defs.map((d) => {
          const on = isFollowable(d.id, selected)
          return (
            <li key={d.id}>
              <button
                type="button"
                className={`follow-toggle${on ? ' on' : ''}`}
                aria-pressed={on}
                onClick={() => store.toggleFollowStatus(d.id)}
              >
                <TaskStatusIcon status={d.id} color={d.color} />
                {d.name}
              </button>
            </li>
          )
        })}
      </ul>
      <div className="settings-foot">
        <span className="msg">Vale só neste aparelho e muda na hora, sem Salvar.</span>
      </div>
    </div>
  )
}
