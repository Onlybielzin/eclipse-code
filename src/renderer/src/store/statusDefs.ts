import {
  isArchivedWorkflowStatus,
  TASK_WORKFLOW_STATUS_LABELS,
  TASK_WORKFLOW_STATUSES,
  taskStatusKey,
  type Task,
  type TaskStatusDefinition,
} from '@shared/domain'

/** Definições padrão (sem nome nem cor escolhidos): valem até o main responder taskStatuses.list. */
export const DEFAULT_STATUS_DEFS: TaskStatusDefinition[] = TASK_WORKFLOW_STATUSES.filter(
  (s) => s !== 'personalizado',
).map((id) => ({
  id,
  builtin: true,
  name: TASK_WORKFLOW_STATUS_LABELS[id],
  defaultName: TASK_WORKFLOW_STATUS_LABELS[id],
  color: null,
  taskCount: 0,
  selectable: id !== 'esperando_outra',
  behavior: null,
  archives: isArchivedWorkflowStatus(id),
}))

/** Definição de uma chave (status embutido ou id de personalizado); nunca falta. */
export function statusDefOf(
  defs: readonly TaskStatusDefinition[],
  key: string,
): TaskStatusDefinition {
  return (
    defs.find((d) => d.id === key) ?? {
      id: key,
      builtin: false,
      name: TASK_WORKFLOW_STATUS_LABELS.personalizado,
      defaultName: null,
      color: null,
      taskCount: 0,
      selectable: true,
      behavior: 'active',
      archives: false,
    }
  )
}

/** Definição do status de uma tarefa: customStatusId ?? workflowStatus. */
export function taskStatusDef(
  defs: readonly TaskStatusDefinition[],
  task: Pick<Task, 'workflowStatus' | 'customStatusId'>,
): TaskStatusDefinition {
  return statusDefOf(defs, taskStatusKey(task))
}
