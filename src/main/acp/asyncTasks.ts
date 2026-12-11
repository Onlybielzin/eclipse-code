/**
 * Processos em segundo plano do claude-agent-acp ("AIR asyncTasks", async-tasks.js).
 *
 * O cliente anuncia a capacidade no initialize; o agente passa a mandar tres session/update
 * FORA da uniao oficial do ACP. O SDK valida session/update com zod e recusa esses tipos, entao
 * o runtime os tira do fluxo antes do SDK (interceptAsyncTasks) e os entrega ja convertidos.
 */
import { z } from 'zod'

export const ASYNC_TASKS_CLIENT_META = {
  jetbrains: { air: { version: 1, capabilities: ['asyncTasks'] } },
} as const

export const ASYNC_TASK_STOP_METHOD = '_session/async_task/stop'

export const ASYNC_TASK_STATES = ['running', 'paused', 'completed', 'failed', 'stopped'] as const
export type AsyncTaskState = (typeof ASYNC_TASK_STATES)[number]

export type AsyncTaskUpdate =
  | {
      kind: 'spawned'
      id: string
      name: string
      /** 'shell' (Bash), 'workflow', 'monitor' ou o valor cru do agente. */
      taskType: string
      description: string
      outputFilePath: string | null
    }
  | { kind: 'progress'; id: string; outputFilePath: string | null }
  | {
      kind: 'state'
      id: string
      state: AsyncTaskState
      summary: string | null
      outputFilePath: string | null
    }

const text = z.string().min(1)
const optionalText = text.nullish().transform((v) => v ?? null)
const spawned = z.object({
  sessionUpdate: z.literal('async_task_spawned'),
  asyncTaskId: text,
  name: optionalText,
  taskType: optionalText,
  description: optionalText,
  outputFilePath: optionalText,
})
const progress = z.object({
  sessionUpdate: z.literal('async_task_progress'),
  asyncTaskId: text,
  outputFilePath: optionalText,
})
const state = z.object({
  sessionUpdate: z.literal('async_task_state_update'),
  asyncTaskId: text,
  state: z.enum(ASYNC_TASK_STATES),
  summary: optionalText,
  outputFilePath: optionalText,
})

export function isAsyncTaskUpdate(update: unknown): boolean {
  const kind = (update as { sessionUpdate?: unknown } | null)?.sessionUpdate
  return typeof kind === 'string' && kind.startsWith('async_task_')
}

/** null = aviso que o app nao entende (campo faltando, estado novo): descartado. */
export function parseAsyncTaskUpdate(update: unknown): AsyncTaskUpdate | null {
  const s = spawned.safeParse(update)
  if (s.success) {
    const d = s.data
    const label = d.name ?? d.description ?? d.asyncTaskId
    return {
      kind: 'spawned',
      id: d.asyncTaskId,
      name: label,
      taskType: d.taskType ?? 'task',
      description: d.description ?? label,
      outputFilePath: d.outputFilePath,
    }
  }
  const p = progress.safeParse(update)
  if (p.success)
    return { kind: 'progress', id: p.data.asyncTaskId, outputFilePath: p.data.outputFilePath }
  const t = state.safeParse(update)
  if (t.success) {
    const d = t.data
    return {
      kind: 'state',
      id: d.asyncTaskId,
      state: d.state,
      summary: d.summary,
      outputFilePath: d.outputFilePath,
    }
  }
  return null
}
