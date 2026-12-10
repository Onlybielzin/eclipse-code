import { useAppState, useStore } from '../store/context'

/** Alfinete (pin): contorno quando nao segue, preenchido quando segue. So desenho. */
export function PinIcon({ filled, size = 15 }: { filled: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M9.8 2.2l4 4-1.7.8-2.3 2.6.2 2.4-1 1L4.6 8l1-1 2.4.2 2.6-2.3.8-1.7z M5.2 10.8L2.5 13.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill={filled ? 'currentColor' : 'none'}
      />
    </svg>
  )
}

/** Alfinete de seguir a tarefa (mesmo estado do bloco "Seguindo"). */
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
      <PinIcon filled={on} />
    </button>
  )
}
