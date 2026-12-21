import {
  isFinalSubtaskState,
  type Provider,
  type Role,
  type RoleAccess,
  type Subtask,
  type Task,
} from '@shared/domain'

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

/** Papéis com subtarefa trabalhando em tarefa aberta (o selo "Trabalhando" da lista). */
export function busyRoleIds(
  tasks: readonly Task[],
  subtasks: Record<string, Subtask[] | undefined>,
): Set<string> {
  const ids = new Set<string>()
  for (const task of tasks) {
    if (task.status !== 'open') continue
    for (const s of subtasks[task.id] ?? []) if (s.state === 'working') ids.add(s.roleId)
  }
  return ids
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
