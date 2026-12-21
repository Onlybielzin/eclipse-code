import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createGitInfoReader, parseGhIssue, parseGhPr, readLocalGit, type GhExec } from './gitInfo'

const ghJson = (extra: object) =>
  JSON.stringify({
    number: 7,
    title: 'feat: algo',
    url: 'https://github.com/o/r/pull/7',
    state: 'OPEN',
    isDraft: false,
    reviewDecision: '',
    statusCheckRollup: [],
    ...extra,
  })

describe('parseGhPr', () => {
  it('aberta com check falhando e mudanças pedidas', () => {
    const pr = parseGhPr(
      ghJson({
        reviewDecision: 'CHANGES_REQUESTED',
        statusCheckRollup: [
          { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SUCCESS' },
          { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'FAILURE' },
          { __typename: 'CheckRun', status: 'IN_PROGRESS', conclusion: '' },
        ],
      }),
    )
    expect(pr).toEqual({
      number: 7,
      title: 'feat: algo',
      url: 'https://github.com/o/r/pull/7',
      state: 'open',
      checks: 'failing',
      review: 'changes_requested',
    })
  })
  it('rascunho com checks rodando e StatusContext', () => {
    const pr = parseGhPr(
      ghJson({
        isDraft: true,
        reviewDecision: 'REVIEW_REQUIRED',
        statusCheckRollup: [
          { __typename: 'StatusContext', state: 'PENDING' },
          { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SUCCESS' },
        ],
      }),
    )
    expect(pr).toMatchObject({ state: 'draft', checks: 'pending', review: 'review_required' })
  })
  it('mesclada, aprovada, tudo passando (skipped e neutral contam como passando)', () => {
    const pr = parseGhPr(
      ghJson({
        state: 'MERGED',
        reviewDecision: 'APPROVED',
        statusCheckRollup: [
          { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SKIPPED' },
          { __typename: 'StatusContext', state: 'SUCCESS' },
        ],
      }),
    )
    expect(pr).toMatchObject({ state: 'merged', checks: 'passing', review: 'approved' })
  })
  it('fechada, sem checks e sem decisão', () => {
    expect(parseGhPr(ghJson({ state: 'CLOSED' }))).toMatchObject({
      state: 'closed',
      checks: 'none',
      review: 'none',
    })
  })
  it('saída inválida dá null', () => {
    expect(parseGhPr('lixo')).toBeNull()
    expect(parseGhPr('{"number":"x"}')).toBeNull()
  })
})

const local = {
  taskName: 'T',
  branch: 'feat/x',
  baseBranch: 'main',
  ownWorktree: true,
  ahead: 1,
  behind: 0,
  dirty: false,
  pushed: false,
  unpushed: 0,
}

function reader(gh: GhExec, now = () => 0) {
  let localCalls = 0
  const r = createGitInfoReader({
    gh,
    readLocal: async () => {
      localCalls++
      return local
    },
    now,
  })
  return { r, calls: () => localCalls }
}
const req = { taskId: 't1', taskName: 'T', cwd: '/w', baseBranch: 'main', ownWorktree: true, issueRef: null }
const err = (code: string | number, stderr = '') => Object.assign(new Error(stderr || String(code)), { code, stderr })

const issueJson = (extra: object = {}) =>
  JSON.stringify({
    number: 72,
    title: 'Vincular issue',
    url: 'https://github.com/o/r/issues/72',
    state: 'OPEN',
    ...extra,
  })
const withIssue = { ...req, issueRef: 'o/r#72' }

describe('issue da tarefa', () => {
  it('sem issueRef: issue null e nenhuma chamada de issue', async () => {
    const seen: string[][] = []
    const { r } = reader(async (args) => {
      seen.push(args)
      return ghJson({})
    })
    expect((await r.read(req)).issue).toBeNull()
    expect(seen.every((a) => a[0] === 'pr')).toBe(true)
  })
  it('chama gh issue view com --repo e devolve ref, url montada, título e estado', async () => {
    const seen: string[][] = []
    const { r } = reader(async (args) => {
      seen.push(args)
      return args[0] === 'issue' ? issueJson({ state: 'CLOSED' }) : ghJson({})
    })
    const info = await r.read(withIssue)
    expect(seen).toContainEqual(['issue', 'view', '72', '--repo', 'o/r', '--json', 'number,title,url,state,stateReason,blockedBy,projectItems'])
    expect(info.issue).toEqual({
      ref: 'o/r#72',
      url: 'https://github.com/o/r/issues/72',
      title: 'Vincular issue',
      state: 'closed',
      projectStatus: null,
    })
    expect(info.pr?.number).toBe(7)
  })
  it('gh da issue falha: unknown, sem título, e a PR e github.available seguem', async () => {
    const { r } = reader(async (args) => {
      if (args[0] === 'issue') throw err(1, 'Could not resolve to an issue')
      return ghJson({})
    })
    const info = await r.read(withIssue)
    expect(info.issue).toEqual({
      ref: 'o/r#72',
      url: 'https://github.com/o/r/issues/72',
      title: null,
      state: 'unknown',
      projectStatus: null,
    })
    expect(info.github).toEqual({ available: true, reason: null })
    expect(info.pr?.number).toBe(7)
  })
  it('a issue aparece com HEAD solto e com a PR falhando', async () => {
    const head = createGitInfoReader({
      gh: async (args) => {
        if (args[0] === 'pr') throw err('ENOENT')
        return issueJson()
      },
      readLocal: async () => ({ ...local, branch: null }),
      now: () => 0,
    })
    const info = await head.read(withIssue)
    expect(info.issue).toMatchObject({ state: 'open', title: 'Vincular issue' })
  })
  it('cache de 20 s inclui o ref', async () => {
    let issueCalls = 0
    let t = 0
    const { r } = reader(async (args) => {
      if (args[0] === 'issue') issueCalls++
      return args[0] === 'issue' ? issueJson() : ghJson({})
    }, () => t)
    await r.read(withIssue)
    await r.read(withIssue)
    expect(issueCalls).toBe(1)
    await r.read({ ...withIssue, issueRef: 'o/r#73' })
    expect(issueCalls).toBe(2)
    t = 21_000
    await r.read(withIssue)
    expect(issueCalls).toBe(3)
  })
})

describe('createGitInfoReader', () => {
  it('chama o gh sem shell, com a branch como argumento separado', async () => {
    const seen: unknown[] = []
    const { r } = reader(async (args, cwd) => {
      seen.push([args, cwd])
      return ghJson({})
    })
    const info = await r.read(req)
    expect(seen).toEqual([
      [['pr', 'view', 'feat/x', '--json', 'number,title,url,state,isDraft,reviewDecision,statusCheckRollup'], '/w'],
    ])
    expect(info.pr?.number).toBe(7)
    expect(info.github).toEqual({ available: true, reason: null })
  })
  it('sem PR não é erro', async () => {
    const { r } = reader(async () => {
      throw err(1, 'no pull requests found for branch "feat/x"')
    })
    expect(await r.read(req)).toMatchObject({ pr: null, github: { available: true, reason: null } })
  })
  it.each([
    [err('ENOENT'), 'gh não instalado'],
    [err(1, 'To get started with GitHub CLI, please run:  gh auth login'), 'sem login no gh'],
    [err(1, 'error connecting to api.github.com'), 'sem rede'],
    [err(1, 'none of the git remotes configured for this repository point to a known GitHub host'), 'sem remote do GitHub'],
    [err(1, 'no git remotes found'), 'sem remote do GitHub'],
    [Object.assign(new Error('x'), { killed: true, code: null }), 'gh demorou demais'],
    [err(1, 'GraphQL: API rate limit already exceeded for user ID 1.'), 'limite da API do GitHub'],
    [err(1, 'boom'), 'gh falhou'],
  ])('gh indisponível: %#', async (e, reason) => {
    const { r } = reader(async () => {
      throw e
    })
    expect(await r.read(req)).toMatchObject({ pr: null, github: { available: false, reason } })
  })
  it('cache de 20 s por tarefa e branch; refresh ignora; a parte local sempre relê', async () => {
    let t = 0
    let ghCalls = 0
    const { r, calls } = reader(async () => {
      ghCalls++
      return ghJson({})
    }, () => t)
    await r.read(req)
    t = 19_000
    await r.read(req)
    expect(ghCalls).toBe(1)
    expect(calls()).toBe(2)
    await r.read(req, { refresh: true })
    expect(ghCalls).toBe(2)
    t = 40_000
    await r.read(req)
    expect(ghCalls).toBe(3)
  })
  it('HEAD solto não chama o gh', async () => {
    let ghCalls = 0
    const r = createGitInfoReader({
      gh: async () => {
        ghCalls++
        return ''
      },
      readLocal: async () => ({ ...local, branch: null }),
    })
    expect(await r.read(req)).toMatchObject({ pr: null, github: { available: true } })
    expect(ghCalls).toBe(0)
  })
})

describe('readLocalGit (repositório temporário)', () => {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' })

  it('conta à frente, atrás, sujeira e upstream', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gitinfo-'))
    const remote = mkdtempSync(join(tmpdir(), 'gitinfo-remote-'))
    git(remote, 'init', '--bare', '-b', 'main')
    git(dir, 'init', '-b', 'main')
    git(dir, 'commit', '--allow-empty', '-m', 'base')
    git(dir, 'checkout', '-b', 'feat/x')
    git(dir, 'commit', '--allow-empty', '-m', 'a')
    const base = { taskName: 'T', cwd: dir, baseBranch: 'main', ownWorktree: true }
    expect(await readLocalGit(base)).toMatchObject({ ahead: 1, behind: 0, dirty: false, pushed: false, unpushed: 0 })

    git(dir, 'remote', 'add', 'origin', remote)
    git(dir, 'push', '-u', 'origin', 'feat/x')
    git(dir, 'commit', '--allow-empty', '-m', 'b')
    git(dir, 'checkout', 'main')
    git(dir, 'commit', '--allow-empty', '-m', 'c')
    git(dir, 'checkout', 'feat/x')
    writeFileSync(join(dir, 'novo.txt'), 'x')
    expect(await readLocalGit(base)).toMatchObject({
      ahead: 2,
      behind: 1,
      dirty: true,
      pushed: true,
      unpushed: 1,
    })
    expect(await readLocalGit({ ...base, baseBranch: 'nao-existe' })).toMatchObject({
      baseBranch: null,
      ahead: 0,
      behind: 0,
    })
  })
})

describe('parseGhIssue', () => {
  const p = (o: object) => parseGhIssue(JSON.stringify({ title: 'T', state: 'OPEN', ...o }))
  it('open, closed e sem título válido', () => {
    expect(p({})).toEqual({ title: 'T', state: 'open', projectStatus: null })
    expect(p({ state: 'CLOSED' })?.state).toBe('closed')
    expect(p({ state: 'CLOSED', stateReason: 'COMPLETED' })?.state).toBe('closed')
    expect(p({ title: 1 })).toBeNull()
    expect(p({ state: 'X' })).toBeNull()
    expect(parseGhIssue('nao json')).toBeNull()
  })
  it('not_planned: NOT_PLANNED e DUPLICATE', () => {
    expect(p({ state: 'CLOSED', stateReason: 'NOT_PLANNED' })?.state).toBe('not_planned')
    expect(p({ state: 'CLOSED', stateReason: 'DUPLICATE' })?.state).toBe('not_planned')
  })
  it('blocked: só com bloqueante aberta (lista ou {nodes})', () => {
    expect(p({ blockedBy: [{ state: 'OPEN' }] })?.state).toBe('blocked')
    expect(p({ blockedBy: { totalCount: 1, nodes: [{ state: 'OPEN' }] } })?.state).toBe('blocked')
    expect(p({ blockedBy: [{ state: 'CLOSED' }] })?.state).toBe('open')
    expect(p({ blockedBy: [] })?.state).toBe('open')
    expect(p({ state: 'CLOSED', blockedBy: [{ state: 'OPEN' }] })?.state).toBe('closed')
  })
  it('projectStatus: primeiro quadro com Status; vazio e formato estranho viram null', () => {
    expect(p({ projectItems: [] })?.projectStatus).toBeNull()
    expect(p({ projectItems: [{ status: { name: 'Fazendo' } }] })?.projectStatus).toBe('Fazendo')
    expect(p({ projectItems: [{ status: null }, { status: 'Em revisão' }] })?.projectStatus).toBe('Em revisão')
    expect(p({ projectItems: { nodes: [{ status: { name: 'Em andamento' } }] } })?.projectStatus).toBe('Em andamento')
    expect(p({ projectItems: 'x' })?.projectStatus).toBeNull()
    expect(p({ projectItems: [null, 3, { status: { name: '' } }] })?.projectStatus).toBeNull()
    expect(p({ blockedBy: 'x', projectItems: 7 })).toEqual({ title: 'T', state: 'open', projectStatus: null })
  })
})
