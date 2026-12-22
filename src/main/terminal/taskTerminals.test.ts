import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { TaskTerminal } from '@shared/ipc'
import { createHarness, seedTeam } from '../tasks/testing'
import { createPtyHost, type PtyProcessLike, type SpawnPty } from './ptyHost'
import { TaskTerminals } from './taskTerminals'

interface Call {
  file: string
  args: string[] | string
  cwd: string
}

class FakePty implements PtyProcessLike {
  pid = 4242
  killed: string[] = []
  private dataFns: Array<(d: string) => void> = []
  private exitFns: Array<(e: { exitCode: number; signal?: number }) => void> = []
  write(): void {}
  resize(): void {}
  kill(signal?: string): void {
    this.killed.push(signal ?? 'SIGHUP')
    this.emitExit(0)
  }
  onData(fn: (d: string) => void) {
    this.dataFns.push(fn)
    return { dispose: () => undefined }
  }
  onExit(fn: (e: { exitCode: number; signal?: number }) => void) {
    this.exitFns.push(fn)
    return { dispose: () => undefined }
  }
  emitData(d: string): void {
    this.dataFns.forEach((f) => f(d))
  }
  emitExit(exitCode: number): void {
    this.exitFns.forEach((f) => f({ exitCode }))
  }
}

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function setup() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'tt-')))
  dirs.push(base)
  const wt = join(base, 'wt')
  mkdirSync(wt)
  const h = createHarness()
  const fx = seedTeam(h.service)
  const task = h.service.createTask({
    projectId: fx.project.id,
    title: 'Rodar app',
    kind: 'team',
    worktreePath: wt,
    branch: 'feat/rodar',
    baseBranch: 'main',
    leadRoleId: null,
    soloProvider: null,
  })
  const calls: Call[] = []
  const ptys: FakePty[] = []
  const spawnPty: SpawnPty = (file, args, o) => {
    calls.push({ file, args, cwd: o.cwd })
    const p = new FakePty()
    ptys.push(p)
    return p
  }
  const ptyHost = createPtyHost({ spawnPty, signalGroup: () => false })
  const changes: TaskTerminal[][] = []
  const terms = new TaskTerminals({ ptyHost, tasks: h.service, shell: () => '/bin/zsh' })
  terms.onChange((_taskId, list) => changes.push(list))
  return { h, fx, task, wt, base, calls, ptys, ptyHost, terms, changes }
}

describe('TaskTerminals', () => {
  it('abre 3 terminais na mesma tarefa, cada um com estado e ptyId próprios', async () => {
    const s = setup()
    const shell = await s.terms.open(s.task.id, {})
    const dev = await s.terms.open(s.task.id, { command: 'pnpm dev', title: 'Rodar o app' })
    const tests = await s.terms.open(s.task.id, { command: 'pnpm test', shortcutId: 'sc1' })
    expect(s.calls).toEqual([
      { file: '/bin/zsh', args: ['-l'], cwd: s.wt },
      { file: '/bin/zsh', args: ['-lc', 'pnpm dev'], cwd: s.wt },
      { file: '/bin/zsh', args: ['-lc', 'pnpm test'], cwd: s.wt },
    ])
    expect(shell).toMatchObject({
      title: 'Shell',
      command: null,
      status: 'running',
      exitCode: null,
    })
    expect(dev).toMatchObject({ title: 'Rodar o app', command: 'pnpm dev' })
    expect(tests).toMatchObject({ title: 'pnpm test', shortcutId: 'sc1' })
    expect(new Set([shell.id, dev.id, tests.id]).size).toBe(3)
    expect(new Set([shell.ptyId, dev.ptyId, tests.ptyId]).size).toBe(3)
    // Um sai com erro: so ele muda; os outros seguem rodando.
    s.ptys[1]!.emitExit(2)
    expect(s.terms.list(s.task.id).map((t) => [t.status, t.exitCode])).toEqual([
      ['running', null],
      ['exited', 2],
      ['running', null],
    ])
    expect(s.changes.at(-1)?.[1]).toMatchObject({ status: 'exited', exitCode: 2 })
    expect(s.terms.owns(dev.ptyId)).toBe(true)
  })

  it('troca variáveis no comando e guarda o comando cru', async () => {
    const s = setup()
    const t = await s.terms.open(s.task.id, { command: 'code {worktree_path} {branch}' })
    expect(s.calls[0]!.args).toEqual(['-lc', `code '${s.wt}' 'feat/rodar'`])
    expect(t.command).toBe('code {worktree_path} {branch}')
    expect(t.title).toBe('code {worktree_path} {branch}')
    expect(s.terms.list(s.task.id)[0]!.command).toBe('code {worktree_path} {branch}')
  })

  it('no cmd usa aspas duplas e recusa valor sem escape seguro', async () => {
    const s = setup()
    const win = new TaskTerminals({
      ptyHost: s.ptyHost,
      tasks: s.h.service,
      shell: () => 'cmd.exe',
      platform: 'win32',
    })
    await win.open(s.task.id, { command: 'echo {task_name}' })
    expect(s.calls[0]!.args).toBe('/d /s /c "echo "Rodar app""')
    await win.open(s.task.id, { command: 'code {worktree_path}' })
    expect(s.calls[1]!.args).toBe(`/d /s /c "code "${s.wt}""`)
    await win.open(s.task.id, {})
    expect(s.calls[2]!.args).toEqual([])
    s.h.service.renameTask(s.task.id, 'a"b')
    await expect(win.open(s.task.id, { command: 'echo {task_name}' })).rejects.toThrow(/cmd/)
    expect(s.calls).toHaveLength(3)
  })

  it('attach devolve o terminal, o tamanho e o scrollback', async () => {
    const s = setup()
    const t = await s.terms.open(s.task.id, {})
    s.ptys[0]!.emitData('oi\r\n')
    const att = s.terms.attach(s.task.id, t.id)
    expect(att.terminal.id).toBe(t.id)
    expect(att.scrollback).toContain('oi')
    expect(att.cols).toBeGreaterThan(0)
    expect(() => s.terms.attach(s.task.id, 'nao-existe')).toThrow(/não encontrad/)
  })

  it('fechar mata o processo e tira da lista', async () => {
    const s = setup()
    const a = await s.terms.open(s.task.id, {})
    const b = await s.terms.open(s.task.id, {})
    s.terms.close(s.task.id, a.id)
    expect(s.ptys[0]?.killed).toEqual(['SIGTERM'])
    expect(s.terms.list(s.task.id).map((t) => t.id)).toEqual([b.id])
    expect(s.terms.owns(a.ptyId)).toBe(false)
    expect(() => s.terms.close(s.task.id, a.id)).toThrow(/não encontrad/)
  })

  it('limite de 8 terminais por tarefa, também em aberturas simultâneas', async () => {
    const s = setup()
    const first = await Promise.allSettled(
      Array.from({ length: 10 }, () => s.terms.open(s.task.id, {})),
    )
    expect(first.filter((r) => r.status === 'fulfilled')).toHaveLength(8)
    expect(first.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { code: 'conflict', message: expect.stringContaining('8') },
    })
    expect(s.calls).toHaveLength(8)
    // Fechar um libera vaga.
    s.terms.close(s.task.id, s.terms.list(s.task.id)[0]!.id)
    await expect(s.terms.open(s.task.id, {})).resolves.toBeTruthy()
  })

  it('sem worktree roda na raiz do projeto', async () => {
    const s = setup()
    const root = join(s.base, 'raiz')
    mkdirSync(root)
    const project = s.h.service.addProject({ rootPath: root })
    const solo = s.h.service.createTask({
      projectId: project.id,
      title: 'Avulso',
      kind: 'solo',
      worktreePath: null,
      branch: null,
      baseBranch: null,
      leadRoleId: null,
      soloProvider: 'claude',
    })
    await s.terms.open(solo.id, { command: 'ls' })
    expect(s.calls[0]?.cwd).toBe(root)
  })

  it('não cria Session; arquivada não abre; stopTask mata todos mas mantém na lista', async () => {
    const s = setup()
    await s.terms.open(s.task.id, {})
    await s.terms.open(s.task.id, { command: 'sleep 9' })
    expect(s.h.service.listSessions(s.task.id)).toEqual([])
    s.terms.stopTask(s.task.id)
    expect(s.ptys.map((p) => p.killed)).toEqual([['SIGTERM'], ['SIGTERM']])
    expect(s.terms.list(s.task.id).every((t) => t.status === 'exited')).toBe(true)
    s.h.service.markTaskArchived(s.task.id)
    await expect(s.terms.open(s.task.id, {})).rejects.toThrow(/arquivada/)
  })

  it('arquivar durante o spawn não deixa pty vivo', async () => {
    const s = setup()
    const opening = s.terms.open(s.task.id, {})
    s.h.service.markTaskArchived(s.task.id)
    await expect(opening).rejects.toThrow(/arquivada/)
    expect(s.ptyHost.liveCount()).toBe(0)
    expect(s.terms.list(s.task.id)).toEqual([])
  })
})
