import { DomainError } from '@shared/domain'
import type { MoveToDefaultResult, StackState } from '@shared/ports'
import { firstLine, runGit } from './git'

async function refExists(cwd: string, ref: string): Promise<boolean> {
  const result = await runGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], cwd, 'observation')
  return result.exitCode === 0
}

async function hasOrigin(cwd: string): Promise<boolean> {
  const remotes = await runGit(['remote'], cwd, 'observation')
  return remotes.stdout.split(/\r?\n/).some((r) => r.trim() === 'origin')
}

/** Onde a branch padrao esta de verdade: origin/<padrao> se existe, senao a local. */
async function defaultTargets(cwd: string, defaultBranch: string): Promise<string[]> {
  const found: string[] = []
  for (const ref of [`origin/${defaultBranch}`, defaultBranch]) {
    if (await refExists(cwd, ref)) found.push(ref)
  }
  return found
}

/**
 * Estado da base de uma tarefa empilhada. na_main = a base e ancestral da branch padrao (local ou
 * origin); sumiu = nem a branch local nem origin/<base> existem; senao aberta.
 * shortcut: nao faz fetch, entao so ve o que o ultimo fetch trouxe e merge por squash/rebase
 * (base nao e ancestral) segue "aberta"; muda para na_main/sumiu quando a base e apagada.
 */
export async function readStackState(request: {
  cwd: string
  baseBranch: string
  defaultBranch: string
}): Promise<StackState> {
  const { cwd, baseBranch, defaultBranch } = request
  const bases: string[] = []
  for (const ref of [baseBranch, `origin/${baseBranch}`]) {
    if (await refExists(cwd, ref)) bases.push(ref)
  }
  if (bases.length === 0) return 'sumiu'
  for (const target of await defaultTargets(cwd, defaultBranch)) {
    for (const ref of bases) {
      const merged = await runGit(['merge-base', '--is-ancestor', ref, target], cwd, 'observation')
      if (merged.exitCode === 0) return 'na_main'
    }
  }
  return 'aberta'
}

/**
 * Passa a branch da worktree para cima da branch padrao, sem a base antiga:
 * `git rebase --onto <padrao> <merge-base com a base>`. Em conflito aborta o rebase e a
 * worktree volta ao HEAD de antes; nunca resolve sozinho. Nao faz push.
 */
export async function moveToDefaultBranch(request: {
  worktreePath: string
  baseBranch: string
  defaultBranch: string
}): Promise<MoveToDefaultResult> {
  const { worktreePath: cwd, baseBranch, defaultBranch } = request
  const status = await runGit(['status', '--porcelain', '--untracked-files=all'], cwd, 'observation')
  if (status.exitCode !== 0) {
    throw new DomainError('internal', firstLine(status.stderr) ?? 'git status falhou')
  }
  const changed = status.stdout.split(/\r?\n/).filter((l) => l.trim()).length
  if (changed > 0) {
    throw new DomainError(
      'conflict',
      `A worktree tem ${changed} arquivo(s) sem commit. Faça commit ou descarte antes de mover para a ${defaultBranch}.`,
      { changedFileCount: changed },
    )
  }

  if (await hasOrigin(cwd)) {
    const fetched = await runGit(['fetch', 'origin'], cwd, 'mutation')
    if (fetched.exitCode !== 0) {
      throw new DomainError(
        'unavailable',
        `Não deu para buscar o origin: ${firstLine(fetched.stderr) ?? 'git fetch falhou'}`,
      )
    }
  }
  const [target] = await defaultTargets(cwd, defaultBranch)
  if (!target) {
    throw new DomainError('not_found', `A branch padrão ${defaultBranch} não existe neste repositório.`)
  }

  let cut: string | null = null
  for (const ref of [baseBranch, `origin/${baseBranch}`]) {
    if (!(await refExists(cwd, ref))) continue
    const mergeBase = await runGit(['merge-base', 'HEAD', ref], cwd, 'observation')
    cut = mergeBase.exitCode === 0 ? firstLine(mergeBase.stdout) : null
    if (cut) break
  }
  if (!cut) {
    throw new DomainError(
      'not_found',
      `A branch ${baseBranch} não existe mais, nem no origin. Não dá para saber onde cortar a branch desta tarefa.`,
    )
  }

  const rebase = await runGit(['rebase', '--onto', target, cut], cwd, 'mutation')
  if (rebase.exitCode === 0) return { ok: true, target }

  const unmerged = await runGit(['diff', '--name-only', '--diff-filter=U'], cwd, 'observation')
  const conflicts = unmerged.stdout.split(/\r?\n/).filter((f) => f.trim())
  await runGit(['rebase', '--abort'], cwd, 'mutation')
  if (conflicts.length === 0) {
    throw new DomainError('internal', firstLine(rebase.stderr) ?? 'git rebase falhou', {
      exitCode: rebase.exitCode,
    })
  }
  return { ok: false, conflicts }
}
