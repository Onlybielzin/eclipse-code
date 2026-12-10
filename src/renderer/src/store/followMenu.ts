/** Regras puras do menu "Seguir": quais status aparecem. Valor salvo so neste aparelho. */
import { taskStatusKey, type Task, type TaskStatusDefinition } from '@shared/domain'

export const FOLLOW_STATUSES_KEY = 'eclipse.followMenuStatuses'

/** Fora por padrao: Lancada (subiu), Concluida (lancado) e Cancelada. */
const CLOSED = ['subiu', 'lancado', 'cancelado']

/** `selected` null = padrao (todo status de trabalho aberto, inclusive personalizados). */
export function isFollowable(key: string, selected: readonly string[] | null): boolean {
  return selected === null ? !CLOSED.includes(key) : selected.includes(key)
}

export function filterFollowable(
  tasks: readonly Task[],
  selected: readonly string[] | null,
): Task[] {
  return tasks.filter((t) => isFollowable(taskStatusKey(t), selected))
}

/** Liga ou desliga um status; a partir do padrao, materializa a lista pelas definicoes. */
export function toggleFollowStatus(
  selected: readonly string[] | null,
  key: string,
  defs: readonly TaskStatusDefinition[],
): string[] {
  const cur = selected ?? defs.filter((d) => isFollowable(d.id, null)).map((d) => d.id)
  return cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]
}

/** Texto salvo -> lista, ou null (padrao) se faltar ou estiver quebrado. */
export function parseFollowStatuses(raw: string | null): string[] | null {
  try {
    const parsed: unknown = JSON.parse(raw ?? 'null')
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : null
  } catch {
    return null
  }
}

export function readFollowStatuses(): string[] | null {
  try {
    return parseFollowStatuses(globalThis.localStorage?.getItem(FOLLOW_STATUSES_KEY) ?? null)
  } catch {
    return null
  }
}

export function saveFollowStatuses(list: string[]): void {
  try {
    globalThis.localStorage?.setItem(FOLLOW_STATUSES_KEY, JSON.stringify(list))
  } catch {
    // armazenamento indisponivel: so perde a lembranca da escolha
  }
}
