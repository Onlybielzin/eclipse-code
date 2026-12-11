// Lider Claude de tarefa com time pelo ACP, com o runtime ACP de verdade contra o agente ACP
// falso (tests/fixtures/fake-acp-agent.mjs). Servicos completos (SQLite, ponte MCP, relay de
// avisos); sem pty, sem modelo real e sem janela.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LeaderActivityEvent, Session } from '@shared/domain'
import type {
  LeaderNoticeAttachment,
  McpBridgeServer,
  MemberRuntime,
  PtyHost,
  WorktreeService,
} from '@shared/ports'
import { startAppServices, type AppServices } from '../../src/main/app'
import { AppTeamCoordinator } from '../../src/main/app/teamCoordinator'
import type { LeaderModule } from '../../src/main/leader'
import { startTeamTurnRelay } from '../../src/main/mcp'
import { createHarness, seedTeam } from '../../src/main/tasks/testing'
import { buildMcpServerForTests } from '../helpers/buildMcpServer'

const FAKE_ACP = resolve(__dirname, '../fixtures/fake-acp-agent.mjs')

interface Recorded {
  method: string
  params: Record<string, unknown>
}

interface Block {
  type: string
  text?: string
  uri?: string
  mimeType?: string
}

let dir: string
let mcpServerScript: string
const cleanups: (() => Promise<void>)[] = []

beforeAll(async () => {
  mcpServerScript = await buildMcpServerForTests()
}, 60_000)

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ecn-leader-acp-'))
})

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
  rmSync(dir, { recursive: true, force: true })
})

afterAll(() => undefined)

function recorded(): Recorded[] {
  const file = join(dir, 'acp.jsonl')
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Recorded)
}

/** Prompts que o agente recebeu da sessao do provedor, em ordem. */
function promptsOf(providerSessionId: string | null): Block[][] {
  return recorded()
    .filter((r) => r.method === 'prompt-blocks' && r.params['sessionId'] === providerSessionId)
    .map((r) => r.params['blocks'] as Block[])
}

async function waitFor<T>(what: string, check: () => T | null | undefined | false, ms = 30_000) {
  const until = Date.now() + ms
  for (;;) {
    const value = check()
    if (value) return value
    if (Date.now() > until) throw new Error(`prazo esgotado esperando: ${what}`)
    await new Promise((r) => setTimeout(r, 30))
  }
}

/** Tempo para a fila tentar entregar (o idle do app espera o turno preso, entao nao serve). */
const pause = () => new Promise((r) => setTimeout(r, 400))

function makeRepo(): string {
  const repo = join(dir, 'repo')
  if (existsSync(repo)) return repo
  mkdirSync(repo)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' })
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'teste@example.com')
  git('config', 'user.name', 'Teste')
  writeFileSync(join(repo, 'README.md'), 'teste\n')
  git('add', '.')
  git('commit', '-q', '-m', 'inicio')
  return repo
}

/** Sobe os servicos; `leaderEnv` muda a cada partida (o agente falso le o ambiente na abertura). */
async function boot(leaderEnv: Record<string, string> = {}) {
  const empty = join(dir, 'vazio')
  mkdirSync(empty, { recursive: true })
  const services: AppServices = await startAppServices({
    paths: {
      userData: join(dir, 'data'),
      database: join(dir, 'data', 'eclipse.sqlite'),
      runtime: join(dir, 'run'),
      worktrees: join(dir, 'wt'),
    },
    mcpServerScript,
    limits: { maxLiveAgents: 5, maxLiveMembersPerTask: 3 },
    memberTimeouts: { turnTimeoutMs: 30_000, silenceTimeoutMs: 20_000 },
    leaderTimeouts: { turnTimeoutMs: 60_000, silenceTimeoutMs: 30_000 },
    acp: {
      resolveCommand: (request) => ({
        command: process.execPath,
        args: [FAKE_ACP],
        env: {
          ELECTRON_RUN_AS_NODE: '1',
          FAKE_ACP_MODE: request.subtaskId === null ? 'normal' : 'mcp',
          FAKE_ACP_RECORD: join(dir, 'acp.jsonl'),
          ...(request.subtaskId === null ? leaderEnv : {}),
        },
      }),
      startTimeoutMs: 15_000,
      cancelGraceMs: 300,
      killGraceMs: 500,
      textFlushMs: 20,
    },
    leader: { dirs: { claudeConfigDirs: [empty], codexHomes: [empty] } },
    noticeRetryIntervalMs: 0,
    ptyHost: { killGraceMs: 500, disposeTimeoutMs: 3_000 },
  })
  let disposed = false
  const dispose = async () => {
    if (disposed) return
    disposed = true
    await services.dispose()
  }
  cleanups.push(dispose)
  return { services, dispose }
}

function seedProject(services: AppServices) {
  const { tasks } = services
  const project = tasks.addProject({ rootPath: makeRepo() })
  tasks.saveRole({
    projectId: project.id,
    roleId: tasks.findRoleByName(project.id, 'Líder')?.id,
    name: 'Líder',
    description: '',
    provider: 'claude',
    model: null,
    promptTemplate: 'Lidere a tarefa {{tarefa}} em {{worktree}}.',
    isLead: true,
    access: 'full',
  })
  const dev = tasks.saveRole({
    projectId: project.id,
    roleId: tasks.findRoleByName(project.id, 'Dev')?.id,
    name: 'Dev',
    description: '',
    provider: 'claude',
    model: 'haiku',
    promptTemplate: 'Você é dev. Subtarefa: {{subtarefa}}.',
    isLead: false,
    access: 'no_commit',
  })
  return { project, dev }
}

async function newTask(services: AppServices, title = 'Abrir Líder pelo ACP') {
  const { project, dev } = seedProject(services)
  const task = await services.coordinator.createTask({
    projectId: project.id,
    title,
    kind: 'team',
    useWorktree: false,
  })
  return { task, dev }
}

const leaderOf = (services: AppServices, taskId: string): Session =>
  services.tasks.getLiveLeaderSession(taskId)!

/** Líder já com a sessão do provedor (a linha do banco existe antes de o agente subir). */
const runningLeader = (services: AppServices, taskId: string): Session | null => {
  const live = services.tasks.getLiveLeaderSession(taskId)
  return live?.status === 'running' && live.providerSessionId ? live : null
}

describe('Líder ACP (agente ACP falso)', () => {
  it('tarefa nova com time e Claude abre sessão leader-acp com MCP e prompt de abertura', async () => {
    const { services } = await boot()
    const { task } = await newTask(services)
    await waitFor('turno de abertura', () =>
      services.tasks
        .listLeaderActivity(task.id, null, 100)
        .events.some((e) => e.payload.kind === 'turn_end'),
    )
    await services.idle()

    const leader = leaderOf(services, task.id)
    expect(leader).toMatchObject({ kind: 'leader-acp', provider: 'claude', status: 'running' })
    expect(leader.providerSessionId).toMatch(/^fake-/)
    const created = recorded().filter((r) => r.method === 'session/new')
    expect(created).toHaveLength(1)
    const mcp = created[0]!.params['mcpServers'] as { name: string }[]
    expect(mcp[0]!.name).toBe('eclipse')
    const [kickoff] = promptsOf(leader.providerSessionId)
    expect(kickoff![0]!.text).toContain('Tarefa: Abrir Líder pelo ACP')
    // O chat tem o prompt e o fim do turno, ligados a tarefa e a sessao do Líder.
    const events = services.tasks.listLeaderActivity(task.id, null, 100).events
    expect(events.map((e) => e.payload.kind)).toContain('prompt')
    expect(events.every((e) => e.sessionId === leader.id && e.taskId === task.id)).toBe(true)
    // Comandos do Líder guardados por tarefa.
    await waitFor('comandos', () => services.coordinator.getLeaderCommands(task.id).length > 0)
  }, 60_000)

  it('o Líder cria subtarefa pelo MCP e o membro abre', async () => {
    const { services } = await boot({
      FAKE_ACP_TOOL: 'subtarefa_criar',
      FAKE_ACP_TOOL_ONCE: '1',
      FAKE_ACP_TOOL_ARGS: JSON.stringify({
        papel: 'Dev',
        titulo: 'Primeira parte',
        instrucoes: 'Faça a primeira parte.',
      }),
    })
    const { task } = await newTask(services)
    await waitFor('subtarefa pronta', () =>
      services.tasks.listSubtasks(task.id).some((s) => s.state === 'completed'),
    )
    await services.idle()
    const [subtask] = services.tasks.listSubtasks(task.id)
    expect(subtask!.title).toBe('Primeira parte')
    expect(
      services.tasks.listSessions(task.id).filter((s) => s.kind === 'member-acp'),
    ).toHaveLength(1)
  }, 60_000)

  it('fim de turno de membro com o Líder ocupado fica pendente e vira o próximo prompt', async () => {
    const release = join(dir, 'release')
    const { services } = await boot({ FAKE_ACP_MODE: 'segura', FAKE_ACP_RELEASE: release })
    const { task, dev } = await newTask(services)
    const leader = await waitFor('Líder aberto', () => runningLeader(services, task.id))
    // Item 8: o turno de abertura comecou e a tarefa esta em andamento.
    await waitFor(
      'em andamento',
      () => services.tasks.getTask(task.id).workflowStatus === 'em_andamento',
    )

    await services.coordinator.createSubtask(
      { role: 'leader', sessionId: leader.id, taskId: task.id, subtaskId: null },
      { roleId: dev.id, title: 'Parte', instructions: 'Faça.', referenceTaskIds: [] },
    )
    await waitFor('membro terminou', () =>
      services.tasks.listSubtasks(task.id).every((s) => s.state === 'completed'),
    )
    await waitFor(
      'aviso na fila',
      () => services.tasks.listPendingLeaderNotices(task.id).length === 1,
    )
    await pause()
    // Líder ocupado: o aviso espera na fila, nenhum segundo prompt saiu.
    expect(services.tasks.listPendingLeaderNotices(task.id)).toHaveLength(1)
    const providerId = leaderOf(services, task.id).providerSessionId
    expect(promptsOf(providerId)).toHaveLength(1)

    writeFileSync(release, '')
    await waitFor(
      'aviso entregue',
      () => services.tasks.listPendingLeaderNotices(task.id).length === 0,
    )
    await services.idle()
    const prompts = promptsOf(providerId)
    expect(prompts).toHaveLength(2)
    expect(prompts[1]![0]!.text).toContain('[eclipse] Subtarefa')
  }, 60_000)

  it('sendToLeader com o Líder ocupado entra na fila; imagem vira bloco image e arquivo sumido não trava', async () => {
    const release = join(dir, 'release')
    const { services } = await boot({ FAKE_ACP_MODE: 'segura', FAKE_ACP_RELEASE: release })
    const { task } = await newTask(services)
    await waitFor('Líder aberto', () => runningLeader(services, task.id))
    const providerId = leaderOf(services, task.id).providerSessionId

    mkdirSync(join(dir, 'anexos'), { recursive: true })
    const png = join(dir, 'anexos', 'tela.png')
    const note = join(dir, 'anexos', 'nota.txt')
    writeFileSync(png, Buffer.from('89504e470d0a1a0a', 'hex'))
    writeFileSync(note, 'oi')
    const attachments: LeaderNoticeAttachment[] = [
      { path: png, name: 'tela.png', mimeType: 'image/png' },
      { path: note, name: 'nota.txt', mimeType: 'text/plain' },
      { path: join(dir, 'anexos', 'sumiu.txt'), name: 'sumiu.txt', mimeType: 'text/plain' },
    ]
    services.coordinator.sendToLeader(task.id, 'Olhe esta tela', attachments)
    await pause()
    const pending = services.tasks.listPendingLeaderNotices(task.id)
    expect(pending).toHaveLength(1)
    expect(pending[0]).toMatchObject({ text: 'Olhe esta tela', subtaskId: null, attachments })

    writeFileSync(release, '')
    await waitFor(
      'mensagem entregue',
      () => services.tasks.listPendingLeaderNotices(task.id).length === 0,
    )
    await services.idle()
    const prompts = promptsOf(providerId)
    expect(prompts).toHaveLength(2)
    const sent = prompts[1]!
    expect(sent.map((b) => b.type)).toEqual(['text', 'image', 'resource_link'])
    expect(sent[0]!.text).toContain('Olhe esta tela')
    expect(sent[0]!.text).not.toContain('[eclipse]')
    expect(sent[0]!.text).toContain('(anexo não encontrado: sumiu.txt)')
    expect(sent[1]!.mimeType).toBe('image/png')
    expect(sent[2]!.uri).toBe(`file://${note}`)
    // O chat mostra o texto da mensagem com os nomes dos anexos.
    const shown = services.tasks
      .listLeaderActivity(task.id, null, 200)
      .events.filter((e) => e.payload.kind === 'prompt')
      .map((e) => (e.payload as { text: string }).text)
    expect(shown.at(-1)).toContain('Anexos: tela.png, nota.txt, sumiu.txt')
  }, 60_000)

  it('processo em segundo plano do Líder: capacidade anunciada, lista com saída, evento e Parar', async () => {
    const out = join(dir, 'dev.log')
    writeFileSync(out, 'vite pronto\nlocal: http://localhost:5173\n')
    const { services } = await boot({ FAKE_ACP_ASYNC: '1', FAKE_ACP_ASYNC_OUT: out })
    const events: { taskId: string; processes: { state: string }[] }[] = []
    services.onUiEvent((m) => {
      if (m.channel === 'leader.processes')
        events.push(m.payload as (typeof events)[number])
    })
    const { task } = await newTask(services)
    const init = await waitFor('initialize do Líder', () =>
      recorded().find((r) => r.method === 'initialize'),
    )
    expect(JSON.stringify(init.params['clientCapabilities'])).toContain('asyncTasks')
    const [proc] = await waitFor('processo listado', () => {
      const list = services.coordinator.getLeaderProcesses(task.id)
      return list.length > 0 ? list : null
    })
    expect(proc).toMatchObject({
      id: 'bg-1',
      command: 'pnpm dev',
      state: 'running',
      output: ['vite pronto', 'local: http://localhost:5173'],
    })
    expect(events.at(-1)).toMatchObject({ taskId: task.id, processes: [{ state: 'running' }] })

    await services.idle()
    await services.coordinator.stopLeaderProcess(task.id, 'bg-1')
    await waitFor('processo parado', () =>
      services.coordinator.getLeaderProcesses(task.id)[0]?.state === 'stopped',
    )
    expect(recorded().find((r) => r.method === 'async-stop')?.params).toMatchObject({
      asyncTaskId: 'bg-1',
    })
    await expect(services.coordinator.stopLeaderProcess(task.id, 'bg-1')).rejects.toThrow(
      /já terminou/,
    )
  }, 60_000)

  it('sendToLeader fecha a pergunta aberta do Líder', async () => {
    const { services } = await boot()
    const { task } = await newTask(services)
    await waitFor('Líder aberto', () => runningLeader(services, task.id))
    const question = services.tasks.createQuestion({
      taskId: task.id,
      subtaskId: null,
      items: [
        { id: 'i1', prompt: 'Qual banco?', options: [], multiSelect: false, allowFreeText: true },
      ],
    })
    services.coordinator.sendToLeader(task.id, 'Use SQLite.')
    expect(services.tasks.getQuestion(question.id).status).toBe('answered_in_terminal')
    await services.idle()
    expect(() => services.coordinator.sendToLeader(task.id, '   ')).toThrow(/vazia/)
  }, 60_000)

  it('reinício retoma com session/load e sem turno extra; sem session/load abre sessão nova', async () => {
    const first = await boot()
    const { task } = await newTask(first.services)
    await waitFor('turno de abertura', () =>
      first.services.tasks
        .listLeaderActivity(task.id, null, 100)
        .events.some((e) => e.payload.kind === 'turn_end'),
    )
    await first.services.idle()
    const old = leaderOf(first.services, task.id)
    await first.dispose()

    // Partida 2: o mesmo id volta por session/load, sem nenhum prompt novo.
    const second = await boot()
    await waitFor('Líder de volta', () => {
      const live = runningLeader(second.services, task.id)
      return live && live.id !== old.id ? live : null
    })
    await second.services.idle()
    const back = leaderOf(second.services, task.id)
    expect(back).toMatchObject({ kind: 'leader-acp', providerSessionId: old.providerSessionId })
    const loads = recorded().filter((r) => r.method === 'session/load')
    expect(loads.map((r) => r.params['sessionId'])).toEqual([old.providerSessionId])
    expect(promptsOf(old.providerSessionId)).toHaveLength(1)
    expect(second.services.tasks.listPendingLeaderNotices(task.id)).toEqual([])
    await second.dispose()

    // Partida 3: agente sem loadSession abre sessão nova; nada de aviso de "retomada".
    const third = await boot({ FAKE_ACP_NO_LOAD: '1' })
    await waitFor(
      'sessão nova',
      () => recorded().filter((r) => r.method === 'session/new').length === 2,
    )
    const fresh = await waitFor('Líder da partida 3', () => runningLeader(third.services, task.id))
    await third.services.idle()
    expect(fresh.providerSessionId).not.toBe(old.providerSessionId)
    const texts = promptsOf(fresh.providerSessionId)
      .flat()
      .map((b) => b.text ?? '')
    expect(texts.join('\n')).not.toContain('foi retomada')
    expect(texts[0]).toContain('Tarefa: Abrir Líder pelo ACP')
  }, 90_000)
})

/** O historico do .jsonl no formato do replaySessionHistory (o que o chat tem, em session/update). */
function toUpdates(events: LeaderActivityEvent[]): Record<string, unknown>[] {
  return events.flatMap((e): Record<string, unknown>[] => {
    const p = e.payload
    const messageId = `m${e.id}`
    switch (p.kind) {
      case 'prompt':
        return [
          {
            sessionUpdate: 'user_message_chunk',
            messageId,
            content: { type: 'text', text: p.text },
          },
        ]
      case 'text':
        return [
          {
            sessionUpdate: 'agent_message_chunk',
            messageId,
            content: { type: 'text', text: p.text },
          },
        ]
      case 'thought':
        return [
          {
            sessionUpdate: 'agent_thought_chunk',
            messageId,
            content: { type: 'text', text: p.text },
          },
        ]
      case 'tool_call':
        return [
          {
            sessionUpdate: 'tool_call',
            toolCallId: p.toolCallId,
            title: p.title,
            kind: p.toolKind ?? 'other',
            status: 'pending',
          },
        ]
      case 'tool_result':
        return [
          {
            sessionUpdate: 'tool_call_update',
            toolCallId: p.toolCallId,
            status: p.status,
            content: [{ type: 'content', content: { type: 'text', text: p.output ?? '' } }],
          },
        ]
      default:
        return []
    }
  })
}

/** O que o terminal acrescentou: uma mensagem do usuario, uma ferramenta e a resposta. */
const TERMINAL_UPDATES: Record<string, unknown>[] = [
  {
    sessionUpdate: 'user_message_chunk',
    messageId: 'u-term',
    content: { type: 'text', text: 'rode os testes no terminal' },
  },
  {
    sessionUpdate: 'tool_call',
    toolCallId: 'toolu_term',
    title: 'pnpm test',
    kind: 'execute',
    status: 'pending',
  },
  {
    sessionUpdate: 'tool_call_update',
    toolCallId: 'toolu_term',
    status: 'completed',
    content: [{ type: 'content', content: { type: 'text', text: '14 passaram' } }],
  },
  {
    sessionUpdate: 'agent_message_chunk',
    messageId: 'a-term',
    content: { type: 'text', text: 'Testes ok pelo terminal.' },
  },
]

describe('Líder ACP: o que foi feito no terminal entra no chat (replay do session/load)', () => {
  it('importa só o trecho novo, marcado; o segundo load não duplica; replay menor não apaga', async () => {
    const history = join(dir, 'history.json')
    const listAll = (s: AppServices, taskId: string) =>
      s.tasks.listLeaderActivity(taskId, null, 1_000).events

    // Partida 1: conversa pelo chat (o agente falso gera atividade ao vivo).
    const first = await boot()
    const { task } = await newTask(first.services)
    await waitFor('turno de abertura', () =>
      listAll(first.services, task.id).some((e) => e.payload.kind === 'turn_end'),
    )
    await first.services.idle()
    const old = leaderOf(first.services, task.id)
    const chatEvents = listAll(first.services, task.id)
    await first.dispose()

    // Partida 2: o terminal acrescentou mensagens ao historico; o chat volta por session/load.
    writeFileSync(history, JSON.stringify([...toUpdates(chatEvents), ...TERMINAL_UPDATES]))
    const second = await boot({ FAKE_ACP_HISTORY: history })
    await waitFor('Líder de volta', () => {
      const live = runningLeader(second.services, task.id)
      return live && live.id !== old.id ? live : null
    })
    await second.services.idle()
    const afterSecond = listAll(second.services, task.id)
    const imported = afterSecond.filter((e) => e.payload.origin === 'terminal')
    expect(imported.map((e) => e.payload.kind)).toEqual([
      'prompt',
      'tool_call',
      'tool_result',
      'text',
      'turn_end',
    ])
    expect(imported.map((e) => (e.payload.kind === 'text' ? e.payload.text : null))).toContain(
      'Testes ok pelo terminal.',
    )
    expect(new Set(imported.map((e) => e.turnId)).size).toBe(1)
    expect(imported[0]!.turnId).not.toBe(chatEvents[0]!.turnId)
    expect(afterSecond.slice(0, chatEvents.length).map((e) => e.id)).toEqual(
      chatEvents.map((e) => e.id),
    )
    // Sem modelo: nenhum prompt novo, nenhum aviso na fila.
    expect(promptsOf(old.providerSessionId)).toHaveLength(1)
    expect(second.services.tasks.listPendingLeaderNotices(task.id)).toEqual([])
    expect(second.services.coordinator.leaderActivity(task.id)).not.toBe('working')
    await second.dispose()

    // Partida 3: mesmo historico, nada novo.
    writeFileSync(history, JSON.stringify([...toUpdates(chatEvents), ...TERMINAL_UPDATES]))
    const third = await boot({ FAKE_ACP_HISTORY: history })
    await waitFor('Líder da partida 3', () => {
      const live = runningLeader(third.services, task.id)
      return live && live.id !== old.id ? live : null
    })
    await third.services.idle()
    expect(listAll(third.services, task.id)).toHaveLength(afterSecond.length)
    await third.dispose()

    // Partida 4: historico menor (conversa compactada): nada some, nada entra.
    writeFileSync(history, JSON.stringify(TERMINAL_UPDATES.slice(0, 1)))
    const fourth = await boot({ FAKE_ACP_HISTORY: history })
    await waitFor('Líder da partida 4', () => runningLeader(fourth.services, task.id))
    await fourth.services.idle()
    expect(listAll(fourth.services, task.id)).toHaveLength(afterSecond.length)
  }, 120_000)
})

describe('Líder que continua no pty', () => {
  function setup() {
    const { service: tasks } = createHarness()
    const fx = seedTeam(tasks, join(dir, 'repo'))
    const startSession = vi.fn()
    const noop = () => () => undefined
    const leaderAgents = {
      startSession,
      onActivity: noop,
      onSessionExit: noop,
      isAlive: () => false,
      dispose: async () => undefined,
    } as unknown as MemberRuntime
    const launch = vi.fn(async (request: { sessionId: string }) => ({
      ptyId: `pty-${request.sessionId}`,
      pid: 123,
      resumed: false,
      command: { command: 'claude', args: [], env: {} },
    }))
    const leader = {
      launcher: { launch },
      canResume: async () => true,
      sessions: { onEvent: noop, get: () => null },
      relay: { deliver: async () => ({ delivered: true, attempts: 1 }) },
      dispose: async () => undefined,
    } as unknown as LeaderModule
    const bridge = {
      issueToken: () => 'tok',
      revokeSession: () => undefined,
      launchSpec: () => ({ name: 'eclipse', command: process.execPath, args: [], env: {} }),
    } as unknown as McpBridgeServer
    const turnRelay = startTeamTurnRelay({
      tasks,
      relay: leader.relay,
      notices: tasks,
      retryIntervalMs: 0,
    })
    const coordinator = new AppTeamCoordinator({
      tasks,
      ptyHost: { isAlive: () => true, kill: () => undefined } as unknown as PtyHost,
      leader,
      members: {
        onActivity: noop,
        onSessionExit: noop,
        dispose: async () => undefined,
      } as unknown as MemberRuntime,
      leaderAgents,
      worktrees: {} as WorktreeService,
      bridge,
      worktreesRoot: join(dir, 'wts'),
      leaderNotices: turnRelay,
    })
    cleanups.push(async () => {
      turnRelay.stop()
      await coordinator.shutdown()
    })
    return { tasks, fx, coordinator, startSession, launch }
  }

  const taskInput = (projectId: string, over: Record<string, unknown> = {}) => ({
    projectId,
    title: 'Tarefa',
    kind: 'team' as const,
    worktreePath: null,
    branch: null,
    baseBranch: null,
    leadRoleId: null,
    soloProvider: null,
    ...over,
  })

  it('tarefa com sessão leader-pty antiga segue no pty', async () => {
    const h = setup()
    const old = h.tasks.openSession({
      taskId: h.fx.task.id,
      subtaskId: null,
      roleId: null,
      kind: 'leader-pty',
      provider: 'claude',
      model: null,
      cwd: '/wt/corrigir-login',
      providerSessionId: 'antiga',
    })
    h.tasks.endSession(old.id, { reason: 'closed', exitCode: null })
    const session = await h.coordinator.ensureLeader(h.fx.task.id)
    expect(session.kind).toBe('leader-pty')
    expect(h.launch).toHaveBeenCalledTimes(1)
    expect(h.startSession).not.toHaveBeenCalled()
  })

  it('Líder Codex e tarefa solo seguem no pty; Líder Claude sem histórico vai para o ACP', async () => {
    const h = setup()
    // fx.dev usa o provedor codex.
    const codex = h.tasks.createTask(taskInput(h.fx.project.id, { leadRoleId: h.fx.dev.id }))
    expect((await h.coordinator.ensureLeader(codex.id)).kind).toBe('leader-pty')
    const solo = h.tasks.createTask(
      taskInput(h.fx.project.id, { kind: 'solo', soloProvider: 'claude' }),
    )
    expect((await h.coordinator.ensureLeader(solo.id)).kind).toBe('leader-pty')
    expect(h.launch).toHaveBeenCalledTimes(2)
    expect(h.startSession).not.toHaveBeenCalled()

    const claude = h.tasks.createTask(taskInput(h.fx.project.id, { leadRoleId: h.fx.lead.id }))
    h.startSession.mockRejectedValue(new Error('nao abre'))
    await expect(h.coordinator.ensureLeader(claude.id)).rejects.toThrow('nao abre')
    expect(h.startSession).toHaveBeenCalled()
    expect(h.launch).toHaveBeenCalledTimes(2)
  })
})
