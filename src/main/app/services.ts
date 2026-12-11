/**
 * Composition root sem Electron: abre o SQLite, o PtyHost, o Lider, o runtime ACP, as
 * worktrees e a ponte MCP, liga tudo no TeamCoordinator e recupera as sessoes da partida
 * anterior. O src/main/index.ts so acrescenta janela e IPC; os testes usam isto direto.
 *
 * Ordem da partida (importa):
 *   1. SQLite e TaskService.
 *   2. TeamTurnRelay assina os eventos ANTES da recuperacao, para que o fim de turno das
 *      subtarefas perdidas vire aviso quando o Lider voltar. A fila de avisos e duravel
 *      (leader_notices): o que nao saiu antes de fechar o app sai na proxima partida.
 *   3. Ponte MCP escutando antes de qualquer agente abrir.
 *   4. recoverOnStartup: fecha o que nao voltou e reabre os Lideres com --resume.
 */
import { mkdirSync } from 'node:fs'
import type { AppPaths } from '@shared/app'
import { DomainError } from '@shared/domain'
import type { IpcEventMessage } from '@shared/ipc'
import type {
  AgentLimits,
  Clock,
  LeaderRelay,
  MemberTurnTimeouts,
  Unsubscribe,
} from '@shared/ports'
import {
  AcpMemberRuntime,
  DEFAULT_MEMBER_TURN_TIMEOUTS,
  LEADER_ACP_TURN_TIMEOUTS,
  type AcpMemberRuntimeOptions,
} from '../acp'
import { createBrainService, type BrainCipher, type BrainService } from '../brain'
import { createLeaderModule, type LeaderModule, type LeaderModuleOptions } from '../leader'
import { createMcpBridgeServer, startTeamTurnRelay, type TeamTurnRelay } from '../mcp'
import {
  createTaskService,
  openSqliteTaskStore,
  importLegacyProjects,
  importLegacyTasks,
  readLegacyProjects,
  readLegacyTasks,
  systemClock,
  type RecoveryReport,
  type SqliteTaskService,
} from '../tasks'
import { createPtyHost, TaskTerminals, type PtyHostOptions } from '../terminal'
import { createWorktreeService } from '../worktree'
import { LeaderProcesses } from './leaderProcesses'
import { AppTeamCoordinator, silentLogger, type AppLogger } from './teamCoordinator'
import { createUserAlerts, type SystemNotifier, type UserAlerts } from './userAlerts'
import type { McpBridgeServer, PtyHost, WorktreeService } from '@shared/ports'

export interface AppServicesOptions {
  paths: Pick<AppPaths, 'database' | 'runtime' | 'worktrees' | 'userData'>
  /**
   * Bancos do app antigo (com canvas) lidos SOMENTE LEITURA na primeira partida:
   * se o app novo ainda nao tem projeto, importa projetos e papeis deles, em ordem.
   * Ausente ou vazio: nao importa.
   */
  legacyDatabases?: readonly string[]
  /** Script do servidor MCP stdio (out/main/mcp-server.js; dentro do asar no app empacotado). */
  mcpServerScript: string
  /** Executavel que roda o script com ELECTRON_RUN_AS_NODE=1. Padrao: process.execPath. */
  nodeCommand?: string
  limits?: AgentLimits
  memberTimeouts?: MemberTurnTimeouts
  /** Vigias do Lider ACP (padrao LEADER_ACP_TURN_TIMEOUTS). */
  leaderTimeouts?: MemberTurnTimeouts
  /** false = todo Lider abre no pty (testes do caminho pty). Padrao true. */
  acpLeaders?: boolean
  acp?: AcpMemberRuntimeOptions
  leader?: Omit<LeaderModuleOptions, 'ptyHost' | 'hooksRoot'> & { hooksRoot?: string | null }
  ptyHost?: PtyHostOptions
  clock?: Clock
  terminalSize?: { cols: number; rows: number }
  leaderEnv?: Record<string, string>
  memberEnv?: Record<string, string>
  /** Intervalo da tentativa periodica de entregar avisos parados ao Lider (0 desliga). */
  noticeRetryIntervalMs?: number
  log?: AppLogger
  /** Cifra da chave do Cerebro (safeStorage no app). Sem ela, o main recusa salvar a chave. */
  brainCipher?: BrainCipher
  /** Notificacao do sistema (Electron). Sem ela, o aviso so vira toast. */
  systemNotifier?: SystemNotifier
}

export interface AppServices {
  brain: BrainService
  /** app_settings do SQLite (acesso remoto grava aqui). */
  settings: {
    getSetting(key: string): string | null
    setSetting(key: string, valueJson: string): void
  }
  alerts: UserAlerts
  tasks: SqliteTaskService
  coordinator: AppTeamCoordinator
  ptyHost: PtyHost
  taskTerminals: TaskTerminals
  worktrees: WorktreeService
  leader: LeaderModule
  members: AcpMemberRuntime
  /** Runtime ACP do Lider Claude de tarefa com time. */
  leaderAgents: AcpMemberRuntime
  turnRelay: TeamTurnRelay
  /** Ponte MCP: o modo --smoke emite um token de teste para provar o servidor empacotado. */
  bridge: McpBridgeServer
  recovery: RecoveryReport
  socketPath: string
  /** Eventos para a tela: dominio (depois do commit) e terminal do Lider. */
  onUiEvent(listener: (message: IpcEventMessage) => void): Unsubscribe
  /** Espera agentes abrindo, turnos e avisos em curso. */
  idle(): Promise<void>
  dispose(): Promise<void>
}

const IDLE_STANDBY_CHECK_MS = 5 * 60_000

const noNotifier: SystemNotifier = {
  isSupported: () => false,
  isWindowFocused: () => true,
  focusWindow: () => undefined,
  show: () => undefined,
}

const unavailableCipher: BrainCipher = {
  isEncryptionAvailable: () => false,
  encryptString: () => {
    throw new Error('cifra indisponível')
  },
  decryptString: () => {
    throw new Error('cifra indisponível')
  },
}

export async function startAppServices(options: AppServicesOptions): Promise<AppServices> {
  const log = options.log ?? silentLogger
  const clock = options.clock ?? systemClock
  mkdirSync(options.paths.userData, { recursive: true })
  mkdirSync(options.paths.runtime, { recursive: true, mode: 0o700 })

  const store = openSqliteTaskStore({ filename: options.paths.database })
  const tasks = createTaskService({
    store,
    clock,
    onListenerError: (error) =>
      log.error('assinante de evento falhou', {
        error: error instanceof Error ? error.message : String(error),
      }),
  })
  const ptyHost = createPtyHost(options.ptyHost)
  const leader = createLeaderModule({
    ...options.leader,
    ptyHost,
    hooksRoot:
      options.leader?.hooksRoot === undefined ? options.paths.runtime : options.leader.hooksRoot,
  })
  const members = new AcpMemberRuntime(
    {
      clock,
      timeouts: options.memberTimeouts ?? DEFAULT_MEMBER_TURN_TIMEOUTS,
      deliveries: { forTurn: (turnId) => tasks.listTurnDeliveries(turnId) },
    },
    {
      logger: { info: log.info.bind(log), warn: log.warn.bind(log) },
      ...options.acp,
    },
  )
  // Segunda instancia, so para Lideres: turno longo (subtarefas_esperar segura ate 30 min).
  // coordinator nasce depois; os ouvintes abaixo so rodam depois da partida.
  let coordinatorRef: AppTeamCoordinator | null = null
  const acpLeaderListeners = new Set<
    (event: { type: string; sessionId: string; activity?: string }) => void
  >()
  // Processos que o Lider deixa em segundo plano; so memoria, somem com a sessao do agente.
  const leaderProcesses = new LeaderProcesses({
    now: () => clock.now(),
    taskOf: (sessionId) => tasks.getSession(sessionId).taskId,
    emit: (taskId, processes) =>
      emitUi({ channel: 'leader.processes', payload: { taskId, processes } }),
    stop: async (taskId, processId) => {
      const live = tasks.getLiveLeaderSession(taskId)
      if (live?.kind !== 'leader-acp') {
        throw new DomainError('unavailable', 'O Líder não está rodando em modo chat.')
      }
      return leaderAgents.stopAsyncTask(live.id, processId)
    },
  })
  const leaderAgents = new AcpMemberRuntime(
    {
      clock,
      timeouts: options.leaderTimeouts ?? LEADER_ACP_TURN_TIMEOUTS,
      // Lider nao entrega com `entregar`: nao ha entrega por turno.
      deliveries: { forTurn: () => [] },
    },
    {
      logger: { info: log.info.bind(log), warn: log.warn.bind(log) },
      ...options.acp,
      asyncTasks: { onUpdate: (sessionId, update) => leaderProcesses.apply(sessionId, update) },
      onCommands: (sessionId, commands) =>
        coordinatorRef?.recordLeaderCommands(sessionId, commands),
      onReplay: (sessionId, payloads) => coordinatorRef?.importLeaderReplay(sessionId, payloads),
    },
  )
  leaderAgents.onSessionExit((sessionId) => leaderProcesses.clearSession(sessionId))
  const isAcpLeader = (sessionId: string): boolean => {
    try {
      return tasks.getSession(sessionId).kind === 'leader-acp'
    } catch {
      return false
    }
  }
  // Avisos e eventos vao para o Lider pty ou para o ACP conforme o tipo da sessao.
  const leaderRelay: LeaderRelay = {
    deliver: (sessionId, text) =>
      isAcpLeader(sessionId)
        ? Promise.resolve({ delivered: false, attempts: 0 })
        : leader.relay.deliver(sessionId, text),
    offer: (sessionId, notices) =>
      isAcpLeader(sessionId)
        ? (coordinatorRef?.offerLeaderNotices(sessionId, notices) ?? Promise.resolve([]))
        : (leader.relay.offer?.(sessionId, notices) ?? Promise.resolve([...notices])),
    // Lider ACP nao tem terminal para acordar: a fila abre o turno sozinha. true = nada a fazer.
    wake: (sessionId) =>
      isAcpLeader(sessionId)
        ? Promise.resolve(true)
        : (leader.relay.wake?.(sessionId) ?? Promise.resolve(false)),
  }
  const leaderEvents = {
    onEvent(
      listener: (event: {
        type: string
        sessionId: string
        activity?: string
        ids?: number[]
      }) => void,
    ): Unsubscribe {
      const offPty = leader.sessions.onEvent(listener)
      acpLeaderListeners.add(listener)
      return () => {
        offPty()
        acpLeaderListeners.delete(listener)
      }
    },
  }
  const bridge = createMcpBridgeServer({
    runtimeDir: options.paths.runtime,
    serverScriptPath: options.mcpServerScript,
    ...(options.nodeCommand ? { nodeCommand: options.nodeCommand } : {}),
  })
  // Fila duravel de avisos ao Lider (SQLite): fim de turno, resposta do usuario, membro que
  // parou. Lider ocioso e a tentativa periodica destravam aviso que esgotou o relay.
  const turnRelay = startTeamTurnRelay({
    tasks,
    relay: leaderRelay,
    notices: tasks,
    now: () => clock.now(),
    leaderEvents,
    ...(options.noticeRetryIntervalMs !== undefined
      ? { retryIntervalMs: options.noticeRetryIntervalMs }
      : {}),
    onError: (error) =>
      log.warn('aviso ao Líder falhou', {
        error: error instanceof Error ? error.message : String(error),
      }),
  })
  const taskTerminals = new TaskTerminals({
    ptyHost,
    tasks,
    ...(options.terminalSize ? { size: options.terminalSize } : {}),
  })
  const worktrees = createWorktreeService()
  const alerts = createUserAlerts({
    lookup: (taskId) => {
      const task = tasks.getTask(taskId)
      return {
        taskId: task.id,
        taskName: task.name,
        projectId: task.projectId,
        projectName: tasks.getProject(task.projectId).name,
      }
    },
    // emitUi e definida mais abaixo; o aviso so roda depois da partida.
    emit: (message) => emitUi(message),
    notifier: options.systemNotifier ?? noNotifier,
    now: () => clock.now(),
  })
  const coordinator = new AppTeamCoordinator({
    tasks,
    ptyHost,
    taskTerminals,
    leader,
    members,
    ...(options.acpLeaders === false ? {} : { leaderAgents }),
    emitLeaderEvent: (event) => {
      for (const listener of acpLeaderListeners) listener(event)
    },
    leaderProcesses,
    onLeaderActivity: (taskId, activity) =>
      emitUi({ channel: 'leader.activity', payload: { taskId, activity } }),
    worktrees,
    bridge,
    worktreesRoot: options.paths.worktrees,
    leaderNotices: turnRelay,
    alerts,
    limits: options.limits ?? (() => tasks.getAgentLimits()),
    now: () => clock.now(),
    ...(options.terminalSize ? { terminalSize: options.terminalSize } : {}),
    ...(options.leaderEnv ? { leaderEnv: options.leaderEnv } : {}),
    ...(options.memberEnv ? { memberEnv: options.memberEnv } : {}),
    log,
  })

  coordinatorRef = coordinator

  let socketPath: string
  try {
    socketPath = (await bridge.start(coordinator)).socketPath
  } catch (error) {
    turnRelay.stop()
    await leader.dispose()
    await ptyHost.dispose()
    store.close()
    throw error
  }
  importLegacyOnFirstRun(tasks, options.legacyDatabases ?? [], log)
  // Tarefas do app antigo: toda partida, idempotente (pula worktree ja importada). Antes da
  // recuperacao, para os Lideres importados voltarem com --resume nesta mesma partida.
  importLegacyTasksEachRun(tasks, options.legacyDatabases ?? [], log)
  const recovery = await coordinator.recover()
  log.info('recuperação da partida', {
    lostSessions: recovery.lostSessions.length,
    pausedSubtasks: recovery.pausedSubtasks.length,
    leadersToResume: recovery.leadersToResume.length,
  })

  // Tarefa esperando outra cuja outra subiu antes do reinicio: libera uma vez na partida.
  void coordinator.releaseWaitingTasks().catch((error: unknown) =>
    log.warn('liberar tarefas em espera falhou', {
      error: error instanceof Error ? error.message : String(error),
    }),
  )

  // Espera automatica por inatividade e conclusao das Lancadas: uma vez apos a recuperacao e a
  // cada 5 minutos.
  const standbyTick = () => {
    const warn = (what: string) => (error: unknown) =>
      log.warn(what, { error: error instanceof Error ? error.message : String(error) })
    void coordinator.standbyIdleTasks().catch(warn('espera automática falhou'))
    void coordinator.completeReleasedTasks().catch(warn('conclusão automática falhou'))
  }
  standbyTick()
  const standbyTimer = setInterval(standbyTick, IDLE_STANDBY_CHECK_MS)
  standbyTimer.unref?.()

  const uiListeners = new Set<(message: IpcEventMessage) => void>()
  const emitUi = (message: IpcEventMessage) => {
    for (const listener of uiListeners) {
      try {
        listener(message)
      } catch (error) {
        log.warn('ouvinte da tela falhou', {
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
  }
  const offs: Unsubscribe[] = [
    tasks.subscribe((envelope) => emitUi({ channel: 'domain.event', payload: envelope })),
    ptyHost.onData((ptyId, data) => {
      // Terminal de aba nao tem Session: o ptyId faz de sessionId.
      const sessionId =
        coordinator.sessionForPty(ptyId) ?? (taskTerminals.owns(ptyId) ? ptyId : null)
      if (sessionId) emitUi({ channel: 'terminal.data', payload: { sessionId, data } })
    }),
    taskTerminals.onExit((ptyId, exit) =>
      emitUi({
        channel: 'terminal.exit',
        payload: { sessionId: ptyId, exitCode: exit.exitCode, signal: exit.signal },
      }),
    ),
    taskTerminals.onChange((taskId, terminals) =>
      emitUi({ channel: 'taskTerminals.changed', payload: { taskId, terminals } }),
    ),
    coordinator.onLeaderTerminalExit((payload) => emitUi({ channel: 'terminal.exit', payload })),
  ]

  const brain = createBrainService({
    settings: store,
    cipher: options.brainCipher ?? unavailableCipher,
    emit: emitUi,
  })

  let disposed: Promise<void> | null = null
  return {
    brain,
    settings: store,
    alerts,
    tasks,
    coordinator,
    ptyHost,
    taskTerminals,
    worktrees,
    leader,
    members,
    leaderAgents,
    turnRelay,
    bridge,
    recovery,
    socketPath,
    onUiEvent(listener) {
      uiListeners.add(listener)
      return () => uiListeners.delete(listener)
    },
    async idle() {
      for (let i = 0; i < 3; i++) {
        await coordinator.idle()
        await turnRelay.idle()
      }
    },
    dispose() {
      disposed ??= (async () => {
        clearInterval(standbyTimer)
        brain.dispose()
        await coordinator.shutdown()
        turnRelay.stop()
        for (const off of offs.splice(0)) off()
        taskTerminals.dispose()
        uiListeners.clear()
        await bridge.stop()
        await leader.dispose()
        await ptyHost.dispose()
        await members.dispose()
        await leaderAgents.dispose()
        store.close()
      })()
      return disposed
    },
  }
}

/** Primeira partida: sem nenhum projeto, traz projetos e times do app antigo. */
export function importLegacyOnFirstRun(
  tasks: SqliteTaskService,
  databases: readonly string[],
  log: AppLogger,
): void {
  if (databases.length === 0 || tasks.listProjects().length > 0) return
  for (const database of databases) {
    try {
      const report = importLegacyProjects(tasks, readLegacyProjects(database))
      log.info('importação do app antigo', {
        database,
        projectsCreated: report.projectsCreated.map((p) => p.name),
        rolesCreated: report.rolesCreated.length,
        rolesSkipped: report.rolesSkipped.length,
      })
    } catch (error) {
      log.warn('importação do app antigo falhou', {
        database,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
}

/** Traz as tarefas do app antigo que ainda nao estao aqui. Banco antigo so leitura. */
export function importLegacyTasksEachRun(
  tasks: SqliteTaskService,
  databases: readonly string[],
  log: AppLogger,
): void {
  for (const database of databases) {
    try {
      const report = importLegacyTasks(tasks, readLegacyTasks(database))
      if (report.imported.length === 0) continue
      log.info('tarefas do app antigo importadas', {
        database,
        imported: report.imported.map((i) => ({
          title: i.task.title,
          resumes: i.resumes,
          questions: i.questions,
        })),
        skipped: report.skipped.filter((s) => s.reason !== 'já importada'),
      })
    } catch (error) {
      log.warn('importação de tarefas do app antigo falhou', {
        database,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
}
