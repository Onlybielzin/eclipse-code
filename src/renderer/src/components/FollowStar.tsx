import { useAppState, useStore } from '../store/context'

/** Estrela de seguir a tarefa (mesmo estado do bloco "Seguindo"). */
export function FollowStar({ taskId, taskName }: { taskId: string; taskName: string }) {
  const store = useStore()
  const on = useAppState((s) => s.watched.includes(taskId))
  return (
    <button
      type="button"
      className={`follow-star${on ? ' on' : ''}`}
      aria-pressed={on}
      aria-label={`${on ? 'Deixar de seguir' : 'Seguir tarefa'}: ${taskName}`}
      onClick={(e) => {
        e.stopPropagation()
        store.toggleWatch(taskId)
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <span aria-hidden="true">{on ? '★' : '☆'}</span>
    </button>
  )
}
