/**
 * "Rodando agora": tarefas abertas de todos os projetos com agente ativo, ou acompanhadas.
 * So le o banco e o estado do Lider; sem git (a Parede e pesada demais para ficar ligada).
 */
import { isFinalSubtaskState, taskStatusName, type TaskId } from '@shared/domain'
import type { LeaderActivityState, RunningTask } from '@shared/running'
import type { WallSource } from './wallService'

const MEMBER_ACTIVE = ['working', 'submitted', 'input_required']

export function buildRunningTasks(
  source: WallSource,
  leaderActivity: (taskId: TaskId) => LeaderActivityState,
  watchedIds: readonly string[] = [],
): RunningTask[] {
  const watched = new Set(watchedIds)
  const statuses = source.listTaskStatuses()
  const out: { item: RunningTask; rank: number }[] = []
  for (const project of source.listProjects()) {
    const roles = new Map(source.listRoles(project.id).map((r) => [r.id, r.name]))
    const questions = source.listOpenQuestions(project.id)
    for (const task of source.listTasks(project.id, { includeArchived: false })) {
      if (task.status !== 'open') continue
      const subtasks = source.listSubtasks(task.id)
      const leader = leaderActivity(task.id)
      const openQuestions = questions.filter((q) => q.taskId === task.id).length
      const agentWorking = leader === 'working' || subtasks.some((s) => MEMBER_ACTIVE.includes(s.state))
      if (!agentWorking && openQuestions === 0 && !watched.has(task.id)) continue
      out.push({
        rank: openQuestions > 0 ? 0 : agentWorking ? 1 : 2,
        item: {
          taskId: task.id,
          projectId: project.id,
          projectName: project.name,
          taskName: task.name,
          workflowStatus: task.workflowStatus,
          statusName: taskStatusName(statuses, task),
          leader,
          members: subtasks
            .filter((s) => !isFinalSubtaskState(s.state))
            .map((s) => ({
              subtaskId: s.id,
              role: roles.get(s.roleId) ?? 'Membro',
              title: s.title,
              state: s.state,
            })),
          openQuestions,
          updatedAt: task.updatedAt,
        },
      })
    }
  }
  return out.sort((a, b) => a.rank - b.rank || b.item.updatedAt - a.item.updatedAt).map((o) => o.item)
}
