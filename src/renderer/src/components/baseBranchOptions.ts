import type { Task } from '@shared/domain'

export interface BaseOption {
  /** Chave estável da opção (id do elemento). */
  key: string
  /** Branch enviada como baseBranch; null = branch padrão do projeto (envia sem baseBranch). */
  value: string | null
  label: string
  /** Texto secundário (a branch da tarefa). */
  hint?: string
  group: 'Padrão' | 'Tarefas abertas' | 'Branches' | 'Digitado'
}

export function defaultLabel(defaultBranch: string | null): string {
  return defaultBranch ? `Branch padrão (${defaultBranch})` : 'Branch padrão'
}

/**
 * Opções do seletor, na ordem: padrão, tarefas abertas com branch, branches locais.
 * `query` filtra por rótulo e branch; texto fora da lista vira a opção "Usar ...".
 */
export function buildBaseOptions(input: {
  defaultBranch: string | null
  branches: string[]
  tasks: Task[]
  projectId: string | null
  query: string
}): BaseOption[] {
  const { defaultBranch, branches, projectId } = input
  const q = input.query.trim()
  const seen = new Set<string>(defaultBranch ? [defaultBranch] : [])
  const all: BaseOption[] = [
    { key: 'default', value: null, label: defaultLabel(defaultBranch), group: 'Padrão' },
  ]
  for (const t of input.tasks) {
    if (t.projectId !== projectId || t.status !== 'open' || !t.branch || seen.has(t.branch))
      continue
    seen.add(t.branch)
    all.push({
      key: `task-${t.id}`,
      value: t.branch,
      label: t.name,
      hint: t.branch,
      group: 'Tarefas abertas',
    })
  }
  for (const b of branches) {
    if (seen.has(b)) continue
    seen.add(b)
    all.push({ key: `branch-${b}`, value: b, label: b, group: 'Branches' })
  }
  const needle = q.toLowerCase()
  const shown = needle
    ? all.filter((o) =>
        `${o.label} ${o.hint ?? ''} ${o.value ?? ''}`.toLowerCase().includes(needle),
      )
    : all
  const exact = all.some((o) => (o.value ?? defaultBranch) === q)
  if (q && !exact) {
    shown.push({ key: 'typed', value: q, label: `Usar "${q}"`, group: 'Digitado' })
  }
  return shown
}
