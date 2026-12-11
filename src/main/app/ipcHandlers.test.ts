import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { QuestionItem } from '@shared/domain'
import { parseIpcInvokeRequest } from '@shared/ipc'
import { createHarness, seedTeam } from '../tasks/testing'
import { createIpcHandlers } from './ipcHandlers'
import { createIpcRouter } from './ipcRouter'
import type { AppServices } from './services'

const ITEM: QuestionItem = {
  id: 'i1',
  prompt: 'Qual banco?',
  options: [
    { id: 'a', label: 'Postgres' },
    { id: 'b', label: 'SQLite' },
  ],
  multiSelect: false,
  allowFreeText: false,
}

function handlersFor(service: AppServices['tasks']) {
  // projects.summary so le o TaskService; o coordinator nao e tocado.
  return createIpcHandlers(
    {
      tasks: service,
      coordinator: {} as AppServices['coordinator'],
      brain: {} as AppServices['brain'],
      worktrees: {} as AppServices['worktrees'],
      taskTerminals: { owns: () => false } as unknown as AppServices['taskTerminals'],
    },
    { homeDir: '/home/vings' },
  )
}

describe('projects.add', () => {
  it('pasta já cadastrada com initGit dá conflict antes de mexer no disco', async () => {
    const { service } = createHarness()
    service.addProject({ rootPath: '/repo/a' })
    let initCalls = 0
    const handlers = createIpcHandlers(
      {
        tasks: service,
        coordinator: {} as AppServices['coordinator'],
        brain: {} as AppServices['brain'],
        worktrees: {
          initRepository: async () => {
            initCalls += 1
          },
        } as unknown as AppServices['worktrees'],
        taskTerminals: { owns: () => false } as unknown as AppServices['taskTerminals'],
      },
      { homeDir: '/home/vings' },
    )
    const result = await handlers['projects.add']({ rootPath: '/repo/a', initGit: true }).catch(
      (e: unknown) => e,
    )
    expect(result).toMatchObject({ code: 'conflict' })
    expect(initCalls).toBe(0)
  })
})

describe('projects.summary', () => {
  it('conta tarefas não arquivadas e perguntas abertas de cada projeto', async () => {
    const { service } = createHarness()
    const fx = seedTeam(service, '/repo/a')
    const second = service.createTask({
      projectId: fx.project.id,
      title: 'Outra tarefa',
      kind: 'solo',
      worktreePath: null,
      branch: null,
      baseBranch: null,
      leadRoleId: null,
      soloProvider: 'claude',
    })
    const archived = service.createTask({
      projectId: fx.project.id,
      title: 'Já lançada',
      kind: 'solo',
      worktreePath: null,
      branch: null,
      baseBranch: null,
      leadRoleId: null,
      soloProvider: 'claude',
    })
    service.createQuestion({ taskId: fx.task.id, subtaskId: null, items: [ITEM] })
    const answered = service.createQuestion({
      taskId: second.id,
      subtaskId: null,
      items: [ITEM],
    })
    service.answerQuestion(answered.id, [{ itemId: 'i1', optionIds: ['a'], text: null }])
    // Pergunta aberta numa tarefa arquivada fecha junto com ela e sai da conta.
    service.createQuestion({ taskId: archived.id, subtaskId: null, items: [ITEM] })
    service.markTaskArchived(archived.id)
    const empty = service.addProject({ rootPath: '/repo/b' })

    const summary = await handlersFor(service)['projects.summary']({})

    expect(summary).toEqual({
      homeDir: '/home/vings',
      projects: [
        { projectId: fx.project.id, openTasks: 2, needsYou: 1 },
        { projectId: empty.id, openTasks: 0, needsYou: 0 },
      ],
    })
  })

  it('sem projetos devolve lista vazia; entrada com campo extra é recusada', async () => {
    const { service } = createHarness()
    const route = createIpcRouter(handlersFor(service))
    expect(await route({ channel: 'projects.summary', input: {} })).toEqual({
      ok: true,
      value: { homeDir: '/home/vings', projects: [] },
    })
    const bad = await route({ channel: 'projects.summary', input: { projectId: 'p1' } })
    expect(bad.ok === false && bad.error.code).toBe('invalid_input')
  })
})

describe('projects.summary em espera', () => {
  it('pergunta aberta de tarefa Em espera não conta como precisa de você', async () => {
    const { service } = createHarness()
    const fx = seedTeam(service, '/repo/a')
    service.createQuestion({ taskId: fx.task.id, subtaskId: null, items: [ITEM] })
    // A tela de espera esconde a pergunta: contar aqui mostra "1 precisa de você" sem nada para responder.
    service.setTaskWorkflowStatus(fx.task.id, 'em_espera', 'user')
    const summary = await handlersFor(service)['projects.summary']({})
    expect(summary.projects[0]).toMatchObject({ projectId: fx.project.id, needsYou: 0 })
  })
})

describe('leader.send', () => {
  function leaderSetup() {
    const { service } = createHarness()
    const fx = seedTeam(service, '/repo/a')
    const dir = mkdtempSync(join(tmpdir(), 'anexos-'))
    const sent: { taskId: string; text: string; attachments: unknown[] }[] = []
    const cancelled: string[] = []
    const handlers = createIpcHandlers(
      {
        tasks: service,
        coordinator: {
          sendToLeader: (taskId: string, text: string, attachments: unknown[]) =>
            void sent.push({ taskId, text, attachments }),
          cancelLeader: async (taskId: string) => void cancelled.push(taskId),
          getLeaderCommands: () => [{ name: 'compact', description: 'Resume a conversa' }],
        } as unknown as AppServices['coordinator'],
        brain: {} as AppServices['brain'],
        worktrees: {} as AppServices['worktrees'],
        taskTerminals: { owns: () => false } as unknown as AppServices['taskTerminals'],
      },
      { homeDir: '/home/vings', attachmentsDir: dir },
    )
    return { route: createIpcRouter(handlers), fx, dir, sent, cancelled, service }
  }
  const file = (name: string, bytes = 'oi') => ({
    name,
    mimeType: 'text/plain',
    dataBase64: Buffer.from(bytes).toString('base64'),
  })
  const code = (r: Awaited<ReturnType<ReturnType<typeof createIpcRouter>>>) =>
    r.ok ? null : r.error

  it('salva o anexo fora da worktree e entrega o caminho ao Líder', async () => {
    const { route, fx, dir, sent } = leaderSetup()
    const r = await route({
      channel: 'leader.send',
      input: { taskId: fx.task.id, text: 'veja', attachments: [file('nota.txt', 'conteudo')] },
    })
    expect(r.ok).toBe(true)
    expect(sent).toHaveLength(1)
    const att = sent[0]?.attachments[0] as { path: string; name: string; mimeType: string }
    expect(att).toMatchObject({ name: 'nota.txt', mimeType: 'text/plain' })
    expect(att.path.startsWith(join(dir, fx.task.id))).toBe(true)
    expect(att.path.startsWith('/repo/a')).toBe(false)
    expect(readFileSync(att.path, 'utf8')).toBe('conteudo')
  })

  it('recusa texto vazio sem anexo, 6 anexos, nome com .. ou barra e anexo acima de 10 MB', async () => {
    const { route, fx, sent, dir } = leaderSetup()
    const send = (text: string, attachments: unknown[]) =>
      route({ channel: 'leader.send', input: { taskId: fx.task.id, text, attachments } })
    expect(code(await send('  ', []))).toMatchObject({ code: 'invalid_input' })
    expect(
      code(
        await send(
          'x',
          Array.from({ length: 6 }, (_, i) => file(`a${i}.txt`)),
        ),
      ),
    ).toMatchObject({
      code: 'invalid_input',
    })
    expect(code(await send('x', [file('..')]))).toMatchObject({ code: 'invalid_input' })
    expect(code(await send('x', [file('a/b.txt')]))).toMatchObject({ code: 'invalid_input' })
    expect(code(await send('x', [file('a\\b.txt')]))).toMatchObject({ code: 'invalid_input' })
    const big = await send('x', [file('grande.bin', 'a'.repeat(10 * 1024 * 1024 + 1))])
    expect(code(big)).toMatchObject({ code: 'invalid_input' })
    expect(code(big)?.message).toContain('10 MB')
    expect(sent).toHaveLength(0)
    expect(existsSync(join(dir, fx.task.id))).toBe(false)
  })

  it('aceita só anexo, sem texto', async () => {
    const { route, fx, sent } = leaderSetup()
    const r = await route({
      channel: 'leader.send',
      input: { taskId: fx.task.id, text: '', attachments: [file('a.txt')] },
    })
    expect(r.ok).toBe(true)
    expect(sent).toHaveLength(1)
  })

  it('cancel, commands e activity chegam ao coordenador e ao TaskService', async () => {
    const { route, fx, cancelled } = leaderSetup()
    expect(await route({ channel: 'leader.cancel', input: { taskId: fx.task.id } })).toEqual({
      ok: true,
      value: undefined,
    })
    expect(cancelled).toEqual([fx.task.id])
    expect(await route({ channel: 'leader.commands', input: { taskId: fx.task.id } })).toEqual({
      ok: true,
      value: [{ name: 'compact', description: 'Resume a conversa' }],
    })
    expect(
      await route({ channel: 'leader.activity', input: { taskId: fx.task.id, limit: 10 } }),
    ).toEqual({ ok: true, value: { events: [], lastId: null, hasMore: false } })
  })
})

describe('leader.processes e leader.stopProcess', () => {
  it('lista os processos e Parar chega ao coordenador com os dois ids', async () => {
    const { route, fx, stops } = (() => {
      const { service } = createHarness()
      const fx = seedTeam(service, '/repo/a')
      const stops: { taskId: string; processId: string }[] = []
      const handlers = createIpcHandlers({
        tasks: service,
        coordinator: {
          getLeaderProcesses: () => [{ id: 'bg-1', command: 'pnpm dev' }],
          stopLeaderProcess: async (taskId: string, processId: string) =>
            void stops.push({ taskId, processId }),
        } as unknown as AppServices['coordinator'],
        brain: {} as AppServices['brain'],
        worktrees: {} as AppServices['worktrees'],
        taskTerminals: { owns: () => false } as unknown as AppServices['taskTerminals'],
      })
      return { route: createIpcRouter(handlers), fx, stops }
    })()
    expect(await route({ channel: 'leader.processes', input: { taskId: fx.task.id } })).toEqual({
      ok: true,
      value: [{ id: 'bg-1', command: 'pnpm dev' }],
    })
    await route({ channel: 'leader.stopProcess', input: { taskId: fx.task.id, processId: 'bg-1' } })
    expect(stops).toEqual([{ taskId: fx.task.id, processId: 'bg-1' }])
  })

  it('recusa payload inválido: sem processId, vazio, campo extra e tipo errado', async () => {
    const parse = (input: unknown) => parseIpcInvokeRequest({ channel: 'leader.stopProcess', input })
    expect(parse({ taskId: 't1' }).ok).toBe(false)
    expect(parse({ taskId: 't1', processId: '' }).ok).toBe(false)
    expect(parse({ taskId: 't1', processId: 'bg-1', path: '/etc/passwd' }).ok).toBe(false)
    expect(parse({ taskId: 't1', processId: 7 }).ok).toBe(false)
    expect(parse({ taskId: 't1', processId: 'bg-1' }).ok).toBe(true)
  })
})

describe('tasks.running', () => {
  it('valida a entrada, repassa watchedIds e usa a atividade do Líder', async () => {
    const { service } = createHarness()
    const fx = seedTeam(service, '/repo/a')
    const handlers = createIpcHandlers(
      {
        tasks: service,
        coordinator: { leaderActivity: () => 'working' } as unknown as AppServices['coordinator'],
        brain: {} as AppServices['brain'],
        worktrees: {} as AppServices['worktrees'],
        taskTerminals: { owns: () => false } as unknown as AppServices['taskTerminals'],
      },
      { homeDir: '/home/vings' },
    )
    const route = createIpcRouter(handlers)
    const ok = await route({ channel: 'tasks.running', input: {} })
    expect(ok).toMatchObject({ ok: true, value: [{ taskId: fx.task.id, leader: 'working' }] })
    expect(
      await route({ channel: 'tasks.running', input: { watchedIds: ['x'.repeat(5)] } }),
    ).toMatchObject({ ok: true })
    for (const input of [{ watchedIds: 'a' }, { extra: 1 }, { watchedIds: [''] }]) {
      expect(await route({ channel: 'tasks.running', input })).toMatchObject({
        ok: false,
        error: { code: 'invalid_input' },
      })
    }
  })
})

describe('roles.delete', () => {
  it('recusa remover o Líder e remove os outros papéis', async () => {
    const { service } = createHarness()
    const fx = seedTeam(service)
    const handlers = handlersFor(service)
    const result = await handlers['roles.delete']({ roleId: fx.lead.id }).catch((e: unknown) => e)
    expect(result).toMatchObject({ code: 'invalid_input' })
    expect(service.listRoles(fx.project.id).map((r) => r.id)).toContain(fx.lead.id)
    await handlers['roles.delete']({ roleId: fx.dev.id })
    expect(service.listRoles(fx.project.id).map((r) => r.id)).not.toContain(fx.dev.id)
  })
})
