// Tarefa empilhada (B nasce na branch de A): criar, estado da pilha e mover para a main,
// contra repositórios git reais com remote bare. Sem modelo real.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { readWorktreeDiff } from '../wall/worktreeDiff'
import { gitEnv } from './git'
import { GitWorktreeService } from './gitWorktreeService'

const service = new GitWorktreeService()
const IDENTITY = {
  GIT_AUTHOR_NAME: 'Teste',
  GIT_AUTHOR_EMAIL: 'teste@example.invalid',
  GIT_COMMITTER_NAME: 'Teste',
  GIT_COMMITTER_EMAIL: 'teste@example.invalid',
}
const saved: Record<string, string | undefined> = {}
let base: string
let repo: string
let remote: string
let worktreesRoot: string

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], {
    cwd,
    env: gitEnv('mutation'),
    encoding: 'utf8',
  }).trim()
}

function commit(cwd: string, file: string, content = file): void {
  writeFileSync(join(cwd, file), `${content}\n`)
  git(cwd, 'add', file)
  git(cwd, 'commit', '-q', '-m', `${file}: ${content}`)
}

/** Cria A (com um commit) e B em cima da branch de A (com um commit). */
async function stackAB() {
  const a = await service.create({ projectRoot: repo, worktreesRoot, name: 'a' })
  commit(a.path, 'a.txt')
  const b = await service.create({
    projectRoot: repo,
    worktreesRoot,
    name: 'b',
    baseBranch: a.branch ?? undefined,
  })
  // O create sempre devolve a branch; o tipo da porta aceita null (worktree solta).
  return { a: { ...a, branch: a.branch ?? '' }, b: { ...b, branch: b.branch ?? '' } }
}

const moveB = (b: { path: string }, baseBranch: string) =>
  service.moveToDefaultBranch({ worktreePath: b.path, baseBranch, defaultBranch: 'main' })

beforeAll(() => {
  for (const [key, value] of Object.entries(IDENTITY)) {
    saved[key] = process.env[key]
    process.env[key] = value
  }
})
afterAll(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'eclipse-stack-')))
  remote = join(base, 'remote.git')
  repo = join(base, 'repo')
  worktreesRoot = join(base, 'worktrees')
  mkdirSync(remote)
  git(remote, 'init', '-q', '--bare', '-b', 'main')
  mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'remote', 'add', 'origin', remote)
  commit(repo, 'shared.txt', 'base')
  git(repo, 'push', '-q', '-u', 'origin', 'main')
})

afterEach(() => rmSync(base, { recursive: true, force: true }))

describe('B em cima da branch de A', () => {
  it('o HEAD de B nasce no HEAD de A e o diff de B mostra só os commits de B', async () => {
    const { a, b } = await stackAB()
    expect(b.head).toBe(git(a.path, 'rev-parse', 'HEAD'))
    expect(b.baseBranch).toBe(a.branch)
    commit(b.path, 'b.txt')
    const diff = await readWorktreeDiff(b.path, a.branch)
    expect(diff).toMatchObject({ linesAdded: 1, linesRemoved: 0, lastFile: 'b.txt' })
  })
})

describe('stackState', () => {
  it('aberta: a base ainda não entrou na main', async () => {
    const { a } = await stackAB()
    expect(await service.stackState({ cwd: repo, baseBranch: a.branch, defaultBranch: 'main' })).toBe('aberta')
  })

  it('na_main: a base entrou na main e subiu para o origin', async () => {
    const { a } = await stackAB()
    git(repo, 'merge', '-q', '--no-ff', '-m', 'merge a', a.branch)
    git(repo, 'push', '-q', 'origin', 'main')
    expect(await service.stackState({ cwd: repo, baseBranch: a.branch, defaultBranch: 'main' })).toBe('na_main')
  })

  it('sumiu: a branch não existe no repositório nem no origin', async () => {
    const { a } = await stackAB()
    git(repo, 'worktree', 'remove', '--force', a.path)
    git(repo, 'branch', '-D', a.branch)
    expect(await service.stackState({ cwd: repo, baseBranch: a.branch, defaultBranch: 'main' })).toBe('sumiu')
  })
})

describe('moveToDefaultBranch', () => {
  it('A entra na main (squash): B fica em cima de origin/main só com os commits de B', async () => {
    const { a, b } = await stackAB()
    commit(b.path, 'b.txt')
    git(repo, 'merge', '-q', '--squash', a.branch)
    git(repo, 'commit', '-q', '-m', 'a (squash)')
    git(repo, 'push', '-q', 'origin', 'main')

    const result = await moveB(b, a.branch)

    expect(result).toEqual({ ok: true, target: 'origin/main' })
    expect(git(b.path, 'rev-parse', 'HEAD~1')).toBe(git(repo, 'rev-parse', 'origin/main'))
    expect(git(b.path, 'branch', '--show-current')).toBe(b.branch)
    const diff = await readWorktreeDiff(b.path, 'main')
    expect(diff).toMatchObject({ linesAdded: 1, linesRemoved: 0, lastFile: 'b.txt' })
  })

  it('sem remote: usa a branch padrão local', async () => {
    git(repo, 'remote', 'remove', 'origin')
    const { a, b } = await stackAB()
    git(repo, 'merge', '-q', '--squash', a.branch)
    git(repo, 'commit', '-q', '-m', 'a (squash)')
    expect(await moveB(b, a.branch)).toEqual({ ok: true, target: 'main' })
    expect(git(b.path, 'rev-parse', 'HEAD')).toBe(git(repo, 'rev-parse', 'main'))
  })

  it('conflito: devolve os arquivos, aborta o rebase e a worktree volta ao HEAD de antes', async () => {
    const { a, b } = await stackAB()
    commit(b.path, 'shared.txt', 'versao de B')
    const before = git(b.path, 'rev-parse', 'HEAD')
    commit(repo, 'shared.txt', 'versao da main')
    git(repo, 'push', '-q', 'origin', 'main')

    const result = await moveB(b, a.branch)

    expect(result).toEqual({ ok: false, conflicts: ['shared.txt'] })
    expect(git(b.path, 'rev-parse', 'HEAD')).toBe(before)
    expect(git(b.path, 'branch', '--show-current')).toBe(b.branch)
    expect(existsSync(resolve(b.path, git(b.path, 'rev-parse', '--git-path', 'rebase-merge')))).toBe(false)
    expect(git(b.path, 'status', '--porcelain')).toBe('')
  })

  it('worktree suja: recusa e não mexe em nada', async () => {
    const { a, b } = await stackAB()
    writeFileSync(join(b.path, 'rascunho.txt'), 'x')
    const before = git(b.path, 'rev-parse', 'HEAD')
    await expect(moveB(b, a.branch)).rejects.toMatchObject({
      code: 'conflict',
      message: expect.stringContaining('sem commit'),
    })
    expect(git(b.path, 'rev-parse', 'HEAD')).toBe(before)
  })

  it('a branch local sumiu: corta no origin/<base>', async () => {
    const { a, b } = await stackAB()
    git(a.path, 'push', '-q', 'origin', a.branch)
    commit(b.path, 'b.txt')
    git(repo, 'worktree', 'remove', '--force', a.path)
    git(repo, 'branch', '-D', a.branch)
    expect(await moveB(b, a.branch)).toMatchObject({ ok: true })
    expect(git(b.path, 'rev-list', '--count', 'origin/main..HEAD')).toBe('1')
  })

  it('a branch local e o origin sumiram: erro claro e a worktree fica como estava', async () => {
    const { a, b } = await stackAB()
    commit(b.path, 'b.txt')
    const before = git(b.path, 'rev-parse', 'HEAD')
    git(repo, 'worktree', 'remove', '--force', a.path)
    git(repo, 'branch', '-D', a.branch)
    await expect(moveB(b, a.branch)).rejects.toMatchObject({
      code: 'not_found',
      message: expect.stringContaining(a.branch),
    })
    expect(git(b.path, 'rev-parse', 'HEAD')).toBe(before)
  })
})
