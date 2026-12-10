/** Regras puras do bloco "Seguindo": motivo de parada e transicao rodando -> parada. */
import type { RunningTask } from '@shared/running'

/** Motivo curto da parada, ou null se a tarefa segue rodando.  */
export function stopReason(t: RunningTask): string | null {
  if (t.openQuestions > 0) return 'Espera você: pergunta aberta'
  if (t.workflowStatus === 'em_revisao') return 'Foi para Em revisão'
  const memberActive = t.members.some((m) => m.state === 'working' || m.state === 'submitted')
  if (t.leader !== 'working' && !memberActive) return 'Líder e membros pararam'
  return null
}

/** So as seguidas, na ordem em que foram seguidas; paradas primeiro (precisam do usuario). */
export function orderFollowed(
  list: readonly RunningTask[],
  watched: readonly string[],
): RunningTask[] {
  const followed = watched.flatMap((id) => list.filter((t) => t.taskId === id))
  return [
    ...followed.filter((t) => stopReason(t) !== null),
    ...followed.filter((t) => stopReason(t) === null),
  ]
}

/** Seguidas que estavam rodando em `prev` e agora estao paradas. `prev` null = primeira carga. */
export function stopTransitions(
  prev: readonly RunningTask[] | null,
  next: readonly RunningTask[],
  watched: readonly string[],
): RunningTask[] {
  if (prev === null) return []
  return next.filter((t) => {
    if (!watched.includes(t.taskId) || stopReason(t) === null) return false
    const before = prev.find((p) => p.taskId === t.taskId)
    return before !== undefined && stopReason(before) === null
  })
}
