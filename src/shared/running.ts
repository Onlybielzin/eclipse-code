/** "Rodando agora": tarefas abertas de todos os projetos com agente ativo (ou acompanhadas). Leitura pura, sem git. */
import type { SubtaskState, TaskWorkflowStatus } from './domain'

/** working = turno do Lider aberto; idle = Lider vivo parado; none = sem Lider vivo. */
export type LeaderActivityState = 'working' | 'idle' | 'none'

export interface RunningMember {
  subtaskId: string
  /** Nome do papel ("Dev", "Revisor"). */
  role: string
  title: string
  /** Nunca um estado final. */
  state: SubtaskState
}

export interface RunningTask {
  taskId: string
  projectId: string
  projectName: string
  /** Nome curto da tarefa. */
  taskName: string
  workflowStatus: TaskWorkflowStatus
  /** Nome do status ja resolvido (renomeado ou personalizado), como na Parede. */
  statusName: string
  leader: LeaderActivityState
  /** So subtarefas nao finais. */
  members: RunningMember[]
  openQuestions: number
  updatedAt: number
}
