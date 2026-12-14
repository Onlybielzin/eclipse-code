import {
  isFinalSubtaskState,
  type Provider,
  type Role,
  type RoleAccess,
  type Subtask,
  type Task,
} from '@shared/domain'
import { formatElapsed } from './format'
import { partNumbers } from '../components/overviewTimeline'

/** Campos de um papel que a ficha edita (os mesmos do roles.save). */
export interface RoleFields {
  name: string
  description: string
  provider: Provider
  model: string | null
  promptTemplate: string
  isLead: boolean
  access: RoleAccess
}

export interface ActiveItem {
  subtaskId: string
  taskId: string
  roleId: string
  roleName: string
  subtaskTitle: string
  taskTitle: string
  partLabel: string
  /** Tempo curto: "4 min". Trabalhando conta desde a criação; esperando conta desde a última mudança. */
  since: string
  state: 'working' | 'waiting_leader'
  stateLabel: string
}

/** "Ativos agora": subtarefas de tarefas abertas que trabalham ou esperam o Líder. */
export function buildActiveNow(
  tasks: readonly Task[],
  subtasks: Record<string, Subtask[] | undefined>,
  roles: Record<string, Role | undefined>,
  now: number,
): { items: ActiveItem[]; busyRoleIds: Set<string> } {
  const items: (ActiveItem & { at: number })[] = []
  for (const task of tasks) {
    if (task.status !== 'open') continue
    const all = subtasks[task.id] ?? []
    const num = partNumbers(all)
    for (const s of all) {
      if (s.state !== 'working' && s.state !== 'input_required') continue
      const working = s.state === 'working'
      const at = working ? s.createdAt : s.updatedAt
      items.push({
        subtaskId: s.id,
        taskId: task.id,
        roleId: s.roleId,
        roleName: roles[s.roleId]?.name ?? 'Papel removido',
        subtaskTitle: s.title,
        taskTitle: task.title,
        partLabel: `Parte ${num.get(s.id)} de ${all.length}`,
        since: formatElapsed(at, now),
        state: working ? 'working' : 'waiting_leader',
        stateLabel: working ? 'Trabalhando' : 'Esperando o Líder',
        at,
      })
    }
  }
  items.sort((a, b) => a.at - b.at)
  return {
    items: items.map(({ at: _at, ...i }) => i),
    busyRoleIds: new Set(items.filter((i) => i.state === 'working').map((i) => i.roleId)),
  }
}

export function emptyDraft(): RoleFields {
  return {
    name: '',
    description: '',
    provider: 'claude',
    model: null,
    promptTemplate: '',
    isLead: false,
    access: 'full',
  }
}

export function draftFromRole(role: Role): RoleFields {
  const { name, description, provider, model, promptTemplate, isLead, access } = role
  return { name, description, provider, model, promptTemplate, isLead, access }
}

const normalize = (d: RoleFields) => ({
  ...d,
  name: d.name.trim(),
  model: d.model?.trim() ? d.model.trim() : null,
})

export function isDirty(draft: RoleFields, base: RoleFields): boolean {
  return JSON.stringify(normalize(draft)) !== JSON.stringify(normalize(base))
}

export function validateDraft(draft: RoleFields): string | null {
  return draft.name.trim() ? null : 'Informe o nome do agente.'
}

/** Entrada do roles.save. O Líder só aceita acesso total, então a ficha nunca manda outro. */
export function toSaveInput(
  draft: RoleFields,
  role: Role | null,
): RoleFields & { roleId?: string } {
  const d = normalize(draft)
  return {
    ...(role ? { roleId: role.id } : {}),
    ...d,
    access: d.isLead ? 'full' : d.access,
  }
}

/** Subtarefas deste papel que ainda não terminaram (na fila, trabalhando ou paradas). */
export function pendingForRole(
  subtasks: Record<string, Subtask[] | undefined>,
  roleId: string,
): number {
  let n = 0
  for (const list of Object.values(subtasks)) {
    for (const s of list ?? []) if (s.roleId === roleId && !isFinalSubtaskState(s.state)) n++
  }
  return n
}

/** Texto da confirmação de remover: diz o efeito real e o número de subtarefas afetadas. */
export function removeRoleBody(pending: number): string {
  const base =
    'Tarefas novas não poderão usar este papel. Subtarefas antigas continuam no histórico.'
  if (pending === 0) return base
  const count =
    pending === 1
      ? '1 subtarefa deste papel ainda não terminou'
      : `${pending} subtarefas deste papel ainda não terminaram`
  return `${count}: as que estão na fila ou paradas vão falhar ao abrir o membro. Quem já está rodando continua. ${base}`
}

/** Inicial do avatar: primeiro caractere completo (emoji inteiro), "?" se o nome está vazio. */
export function agentInitial(name: string): string {
  const first = Array.from(name.trim())[0]
  return first ? first.toLocaleUpperCase() : '?'
}
