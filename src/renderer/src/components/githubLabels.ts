import type { GitHubChecks, GitHubPrState, GitHubReview, TaskGitInfo } from '@shared/ipc'
import { plural } from './plural'

/** Rótulos do bloco GitHub. Lógica pura: o texto, o ícone e a cor (tom) vêm do estado, não do componente. */
export type Tone = 'good' | 'bad' | 'warn' | 'info' | 'muted' | 'faint'
export type GhIcon = 'pr' | 'merge' | 'check' | 'x' | 'dot' | 'ring'

type Label = { label: string; tone: Tone; icon: GhIcon }

export const PR_STATE: Record<GitHubPrState, Label> = {
  open: { label: 'Aberta', tone: 'good', icon: 'pr' },
  draft: { label: 'Rascunho', tone: 'muted', icon: 'pr' },
  merged: { label: 'Mesclada', tone: 'info', icon: 'merge' },
  closed: { label: 'Fechada', tone: 'bad', icon: 'pr' },
}

export const PR_CHECKS: Record<GitHubChecks, Label> = {
  passing: { label: 'Checks passaram', tone: 'good', icon: 'check' },
  failing: { label: 'Checks falharam', tone: 'bad', icon: 'x' },
  pending: { label: 'Checks rodando', tone: 'warn', icon: 'ring' },
  none: { label: 'Sem checks', tone: 'faint', icon: 'dot' },
}

export const PR_REVIEW: Record<GitHubReview, Label> = {
  approved: { label: 'Aprovada', tone: 'good', icon: 'check' },
  changes_requested: { label: 'Mudanças pedidas', tone: 'bad', icon: 'x' },
  review_required: { label: 'Revisão pendente', tone: 'warn', icon: 'dot' },
  none: { label: 'Sem revisão', tone: 'faint', icon: 'dot' },
}

/** Chips discretos ao lado da comparação: mudanças sem commit e estado do envio (upstream local, sem rede). */
export function branchChips({
  dirty,
  pushed,
  unpushed,
}: Pick<TaskGitInfo, 'dirty' | 'pushed' | 'unpushed'>): {
  label: string
  tone: 'warn' | 'muted'
}[] {
  const chips: { label: string; tone: 'warn' | 'muted' }[] = []
  if (dirty) chips.push({ label: 'Sem commit', tone: 'warn' })
  if (!pushed) chips.push({ label: 'Não enviada', tone: 'muted' })
  else if (unpushed > 0)
    chips.push({ label: plural(unpushed, 'não enviado', 'não enviados'), tone: 'muted' })
  return chips
}
