// TeamCoordinator com SQLite em memoria e portas falsas (pty, Lider, membros, ponte).
// Nenhum processo real, nenhum modelo, nenhuma janela.
import { describe, expect, it, vi } from 'vitest'
import {
  activeLeaderEvents,
  DomainError,
  type ActivityPayload,
  type LeaderActivityEventDraft,
  type Provider,
  type SessionId,
  type TaskId,
  type TurnResult,
} from '@shared/domain'
import type { McpCaller } from '@shared/mcp'
import { RESTART_PAUSE_MESSAGE } from '@shared/subtaskRules'
import type {
  AgentLimits,
  LeaderLaunchRequest,
  LeaderLaunchResult,
  McpBridgeServer,
  MemberRuntime,
  MemberSessionStart,
  PtyHost,
  MoveToDefaultResult,
  StackState,
  WorktreeService,
} from '@shared/ports'
import type { LeaderModule, LeaderSessionEvent } from '../leader'
import { startTeamTurnRelay } from '../mcp'
import { createHarness, seedTeam, seedWorkingSubtask } from '../tasks/testing'
import { createIpcHandlers } from './ipcHandlers'
import { createIpcRouter } from './ipcRouter'
import type { AppServices } from './services'
import type { SessionCopier, TranscriptMessage } from '../leader/sessionFork'
import { AppTeamCoordinator, type TeamCoordinatorDeps } from './teamCoordinator'

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

function setup(
  options: {
    transcripts?: Set<string>
    /** Ids do provedor cujo transcript terminava no meio do turno (wasMidTurn). */
    midTurn?: Set<string>
    members?: MemberRuntime
    /** Runtime ACP dos Lideres (chat). Sem ele todo Lider abre no pty. */
    leaderAgents?: MemberRuntime
    limits?: () => AgentLimits
    taskTerminals?: { stopTask(taskId: string): void }
    /** Cria worktree falsa (padrao: o teste nao deveria criar). */
    withWorktrees?: boolean
    /** Faz o fastForwardToBase falhar com esta mensagem. */
    fastForwardError?: string
    /** Segura o fastForwardToBase e o create ate o teste resolver. */
    fastForwardGate?: Promise<void>
    createGate?: Promise<void>
    /** Liga o 'idle' do Líder ACP ao relay, como o services.ts (a fila anda ao fechar o turno). */
    idleEvents?: boolean
    /** Cópia da conversa e fotos dos arquivos falsas (rewind do chat). */
    sessionCopier?: SessionCopier
    snapshots?: NonNullable<TeamCoordinatorDeps['snapshots']>
  } = {},
) {
  const { service: tasks, clock } = createHarness()
  const fx = seedTeam(tasks)
  const alive = new Set<string>()
  const killed: string[] = []
  let ptySeq = 0
  const ptyWrites: { ptyId: string; data: string }[] = []
  const ptyHost = {
    isAlive: (id: string) => alive.has(id),
    kill: (id: string) => {
      killed.push(id)
      alive.delete(id)
    },
    write: (ptyId: string, data: string) => {
      ptyWrites.push({ ptyId, data })
    },
    resize: () => undefined,
    size: () => null,
    scrollback: () => '',
  } as unknown as PtyHost

  let coordinatorRef: AppTeamCoordinator | null = null
  const launches: LeaderLaunchRequest[] = []
  let gate: Deferred<void> | null = null
  let resumeGate: Deferred<void> | null = null
  const sessionListeners = new Set<(event: LeaderSessionEvent) => void>()
  const delivered: { sessionId: string; text: string }[] = []
  const transcripts = options.transcripts ?? new Set<string>()
  const midTurn = options.midTurn ?? new Set<string>()
  const leader = {
    launcher: {
      async launch(request: LeaderLaunchRequest): Promise<LeaderLaunchResult> {
        launches.push(request)
        if (gate) await gate.promise
        const ptyId = `pty-${++ptySeq}`
        alive.add(ptyId)
        return {
          ptyId,
          pid: 1000 + ptySeq,
          resumed: request.resumeProviderSessionId !== null,
          command: { command: request.provider, args: [], env: {} },
        }
      },
      buildCommand: () => ({ command: 'claude', args: [], env: {} }),
      locateProviderSessionId: async () => null,
    },
    relay: {
      // Como o services.ts: com chat, o ACP recebe pela fila e o pty pela caixa do gancho (aqui
      // a caixa nao entrega: o aviso segue pendente).
      ...(options.leaderAgents
        ? {
            offer: async (sessionId: SessionId, notices: { id: number; text: string }[]) =>
              tasks.getSession(sessionId).kind === 'leader-acp'
                ? coordinatorRef!.offerLeaderNotices(sessionId, notices)
                : [],
          }
        : {}),
      // Como o relay real (ptyLeaderRelay): cola o aviso e manda Enter direto no PtyHost.
      async deliver(sessionId: SessionId, text: string) {
        delivered.push({ sessionId, text })
        const ptyId = `pty-${ptySeq}`
        if (alive.has(ptyId)) {
          ptyHost.write(ptyId, text)
          ptyHost.write(ptyId, '\r')
        }
        return { delivered: true, attempts: 1 }
      },
    },
    sessions: {
      onEvent(listener: (event: LeaderSessionEvent) => void) {
        sessionListeners.add(listener)
        return () => sessionListeners.delete(listener)
      },
      get: () => null,
      noteUserInput: () => undefined,
    },
    async canResume(input: { provider: Provider; providerSessionId: string; cwd: string }) {
      if (resumeGate) await resumeGate.promise
      return transcripts.has(input.providerSessionId)
    },
    async wasMidTurn(input: { provider: Provider; providerSessionId: string; cwd: string }) {
      return midTurn.has(input.providerSessionId)
    },
    dispose: async () => undefined,
  } as unknown as LeaderModule

  const members =
    options.members ??
    ({
      onActivity: () => () => undefined,
      onSessionExit: () => () => undefined,
      isAlive: () => false,
      close: async () => undefined,
      dispose: async () => undefined,
    } as unknown as MemberRuntime)
  const bridge = {
    issueToken: () => 'tok',
    revokeSession: () => undefined,
    launchSpec: () => ({ name: 'eclipse', command: 'node', args: [], env: {} }),
  } as unknown as McpBridgeServer
  const removedWorktrees: string[] = []
  const createdWorktrees: unknown[] = []
  const fastForwards: { worktreePath: string; baseBranch: string }[] = []
  const stack = {
    state: 'aberta' as StackState,
    moveResult: { ok: true, target: 'origin/main' } as MoveToDefaultResult,
    moves: [] as { worktreePath: string; baseBranch: string; defaultBranch: string }[],
  }
  const published: { taskId: string; text: string }[] = []
  const worktrees = {
    create: async (request: unknown) => {
      createdWorktrees.push(request)
      if (!options.withWorktrees) throw new Error('create não deveria ser chamado')
      await options.createGate
      const n = createdWorktrees.length
      const baseBranch = (request as { baseBranch?: string }).baseBranch ?? 'main'
      return { path: `/wt/novo-${n}`, branch: `eclipse/novo-${n}`, baseBranch }
    },
    getDefaultBranch: async () => 'main',
    listLocalBranches: async () => ['main', 'feat/a'],
    stackState: async () => stack.state,
    moveToDefaultBranch: async (request: (typeof stack.moves)[number]) => {
      stack.moves.push(request)
      return stack.moveResult
    },
    fastForwardToBase: async (request: { worktreePath: string; baseBranch: string }) => {
      fastForwards.push(request)
      await options.fastForwardGate
      if (options.fastForwardError) throw new Error(options.fastForwardError)
      return true
    },
    remove: async (request: { worktreePath: string }) => {
      removedWorktrees.push(request.worktreePath)
    },
  } as unknown as WorktreeService

  const idleListeners = new Set<
    (event: { type: string; sessionId: string; activity?: string }) => void
  >()
  const turnRelay = startTeamTurnRelay({
    tasks,
    relay: leader.relay,
    notices: tasks,
    retryIntervalMs: 0,
    ...(options.idleEvents
      ? {
          leaderEvents: {
            onEvent(listener) {
              idleListeners.add(listener)
              return () => idleListeners.delete(listener)
            },
          },
        }
      : {}),
  })
  const queueEvents: string[] = []
  const activityEvents: { taskId: string; activity: string }[] = []
  const coordinator = new AppTeamCoordinator({
    tasks,
    ptyHost,
    leader,
    members,
    ...(options.leaderAgents ? { leaderAgents: options.leaderAgents } : {}),
    worktrees,
    bridge,
    worktreesRoot: '/wt',
    leaderNotices: turnRelay,
    alerts: { publish: (taskId, text) => void published.push({ taskId, text }) },
    onLeaderActivity: (taskId, activity) => activityEvents.push({ taskId, activity }),
    onLeaderQueue: (taskId) => queueEvents.push(taskId),
    emitLeaderEvent: (event) => {
      for (const listener of idleListeners) listener(event)
    },
    now: () => clock.now(),
    ...(options.taskTerminals ? { taskTerminals: options.taskTerminals } : {}),
    ...(options.sessionCopier ? { sessionCopier: options.sessionCopier } : {}),
    ...(options.snapshots ? { snapshots: options.snapshots } : {}),
    ...(options.limits ? { limits: options.limits } : {}),
  })

  coordinatorRef = coordinator
  const exitLeader = (sessionId: SessionId, exitCode: number) => {
    const ptyId = launches.length > 0 ? `pty-${ptySeq}` : ''
    alive.delete(ptyId)
    for (const listener of sessionListeners) {
      listener({ type: 'exit', sessionId, ptyId, exit: { exitCode, signal: null } })
    }
  }
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await coordinator.idle()
      await turnRelay.idle()
    }
  }
  const emitLeader = (event: LeaderSessionEvent) => {
    for (const listener of sessionListeners) listener(event)
  }
  return {
    tasks,
    fx,
    clock,
    coordinator,
    emitLeader,
    activityEvents,
    queueEvents,
    removedWorktrees,
    createdWorktrees,
    fastForwards,
    stack,
    published,
    launches,
    killed,
    alive,
    delivered,
    ptyWrites,
    turnRelay,
    transcripts,
    exitLeader,
    settle,
    hold: () => {
      gate = deferred<void>()
      return gate
    },
    /** Segura canResume (a abertura ainda nao criou a sessao). */
    holdResume: () => {
      resumeGate = deferred<void>()
      return resumeGate
    },
  }
}

/** Lider anterior encerrado com um id do provedor, como depois de fechar o app. */
function seedPreviousLeader(
  h: ReturnType<typeof setup>,
  taskId: TaskId,
  providerSessionId: string,
) {
  const previous = h.tasks.openSession({
    taskId,
    subtaskId: null,
    roleId: null,
    kind: 'leader-pty',
    provider: 'claude',
    model: null,
    cwd: '/wt/corrigir-login',
    providerSessionId,
  })
  h.tasks.endSession(previous.id, { reason: 'lost_on_restart', exitCode: null })
  return previous
}

describe('aviso de reinício ao Líder retomado', () => {
  const openLostLeader = (h: ReturnType<typeof setup>) =>
    h.tasks.openSession({
      taskId: h.fx.task.id,
      subtaskId: null,
      roleId: null,
      kind: 'leader-pty',
      provider: 'claude',
      model: null,
      cwd: '/wt/corrigir-login',
      providerSessionId: 'conv-1',
    })

  it('sem subtarefa parada: o Líder retomado recebe 1 aviso de reinício', async () => {
    const h = setup({ transcripts: new Set(['conv-1']) })
    openLostLeader(h)
    const report = await h.coordinator.recover()
    expect(report.leadersToResume).toHaveLength(1)
    await h.settle()
    expect(h.launches.at(-1)?.initialNotices).toHaveLength(1)
    expect(h.launches.at(-1)?.initialNotices?.[0]?.text).toContain('Nenhuma subtarefa parou')
  })

  it('Líder interrompido no meio do turno: recebe o aviso específico e é marcado para acordar', async () => {
    const h = setup({ transcripts: new Set(['conv-1']), midTurn: new Set(['conv-1']) })
    openLostLeader(h)
    const report = await h.coordinator.recover()
    expect(report.interruptedLeaderTaskIds).toEqual([h.fx.task.id])
    await h.settle()
    const texts = h.launches.at(-1)?.initialNotices?.map((n) => n.text) ?? []
    expect(texts).toHaveLength(1)
    expect(texts[0]).toContain('no meio do seu turno')
    expect(texts[0]).not.toContain('Nenhuma subtarefa parou')
  })

  it('com subtarefa parada: só o aviso da subtarefa', async () => {
    const h = setup({ transcripts: new Set(['conv-1']) })
    openLostLeader(h)
    const queued = h.tasks.createSubtask({
      taskId: h.fx.task.id,
      roleId: h.fx.dev.id,
      title: 'na fila',
      instructions: 'x',
      referenceTaskIds: [],
    })
    await h.coordinator.recover()
    await h.settle()
    const texts = h.launches.at(-1)?.initialNotices?.map((n) => n.text) ?? []
    expect(texts).toHaveLength(1)
    expect(texts[0]).toContain(queued.id)
  })

  it('segundo reinício sem decisão do Líder: avisa de novo, sem "Nenhuma subtarefa parou"', async () => {
    const h = setup({ transcripts: new Set(['conv-1']) })
    const queued = h.tasks.createSubtask({
      taskId: h.fx.task.id,
      roleId: h.fx.dev.id,
      title: 'na fila',
      instructions: 'x',
      referenceTaskIds: [],
    })
    openLostLeader(h)
    await h.coordinator.recover()
    await h.settle()
    const first = h.launches.at(-1)?.initialNotices?.map((n) => n.text) ?? []
    expect(first).toHaveLength(1)

    // Outra partida: o Líder anterior caiu de novo e a subtarefa continua parada.
    h.tasks.endSession(h.tasks.getLatestLeaderSession(h.fx.task.id)!.id, {
      reason: 'lost_on_restart',
      exitCode: null,
    })
    openLostLeader(h)
    const report = await h.coordinator.recover()
    await h.settle()
    expect(report.pausedSubtasks.map((s) => s.id)).toEqual([queued.id])
    const texts = h.launches.at(-1)?.initialNotices?.map((n) => n.text) ?? []
    expect(texts).toHaveLength(1)
    expect(texts[0]).toContain(queued.id)
    expect(texts[0]).not.toContain('Nenhuma subtarefa parou')
  })
})

describe('Líder Claude: prompt de sistema', () => {
  it('sessão nova: papel inteiro no systemPrompt e primeira mensagem curta', async () => {
    const h = setup()
    await h.coordinator.ensureLeader(h.fx.task.id)
    const launch = h.launches.at(-1)
    expect(launch?.systemPrompt).toContain('tarefa_concluir')
    expect(launch?.initialPrompt).toBe(`Tarefa: ${h.fx.task.title}. Comece.`)
  })

  it('retomada: systemPrompt vai de novo e não há primeira mensagem', async () => {
    const h = setup({ transcripts: new Set(['velho-1']) })
    seedPreviousLeader(h, h.fx.task.id, 'velho-1')
    await h.coordinator.ensureLeader(h.fx.task.id)
    const launch = h.launches.at(-1)
    expect(launch?.systemPrompt).toContain('tarefa_concluir')
    expect(launch?.initialPrompt).toBeNull()
  })
})

describe('Líder: retomada que não existe mais', () => {
  it('sem transcript do provedor abre sessão nova em vez de --resume', async () => {
    const h = setup()
    seedPreviousLeader(h, h.fx.task.id, 'sumiu-1')
    await h.coordinator.ensureLeader(h.fx.task.id)
    expect(h.launches.at(-1)?.resumeProviderSessionId).toBeNull()
  })

  it('--resume que falha não prende a tarefa: abre sessão nova e esquece o id', async () => {
    const h = setup({ transcripts: new Set(['velho-1']) })
    seedPreviousLeader(h, h.fx.task.id, 'velho-1')
    const resumed = await h.coordinator.ensureLeader(h.fx.task.id)
    expect(h.launches.at(-1)?.resumeProviderSessionId).toBe('velho-1')

    // `claude --resume` responde "No conversation found" e sai com 1.
    h.exitLeader(resumed.id, 1)
    await h.settle()

    expect(h.tasks.getSession(resumed.id)).toMatchObject({
      status: 'exited',
      providerSessionId: null,
    })
    expect(h.launches).toHaveLength(2)
    expect(h.launches[1]?.resumeProviderSessionId).toBeNull()
    const live = h.tasks.getLiveLeaderSession(h.fx.task.id)
    expect(live?.status).toBe('running')
    expect(live?.id).not.toBe(resumed.id)

    // E o próximo ensure não volta ao id velho.
    expect(await h.coordinator.ensureLeader(h.fx.task.id)).toMatchObject({ id: live?.id })
    expect(h.launches).toHaveLength(2)
  })
})

describe('tarefa Terminal (avulso sem agente)', () => {
  const terminal = (h: ReturnType<typeof setup>) =>
    h.coordinator.createTask({
      projectId: h.fx.project.id,
      title: 'shell',
      kind: 'solo',
      useWorktree: false,
    })

  it('criar não abre Líder e ensureLeader recusa', async () => {
    const h = setup()
    const task = await terminal(h)
    await h.settle()
    expect(h.launches).toEqual([])
    await expect(h.coordinator.ensureLeader(task.id)).rejects.toMatchObject({
      code: 'invalid_input',
      message: 'tarefa de terminal não tem agente',
    })
    expect(h.launches).toEqual([])
  })

  it('time sem worktree abre o Líder na raiz do projeto e não cria worktree', async () => {
    const h = setup()
    const task = await h.coordinator.createTask({
      projectId: h.fx.project.id,
      title: 't',
      kind: 'team',
      useWorktree: false,
    })
    await h.settle()
    expect(task).toMatchObject({ kind: 'team', worktreePath: null, branch: null })
    expect(h.createdWorktrees).toEqual([])
    expect(h.launches).toHaveLength(1)
    expect(h.launches[0]?.cwd).toBe('/repo/projeto')
  })

  it('agente avulso sem worktree abre o agente na raiz do projeto, sem criar worktree', async () => {
    const h = setup()
    const task = await h.coordinator.createTask({
      projectId: h.fx.project.id,
      title: 'Claude',
      kind: 'solo',
      useWorktree: false,
      soloProvider: 'claude',
    })
    await h.settle()
    expect(task).toMatchObject({ kind: 'solo', worktreePath: null, branch: null })
    expect(h.createdWorktrees).toEqual([])
    expect(h.launches).toHaveLength(1)
    expect(h.launches[0]).toMatchObject({ provider: 'claude', cwd: '/repo/projeto' })
  })
})

describe('processos das abas Iniciar e Terminal', () => {
  it('arquivar e lançar a tarefa param os processos dela', async () => {
    const stopped: string[] = []
    const h = setup({ taskTerminals: { stopTask: (id) => void stopped.push(id) } })
    await h.coordinator.archiveTask(h.fx.task.id, { removeWorktree: false })
    expect(stopped).toEqual([h.fx.task.id])
    const h2 = setup({ taskTerminals: { stopTask: (id) => void stopped.push(id) } })
    await h2.coordinator.setTaskStatus(h2.fx.task.id, 'lancado')
    expect(stopped).toEqual([h.fx.task.id, h2.fx.task.id])
  })
})

describe('Líder encerrado durante a abertura', () => {
  it('arquivar a tarefa enquanto o Líder abre mata o processo que acabou de abrir', async () => {
    const h = setup()
    const gate = h.hold()
    const opening = h.coordinator.ensureLeader(h.fx.task.id)
    await new Promise((r) => setTimeout(r, 0))
    await h.coordinator.archiveTask(h.fx.task.id, { removeWorktree: false })
    gate.resolve()
    const session = await opening
    expect(session.status).toBe('exited')
    expect(h.killed).toEqual(['pty-1'])
    expect(h.alive.size).toBe(0)
  })
})

describe('Em espera durante a abertura do Líder', () => {
  it('a abertura pendente desiste e não cria o Líder; o Retomar depois abre', async () => {
    const h = setup()
    seedPreviousLeader(h, h.fx.task.id, 'prov-1')
    h.transcripts.add('prov-1')
    const gate = h.holdResume()
    const opening = h.coordinator.ensureLeader(h.fx.task.id)
    await new Promise((r) => setTimeout(r, 0))
    const rejected = expect(opening).rejects.toThrow('durante a abertura')
    await h.coordinator.setTaskStatus(h.fx.task.id, 'em_espera')
    gate.resolve()
    await rejected
    expect(h.tasks.getLiveLeaderSession(h.fx.task.id)).toBeNull()
    expect(h.alive.size).toBe(0)
    // O ensure que vem depois da troca de status (botao Retomar) abre o Lider.
    const resumed = await h.coordinator.ensureLeader(h.fx.task.id)
    expect(resumed.status).not.toBe('exited')
    expect(h.tasks.getTask(h.fx.task.id).workflowStatus).toBe('em_espera')
  })
})

describe('Em espera enquanto os membros fecham', () => {
  it('ensureLeader durante o fechamento recusa e não deixa Líder vivo; depois abre', async () => {
    const closeGate = deferred<void>()
    const members = {
      onActivity: () => () => undefined,
      onSessionExit: () => () => undefined,
      isAlive: () => false,
      close: () => closeGate.promise,
      dispose: async () => undefined,
    } as unknown as MemberRuntime
    const h = setup({ members })
    await h.coordinator.ensureLeader(h.fx.task.id)
    seedWorkingSubtask(h.tasks, h.fx)
    const closing = h.coordinator.setTaskStatus(h.fx.task.id, 'em_espera')
    await new Promise((r) => setTimeout(r, 0))
    await expect(h.coordinator.ensureLeader(h.fx.task.id)).rejects.toThrow('durante a abertura')
    closeGate.resolve()
    await closing
    expect(h.tasks.getLiveLeaderSession(h.fx.task.id)).toBeNull()
    expect(h.alive.size).toBe(0)
    const resumed = await h.coordinator.ensureLeader(h.fx.task.id)
    expect(resumed.status).not.toBe('exited')
  })
})

describe('avisos ao Líder fora de turno', () => {
  it('resposta do usuário sem Líder vivo fica na fila durável e sai quando ele abre', async () => {
    const h = setup()
    const question = h.tasks.createQuestion({
      taskId: h.fx.task.id,
      subtaskId: null,
      items: [
        { id: 'i1', prompt: 'Qual banco?', options: [], multiSelect: false, allowFreeText: true },
      ],
    })
    await h.coordinator.answerUserQuestion(question.id, [
      { itemId: 'i1', optionIds: [], text: 'Postgres' },
    ])
    await h.settle()
    expect(h.delivered).toEqual([])
    const pending = h.tasks.listPendingLeaderNotices(h.fx.task.id)
    expect(pending).toHaveLength(1)
    expect(pending[0]?.text).toContain('Postgres')

    const leader = await h.coordinator.ensureLeader(h.fx.task.id)
    await h.settle()
    expect(h.delivered).toHaveLength(1)
    expect(h.delivered[0]).toMatchObject({ sessionId: leader.id })
    expect(h.delivered[0]?.text).toContain('Postgres')
    expect(h.tasks.listPendingLeaderNotices(h.fx.task.id)).toEqual([])
  })

  it('recuperação avisa o Líder das subtarefas paradas sem turno aberto', async () => {
    const h = setup()
    const queued = h.tasks.createSubtask({
      taskId: h.fx.task.id,
      roleId: h.fx.dev.id,
      title: 'na fila',
      instructions: 'x',
      referenceTaskIds: [],
    })
    await h.coordinator.recover()
    await h.settle()
    const pending = h.tasks.listPendingLeaderNotices(h.fx.task.id).map((n) => n.text)
    expect(pending).toHaveLength(1)
    expect(pending[0]).toContain(queued.id)
    expect(pending[0]).toContain('O app reiniciou')
    expect(h.tasks.getSubtask(queued.id)).toMatchObject({
      state: 'input_required',
      statusMessage: RESTART_PAUSE_MESSAGE,
    })
  })
})

/** MemberRuntime falso: grava partidas e prompts; o turno termina com STATUS: PRONTO. */
function fakeMembers(options: { loadFails?: boolean; startFails?: boolean } = {}) {
  const starts: MemberSessionStart[] = []
  const prompts: { sessionId: string; text: string }[] = []
  const alive = new Set<string>()
  const runtime = {
    onActivity: () => () => undefined,
    onSessionExit: () => () => undefined,
    isAlive: (id: string) => alive.has(id),
    liveCount: () => alive.size,
    async startSession(request: MemberSessionStart) {
      starts.push(request)
      if (options.startFails) throw new DomainError('unavailable', 'agente não abriu')
      if (request.resumeProviderSessionId && options.loadFails) {
        throw new DomainError('unavailable', 'Este agente não sabe retomar sessão (session/load).')
      }
      alive.add(request.sessionId)
      return {
        sessionId: request.sessionId,
        providerSessionId: request.resumeProviderSessionId ?? `novo-${starts.length}`,
        pid: 4242,
      }
    },
    async prompt(sessionId: string, input: { turnId: string; text: string }): Promise<TurnResult> {
      prompts.push({ sessionId, text: input.text })
      return {
        turnId: input.turnId,
        sessionId,
        outcome: { kind: 'stopped', stopReason: 'end_turn' },
        finalText: 'Continuei e terminei.\nSTATUS: PRONTO',
        deliveries: [],
        startedAt: 1,
        endedAt: 2,
      }
    },
    async close(id: string) {
      alive.delete(id)
    },
    cancel: async () => undefined,
    dispose: async () => undefined,
  } as unknown as MemberRuntime
  return { runtime, starts, prompts }
}

/**
 * Subtarefa com membro no meio do turno quando o app fechou, depois da recuperacao da
 * partida seguinte: parada em input_required, sessao antiga com providerSessionId 'acp-1'.
 */
async function pausedByRestart(members: ReturnType<typeof fakeMembers>) {
  const h = setup({ members: members.runtime })
  const { subtask, session } = seedWorkingSubtask(h.tasks, h.fx)
  const turn = h.tasks.startTurn({
    sessionId: session.id,
    subtaskId: subtask.id,
    author: 'leader',
    parts: [{ kind: 'text', text: 'faça a rota' }],
  })
  h.tasks.appendActivity([
    {
      sessionId: session.id,
      subtaskId: subtask.id,
      turnId: turn.id,
      at: 5,
      payload: { kind: 'text', text: 'Criei src/rota.ts; faltam os testes.' },
    },
  ])
  await h.coordinator.recover()
  await h.settle()
  const leader: McpCaller = {
    role: 'leader',
    sessionId: 'sess-lider',
    taskId: h.fx.task.id,
    subtaskId: null,
  }
  return { h, subtask, session, leader }
}

describe('subtarefa parada pelo reinício do app', () => {
  it('turno aberto na queda: fica parada e o Líder recebe um aviso só, o de reinício', async () => {
    const { h, subtask, session } = await pausedByRestart(fakeMembers())
    expect(h.tasks.getSubtask(subtask.id)).toMatchObject({
      state: 'input_required',
      statusMessage: 'parada: o app reiniciou',
      failureCode: null,
    })
    expect(h.tasks.getSession(session.id)).toMatchObject({
      endReason: 'lost_on_restart',
      providerSessionId: 'acp-1',
    })
    const pending = h.tasks.listPendingLeaderNotices(h.fx.task.id).map((n) => n.text)
    expect(pending).toEqual([
      `[eclipse] O app reiniciou e a subtarefa ${subtask.id} (Dev 1: Implementar rota) parou no meio. O que o membro já alterou continua na worktree. Retome agora: chame subtarefa_responder nela dizendo para continuar de onde parou (o app reabre o membro na mesma conversa). Cancele com subtarefa_cancelar só se ela não fizer mais sentido.`,
    ])
    // Quando o Líder abre, recebe exatamente esse aviso (e não o "terminou o turno").
    await h.coordinator.ensureLeader(h.fx.task.id)
    await h.settle()
    expect(h.delivered.map((d) => d.text)).toEqual(pending)
  })

  it('Líder cancela depois do reinício', async () => {
    const { h, subtask, leader } = await pausedByRestart(fakeMembers())
    const canceled = await h.coordinator.cancelSubtask(leader, subtask.id, null)
    await h.settle()
    expect(canceled).toMatchObject({ state: 'canceled', statusMessage: 'cancelada pelo Líder' })
  })

  it('Líder responde: o membro é reaberto com session/load na mesma conversa e o turno roda', async () => {
    const members = fakeMembers()
    const { h, subtask, session, leader } = await pausedByRestart(members)
    const answered = await h.coordinator.answerSubtask(leader, subtask.id, 'Faça os testes.')
    expect(answered.state).toBe('working')
    await h.settle()

    expect(members.starts).toHaveLength(1)
    expect(members.starts[0]).toMatchObject({
      subtaskId: subtask.id,
      provider: 'codex',
      cwd: '/wt/corrigir-login',
      access: 'no_commit',
      resumeProviderSessionId: 'acp-1',
    })
    expect(members.prompts).toHaveLength(1)
    expect(members.prompts[0]!.text).toContain('A conversa foi retomada')
    expect(members.prompts[0]!.text).toContain('Faça os testes.')

    const after = h.tasks.getSubtask(subtask.id)
    expect(after.state).toBe('completed')
    expect(after.sessionId).not.toBe(session.id)
    const reopened = h.tasks.getSession(after.sessionId!)
    expect(reopened).toMatchObject({ providerSessionId: 'acp-1', endReason: 'closed' })
    expect(h.tasks.getSession(session.id).endReason).toBe('lost_on_restart')
  })

  it('sem session/load: conversa nova e o primeiro prompt leva o contexto da subtarefa', async () => {
    const members = fakeMembers({ loadFails: true })
    const { h, subtask, leader } = await pausedByRestart(members)
    await h.coordinator.answerSubtask(leader, subtask.id, 'Faça os testes.')
    await h.settle()

    expect(members.starts.map((s) => s.resumeProviderSessionId)).toEqual(['acp-1', null])
    expect(members.starts.map((s) => s.access)).toEqual(['no_commit', 'no_commit'])
    // As duas tentativas usam a mesma sessão do app.
    expect(new Set(members.starts.map((s) => s.sessionId)).size).toBe(1)
    const text = members.prompts[0]!.text
    expect(text).toContain(`Subtarefa ${subtask.id}: Implementar rota`)
    expect(text).toContain('faça a rota')
    expect(text).toContain('Criei src/rota.ts; faltam os testes.')
    expect(text).toContain('Mensagem do Líder:\nFaça os testes.')
    expect(h.tasks.getSubtask(subtask.id).state).toBe('completed')
    expect(h.tasks.getSession(h.tasks.getSubtask(subtask.id).sessionId!).providerSessionId).toBe(
      'novo-2',
    )
  })

  it('falha ao reabrir: subtarefa bloqueada (spawn_failed) e o Líder é avisado', async () => {
    const { h, subtask, leader } = await pausedByRestart(fakeMembers({ startFails: true }))
    await h.coordinator.answerSubtask(leader, subtask.id, 'Faça os testes.')
    await h.settle()
    const after = h.tasks.getSubtask(subtask.id)
    expect(after).toMatchObject({ state: 'failed', failureCode: 'spawn_failed' })
    expect(h.tasks.getSession(after.sessionId!).endReason).toBe('spawn_failed')
    const pending = h.tasks.listPendingLeaderNotices(h.fx.task.id).map((n) => n.text)
    expect(pending).toHaveLength(2)
    expect(pending[1]).toContain(`Subtarefa ${subtask.id}`)
    expect(pending[1]).toContain('não abriu: bloqueado')
  })
})

describe('atividade do Líder (Rodando agora)', () => {
  it('leaderActivity: none sem Líder, idle parado, working no turno; evento só quando muda', async () => {
    const h = setup()
    const taskId = h.fx.task.id
    expect(h.coordinator.leaderActivity(taskId)).toBe('none')
    const leader = await h.coordinator.ensureLeader(taskId)
    expect(h.coordinator.leaderActivity(taskId)).toBe('idle')
    h.emitLeader({ type: 'activity', sessionId: leader.id, activity: 'working' })
    h.emitLeader({ type: 'activity', sessionId: leader.id, activity: 'working' })
    expect(h.coordinator.leaderActivity(taskId)).toBe('working')
    h.emitLeader({ type: 'activity', sessionId: leader.id, activity: 'idle' })
    expect(h.coordinator.leaderActivity(taskId)).toBe('idle')
    h.exitLeader(leader.id, 0)
    expect(h.activityEvents).toEqual([
      { taskId, activity: 'working' },
      { taskId, activity: 'idle' },
      { taskId, activity: 'none' },
    ])
  })
})

describe('status da tarefa', () => {
  it('turno do Líder começando põe a tarefa em andamento', async () => {
    const h = setup()
    const leader = await h.coordinator.ensureLeader(h.fx.task.id)
    expect(h.tasks.getTask(h.fx.task.id).workflowStatus).toBe('a_fazer')
    h.emitLeader({ type: 'activity', sessionId: leader.id, activity: 'idle' })
    expect(h.tasks.getTask(h.fx.task.id).workflowStatus).toBe('a_fazer')
    h.emitLeader({ type: 'activity', sessionId: leader.id, activity: 'working' })
    expect(h.tasks.getTask(h.fx.task.id).workflowStatus).toBe('em_andamento')
  })

  it('fim do turno do Líder conta como atividade, sem mudar o status', async () => {
    const h = setup()
    const leader = await h.coordinator.ensureLeader(h.fx.task.id)
    h.emitLeader({ type: 'activity', sessionId: leader.id, activity: 'working' })
    const before = h.tasks.getTask(h.fx.task.id)
    h.emitLeader({ type: 'activity', sessionId: leader.id, activity: 'idle' })
    const after = h.tasks.getTask(h.fx.task.id)
    expect(after.updatedAt).toBeGreaterThan(before.updatedAt)
    expect(after.workflowStatus).toBe(before.workflowStatus)
  })

  it('Líder que sobe do reinício (starting -> idle) não conta como atividade', async () => {
    const h = setup()
    const leader = await h.coordinator.ensureLeader(h.fx.task.id)
    h.emitLeader({ type: 'activity', sessionId: leader.id, activity: 'starting' })
    const before = h.tasks.getTask(h.fx.task.id)
    h.emitLeader({ type: 'activity', sessionId: leader.id, activity: 'idle' })
    expect(h.tasks.getTask(h.fx.task.id).updatedAt).toBe(before.updatedAt)
  })

  it('usuário marca Lançado: fecha o Líder, arquiva e não remove a worktree', async () => {
    const h = setup()
    await h.coordinator.ensureLeader(h.fx.task.id)
    const task = await h.coordinator.setTaskStatus(h.fx.task.id, 'lancado')
    expect(task).toMatchObject({ status: 'archived', workflowStatus: 'lancado' })
    expect(h.tasks.getLiveLeaderSession(h.fx.task.id)).toBeNull()
    expect(h.killed).toEqual(['pty-1'])
    expect(h.removedWorktrees).toEqual([])
  })

  it('usuário marca Cancelada: fecha o Líder como Lançado e arquiva', async () => {
    const h = setup()
    await h.coordinator.ensureLeader(h.fx.task.id)
    const task = await h.coordinator.setTaskStatus(h.fx.task.id, 'cancelado')
    expect(task).toMatchObject({ status: 'archived', workflowStatus: 'cancelado' })
    expect(h.tasks.getLiveLeaderSession(h.fx.task.id)).toBeNull()
    expect(h.killed).toEqual(['pty-1'])
    expect(h.removedWorktrees).toEqual([])
    const trocada = await h.coordinator.setTaskStatus(h.fx.task.id, 'lancado')
    expect(trocada).toMatchObject({ status: 'archived', workflowStatus: 'lancado' })
  })

  it('tirar de Lançado sem a worktree no disco é recusado', async () => {
    const h = setup()
    await h.coordinator.setTaskStatus(h.fx.task.id, 'lancado')
    await expect(h.coordinator.setTaskStatus(h.fx.task.id, 'em_revisao')).rejects.toMatchObject({
      code: 'unavailable',
    })
    expect(h.tasks.getTask(h.fx.task.id).workflowStatus).toBe('lancado')
  })

  it('usuário marca Em espera: fecha Líder e membros, para processos e não arquiva', async () => {
    const stopped: string[] = []
    const closed: string[] = []
    const members = {
      onActivity: () => () => undefined,
      onSessionExit: () => () => undefined,
      isAlive: () => false,
      close: async (id: string) => void closed.push(id),
      dispose: async () => undefined,
    } as unknown as MemberRuntime
    const h = setup({ members, taskTerminals: { stopTask: (id) => void stopped.push(id) } })
    await h.coordinator.ensureLeader(h.fx.task.id)
    const working = seedWorkingSubtask(h.tasks, h.fx)
    const task = await h.coordinator.setTaskStatus(h.fx.task.id, 'em_espera')
    expect(task).toMatchObject({ status: 'open', workflowStatus: 'em_espera', archivedAt: null })
    expect(stopped).toEqual([h.fx.task.id])
    expect(closed).toEqual([working.session.id])
    expect(h.killed).toEqual(['pty-1'])
    expect(h.tasks.getLiveLeaderSession(h.fx.task.id)).toBeNull()
    expect(h.removedWorktrees).toEqual([])
  })

  it('usuário troca entre status abertos sem abrir nem fechar agentes', async () => {
    const h = setup()
    const task = await h.coordinator.setTaskStatus(h.fx.task.id, 'pronto_lancar')
    expect(task).toMatchObject({ status: 'open', workflowStatus: 'pronto_lancar' })
    expect(h.launches).toHaveLength(0)
  })
})

describe('status personalizado com behavior (agentes)', () => {
  function closingMembers(closed: string[]) {
    return {
      onActivity: () => () => undefined,
      onSessionExit: () => () => undefined,
      isAlive: () => false,
      close: async (id: string) => void closed.push(id),
      dispose: async () => undefined,
    } as unknown as MemberRuntime
  }

  it('standby: fecha Líder e membros, mantém aberta e sem arquivar', async () => {
    const closed: string[] = []
    const h = setup({ members: closingMembers(closed) })
    const custom = h.tasks.createTaskStatus({
      name: 'Pausada',
      color: '#ff0000',
      behavior: 'standby',
    })
    await h.coordinator.ensureLeader(h.fx.task.id)
    const working = seedWorkingSubtask(h.tasks, h.fx)
    const task = await h.coordinator.setTaskCustomStatus(h.fx.task.id, custom.id)
    expect(task).toMatchObject({
      status: 'open',
      archivedAt: null,
      workflowStatus: 'personalizado',
      customStatusId: custom.id,
    })
    expect(closed).toEqual([working.session.id])
    expect(h.killed).toEqual(['pty-1'])
    expect(h.tasks.getLiveLeaderSession(h.fx.task.id)).toBeNull()
    expect(h.removedWorktrees).toEqual([])
    // work_started tira da espera: vai para em_andamento e zera o id.
    expect(h.tasks.markTaskWorkStarted(h.fx.task.id)).toMatchObject({
      workflowStatus: 'em_andamento',
      customStatusId: null,
    })
  })

  it('active: os agentes seguem e nada fecha', async () => {
    const h = setup()
    const custom = h.tasks.createTaskStatus({ name: 'Bloqueada', color: '#ff0000' })
    await h.coordinator.ensureLeader(h.fx.task.id)
    const task = await h.coordinator.setTaskCustomStatus(h.fx.task.id, custom.id)
    expect(task).toMatchObject({ status: 'open', customStatusId: custom.id })
    expect(h.killed).toEqual([])
    expect(h.tasks.getLiveLeaderSession(h.fx.task.id)).not.toBeNull()
    expect(h.tasks.markTaskWorkStarted(h.fx.task.id)).toMatchObject({ customStatusId: custom.id })
  })

  it('done: fecha os agentes, arquiva, deixa a worktree e libera a tarefa que espera', async () => {
    const h = setup({ withWorktrees: true })
    const custom = h.tasks.createTaskStatus({
      name: 'Entregue',
      color: '#00ff00',
      behavior: 'done',
    })
    const b = await h.coordinator.createTask({
      projectId: h.fx.project.id,
      title: 'B',
      kind: 'team',
      useWorktree: true,
      waitForTaskId: h.fx.task.id,
    })
    await h.settle()
    expect(h.tasks.getTask(b.id).workflowStatus).toBe('esperando_outra')
    await h.coordinator.ensureLeader(h.fx.task.id)
    const task = await h.coordinator.setTaskCustomStatus(h.fx.task.id, custom.id)
    await h.settle()
    expect(task).toMatchObject({
      status: 'archived',
      workflowStatus: 'personalizado',
      customStatusId: custom.id,
    })
    expect(h.killed).toEqual(['pty-1'])
    expect(h.removedWorktrees).toEqual([])
    expect(h.tasks.getTask(b.id).workflowStatus).toBe('a_fazer')
  })

  it('sair de done segue a regra de lancado: sem a worktree no disco é recusado, e a tarefa fica em done', async () => {
    // O reabrir com a worktree no disco está em taskStatuses.test.ts (done -> em_revisao).
    const h = setup()
    const custom = h.tasks.createTaskStatus({
      name: 'Entregue',
      color: '#00ff00',
      behavior: 'done',
    })
    await h.coordinator.setTaskCustomStatus(h.fx.task.id, custom.id)
    await expect(h.coordinator.setTaskStatus(h.fx.task.id, 'em_revisao')).rejects.toMatchObject({
      code: 'unavailable',
    })
    expect(h.tasks.getTask(h.fx.task.id)).toMatchObject({
      status: 'archived',
      customStatusId: custom.id,
    })
  })

  it('standbyIdleTasks pula o personalizado active', async () => {
    const h = setup()
    h.tasks.saveAgentLimitSettings({
      maxLiveAgents: null,
      maxLiveMembersPerTask: null,
      idleStandbyHours: 2,
      releasedDoneHours: 0,
      leaderMode: 'chat',
    })
    const custom = h.tasks.createTaskStatus({
      name: 'Bloqueada',
      color: '#ff0000',
      behavior: 'active',
    })
    await h.coordinator.setTaskCustomStatus(h.fx.task.id, custom.id)
    h.clock.time += 100 * 3_600_000
    expect(await h.coordinator.standbyIdleTasks()).toEqual([])
    expect(h.tasks.getTask(h.fx.task.id).workflowStatus).toBe('personalizado')
  })
})

describe('em espera automática por inatividade', () => {
  const HOUR = 3_600_000

  function idleSetup(hours: number, members?: MemberRuntime) {
    const h = setup(members ? { members } : {})
    h.tasks.saveAgentLimitSettings({
      maxLiveAgents: null,
      maxLiveMembersPerTask: null,
      idleStandbyHours: hours,
      releasedDoneHours: 24,
      leaderMode: 'chat',
    })
    return h
  }

  it('tarefa parada além do limite vai para Em espera e fecha os agentes', async () => {
    const h = idleSetup(2)
    await h.coordinator.ensureLeader(h.fx.task.id)
    h.clock.time += 3 * HOUR
    expect(await h.coordinator.standbyIdleTasks()).toEqual([h.fx.task.id])
    expect(h.tasks.getTask(h.fx.task.id)).toMatchObject({
      status: 'open',
      workflowStatus: 'em_espera',
    })
    expect(h.killed).toEqual(['pty-1'])
    expect(h.tasks.getLiveLeaderSession(h.fx.task.id)).toBeNull()
  })

  it('não muda: abaixo do limite, configuração 0, já em espera ou arquivada', async () => {
    const h = idleSetup(2)
    h.clock.time += 1 * HOUR
    expect(await h.coordinator.standbyIdleTasks()).toEqual([])
    h.tasks.saveAgentLimitSettings({
      maxLiveAgents: null,
      maxLiveMembersPerTask: null,
      idleStandbyHours: 0,
      releasedDoneHours: 24,
      leaderMode: 'chat',
    })
    h.clock.time += 100 * HOUR
    expect(await h.coordinator.standbyIdleTasks()).toEqual([])
    expect(h.tasks.getTask(h.fx.task.id).workflowStatus).not.toBe('em_espera')

    h.tasks.saveAgentLimitSettings({
      maxLiveAgents: null,
      maxLiveMembersPerTask: null,
      idleStandbyHours: 2,
      releasedDoneHours: 24,
      leaderMode: 'chat',
    })
    await h.coordinator.setTaskStatus(h.fx.task.id, 'em_espera')
    const before = h.tasks.getTask(h.fx.task.id).updatedAt
    h.clock.time += 100 * HOUR
    expect(await h.coordinator.standbyIdleTasks()).toEqual([])
    expect(h.tasks.getTask(h.fx.task.id).updatedAt).toBe(before)

    await h.coordinator.setTaskStatus(h.fx.task.id, 'cancelado')
    h.clock.time += 100 * HOUR
    expect(await h.coordinator.standbyIdleTasks()).toEqual([])
    expect(h.tasks.getTask(h.fx.task.id).workflowStatus).toBe('cancelado')
  })

  it('não põe em espera a tarefa em status personalizado (fica até o usuário trocar)', async () => {
    const h = idleSetup(2)
    const custom = h.tasks.createTaskStatus({ name: 'Bloqueada', color: '#ff0000' })
    h.tasks.setTaskCustomStatus(h.fx.task.id, custom.id, 'user')
    h.clock.time += 100 * HOUR
    expect(await h.coordinator.standbyIdleTasks()).toEqual([])
    expect(h.tasks.getTask(h.fx.task.id).workflowStatus).toBe('personalizado')
  })

  it('não muda a tarefa cujo Líder está no meio de um turno', async () => {
    const h = idleSetup(2)
    const leader = await h.coordinator.ensureLeader(h.fx.task.id)
    h.emitLeader({ type: 'activity', sessionId: leader.id, activity: 'working' })
    h.clock.time += 100 * HOUR
    expect(await h.coordinator.standbyIdleTasks()).toEqual([])
    expect(h.tasks.getTask(h.fx.task.id).workflowStatus).not.toBe('em_espera')
    h.emitLeader({ type: 'activity', sessionId: leader.id, activity: 'idle' })
    h.clock.time += 100 * HOUR
    expect(await h.coordinator.standbyIdleTasks()).toEqual([h.fx.task.id])
  })

  it('não muda a tarefa com subtarefa trabalhando', async () => {
    const h = idleSetup(2)
    seedWorkingSubtask(h.tasks, h.fx)
    h.clock.time += 100 * HOUR
    expect(await h.coordinator.standbyIdleTasks()).toEqual([])
    expect(h.tasks.getTask(h.fx.task.id).workflowStatus).not.toBe('em_espera')
  })

  it('não muda a tarefa com pergunta aberta para o usuário', async () => {
    const h = idleSetup(2)
    h.tasks.createQuestion({
      taskId: h.fx.task.id,
      subtaskId: null,
      items: [
        { id: 'i1', prompt: 'Qual banco?', options: [], multiSelect: false, allowFreeText: true },
      ],
    })
    h.clock.time += 100 * HOUR
    expect(h.tasks.getTask(h.fx.task.id).workflowStatus).toBe('pergunta')
    expect(await h.coordinator.standbyIdleTasks()).toEqual([])
    expect(h.tasks.getTask(h.fx.task.id).workflowStatus).toBe('pergunta')
  })

  it('não muda a tarefa em pergunta, mesmo sem pergunta aberta na lista', async () => {
    const h = idleSetup(2)
    h.tasks.setTaskWorkflowStatus(h.fx.task.id, 'pergunta', 'user')
    h.clock.time += 100 * HOUR
    expect(await h.coordinator.standbyIdleTasks()).toEqual([])
  })
})

describe('pergunta respondida no terminal do Líder', () => {
  const ITEM = {
    id: 'i1',
    prompt: 'Qual banco?',
    options: [],
    multiSelect: false,
    allowFreeText: true,
  }

  async function withOpenQuestion() {
    const h = setup()
    const leader = await h.coordinator.ensureLeader(h.fx.task.id)
    const question = h.tasks.createQuestion({
      taskId: h.fx.task.id,
      subtaskId: null,
      items: [ITEM],
    })
    const route = createIpcRouter(
      createIpcHandlers({
        tasks: h.tasks,
        coordinator: h.coordinator,
        brain: {} as AppServices['brain'],
        worktrees: {} as AppServices['worktrees'],
        taskTerminals: { owns: () => false } as unknown as AppServices['taskTerminals'],
      }),
    )
    return { h, leader, question, route }
  }

  it('terminal.write com Enter fecha a pergunta e a tarefa volta a em_andamento', async () => {
    const { h, leader, question, route } = await withOpenQuestion()
    expect(h.tasks.getTask(h.fx.task.id).workflowStatus).toBe('pergunta')
    const result = await route({
      channel: 'terminal.write',
      input: { sessionId: leader.id, data: 'use Postgres\r' },
    })
    expect(result).toEqual({ ok: true, value: undefined })
    expect(h.ptyWrites.at(-1)).toEqual({ ptyId: 'pty-1', data: 'use Postgres\r' })
    expect(h.tasks.getQuestion(question.id).status).toBe('answered_in_terminal')
    expect(h.tasks.getTask(h.fx.task.id).workflowStatus).toBe('em_andamento')
    expect(h.tasks.listOpenQuestions(h.fx.project.id)).toEqual([])
  })

  it('digitação sem Enter não fecha', async () => {
    const { h, leader, question, route } = await withOpenQuestion()
    await route({ channel: 'terminal.write', input: { sessionId: leader.id, data: 'use Post' } })
    expect(h.tasks.getQuestion(question.id).status).toBe('open')
    expect(h.tasks.getTask(h.fx.task.id).workflowStatus).toBe('pergunta')
    await route({ channel: 'terminal.write', input: { sessionId: leader.id, data: 'gres\n' } })
    expect(h.tasks.getQuestion(question.id).status).toBe('answered_in_terminal')
  })

  it('aviso do relay colado no pty do Líder (com Enter) não fecha a pergunta', async () => {
    const { h, question } = await withOpenQuestion()
    const before = h.ptyWrites.length
    h.turnRelay.notify(h.fx.task.id, '[eclipse] membro terminou o turno')
    await h.settle()
    // O relay escreveu de verdade no pty, Enter incluso...
    expect(h.ptyWrites.slice(before).map((w) => w.data)).toContain('\r')
    // ...e a pergunta continua aberta: só a digitação da tela conta.
    expect(h.tasks.getQuestion(question.id).status).toBe('open')
    expect(h.tasks.getTask(h.fx.task.id).workflowStatus).toBe('pergunta')
  })
})

describe('tarefa_iniciar (Líder cria tarefa em outro projeto)', () => {
  it('cria a tarefa no outro projeto e abre o Líder dela', async () => {
    const h = setup()
    const other = h.tasks.addProject({ rootPath: '/repo/outro' })
    const caller: McpCaller = {
      role: 'leader',
      sessionId: 'x',
      taskId: h.fx.task.id,
      subtaskId: null,
    }
    const result = await h.coordinator.callTool(caller, 'tarefa_iniciar', {
      projeto: other.name.toUpperCase(),
      pedido: 'Fazer a coisa',
      worktree: false,
    })
    await h.settle()
    const created = h.tasks.listTasks(other.id, { includeArchived: false })
    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({ title: 'Fazer a coisa', kind: 'team' })
    expect(result.data).toMatchObject({ tarefa_id: created[0]?.id, projeto_id: other.id })
    expect(h.launches.some((l) => l.cwd === '/repo/outro')).toBe(true)
  })
})

describe('limites de agentes configuráveis', () => {
  it('limite salvo vale na próxima checagem, sem recriar o coordenador', async () => {
    const h = setup({ limits: () => h.tasks.getAgentLimits() })
    await h.coordinator.ensureLeader(h.fx.task.id)
    const caller: McpCaller = {
      role: 'leader',
      sessionId: 'x',
      taskId: h.fx.task.id,
      subtaskId: null,
    }
    const input = { roleId: h.fx.dev.id, title: 'a', instructions: 'b', referenceTaskIds: [] }
    // Sem configuração = sem limite: o limite 1 com 1 Líder vivo ainda não foi salvo.
    h.tasks.saveAgentLimitSettings({
      maxLiveAgents: 1,
      maxLiveMembersPerTask: null,
      idleStandbyHours: 0,
      releasedDoneHours: 24,
      leaderMode: 'chat',
    })
    await expect(h.coordinator.createSubtask(caller, input)).rejects.toMatchObject({
      code: 'unavailable',
    })
    // Baixar o limite não derrubou o Líder vivo.
    expect(h.tasks.getLiveLeaderSession(h.fx.task.id)).not.toBeNull()
  })

  it('abrir o membro passa o access do papel da subtarefa ao startSession', async () => {
    const members = fakeMembers()
    const h = setup({ members: members.runtime })
    const rev = h.tasks.saveRole({
      projectId: h.fx.project.id,
      name: 'Revisor 2',
      description: '',
      provider: 'claude',
      model: null,
      promptTemplate: '',
      isLead: false,
      access: 'read_only',
    })
    await h.coordinator.ensureLeader(h.fx.task.id)
    const caller: McpCaller = {
      role: 'leader',
      sessionId: 'x',
      taskId: h.fx.task.id,
      subtaskId: null,
    }
    const base = { title: 'a', instructions: 'b', referenceTaskIds: [] }
    await h.coordinator.createSubtask(caller, { ...base, roleId: rev.id })
    await h.coordinator.createSubtask(caller, { ...base, roleId: h.fx.dev.id })
    await h.settle()
    expect(members.starts.map((s) => s.access)).toEqual(['read_only', 'no_commit'])
  })

  it('maxLiveMembersPerTask lido da configuração; voltar a null libera a criação', async () => {
    const h = setup({ limits: () => h.tasks.getAgentLimits(), members: fakeMembers().runtime })
    await h.coordinator.ensureLeader(h.fx.task.id)
    const caller: McpCaller = {
      role: 'leader',
      sessionId: 'x',
      taskId: h.fx.task.id,
      subtaskId: null,
    }
    const input = { roleId: h.fx.dev.id, title: 'a', instructions: 'b', referenceTaskIds: [] }
    h.tasks.saveAgentLimitSettings({
      maxLiveAgents: null,
      maxLiveMembersPerTask: 1,
      idleStandbyHours: 0,
      releasedDoneHours: 24,
      leaderMode: 'chat',
    })
    await h.coordinator.createSubtask(caller, input)
    await expect(h.coordinator.createSubtask(caller, input)).rejects.toMatchObject({
      code: 'unavailable',
    })
    h.tasks.saveAgentLimitSettings({
      maxLiveAgents: null,
      maxLiveMembersPerTask: null,
      idleStandbyHours: 0,
      releasedDoneHours: 24,
      leaderMode: 'chat',
    })
    await expect(h.coordinator.createSubtask(caller, input)).resolves.toBeDefined()
  })
})

describe('Lançada (subiu) e tarefa que espera outra', () => {
  const HOUR = 3_600_000

  function limits(h: ReturnType<typeof setup>, idle: number, released: number) {
    h.tasks.saveAgentLimitSettings({
      maxLiveAgents: null,
      maxLiveMembersPerTask: null,
      idleStandbyHours: idle,
      releasedDoneHours: released,
      leaderMode: 'chat',
    })
  }

  const createB = (h: ReturnType<typeof setup>, waitForTaskId: string | undefined) =>
    h.coordinator.createTask({
      projectId: h.fx.project.id,
      title: 'B',
      kind: 'team',
      useWorktree: true,
      waitForTaskId,
    })

  it('a worktree nasce na pasta do projeto quando há worktreesPath, e na padrão quando é null', async () => {
    const h = setup({ withWorktrees: true })
    await createB(h, undefined)
    expect(h.createdWorktrees[0]).toMatchObject({ worktreesRoot: `/wt/${h.fx.project.id}` })
    const name = h.tasks.getProject(h.fx.project.id).name
    h.tasks.updateProject(h.fx.project.id, { name, worktreesPath: '/data/minhas-wt' })
    await createB(h, undefined)
    expect(h.createdWorktrees[1]).toMatchObject({ worktreesRoot: '/data/minhas-wt' })
    h.tasks.updateProject(h.fx.project.id, { name, worktreesPath: null })
    await createB(h, undefined)
    expect(h.createdWorktrees[2]).toMatchObject({ worktreesRoot: `/wt/${h.fx.project.id}` })
  })

  it('B criada com depois_de espera, com worktree e sem Líder', async () => {
    const h = setup({ withWorktrees: true })
    const b = await createB(h, h.fx.task.id)
    await h.settle()
    expect(b).toMatchObject({
      workflowStatus: 'esperando_outra',
      waitForTaskId: h.fx.task.id,
      worktreePath: '/wt/novo-1',
    })
    expect(h.launches).toEqual([])
    await expect(h.coordinator.ensureLeader(b.id)).rejects.toMatchObject({ code: 'invalid_input' })
    expect(h.launches).toEqual([])
  })

  it('se a A já subiu ou foi lançada, a B começa normal', async () => {
    for (const status of ['subiu', 'lancado'] as const) {
      const h = setup({ withWorktrees: true })
      await h.coordinator.setTaskStatus(h.fx.task.id, status)
      const b = await createB(h, h.fx.task.id)
      await h.settle()
      expect(b).toMatchObject({ workflowStatus: 'a_fazer', waitForTaskId: null })
      expect(h.launches).toHaveLength(1)
    }
  })

  it('depois_de inexistente: erro e nada é criado', async () => {
    const h = setup({ withWorktrees: true })
    await expect(createB(h, 'nao-existe')).rejects.toMatchObject({ code: 'not_found' })
    expect(h.createdWorktrees).toEqual([])
  })

  it('A vai para subiu: a B pega o código da base, vira a_fazer e o Líder abre; A segue aberta', async () => {
    const h = setup({ withWorktrees: true })
    const b = await createB(h, h.fx.task.id)
    const a = await h.coordinator.setTaskStatus(h.fx.task.id, 'subiu')
    await h.settle()
    expect(a).toMatchObject({ status: 'open', workflowStatus: 'subiu' })
    expect(h.fastForwards).toEqual([{ worktreePath: '/wt/novo-1', baseBranch: 'main' }])
    expect(h.tasks.getTask(b.id).workflowStatus).toBe('a_fazer')
    expect(h.launches).toHaveLength(1)
    expect(h.launches[0]?.taskId).toBe(b.id)
  })

  it('A lançada pelo arquivar também libera a B', async () => {
    const h = setup({ withWorktrees: true })
    const b = await createB(h, h.fx.task.id)
    await h.coordinator.archiveTask(h.fx.task.id, { removeWorktree: false })
    await h.settle()
    expect(h.tasks.getTask(b.id).workflowStatus).toBe('a_fazer')
    expect(h.launches).toHaveLength(1)
  })

  it('erro no merge vira aviso: a B é liberada mesmo assim', async () => {
    const h = setup({ withWorktrees: true, fastForwardError: 'divergiu' })
    const b = await createB(h, h.fx.task.id)
    await h.coordinator.setTaskStatus(h.fx.task.id, 'subiu')
    await h.settle()
    expect(h.tasks.getTask(b.id).workflowStatus).toBe('a_fazer')
  })

  it('A cancelada: a B continua esperando e a linha avisa', async () => {
    const h = setup({ withWorktrees: true })
    const b = await createB(h, h.fx.task.id)
    await h.coordinator.setTaskStatus(h.fx.task.id, 'cancelado')
    await h.settle()
    expect(h.tasks.getTask(b.id).workflowStatus).toBe('esperando_outra')
    expect(h.launches).toEqual([])
    expect(h.coordinator.getTaskWaitInfo(b.id)).toEqual({
      message: `A tarefa "${h.fx.task.name}" foi cancelada. Inicie esta tarefa ou cancele.`,
    })
  })

  it('A cancelada vai para done: a B que esperava é liberada', async () => {
    const h = setup({ withWorktrees: true })
    const custom = h.tasks.createTaskStatus({
      name: 'Entregue',
      color: '#00ff00',
      behavior: 'done',
    })
    const b = await createB(h, h.fx.task.id)
    await h.coordinator.setTaskStatus(h.fx.task.id, 'cancelado')
    await h.settle()
    expect(h.tasks.getTask(b.id).workflowStatus).toBe('esperando_outra')
    await h.coordinator.setTaskCustomStatus(h.fx.task.id, custom.id)
    await h.settle()
    expect(h.tasks.getTask(b.id).workflowStatus).toBe('a_fazer')
  })

  it('a linha de espera mostra o nome e o status da A; sem espera devolve null', async () => {
    const h = setup({ withWorktrees: true })
    const b = await createB(h, h.fx.task.id)
    expect(h.coordinator.getTaskWaitInfo(b.id)).toEqual({
      message: `Esperando: ${h.fx.task.name} (A fazer)`,
    })
    expect(h.coordinator.getTaskWaitInfo(h.fx.task.id)).toBeNull()
  })

  it('o usuário tira a B da espera pelo menu e o Líder abre; esperando_outra não é escolha', async () => {
    const h = setup({ withWorktrees: true })
    const b = await createB(h, h.fx.task.id)
    await expect(
      h.coordinator.setTaskStatus(h.fx.task.id, 'esperando_outra'),
    ).rejects.toMatchObject({
      code: 'invalid_input',
    })
    await h.coordinator.setTaskStatus(b.id, 'a_fazer')
    await h.coordinator.ensureLeader(b.id)
    expect(h.launches).toHaveLength(1)
  })

  it('checagem da abertura libera a B cuja A subiu antes do reinício', async () => {
    const h = setup({ withWorktrees: true })
    const b = await createB(h, h.fx.task.id)
    // A sobe direto no serviço, sem passar pelo coordenador (como antes do reinício).
    h.tasks.setTaskWorkflowStatus(h.fx.task.id, 'subiu', 'user')
    expect(h.tasks.getTask(b.id).workflowStatus).toBe('esperando_outra')
    expect(await h.coordinator.releaseWaitingTasks()).toEqual([b.id])
    await h.settle()
    expect(h.tasks.getTask(b.id).workflowStatus).toBe('a_fazer')
    expect(await h.coordinator.releaseWaitingTasks()).toEqual([])
  })

  it('usuário cancela a B durante o fast-forward: continua cancelada e o Líder não abre', async () => {
    const gate = deferred<void>()
    const h = setup({ withWorktrees: true, fastForwardGate: gate.promise })
    const b = await createB(h, h.fx.task.id)
    const setA = h.coordinator.setTaskStatus(h.fx.task.id, 'subiu')
    await vi.waitFor(() => expect(h.fastForwards).toHaveLength(1))
    await h.coordinator.setTaskStatus(b.id, 'cancelado')
    gate.resolve()
    await setA
    await h.settle()
    expect(h.tasks.getTask(b.id)).toMatchObject({ status: 'archived', workflowStatus: 'cancelado' })
    expect(h.launches).toEqual([])
  })

  it('duas liberações simultâneas da mesma B abrem um único Líder', async () => {
    const gate = deferred<void>()
    const h = setup({ withWorktrees: true, fastForwardGate: gate.promise })
    const b = await createB(h, h.fx.task.id)
    h.tasks.setTaskWorkflowStatus(h.fx.task.id, 'subiu', 'user')
    const first = h.coordinator.releaseWaitingTasks()
    const second = h.coordinator.releaseWaitingTasks()
    await vi.waitFor(() => expect(h.fastForwards).toHaveLength(1))
    gate.resolve()
    expect([...(await first), ...(await second)]).toEqual([b.id])
    await h.settle()
    expect(h.fastForwards).toHaveLength(1)
    expect(h.launches).toHaveLength(1)
  })

  it('A sobe durante a criação da worktree da B: a B termina em a_fazer com Líder', async () => {
    const gate = deferred<void>()
    const h = setup({ withWorktrees: true, createGate: gate.promise })
    const pending = createB(h, h.fx.task.id)
    await vi.waitFor(() => expect(h.createdWorktrees).toHaveLength(1))
    h.tasks.setTaskWorkflowStatus(h.fx.task.id, 'subiu', 'user')
    gate.resolve()
    const b = await pending
    await h.settle()
    expect(b.workflowStatus).toBe('a_fazer')
    expect(h.tasks.getTask(b.id).workflowStatus).toBe('a_fazer')
    expect(h.launches).toHaveLength(1)
  })

  it('desligar durante o fast-forward: a B continua esperando_outra', async () => {
    const gate = deferred<void>()
    const h = setup({ withWorktrees: true, fastForwardGate: gate.promise })
    const b = await createB(h, h.fx.task.id)
    h.tasks.setTaskWorkflowStatus(h.fx.task.id, 'subiu', 'user')
    const release = h.coordinator.releaseWaitingTasks()
    await vi.waitFor(() => expect(h.fastForwards).toHaveLength(1))
    const down = h.coordinator.shutdown()
    gate.resolve()
    await release
    await down
    expect(h.tasks.getTask(b.id).workflowStatus).toBe('esperando_outra')
    expect(h.launches).toEqual([])
  })

  it('abertura com B em a_fazer, waitForTaskId e sem sessão de Líder: o Líder abre', async () => {
    const h = setup({ withWorktrees: true })
    const b = await createB(h, h.fx.task.id)
    h.tasks.setTaskWorkflowStatus(h.fx.task.id, 'subiu', 'user')
    h.tasks.setTaskWorkflowStatus(b.id, 'a_fazer', 'user')
    expect(await h.coordinator.releaseWaitingTasks()).toEqual([])
    await h.settle()
    expect(h.launches).toHaveLength(1)
    expect(h.launches[0]?.taskId).toBe(b.id)
  })

  it('usuário põe a B em espera durante o fast-forward da C: a varredura não abre o Líder da B', async () => {
    const gate = deferred<void>()
    const h = setup({ withWorktrees: true, fastForwardGate: gate.promise })
    const c = await createB(h, h.fx.task.id)
    h.clock.time += 1000
    const b = await createB(h, h.fx.task.id)
    h.tasks.setTaskWorkflowStatus(b.id, 'a_fazer', 'user')
    h.tasks.setTaskWorkflowStatus(h.fx.task.id, 'subiu', 'user')
    const sweep = h.coordinator.releaseWaitingTasks()
    await vi.waitFor(() => expect(h.fastForwards).toHaveLength(1))
    await h.coordinator.setTaskStatus(b.id, 'em_espera')
    gate.resolve()
    expect(await sweep).toEqual([c.id])
    await h.settle()
    expect(h.tasks.getTask(b.id).workflowStatus).toBe('em_espera')
    expect(h.launches.map((launch) => launch.taskId)).toEqual([c.id])
  })

  it('subiu parada além do limite vira lancado (arquiva, fecha o Líder, worktree fica)', async () => {
    const h = setup()
    limits(h, 0, 24)
    await h.coordinator.ensureLeader(h.fx.task.id)
    await h.coordinator.setTaskStatus(h.fx.task.id, 'subiu')
    expect(h.tasks.getLiveLeaderSession(h.fx.task.id)).not.toBeNull()
    h.clock.time += 23 * HOUR
    expect(await h.coordinator.completeReleasedTasks()).toEqual([])
    h.clock.time += 2 * HOUR
    expect(await h.coordinator.completeReleasedTasks()).toEqual([h.fx.task.id])
    expect(h.tasks.getTask(h.fx.task.id)).toMatchObject({
      status: 'archived',
      workflowStatus: 'lancado',
    })
    expect(h.tasks.getLiveLeaderSession(h.fx.task.id)).toBeNull()
    expect(h.removedWorktrees).toEqual([])
  })

  it('limite 0 não conclui nada; só subiu é concluída', async () => {
    const h = setup()
    await h.coordinator.setTaskStatus(h.fx.task.id, 'subiu')
    limits(h, 0, 0)
    h.clock.time += 1000 * HOUR
    expect(await h.coordinator.completeReleasedTasks()).toEqual([])
    limits(h, 0, 1)
    await h.coordinator.setTaskStatus(h.fx.task.id, 'pronto_lancar')
    h.clock.time += 1000 * HOUR
    expect(await h.coordinator.completeReleasedTasks()).toEqual([])
  })

  it('não conclui a subiu com subtarefa trabalhando', async () => {
    const h = setup()
    limits(h, 0, 1)
    seedWorkingSubtask(h.tasks, h.fx)
    h.tasks.setTaskWorkflowStatus(h.fx.task.id, 'subiu', 'user')
    h.clock.time += 100 * HOUR
    expect(await h.coordinator.completeReleasedTasks()).toEqual([])
  })

  it('a espera automática pula a tarefa subiu', async () => {
    const h = setup()
    limits(h, 2, 0)
    await h.coordinator.setTaskStatus(h.fx.task.id, 'subiu')
    h.clock.time += 100 * HOUR
    expect(await h.coordinator.standbyIdleTasks()).toEqual([])
    expect(h.tasks.getTask(h.fx.task.id).workflowStatus).toBe('subiu')
  })
})

/** Runtime ACP falso do Lider: abre, retoma, prende o turno e falha a retomada sob comando. */
function fakeLeaderAgents() {
  const starts: MemberSessionStart[] = []
  const prompts: { sessionId: string; text: string; turnId: string; blocks: unknown[] }[] = []
  const alive = new Set<string>()
  let held: Deferred<void> | null = null
  const state = {
    loadFails: false,
    /** Ids de conversa cujo session/load falha (os outros abrem). */
    failLoadIds: new Set<string>(),
    /** Roda dentro do startSession, como o onReplay do session/load. */
    onStart: null as ((request: MemberSessionStart) => void) | null,
    promptError: null as 'process_exited' | 'session_closed' | null,
  }
  const cancels: string[] = []
  const closed: string[] = []
  const runtime = {
    onActivity: () => () => undefined,
    onSessionExit: () => () => undefined,
    isAlive: (id: string) => alive.has(id),
    liveCount: () => alive.size,
    async startSession(request: MemberSessionStart) {
      starts.push(request)
      if (
        request.resumeProviderSessionId &&
        (state.loadFails || state.failLoadIds.has(request.resumeProviderSessionId))
      ) {
        throw new DomainError('unavailable', 'session/load falhou')
      }
      state.onStart?.(request)
      alive.add(request.sessionId)
      return {
        sessionId: request.sessionId,
        providerSessionId: request.resumeProviderSessionId ?? `conversa-${starts.length}`,
        pid: 4242,
      }
    },
    async prompt(
      sessionId: string,
      input: { turnId: string; text: string; blocks?: unknown[] },
    ): Promise<TurnResult> {
      prompts.push({
        sessionId,
        text: input.text,
        turnId: input.turnId,
        blocks: input.blocks ?? [],
      })
      if (held) await held.promise
      // Só o primeiro prompt falha: um erro fixo faria o relay reenviar para sempre.
      const failure = state.promptError
      state.promptError = null
      // O processo morreu: sem sessão viva o relay não reenvia na hora.
      if (failure) alive.delete(sessionId)
      return {
        turnId: input.turnId,
        sessionId,
        outcome: failure
          ? { kind: 'error', error: { code: failure, message: 'falhou' } }
          : { kind: 'stopped', stopReason: 'end_turn' },
        finalText: '',
        deliveries: [],
        startedAt: 1,
        endedAt: 2,
      }
    },
    async close(id: string) {
      closed.push(id)
      alive.delete(id)
    },
    async cancel(id: string) {
      cancels.push(id)
      held?.resolve()
    },
    dispose: async () => undefined,
  } as unknown as MemberRuntime
  return {
    runtime,
    starts,
    prompts,
    cancels,
    closed,
    state,
    hold: () => {
      held = deferred<void>()
      return held
    },
  }
}

describe('troca do Líder entre chat e terminal', () => {
  const saveMode = (h: ReturnType<typeof setup>, leaderMode: 'chat' | 'terminal') =>
    h.tasks.saveAgentLimitSettings({
      maxLiveAgents: null,
      maxLiveMembersPerTask: null,
      idleStandbyHours: 0,
      releasedDoneHours: 24,
      leaderMode,
    })

  it('chat -> terminal -> chat na mesma conversa, fechando a sessão antiga como closed', async () => {
    const acp = fakeLeaderAgents()
    const h = setup({ leaderAgents: acp.runtime })
    const taskId = h.fx.task.id
    const chat = await h.coordinator.ensureLeader(taskId)
    await h.settle()
    expect(chat.kind).toBe('leader-acp')
    const conversation = h.tasks.getSession(chat.id).providerSessionId
    expect(conversation).toBe('conversa-1')
    h.transcripts.add(conversation!)

    const terminal = await h.coordinator.switchLeaderMode(taskId, 'terminal')
    expect(terminal.kind).toBe('leader-pty')
    expect(h.launches.at(-1)?.resumeProviderSessionId).toBe(conversation)
    expect(h.tasks.getSession(chat.id)).toMatchObject({ status: 'exited', endReason: 'closed' })
    expect(h.tasks.getSession(terminal.id).providerSessionId).toBe(conversation)
    expect(h.coordinator.leaderActivity(taskId)).toBe('idle')

    const back = await h.coordinator.switchLeaderMode(taskId, 'chat')
    expect(back.kind).toBe('leader-acp')
    expect(acp.starts.at(-1)?.resumeProviderSessionId).toBe(conversation)
    expect(h.tasks.getSession(terminal.id)).toMatchObject({ status: 'exited', endReason: 'closed' })
    expect(h.killed).toHaveLength(1)
    // Sem conversa nova: o chat não repete o primeiro turno.
    expect(acp.prompts).toHaveLength(1)
    // Mesmo modo: não faz nada.
    expect((await h.coordinator.switchLeaderMode(taskId, 'chat')).id).toBe(back.id)
    expect(acp.starts).toHaveLength(2)
  })

  it('recusa com o Líder trabalhando e deixa a sessão intacta', async () => {
    const acp = fakeLeaderAgents()
    const gate = acp.hold()
    const h = setup({ leaderAgents: acp.runtime })
    const taskId = h.fx.task.id
    const chat = await h.coordinator.ensureLeader(taskId)
    expect(h.coordinator.leaderActivity(taskId)).toBe('working')

    await expect(h.coordinator.switchLeaderMode(taskId, 'terminal')).rejects.toMatchObject({
      code: 'conflict',
      message: 'Espere o Líder terminar o turno ou aperte Parar.',
    })
    expect(h.tasks.getLiveLeaderSession(taskId)?.id).toBe(chat.id)
    expect(h.launches).toHaveLength(0)
    gate.resolve()
    await h.settle()
  })

  it('Líder Codex e tarefa solo recusam com code estável', async () => {
    const acp = fakeLeaderAgents()
    const h = setup({ leaderAgents: acp.runtime })
    const codexTask = h.tasks.createTask({
      projectId: h.fx.project.id,
      title: 'Com Codex',
      kind: 'team',
      worktreePath: '/wt/codex',
      branch: 'feat/codex',
      baseBranch: 'main',
      leadRoleId: h.fx.dev.id,
      soloProvider: null,
    })
    await expect(h.coordinator.switchLeaderMode(codexTask.id, 'chat')).rejects.toMatchObject({
      code: 'invalid_input',
      details: { reason: 'leader_mode_unsupported' },
    })
    const solo = h.tasks.createTask({
      projectId: h.fx.project.id,
      title: 'Solo',
      kind: 'solo',
      worktreePath: '/wt/solo',
      branch: 'feat/solo',
      baseBranch: 'main',
      leadRoleId: null,
      soloProvider: 'claude',
    })
    await expect(h.coordinator.switchLeaderMode(solo.id, 'chat')).rejects.toMatchObject({
      code: 'invalid_input',
    })
    expect(acp.starts).toHaveLength(0)
    expect(h.launches).toHaveLength(0)
  })

  it('tarefa nova segue leaderMode; depois segue o último modo', async () => {
    const acp = fakeLeaderAgents()
    const h = setup({ leaderAgents: acp.runtime })
    saveMode(h, 'terminal')
    const terminal = await h.coordinator.ensureLeader(h.fx.task.id)
    expect(terminal.kind).toBe('leader-pty')
    expect(acp.starts).toHaveLength(0)

    // Mudar a configuração não mexe em tarefa que já teve Líder.
    saveMode(h, 'chat')
    h.exitLeader(terminal.id, 0)
    await h.settle()
    const again = await h.coordinator.ensureLeader(h.fx.task.id)
    expect(again.kind).toBe('leader-pty')

    const other = h.tasks.createTask({
      projectId: h.fx.project.id,
      title: 'Outra',
      kind: 'team',
      worktreePath: '/wt/outra',
      branch: 'feat/outra',
      baseBranch: 'main',
      leadRoleId: null,
      soloProvider: null,
    })
    expect((await h.coordinator.ensureLeader(other.id)).kind).toBe('leader-acp')
  })

  it('reinício depois da troca reabre no último modo e retoma a conversa', async () => {
    const acp = fakeLeaderAgents()
    const h = setup({ leaderAgents: acp.runtime })
    const taskId = h.fx.task.id
    const chat = await h.coordinator.ensureLeader(taskId)
    await h.settle()
    const conversation = h.tasks.getSession(chat.id).providerSessionId!
    h.transcripts.add(conversation)
    const terminal = await h.coordinator.switchLeaderMode(taskId, 'terminal')

    // O app fecha: a sessão do pty some do banco como no reinício.
    h.exitLeader(terminal.id, 0)
    await h.settle()
    const reopened = await h.coordinator.ensureLeader(taskId)
    expect(reopened.kind).toBe('leader-pty')
    expect(h.launches.at(-1)?.resumeProviderSessionId).toBe(conversation)
  })

  it('aviso pendente sobrevive à troca sem duplicar', async () => {
    const acp = fakeLeaderAgents()
    const h = setup({ leaderAgents: acp.runtime })
    const taskId = h.fx.task.id
    const chat = await h.coordinator.ensureLeader(taskId)
    await h.settle()
    h.transcripts.add(h.tasks.getSession(chat.id).providerSessionId!)
    const notice = h.tasks.enqueueLeaderNotice(taskId, 'avisa isto')

    await h.coordinator.switchLeaderMode(taskId, 'terminal')
    // O pty leva o aviso na abertura (caixa do gancho); sem notices-delivered ele segue pendente.
    expect(h.launches.at(-1)?.initialNotices).toEqual([{ id: notice.id, text: 'avisa isto' }])
    expect(h.tasks.listPendingLeaderNotices(taskId).map((n) => n.id)).toEqual([notice.id])

    const back = await h.coordinator.switchLeaderMode(taskId, 'chat')
    const offered = [{ id: notice.id, text: 'avisa isto' }]
    expect(await h.coordinator.offerLeaderNotices(back.id, offered)).toEqual([])
    await h.settle()
    // Já entregue: a segunda oferta não repete.
    expect(await h.coordinator.offerLeaderNotices(back.id, offered)).toEqual([])
    await h.settle()
    expect(acp.prompts.filter((p) => p.text.includes('avisa isto'))).toHaveLength(1)
    expect(h.tasks.listPendingLeaderNotices(taskId)).toEqual([])
  })

  it('retomada que falha volta ao modo anterior sem abrir conversa nova', async () => {
    const acp = fakeLeaderAgents()
    const h = setup({ leaderAgents: acp.runtime })
    const taskId = h.fx.task.id
    const chat = await h.coordinator.ensureLeader(taskId)
    await h.settle()
    const conversation = h.tasks.getSession(chat.id).providerSessionId!

    // chat -> terminal: a conversa não está no disco (canResume false).
    await expect(h.coordinator.switchLeaderMode(taskId, 'terminal')).rejects.toMatchObject({
      code: 'unavailable',
      details: { reason: 'leader_resume_failed' },
    })
    const live = h.tasks.getLiveLeaderSession(taskId)
    expect(live).toMatchObject({ kind: 'leader-acp', providerSessionId: conversation })
    expect(h.launches).toHaveLength(0)

    // terminal -> chat: session/load falha; o pty volta com --resume.
    h.transcripts.add(conversation)
    await h.coordinator.switchLeaderMode(taskId, 'terminal')
    acp.state.loadFails = true
    await expect(h.coordinator.switchLeaderMode(taskId, 'chat')).rejects.toMatchObject({
      code: 'unavailable',
    })
    const back = h.tasks.getLiveLeaderSession(taskId)
    expect(back).toMatchObject({ kind: 'leader-pty', providerSessionId: conversation })
    expect(h.launches.at(-1)?.resumeProviderSessionId).toBe(conversation)
    expect(acp.starts.every((s, i) => i === 0 || s.resumeProviderSessionId === conversation)).toBe(
      true,
    )
  })
})

describe('Tarefa empilhada (base em outra branch)', () => {
  const createStacked = (h: ReturnType<typeof setup>) =>
    h.coordinator.createTask({
      projectId: h.fx.project.id,
      title: 'B',
      kind: 'team',
      useWorktree: true,
      baseBranch: 'feat/a',
    })

  /** Avisos ao Líder da tarefa: os que ainda esperam na fila e os já entregues ao Líder aberto. */
  const notices = async (h: ReturnType<typeof setup>, taskId: string) => {
    await h.settle()
    return [
      ...h.tasks.listPendingLeaderNotices(taskId).map((n) => n.text),
      ...h.delivered.map((d) => d.text),
    ]
  }

  it('createTask repassa a branch de origem à worktree e grava na tarefa', async () => {
    const h = setup({ withWorktrees: true })
    const b = await createStacked(h)
    expect(h.createdWorktrees[0]).toMatchObject({ baseBranch: 'feat/a' })
    expect(b.baseBranch).toBe('feat/a')
  })

  it('stackInfo: null sem worktree ou com a base igual à branch padrão', async () => {
    const h = setup({ withWorktrees: true })
    expect(await h.coordinator.getTaskStackInfo(h.fx.task.id)).toBeNull()
    const semWorktree = h.tasks.createTask({
      projectId: h.fx.project.id,
      title: 'Sem',
      kind: 'team',
      worktreePath: null,
      branch: null,
      baseBranch: null,
      leadRoleId: null,
      soloProvider: null,
    })
    expect(await h.coordinator.getTaskStackInfo(semWorktree.id)).toBeNull()
  })

  it('stackInfo: aberta, na_main e sumiu com a frase pronta para a tela', async () => {
    const h = setup({ withWorktrees: true })
    const b = await createStacked(h)
    const info = (state: StackState, message: string) => ({
      baseBranch: 'feat/a',
      defaultBranch: 'main',
      state,
      message,
    })
    expect(await h.coordinator.getTaskStackInfo(b.id)).toEqual(info('aberta', 'Em cima de feat/a.'))
    h.stack.state = 'na_main'
    expect(await h.coordinator.getTaskStackInfo(b.id)).toEqual(
      info('na_main', 'A branch feat/a entrou na main. Use Mover para a main.'),
    )
    h.stack.state = 'sumiu'
    expect(await h.coordinator.getTaskStackInfo(b.id)).toEqual(
      info('sumiu', 'A branch feat/a não existe mais. Use Mover para a main.'),
    )
  })

  it('mover para a main: grava a branch padrão como base e avisa o Líder sem fazer push', async () => {
    const h = setup({ withWorktrees: true })
    const b = await createStacked(h)
    const result = await h.coordinator.moveTaskToDefaultBranch(b.id)
    expect(result).toEqual({ ok: true, target: 'origin/main' })
    expect(h.stack.moves).toEqual([
      { worktreePath: b.worktreePath, baseBranch: 'feat/a', defaultBranch: 'main' },
    ])
    expect(h.tasks.getTask(b.id).baseBranch).toBe('main')
    expect(await h.coordinator.getTaskStackInfo(b.id)).toBeNull()
    const texts = await notices(h, b.id)
    expect(
      texts.some(
        (t) =>
          t.includes('movida para cima de origin/main') &&
          t.includes('git push --force-with-lease') &&
          t.includes('gh pr edit --base main'),
      ),
    ).toBe(true)
  })

  it('mover com conflito: a base não muda e o Líder não recebe aviso', async () => {
    const h = setup({ withWorktrees: true })
    const b = await createStacked(h)
    h.stack.moveResult = { ok: false, conflicts: ['a.ts'] }
    expect(await h.coordinator.moveTaskToDefaultBranch(b.id)).toEqual({
      ok: false,
      conflicts: ['a.ts'],
    })
    expect(h.tasks.getTask(b.id).baseBranch).toBe('feat/a')
    expect((await notices(h, b.id)).filter((t) => t.includes('movida'))).toEqual([])
  })

  it('mover recusa tarefa sem worktree ou que já está na branch padrão', async () => {
    const h = setup({ withWorktrees: true })
    await expect(h.coordinator.moveTaskToDefaultBranch(h.fx.task.id)).rejects.toMatchObject({
      code: 'invalid_input',
    })
    expect(h.stack.moves).toEqual([])
  })

  it('o aviso da mudança de estado sai uma vez por mudança, no Líder e na tela', async () => {
    const h = setup({ withWorktrees: true })
    const b = await createStacked(h)
    await h.settle()
    // Aberta: nada a avisar.
    await h.coordinator.releaseWaitingTasks()
    expect(h.published).toEqual([])

    h.stack.state = 'na_main'
    await h.coordinator.releaseWaitingTasks()
    await h.coordinator.releaseWaitingTasks()
    expect(h.published.filter((p) => p.taskId === b.id)).toHaveLength(1)
    expect(h.published[0]?.text).toContain('feat/a')
    expect(h.published[0]?.text).toContain('entrou na main')
    expect((await notices(h, b.id)).filter((t) => t.includes('entrou na main'))).toHaveLength(1)

    h.stack.state = 'sumiu'
    await h.coordinator.releaseWaitingTasks()
    await h.coordinator.releaseWaitingTasks()
    expect(h.published.filter((p) => p.taskId === b.id)).toHaveLength(2)
    expect(h.published[1]?.text).toContain('não existe mais')
    expect((await notices(h, b.id)).filter((t) => t.includes('não existe mais'))).toHaveLength(1)
  })

  it('a subida da A dispara a checagem da B empilhada', async () => {
    const h = setup({ withWorktrees: true })
    const b = await createStacked(h)
    h.stack.state = 'na_main'
    await h.coordinator.setTaskStatus(h.fx.task.id, 'subiu')
    await h.settle()
    expect(h.published.filter((p) => p.taskId === b.id)).toHaveLength(1)
  })
})

describe('fila do chat do Líder', () => {
  /** Líder aberto, ocupado com a mensagem 'primeira' (lote em curso) e uma 'segunda' esperando. */
  async function busyWithQueue() {
    const acp = fakeLeaderAgents()
    const h = setup({ leaderAgents: acp.runtime, idleEvents: true })
    const taskId = h.fx.task.id
    await h.coordinator.ensureLeader(taskId)
    await h.settle()
    const gate = acp.hold()
    // settle() esperaria o turno preso; so deixa os microtasks do relay rodarem.
    const flush = () => new Promise((r) => setTimeout(r, 0))
    h.coordinator.sendToLeader(taskId, 'primeira')
    await flush()
    h.coordinator.sendToLeader(taskId, 'segunda')
    await flush()
    return { acp, h, taskId, gate }
  }

  it('o lote em curso fica fora da fila e não aceita edição nem exclusão', async () => {
    const { acp, h, taskId, gate } = await busyWithQueue()
    expect(acp.prompts.at(-1)?.text).toContain('primeira')
    const queue = h.coordinator.listLeaderQueue(taskId)
    expect(queue.map((m) => m.text)).toEqual(['segunda'])
    expect(queue[0]).toMatchObject({ attachments: [] })
    const inFlight = h.tasks.listPendingUserNotices(taskId).find((n) => n.text === 'primeira')!
    expect(() => h.coordinator.editQueuedMessage(taskId, inFlight.id, 'x')).toThrow(
      'A mensagem já foi enviada ao Líder.',
    )
    expect(() => h.coordinator.deleteQueuedMessage(taskId, inFlight.id)).toThrow(/já foi enviada/)
    expect(h.tasks.listPendingUserNotices(taskId).find((n) => n.id === inFlight.id)?.text).toBe(
      'primeira',
    )
    gate.resolve()
    await h.settle()
  })

  it('edita e exclui o que está esperando e avisa a tela a cada mudança', async () => {
    const { h, taskId, gate } = await busyWithQueue()
    const [second] = h.coordinator.listLeaderQueue(taskId)
    h.queueEvents.length = 0
    h.coordinator.editQueuedMessage(taskId, second!.id, 'segunda editada')
    expect(h.coordinator.listLeaderQueue(taskId).map((m) => m.text)).toEqual(['segunda editada'])
    h.coordinator.deleteQueuedMessage(taskId, second!.id)
    expect(h.coordinator.listLeaderQueue(taskId)).toEqual([])
    expect(h.queueEvents).toEqual([taskId, taskId])
    gate.resolve()
    await h.settle()
  })

  it('Parar e enviar cancela o turno e a fila sai no turno seguinte, sem a mensagem excluída', async () => {
    const { acp, h, taskId } = await busyWithQueue()
    h.coordinator.sendToLeader(taskId, 'terceira')
    const third = h.coordinator.listLeaderQueue(taskId).find((m) => m.text === 'terceira')!
    h.coordinator.deleteQueuedMessage(taskId, third.id)
    await h.coordinator.sendQueuedNow(taskId)
    expect(acp.cancels).toHaveLength(1)
    await h.settle()
    const texts = acp.prompts.map((p) => p.text)
    expect(texts).toHaveLength(3)
    expect(texts[2]).toContain('segunda')
    expect(texts.join('\n')).not.toContain('terceira')
    expect(h.coordinator.listLeaderQueue(taskId)).toEqual([])
    expect(h.tasks.listPendingLeaderNotices(taskId)).toEqual([])
  })

  it.each(['process_exited', 'session_closed'] as const)(
    'prompt com %s volta o lote em curso para a fila, avisa a tela e deixa editar',
    async (code) => {
      const { acp, h, taskId, gate } = await busyWithQueue()
      expect(h.coordinator.listLeaderQueue(taskId).map((m) => m.text)).toEqual(['segunda'])
      h.queueEvents.length = 0
      acp.state.promptError = code
      gate.resolve()
      await h.settle()
      const queue = h.coordinator.listLeaderQueue(taskId)
      expect(queue.map((m) => m.text)).toContain('primeira')
      expect(h.queueEvents.length).toBeGreaterThan(0)
      const first = queue.find((m) => m.text === 'primeira')!
      h.coordinator.editQueuedMessage(taskId, first.id, 'primeira editada')
      expect(h.coordinator.listLeaderQueue(taskId).map((m) => m.text)).toContain('primeira editada')
    },
  )
})

describe('rewind do chat do Líder', () => {
  const WT = '/wt/corrigir-login'
  const msg = (type: 'user' | 'assistant', uuid: string, text: string): TranscriptMessage => ({
    type,
    uuid,
    message: { role: type, content: type === 'user' ? text : [{ type: 'text', text }] },
  })

  function fakeSnapshots() {
    const state = {
      taken: [] as { worktree: string; name: string }[],
      restored: [] as { worktree: string; name: string }[],
      /** Restores que terminaram (o push de `restored` e na chamada). */
      finished: [] as string[],
      has: new Set<string>(),
      failRestore: false,
      failTake: false,
      takeGate: null as Deferred<void> | null,
      /** Segura o restore do turno (nao o da foto "antes-"). */
      restoreGate: null as Deferred<void> | null,
      /** Atraso do restore da foto "antes-": o desligar tem de esperar por ele. */
      safetyDelayMs: 0,
    }
    const api = {
      async take(worktree: string, name: string) {
        if (state.takeGate) await state.takeGate.promise
        if (state.failTake) throw new Error('git quebrou')
        state.taken.push({ worktree, name })
        state.has.add(name)
      },
      async has(_worktree: string, name: string) {
        return state.has.has(name)
      },
      async restore(worktree: string, name: string) {
        state.restored.push({ worktree, name })
        if (name.startsWith('antes-')) {
          if (state.safetyDelayMs) await new Promise((r) => setTimeout(r, state.safetyDelayMs))
        } else if (state.restoreGate) await state.restoreGate.promise
        if (state.failRestore) throw new Error('restore quebrou')
        state.finished.push(name)
        return { safety: `antes-${state.restored.length}` }
      },
    }
    return { api, state }
  }

  /** Dois turnos no chat (um, dois) e o transcript correspondente. */
  async function scenario(
    options: {
      idleEvents?: boolean
      hold?: boolean
      /** Textos dos prompts do banco e do transcript (padrao: um, dois). */
      dbTexts?: string[]
      transcriptTexts?: string[]
    } = {},
  ) {
    const acp = fakeLeaderAgents()
    const snaps = fakeSnapshots()
    const forks: { id: string; cwd: string; upTo: string }[] = []
    const forkGate = { current: null as Deferred<void> | null }
    const dbTexts = options.dbTexts ?? ['um', 'dois']
    const transcript = (options.transcriptTexts ?? dbTexts).flatMap((t, i) => [
      msg('user', `u${i + 1}`, t),
      msg('assistant', `a${i + 1}`, `resposta ${t}`),
    ])
    const copier: SessionCopier = {
      messages: async () => transcript,
      fork: async (id, cwd, upTo) => {
        forks.push({ id, cwd, upTo })
        if (forkGate.current) await forkGate.current.promise
        return 'copia-1'
      },
    }
    const h = setup({
      leaderAgents: acp.runtime,
      sessionCopier: copier,
      snapshots: snaps.api,
      ...(options.idleEvents ? { idleEvents: true } : {}),
    })
    const taskId = h.fx.task.id
    const chat = await h.coordinator.ensureLeader(taskId)
    await h.settle()
    const add = (turnId: string, payload: LeaderActivityEventDraft['payload']) =>
      h.tasks.appendLeaderActivity([{ taskId, sessionId: chat.id, turnId, at: 1, payload }])[0]!
    const end = { kind: 'turn_end', stopReason: 'end_turn', error: null } as const
    const prompts = dbTexts.map((text, i) => {
      const prompt = add(`t${i + 1}`, { kind: 'prompt', text })
      add(`t${i + 1}`, { kind: 'text', text: `resposta ${text}` })
      add(`t${i + 1}`, end)
      snaps.state.has.add(`t${i + 1}`)
      return prompt
    })
    const [p1, p2] = prompts as [(typeof prompts)[0], (typeof prompts)[0]]
    const events = () => h.tasks.listLeaderActivity(taskId, null, 100).events
    return { acp, snaps, forks, forkGate, h, taskId, chat, p1, p2, prompts, events, add }
  }

  it('volta a conversa sem arquivos: copia, reabre na cópia e grava o rewind', async () => {
    const { acp, snaps, forks, h, taskId, chat, p2, events } = await scenario()
    expect(await h.coordinator.rewindLeader(taskId, p2.id, false)).toBe('dois')
    expect(forks).toEqual([{ id: 'conversa-1', cwd: WT, upTo: 'a1' }])
    expect(acp.starts.at(-1)).toMatchObject({ resumeProviderSessionId: 'copia-1' })
    expect(snaps.state.restored).toEqual([])
    expect(h.tasks.getSession(chat.id)).toMatchObject({ status: 'exited', endReason: 'closed' })
    const live = h.tasks.getLiveLeaderSession(taskId)
    expect(live).toMatchObject({ kind: 'leader-acp', providerSessionId: 'copia-1' })
    const last = events().at(-1)!
    expect(last).toMatchObject({
      sessionId: live!.id,
      payload: { kind: 'rewind', toEventId: p2.id, files: false },
    })
    // Nada some do banco; o que vale deixa de ter o turno cortado.
    expect(events()).toHaveLength(7)
    expect(activeLeaderEvents(events()).map((e) => e.payload.kind)).toEqual([
      'prompt',
      'text',
      'turn_end',
      'rewind',
    ])
    // Subtarefas não mudam e o Líder reaberto não repete o primeiro turno.
    expect(acp.prompts).toHaveLength(1)
  })

  it('com arquivos: restaura pela foto do turno e grava files true', async () => {
    const { snaps, h, taskId, p2, events } = await scenario()
    expect(await h.coordinator.leaderRewindInfo(taskId, p2.id)).toBe('available')
    await h.coordinator.rewindLeader(taskId, p2.id, true)
    expect(snaps.state.restored).toEqual([{ worktree: WT, name: 't2' }])
    expect(events().at(-1)?.payload).toMatchObject({ kind: 'rewind', files: true })
  })

  it('rewindInfo e rewind com arquivos recusam sem foto, sem worktree ou com membro trabalhando', async () => {
    const { snaps, h, taskId, p1, p2, events } = await scenario()
    snaps.state.has.delete('t1')
    expect(await h.coordinator.leaderRewindInfo(taskId, p1.id)).toBe('no_snapshot')
    await expect(h.coordinator.rewindLeader(taskId, p1.id, true)).rejects.toMatchObject({
      code: 'unavailable',
      details: { reason: 'rewind_files_no_snapshot' },
    })
    expect(events()).toHaveLength(6)

    seedWorkingSubtask(h.tasks, h.fx)
    expect(await h.coordinator.leaderRewindInfo(taskId, p2.id)).toBe('members_working')
    await expect(h.coordinator.rewindLeader(taskId, p2.id, true)).rejects.toMatchObject({
      details: { reason: 'rewind_files_members_working' },
    })
    expect(snaps.state.restored).toEqual([])
    // Só a conversa volta, mesmo com membro trabalhando.
    await h.coordinator.rewindLeader(taskId, p2.id, false)
  })

  it('tarefa sem worktree: rewindInfo diz no_worktree', async () => {
    const acp = fakeLeaderAgents()
    const h = setup({ leaderAgents: acp.runtime, snapshots: fakeSnapshots().api })
    const task = h.tasks.createTask({
      projectId: h.fx.project.id,
      title: 'Na raiz',
      kind: 'team',
      worktreePath: null,
      branch: null,
      baseBranch: null,
      leadRoleId: null,
      soloProvider: null,
    })
    const leader = await h.coordinator.ensureLeader(task.id)
    await h.settle()
    const prompt = h.tasks.appendLeaderActivity([
      {
        taskId: task.id,
        sessionId: leader.id,
        turnId: 'x',
        at: 1,
        payload: { kind: 'prompt', text: 'oi' },
      },
    ])[0]!
    expect(await h.coordinator.leaderRewindInfo(task.id, prompt.id)).toBe('no_worktree')
  })

  it('recusa evento inválido, aviso do app, Líder ocupado e rewind repetido', async () => {
    const { h, taskId, chat, p2, add, events } = await scenario()
    const text = events().find((e) => e.payload.kind === 'text')!
    const notice = add('t3', { kind: 'prompt', text: '[eclipse] Subtarefa x parou' })
    for (const id of [text.id, notice.id, 9_999]) {
      await expect(h.coordinator.rewindLeader(taskId, id, false)).rejects.toMatchObject({
        code: 'invalid_input',
        details: { reason: 'rewind_invalid_event' },
      })
    }
    expect(h.tasks.getLiveLeaderSession(taskId)?.id).toBe(chat.id)
    // Depois de um rewind, o prompt cortado não é mais ativo.
    await h.coordinator.rewindLeader(taskId, p2.id, false)
    await expect(h.coordinator.rewindLeader(taskId, p2.id, false)).rejects.toMatchObject({
      details: { reason: 'rewind_invalid_event' },
    })
  })

  it('recusa com o Líder trabalhando', async () => {
    const { acp, h, taskId, chat, p2 } = await scenario({ idleEvents: true })
    const gate = acp.hold()
    h.coordinator.sendToLeader(taskId, 'ocupa')
    await new Promise((r) => setTimeout(r, 0))
    expect(h.coordinator.leaderActivity(taskId)).toBe('working')
    await expect(h.coordinator.rewindLeader(taskId, p2.id, false)).rejects.toMatchObject({
      code: 'conflict',
      message: 'Espere o Líder terminar o turno ou aperte Parar.',
    })
    expect(h.tasks.getLiveLeaderSession(taskId)?.id).toBe(chat.id)
    gate.resolve()
    await h.settle()
  })

  it('primeira mensagem recusa com reason estável e não muda nada', async () => {
    const { h, taskId, p1, events } = await scenario()
    await expect(h.coordinator.rewindLeader(taskId, p1.id, false)).rejects.toMatchObject({
      code: 'invalid_input',
      details: { reason: 'rewind_first_message' },
    })
    expect(events()).toHaveLength(6)
  })

  it('falha ao reabrir: arquivos e conversa voltam, nada é gravado e a tarefa não aponta para a cópia', async () => {
    const { acp, snaps, h, taskId, p2, events } = await scenario()
    acp.state.failLoadIds.add('copia-1')
    await expect(h.coordinator.rewindLeader(taskId, p2.id, true)).rejects.toMatchObject({
      code: 'unavailable',
      details: { reason: 'leader_resume_failed' },
    })
    // Restaurou pela foto do turno e voltou pela foto "antes-".
    expect(snaps.state.restored).toEqual([
      { worktree: WT, name: 't2' },
      { worktree: WT, name: 'antes-1' },
    ])
    expect(acp.starts.map((s) => s.resumeProviderSessionId)).toEqual([
      null,
      'copia-1',
      'conversa-1',
    ])
    expect(events()).toHaveLength(6)
    expect(h.tasks.getLiveLeaderSession(taskId)).toMatchObject({
      kind: 'leader-acp',
      providerSessionId: 'conversa-1',
    })
    expect(h.tasks.listSessions(taskId).some((s) => s.providerSessionId === 'copia-1')).toBe(false)
    expect(h.tasks.getLatestLeaderSession(taskId)?.providerSessionId).toBe('conversa-1')
  })

  it('falha ao restaurar: o Líder reabre na conversa original e nada é gravado', async () => {
    const { acp, snaps, h, taskId, p2, events } = await scenario()
    snaps.state.failRestore = true
    await expect(h.coordinator.rewindLeader(taskId, p2.id, true)).rejects.toMatchObject({
      code: 'unavailable',
    })
    expect(snaps.state.restored).toEqual([{ worktree: WT, name: 't2' }])
    expect(acp.starts.map((s) => s.resumeProviderSessionId)).toEqual([null, 'conversa-1'])
    expect(events()).toHaveLength(6)
    expect(h.tasks.getLiveLeaderSession(taskId)?.providerSessionId).toBe('conversa-1')
  })

  const tick = () => new Promise((r) => setTimeout(r, 0))

  it('em espera durante a cópia: aborta com conflict, não restaura nem reabre o Líder', async () => {
    const { acp, snaps, forkGate, h, taskId, p2, events } = await scenario()
    forkGate.current = deferred<void>()
    const rewinding = h.coordinator.rewindLeader(taskId, p2.id, true)
    const rejected = expect(rewinding).rejects.toMatchObject({ code: 'conflict' })
    await tick()
    await h.coordinator.setTaskStatus(taskId, 'em_espera')
    forkGate.current.resolve()
    await rejected
    expect(snaps.state.restored).toEqual([])
    expect(acp.starts).toHaveLength(1)
    expect(h.tasks.getLiveLeaderSession(taskId)).toBeNull()
    expect(events()).toHaveLength(6)
  })

  it('em espera durante a restauração: os arquivos voltam pela foto "antes-" e o Líder não reabre', async () => {
    const { acp, snaps, h, taskId, p2, events } = await scenario()
    snaps.state.restoreGate = deferred<void>()
    const rewinding = h.coordinator.rewindLeader(taskId, p2.id, true)
    const rejected = expect(rewinding).rejects.toMatchObject({ code: 'conflict' })
    await tick()
    await h.coordinator.setTaskStatus(taskId, 'em_espera')
    snaps.state.restoreGate.resolve()
    await rejected
    expect(snaps.state.restored).toEqual([
      { worktree: WT, name: 't2' },
      { worktree: WT, name: 'antes-1' },
    ])
    expect(acp.starts).toHaveLength(1)
    expect(h.tasks.getLiveLeaderSession(taskId)).toBeNull()
    expect(events()).toHaveLength(6)
  })

  it('membro que começa a trabalhar durante a cópia: não restaura e o Líder volta à conversa original', async () => {
    const { acp, snaps, forkGate, h, taskId, p2, events } = await scenario()
    forkGate.current = deferred<void>()
    const rewinding = h.coordinator.rewindLeader(taskId, p2.id, true)
    const rejected = expect(rewinding).rejects.toMatchObject({
      details: { reason: 'rewind_files_members_working' },
    })
    await tick()
    seedWorkingSubtask(h.tasks, h.fx)
    forkGate.current.resolve()
    await rejected
    expect(snaps.state.restored).toEqual([])
    expect(acp.starts.map((s) => s.resumeProviderSessionId)).toEqual([null, 'conversa-1'])
    expect(events()).toHaveLength(6)
  })

  it('app fechando durante a restauração: o desligar espera e os arquivos voltam pela "antes-"', async () => {
    const { snaps, h, taskId, p2, events } = await scenario()
    snaps.state.restoreGate = deferred<void>()
    snaps.state.safetyDelayMs = 30
    const rewinding = h.coordinator.rewindLeader(taskId, p2.id, true)
    const rejected = expect(rewinding).rejects.toBeInstanceOf(DomainError)
    await tick()
    const down = h.coordinator.shutdown()
    snaps.state.restoreGate.resolve()
    await down
    expect(snaps.state.finished).toEqual(['t2', 'antes-1'])
    await rejected
    expect(events()).toHaveLength(6)
  })

  it('app fechando durante a cópia da conversa: o Líder não é fechado nem gravado como closed', async () => {
    const { acp, forkGate, h, taskId, chat, p2, events } = await scenario()
    forkGate.current = deferred<void>()
    const rewinding = h.coordinator.rewindLeader(taskId, p2.id, true)
    const rejected = expect(rewinding).rejects.toBeInstanceOf(DomainError)
    await tick()
    const closes = acp.closed.length
    const down = h.coordinator.shutdown()
    forkGate.current.resolve()
    await rejected
    await down
    expect(acp.closed.slice(closes)).not.toContain(chat.id)
    expect(h.tasks.getSession(chat.id).status).not.toBe('closed')
    expect(events()).toHaveLength(6)
  })

  it('texto repetido: com 3 iguais de cada lado volta para o escolhido, não para o último', async () => {
    const { forks, h, taskId, prompts } = await scenario({
      dbTexts: ['continua', 'continua', 'continua'],
    })
    await h.coordinator.rewindLeader(taskId, prompts[1]!.id, false)
    expect(forks.at(-1)?.upTo).toBe('a1')
  })

  it('texto repetido: total no banco diferente do transcript recusa como ambíguo e não muda nada', async () => {
    const { acp, forks, h, taskId, prompts, events } = await scenario({
      dbTexts: ['continua', 'continua'],
      transcriptTexts: ['continua'],
    })
    await expect(h.coordinator.rewindLeader(taskId, prompts[1]!.id, false)).rejects.toMatchObject({
      code: 'unavailable',
      details: { reason: 'rewind_ambiguous' },
    })
    expect(forks).toEqual([])
    expect(acp.starts).toHaveLength(1)
    expect(events()).toHaveLength(6)
  })

  it('mensagem enviada durante o rewind não é entregue no meio e é entregue depois, na conversa nova', async () => {
    const { acp, forkGate, h, taskId, p2 } = await scenario({ idleEvents: true })
    forkGate.current = deferred<void>()
    const before = acp.prompts.length
    const rewinding = h.coordinator.rewindLeader(taskId, p2.id, false)
    await tick()
    h.coordinator.sendToLeader(taskId, 'durante')
    await tick()
    expect(acp.prompts).toHaveLength(before)
    forkGate.current.resolve()
    await rewinding
    await h.settle()
    const sent = acp.prompts.slice(before)
    expect(sent.map((x) => x.text)).toEqual(['durante'])
    expect(sent[0]!.sessionId).toBe(h.tasks.getLiveLeaderSession(taskId)!.id)
  })

  it('Líder fechado (sem sessão viva) também volta', async () => {
    const { acp, h, taskId, chat, p2, events } = await scenario()
    await acp.runtime.close(chat.id)
    h.tasks.endSession(chat.id, { reason: 'closed', exitCode: null })
    await h.coordinator.rewindLeader(taskId, p2.id, false)
    expect(acp.starts.at(-1)).toMatchObject({ resumeProviderSessionId: 'copia-1' })
    expect(events().at(-1)?.payload).toMatchObject({ kind: 'rewind', toEventId: p2.id })
  })

  it('o replay do session/load não importa nada durante o rewind e importa o terminal depois', async () => {
    const { acp, h, taskId, p2, events } = await scenario()
    const replay: ActivityPayload[] = [
      { kind: 'prompt', text: 'um' },
      { kind: 'text', text: 'resposta um' },
      { kind: 'prompt', text: 'feito no terminal' },
      { kind: 'text', text: 'resposta do terminal' },
    ]
    // Dentro do session/load da cópia: sem a trava, este replay (casa com tudo o que está no
    // banco e traz um trecho a mais) importaria o trecho antes de o 'rewind' ser gravado.
    const wide: ActivityPayload[] = [
      { kind: 'prompt', text: 'um' },
      { kind: 'text', text: 'resposta um' },
      { kind: 'prompt', text: 'dois' },
      { kind: 'text', text: 'resposta dois' },
      { kind: 'prompt', text: 'feito no terminal' },
      { kind: 'text', text: 'resposta do terminal' },
    ]
    acp.state.onStart = (request) => {
      if (request.resumeProviderSessionId === 'copia-1')
        h.coordinator.importLeaderReplay(request.sessionId, wide)
    }
    await h.coordinator.rewindLeader(taskId, p2.id, false)
    expect(events().filter((e) => e.payload.origin === 'terminal')).toEqual([])
    expect(events()).toHaveLength(7)

    // chat -> terminal -> chat: o trecho do terminal entra, comparando só com os eventos ativos.
    h.transcripts.add('copia-1')
    await h.coordinator.switchLeaderMode(taskId, 'terminal')
    acp.state.onStart = (request) => h.coordinator.importLeaderReplay(request.sessionId, replay)
    await h.coordinator.switchLeaderMode(taskId, 'chat')
    const imported = events().filter((e) => e.payload.origin === 'terminal')
    expect(imported.map((e) => e.payload.kind)).toEqual(['prompt', 'text', 'turn_end'])
  })

  it('primeiro turno depois do rewind leva o aviso no fim dos blocos, sem mudar o texto', async () => {
    const { acp, snaps, h, taskId, p2, add } = await scenario({ idleEvents: true })
    await h.coordinator.rewindLeader(taskId, p2.id, true)
    const before = acp.prompts.length
    h.coordinator.sendToLeader(taskId, 'depois')
    await h.settle()
    const first = acp.prompts[before]!
    expect(first.text).toBe('depois')
    expect(first.blocks.at(-1)).toMatchObject({
      type: 'text',
      text: expect.stringContaining('arquivos da worktree também voltaram, mas os commits não'),
    })
    // A foto do turno saiu antes do prompt.
    expect(snaps.state.taken.at(-1)?.name).toBe(first.turnId)
    // Com o 'prompt' gravado, o turno seguinte não repete o aviso.
    add(first.turnId, { kind: 'prompt', text: 'depois' })
    h.coordinator.sendToLeader(taskId, 'de novo')
    await h.settle()
    expect(acp.prompts.at(-1)?.blocks).toEqual([{ type: 'text', text: 'de novo' }])
  })

  it('aviso sem arquivos diz que eles podem ter mudanças', async () => {
    const { acp, h, taskId, p2 } = await scenario({ idleEvents: true })
    await h.coordinator.rewindLeader(taskId, p2.id, false)
    h.coordinator.sendToLeader(taskId, 'depois')
    await h.settle()
    expect(JSON.stringify(acp.prompts.at(-1)?.blocks)).toContain(
      'podem ter mudanças que você não lembra',
    )
  })
})

describe('foto dos arquivos antes do turno do Líder', () => {
  async function chatWithSnaps() {
    const acp = fakeLeaderAgents()
    const state = {
      taken: [] as string[],
      fail: false,
      gate: null as Deferred<void> | null,
    }
    const h = setup({
      leaderAgents: acp.runtime,
      idleEvents: true,
      snapshots: {
        async take(_worktree, name) {
          if (state.gate) await state.gate.promise
          if (state.fail) throw new Error('git quebrou')
          state.taken.push(name)
        },
        has: async () => true,
        restore: async () => ({ safety: 'antes-x' }),
      },
    })
    const chat = await h.coordinator.ensureLeader(h.fx.task.id)
    await h.settle()
    return { acp, h, state, chat, taskId: h.fx.task.id }
  }
  const tick = () => new Promise((r) => setTimeout(r, 0))

  it('o kickoff não tira foto; o turno da fila tira com o turnId do prompt', async () => {
    const { acp, h, state, taskId } = await chatWithSnaps()
    expect(state.taken).toEqual([])
    h.coordinator.sendToLeader(taskId, 'oi')
    await h.settle()
    expect(state.taken).toEqual([acp.prompts.at(-1)!.turnId])
  })

  it('durante a foto o Líder fica ocupado e o segundo aviso espera', async () => {
    const { acp, h, state, taskId } = await chatWithSnaps()
    state.gate = deferred<void>()
    const prompts = acp.prompts.length
    h.coordinator.sendToLeader(taskId, 'primeira')
    await tick()
    expect(h.coordinator.leaderActivity(taskId)).toBe('working')
    expect(acp.prompts).toHaveLength(prompts)
    h.coordinator.sendToLeader(taskId, 'segunda')
    await tick()
    expect(acp.prompts).toHaveLength(prompts)
    state.gate.resolve()
    await h.settle()
    expect(acp.prompts.slice(prompts).map((p) => p.text)).toEqual(['primeira', 'segunda'])
  })

  it('foto que falha só vira log: o turno segue', async () => {
    const { acp, h, state, taskId } = await chatWithSnaps()
    state.fail = true
    h.coordinator.sendToLeader(taskId, 'oi')
    await h.settle()
    expect(acp.prompts.at(-1)?.text).toBe('oi')
    expect(h.tasks.listPendingLeaderNotices(taskId)).toEqual([])
  })

  it('Parar durante a foto: o turno não abre, a mensagem sai da fila e fica no chat como cancelada', async () => {
    const { acp, h, state, taskId } = await chatWithSnaps()
    state.gate = deferred<void>()
    const prompts = acp.prompts.length
    h.coordinator.sendToLeader(taskId, 'oi')
    await tick()
    await h.coordinator.cancelLeader(taskId)
    state.gate.resolve()
    await h.settle()
    expect(acp.prompts).toHaveLength(prompts)
    expect(h.tasks.listPendingLeaderNotices(taskId)).toEqual([])
    expect(h.coordinator.listLeaderQueue(taskId)).toEqual([])
    const events = h.tasks.listLeaderActivity(taskId, null, 100).events
    expect(events.map((e) => e.payload)).toEqual([
      { kind: 'prompt', text: 'oi' },
      { kind: 'turn_end', stopReason: 'cancelled', error: null },
    ])
    expect(h.coordinator.leaderActivity(taskId)).toBe('idle')
  })

  it('Parar durante a foto com lote misto: só a mensagem do usuário sai; o aviso do app fica e sai uma vez depois', async () => {
    const { acp, h, state, taskId } = await chatWithSnaps()
    // Turno em curso: o aviso do app e a mensagem esperam juntos e saem no mesmo lote.
    const hold = acp.hold()
    h.coordinator.sendToLeader(taskId, 'ocupa')
    await tick()
    await tick()
    h.turnRelay.notify(taskId, '[eclipse] membro terminou o turno')
    h.coordinator.sendToLeader(taskId, 'oi')
    state.gate = deferred<void>()
    const prompts = acp.prompts.length
    hold.resolve()
    await tick()
    await tick()
    await h.coordinator.cancelLeader(taskId)
    state.gate.resolve()
    await h.settle()
    const events = h.tasks.listLeaderActivity(taskId, null, 100).events
    expect(events.map((e) => e.payload).slice(0, 2)).toEqual([
      { kind: 'prompt', text: 'oi' },
      { kind: 'turn_end', stopReason: 'cancelled', error: null },
    ])
    // O aviso do app seguiu pendente e saiu no turno seguinte, uma vez só.
    expect(acp.prompts.slice(prompts).map((p) => p.text)).toEqual([
      '[eclipse] membro terminou o turno',
    ])
    expect(h.tasks.listPendingLeaderNotices(taskId)).toEqual([])
  })

  it('Parar durante a foto com lote só de avisos do app: nada vira entregue nem fica no chat, e o aviso sai uma vez depois', async () => {
    const { acp, h, state, taskId } = await chatWithSnaps()
    state.gate = deferred<void>()
    const prompts = acp.prompts.length
    h.turnRelay.notify(taskId, '[eclipse] membro terminou o turno')
    await tick()
    await h.coordinator.cancelLeader(taskId)
    state.gate.resolve()
    await h.settle()
    expect(
      h.tasks.listLeaderActivity(taskId, null, 100).events.map((e) => e.payload.kind),
    ).not.toContain('turn_end')
    expect(acp.prompts.slice(prompts).map((p) => p.text)).toEqual([
      '[eclipse] membro terminou o turno',
    ])
    expect(h.tasks.listPendingLeaderNotices(taskId)).toEqual([])
  })

  it('sessão fechada durante a foto: o turno não abre e o aviso continua pendente', async () => {
    const { acp, h, state, chat, taskId } = await chatWithSnaps()
    state.gate = deferred<void>()
    const prompts = acp.prompts.length
    h.coordinator.sendToLeader(taskId, 'oi')
    await tick()
    await acp.runtime.close(chat.id)
    state.gate.resolve()
    await h.settle()
    expect(acp.prompts).toHaveLength(prompts)
    expect(h.tasks.listPendingLeaderNotices(taskId)).toHaveLength(1)
  })
})
