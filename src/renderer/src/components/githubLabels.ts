import type { GitHubChecks, GitHubPrState, GitHubReview, TaskGitInfo } from '@shared/ipc'
import { plural } from './plural'

/** Rótulos do bloco GitHub. Lógica pura: o texto e a cor (tom) vêm do estado, não do componente. */
export type Tone = 'good' | 'bad' | 'warn' | 'info' | 'muted'

export const PR_STATE: Record<GitHubPrState, { label: string; tone: Tone }> = {
  open: { label: 'Aberta', tone: 'good' },
  draft: { label: 'Rascunho', tone: 'muted' },
  merged: { label: 'Mesclada', tone: 'info' },
  closed: { label: 'Fechada', tone: 'bad' },
}

export const PR_CHECKS: Record<GitHubChecks, { label: string; tone: Tone }> = {
  passing: { label: 'Passando', tone: 'good' },
  failing: { label: 'Falhando', tone: 'bad' },
  pending: { label: 'Rodando', tone: 'warn' },
  none: { label: 'Sem checks', tone: 'muted' },
}

export const PR_REVIEW: Record<GitHubReview, { label: string; tone: Tone }> = {
  approved: { label: 'Aprovada', tone: 'good' },
  changes_requested: { label: 'Pede mudanças', tone: 'bad' },
  review_required: { label: 'Aguardando revisão', tone: 'warn' },
  none: { label: 'Sem revisão', tone: 'muted' },
}

type Local = Pick<TaskGitInfo, 'baseBranch' | 'ahead' | 'behind' | 'dirty'>

/** "3 commits à frente de main · 1 atrás · mudanças sem commit". */
export function changesLine({ baseBranch, ahead, behind, dirty }: Local): string {
  const parts: string[] = []
  if (baseBranch) {
    if (ahead === 0 && behind === 0) parts.push(`Igual a ${baseBranch}`)
    if (ahead > 0) parts.push(`${plural(ahead, 'commit à frente', 'commits à frente')} de ${baseBranch}`)
    if (behind > 0) parts.push(`${behind} atrás`)
  }
  if (dirty) parts.push('mudanças sem commit')
  else if (!baseBranch) parts.push('Sem mudanças pendentes')
  return parts.join(' · ')
}

/** Estado da branch no GitHub, pelo upstream local (sem rede). */
export function pushLine({ pushed, unpushed }: Pick<TaskGitInfo, 'pushed' | 'unpushed'>): string {
  if (!pushed) return 'Não enviada'
  return unpushed > 0
    ? `Enviada · ${plural(unpushed, 'commit não enviado', 'commits não enviados')}`
    : 'Enviada'
}
