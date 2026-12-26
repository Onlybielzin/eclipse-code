/**
 * TeamCoordinator: liga TaskService, PtyHost + Lider, MemberRuntime (ACP), worktrees e a
 * ponte MCP. Implementa as ferramentas MCP com efeito fora do banco (McpTeamActions) e os
 * comandos da tela que abrem ou fecham agentes. Nao grava nada direto: tudo passa pelo
 * TaskService, que grava no SQLite antes de avisar a tela.
 *
 * Fluxo de uma subtarefa (subtarefa_criar do Lider):
 *   TaskService.createSubtask (na fila) -> openSession + MemberRuntime.startSession
 *   -> transition working -> startTurn -> MemberRuntime.prompt -> finishTurn
 *   -> (TeamTurnRelay avisa o Lider) -> estado final: fecha a sessao ACP.
 *
 * Invariantes:
 *   C1. Um Lider vivo por tarefa: ensureLeader roda em fila por tarefa.
 *   C2. Membro em estado final nunca fica com processo aberto (closeMember depois do finishTurn).
 *   C3. No desligamento nenhum turno e fechado a forca: a recuperacao na proxima partida decide
 *       (entrega gravada vale; sem entrega a subtarefa fica parada em input_required,
 *       "parada: o app reiniciou", e o Lider recebe um aviso).
 *   C8. subtarefa_responder numa subtarefa em input_required sem membro vivo reabre o membro:
 *       sessao nova para a mesma subtarefa, retomando a conversa (session/load) quando ha
 *       providerSessionId; senao (ou se o load falhar) conversa nova com o contexto no prompt.
 *       Nao reabriu: failed / spawn_failed e aviso ao Lider.
 *   C4. Processo de Lider aberto para uma sessao ja encerrada (arquivada/fechada durante o
 *       launch) e morto na hora: nenhum Lider vive sem sessao aberta no banco.
 *   C5. Aviso ao Lider nunca e descartado: vai para a fila duravel (leaderNotices) e so sai
 *       dela com entrega confirmada.
 *   C6. Um providerSessionId que falhou no --resume nao e tentado de novo: a sessao fica com
 *       providerSessionId null e o Lider abre sessao nova.
 *   C7. Lancar ou cancelar pela tela usa o mesmo fluxo do arquivar (fecha agentes, nao remove
 *       worktree). Tirar de lancado/cancelado so reabre se a worktree da tarefa ainda existe.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { AvailableCommand } from '@agentclientprotocol/sdk'
import {
  DomainError,
  isLeaderKind,
  isArchivedWorkflowStatus,
  taskStatusName,
  isFinalSubtaskState,
  isTerminalTask,
  type ActivityPayload,
  type Provider,
  type QuestionAnswer,
  type QuestionId,
  type Role,
  type RoleId,
  type Session,
  type SessionId,
  type Subtask,
  type SubtaskId,
  type Task,
  type TaskId,
  type TaskKind,
  type TaskWorkflowStatus,
  type TurnResult,
  type UserQuestion,
} from '@shared/domain'
import type { LeaderActivityState } from '@shared/running'
import type {
  LeaderContextUsage,
  LeaderQueueItem,
  LeaderRewindFiles,
  StackInfo,
  TaskWaitInfo,
  TerminalAttachResult,
} from '@shared/ipc'
import type { McpCaller, McpCliTaskInput, McpToolName, McpToolResult } from '@shared/mcp'
import type {
  AgentLimits,
  LeaderMode,
  LeaderNotice,
  LeaderNoticeAttachment,
  McpBridgeServer,
  MemberRuntime,
  PromptBlock,
  PtyHost,
  TeamCoordinator,
  Unsubscribe,
  MoveToDefaultResult,
  StackState,
  WorktreeService,
} from '@shared/ports'
import { describeTaskWait, releasesWaitingTasks } from '@shared/taskWorkflow'
import { claudeSessionIdFor, type LeaderModule } from '../leader'
import { LEADER_CLAUDE_ENV, MCP_TOOL_TIMEOUT_SECONDS } from '../leader/commands'
import { fitInbox } from '../leader/inbox'
import type { SessionCopier } from '../leader/sessionFork'
import { countUserText, findForkPoint, sameUserText } from '../leader/sessionFork'
import { createMcpToolHandler, type DisposableMcpToolHandler, type McpTeamActions } from '../mcp'
import {
  resolveAgentLimits,
  assertAgentCapacity,
  type RecoveryReport,
  type SqliteTaskService,
} from '../tasks'
import {
  composeLeaderKickoff,
  composeLeaderPrompt,
  composeMemberAnswerPrompt,
  composeMemberFirstPrompt,
  composeMemberReopenPrompt,
  composeMemberResumePrompt,
  composeMemberSystemPrompt,
  composeQuestionNotice,
  composeMemberStoppedNotice,
  composeLeaderInterruptedNotice,
  composeLeaderResumedNotice,
  composeLeaderRewindNote,
  composeSessionLostNotice,
  composeSpawnFailureNotice,
} from './prompts'

export interface AppLogger {
  info(message: string, meta?: Record<string, unknown>): void
  warn(message: string, meta?: Record<string, unknown>): void
  error(message: string, meta?: Record<string, unknown>): void
}

export const silentLogger: AppLogger = { info: () => {}, warn: () => {}, error: () => {} }

export interface TeamCoordinatorDeps {
  tasks: SqliteTaskService
  ptyHost: PtyHost
  /** Processos das abas Iniciar e Terminal: param ao arquivar a tarefa. */
  taskTerminals?: { stopTask(taskId: TaskId): void }
  leader: LeaderModule
  members: MemberRuntime
  /**
   * Runtime ACP dos Lideres (segunda instancia, vigias longos). Sem ele todo Lider abre no pty.
   * So Lider Claude de tarefa 'team' vai para ele (openLeader).
   */
  leaderAgents?: MemberRuntime
  /** Fim de turno do Lider ACP: o relay de avisos escuta como o 'idle' do Lider pty. */
  emitLeaderEvent?: (event: { type: 'activity'; sessionId: SessionId; activity: 'idle' }) => void
  /** Lider da tarefa comecou/parou turno (ou saiu): a tela de "Rodando agora" recarrega. */
  onLeaderActivity?: (taskId: TaskId, activity: LeaderActivityState) => void
  /** Uso do contexto do Lider ACP mudou: a tela do chat atualiza a linha de contexto. */
  onLeaderContext?: (taskId: TaskId, usage: LeaderContextUsage) => void
  /** A fila de mensagens do usuario ao Lider mudou (entrou, editou, excluiu, entrou no lote, saiu). */
  onLeaderQueue?: (taskId: TaskId) => void
  /** Copia da conversa do Lider ate antes de uma mensagem (rewind do chat). Sem ele o rewind recusa. */
  sessionCopier?: SessionCopier
  /** Foto dos arquivos da worktree (worktree/snapshot.ts). Sem ela nao ha foto nem rewind de arquivos. */
  snapshots?: {
    take(worktree: string, name: string): Promise<void>
    has(worktree: string, name: string): Promise<boolean>
    restore(worktree: string, name: string): Promise<{ safety: string }>
  }
  worktrees: WorktreeService
  bridge: McpBridgeServer
  /** AppPaths.worktrees: as worktrees de cada projeto ficam em <raiz>/<projectId>. */
  worktreesRoot: string
  /** Fixo ou funcao lida a cada checagem (a configuracao vale sem reiniciar). */
  limits?: AgentLimits | (() => AgentLimits)
  /** Tamanho inicial do terminal do Lider (a tela ajusta com terminal.resize). */
  terminalSize?: { cols: number; rows: number }
  /** Variaveis extras para o Lider e para os membros. */
  leaderEnv?: Record<string, string>
  memberEnv?: Record<string, string>
  /**
   * Fila duravel de avisos ao Lider (TeamTurnRelay.notify). Resposta do usuario, membro que
   * nao abriu ou que parou: tudo entra aqui e sai so com entrega confirmada.
   */
  leaderNotices: {
    notify(
      taskId: TaskId,
      text: string,
      subtaskId?: SubtaskId,
      attachments?: readonly LeaderNoticeAttachment[],
      fromUser?: boolean,
    ): void
    markSubtasksSeen(taskId: TaskId, subtaskIds: readonly SubtaskId[]): void
    /** Lider caiu no meio do turno: o relay acorda o proximo uma vez, ao ficar ocioso. */
    markLeaderInterrupted?(taskId: TaskId): void
  }
  /** Aviso rapido ao usuario (ferramenta avisar e tarefa_concluir). */
  alerts?: { publish(taskId: TaskId, text: string): void }
  /**
   * Saida com erro de um Lider aberto com --resume dentro deste prazo, antes de qualquer
   * sinal de turno, conta como retomada que falhou (padrao 60 s).
   */
  resumeFailureWindowMs?: number
  now?: () => number
  log?: AppLogger
}

const DEFAULT_RESUME_FAILURE_WINDOW_MS = 60_000

/** Tipos que o Claude le como imagem; o resto vai como arquivo por caminho. */
const IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
])

export interface CreateTaskInput {
  projectId: string
  title: string
  description?: string | undefined
  kind: TaskKind
  leadRoleId?: RoleId | undefined
  soloProvider?: Provider | undefined
  baseBranch?: string | undefined
  useWorktree: boolean
  /** Espera esta tarefa subir (subiu ou lancado); se ja subiu, a nova comeca normal. */
  waitForTaskId?: TaskId | undefined
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class AppTeamCoordinator implements TeamCoordinator, McpTeamActions {
  private readonly tasks: SqliteTaskService
  private readonly ptyHost: PtyHost
  private readonly leader: LeaderModule
  private readonly members: MemberRuntime
  private readonly worktrees: WorktreeService
  private readonly bridge: McpBridgeServer
  private readonly log: AppLogger
  private readonly toolHandler: DisposableMcpToolHandler
  private readonly unsubscribers: Unsubscribe[] = []
  private readonly lastActivity = new Map<SessionId, string>()

  /** Lider: sessionId <-> ptyId. Mantido depois da saida para repintar o scrollback. */
  private readonly leaderPtys = new Map<SessionId, string>()
  private readonly ptyLeaders = new Map<string, SessionId>()
  private readonly closeEpoch = new Map<TaskId, number>()
  /** Tarefas no meio de closeTaskAgents: abrir Lider agora escaparia da lista que o fechamento leu. */
  private readonly closingTasks = new Set<TaskId>()
  private readonly leaderLocks = new Map<TaskId, Promise<Session>>()
  /** Tarefas no meio de um rewind: a fila nao entrega e o replay do session/load nao importa. */
  private readonly rewinding = new Set<TaskId>()
  /** Lideres tirando a foto antes do turno: Parar nessa janela nao acha turno para cancelar. */
  private readonly snapshotting = new Set<SessionId>()
  private readonly cancelledBeforeTurn = new Set<SessionId>()
  private readonly closingLeaders = new Set<SessionId>()
  /** Lideres abertos com --resume e quando abriram (para detectar retomada que falhou). */
  private readonly resumedLeaders = new Map<SessionId, { taskId: TaskId; startedAt: number }>()
  private readonly now: () => number
  private readonly resumeFailureWindowMs: number
  /** Membros entre openSession e o fim do startSession (contam no limite). */
  private readonly startingMembers = new Set<SessionId>()
  private readonly closingMembers = new Set<SessionId>()
  private readonly inflight = new Set<Promise<unknown>>()
  private readonly exitListeners = new Set<
    (event: { sessionId: SessionId; exitCode: number | null; signal: string | null }) => void
  >()
  private readonly releasing = new Set<TaskId>()
  /**
   * Ultimo estado de pilha avisado por tarefa ("base:estado"), para um aviso por mudanca.
   * shortcut: so em memoria; ao reabrir o app a tarefa na_main/sumiu avisa de novo uma vez.
   * Guardar no banco quando esse aviso repetido incomodar.
   */
  private readonly stackNotified = new Map<TaskId, string>()
  /** Lideres ACP com turno em curso (marcado de forma sincrona: a fila nao abre dois turnos). */
  private readonly leaderBusy = new Set<SessionId>()
  /** Ids dos avisos do lote em curso por sessao: ainda pendentes no banco ate o turno fechar. */
  private readonly leaderBatch = new Map<SessionId, ReadonlySet<number>>()
  /** Lideres ACP abrindo: a saida do processo da tentativa de retomada nao encerra a sessao. */
  private readonly openingLeaders = new Set<SessionId>()
  /** Comandos (/compact...) anunciados pelo Lider ACP, por tarefa (a tela le na etapa 4). */
  private readonly leaderCommands = new Map<TaskId, readonly AvailableCommand[]>()
  private readonly leaderContext = new Map<TaskId, LeaderContextUsage>()
  private shuttingDown = false

  constructor(private readonly deps: TeamCoordinatorDeps) {
    this.tasks = deps.tasks
    this.ptyHost = deps.ptyHost
    this.leader = deps.leader
    this.members = deps.members
    this.worktrees = deps.worktrees
    this.bridge = deps.bridge
    this.log = deps.log ?? silentLogger
    this.now = deps.now ?? Date.now
    this.resumeFailureWindowMs = deps.resumeFailureWindowMs ?? DEFAULT_RESUME_FAILURE_WINDOW_MS
    this.toolHandler = createMcpToolHandler({
      tasks: this.tasks,
      actions: this,
      notices: deps.leaderNotices,
      ...(deps.alerts ? { alerts: deps.alerts } : {}),
    })

    this.unsubscribers.push(
      this.leader.sessions.onEvent((event) => {
        // Ultima atividade por sessao: so o fim de um turno de verdade ('working' -> 'idle') conta.
        const previous =
          event.type === 'activity' ? this.lastActivity.get(event.sessionId) : undefined
        if (event.type === 'activity') this.setActivity(event.sessionId, event.activity)
        else if (event.type === 'exit') this.setActivity(event.sessionId, null)
        if (event.type === 'provider-session-id') {
          this.safely('gravar id de sessão do Líder', () =>
            this.tasks.updateSession(event.sessionId, {
              providerSessionId: event.providerSessionId,
            }),
          )
        } else if (event.type === 'exit') {
          this.onLeaderExit(event.sessionId, event.exit.exitCode, event.exit.signal)
        } else if (event.type === 'activity' && event.activity === 'working') {
          // Turno do Lider (ou do avulso) comecou: a tarefa esta em andamento.
          this.safely('marcar tarefa em andamento', () =>
            this.tasks.markTaskWorkStarted(this.tasks.getSession(event.sessionId).taskId),
          )
        } else if (
          event.type === 'activity' &&
          event.activity === 'idle' &&
          previous === 'working'
        ) {
          // Fim do turno do Lider tambem e atividade (ordem da lista); 'starting' -> 'idle' (reinicio) nao.
          this.safely('marcar atividade da tarefa', () =>
            this.tasks.touchTask(this.tasks.getSession(event.sessionId).taskId),
          )
        }
      }),
      this.members.onActivity((draft) => {
        if (this.shuttingDown) return
        // O TaskService ja grava o 'prompt' no startTurn, na mesma transacao do turno.
        if (draft.payload.kind === 'prompt') return
        const subtaskId = draft.subtaskId
        if (subtaskId === null) return // sessao de Lider: sem atividade de subtarefa
        this.safely('gravar atividade do membro', () =>
          this.tasks.appendActivity([{ ...draft, subtaskId }]),
        )
      }),
      this.members.onSessionExit((sessionId, exit) => this.onMemberExit(sessionId, exit.exitCode)),
    )
    const leaderAgents = deps.leaderAgents
    if (leaderAgents) {
      this.unsubscribers.push(
        leaderAgents.onActivity((draft) => {
          if (this.shuttingDown || draft.subtaskId !== null) return
          this.safely('gravar atividade do Líder', () =>
            this.tasks.appendLeaderActivity([
              {
                taskId: this.tasks.getSession(draft.sessionId).taskId,
                sessionId: draft.sessionId,
                turnId: draft.turnId,
                at: draft.at,
                payload: draft.payload,
              },
            ]),
          )
        }),
        leaderAgents.onSessionExit((sessionId, exit) =>
          this.onAcpLeaderExit(sessionId, exit.exitCode),
        ),
      )
    }
  }

  // -------------------------------------------------------------------------
  // McpToolHandler
  // -------------------------------------------------------------------------

  callTool(caller: McpCaller, name: McpToolName, args: unknown): Promise<McpToolResult> {
    return this.toolHandler.callTool(caller, name, args)
  }

  startTaskFromCli(input: McpCliTaskInput): Promise<McpToolResult> {
    return this.toolHandler.startTaskFromCli(input)
  }

  // -------------------------------------------------------------------------
  // Tarefas
  // -------------------------------------------------------------------------

  async createTask(input: CreateTaskInput): Promise<Task> {
    this.assertRunning()
    const project = this.tasks.getProject(input.projectId)
    if (input.kind === 'team' && !input.leadRoleId && !this.tasks.getLeadRole(project.id)) {
      throw new DomainError('invalid_input', 'o projeto não tem papel de Líder')
    }
    // Valida antes de criar a worktree. Se a outra ja subiu, a nova nao espera.
    const waitFor = input.waitForTaskId ? this.tasks.getTask(input.waitForTaskId) : null
    const waitForTaskId = waitFor && !this.releases(waitFor) ? waitFor.id : undefined
    const worktree = input.useWorktree
      ? await this.worktrees.create({
          projectRoot: project.rootPath,
          worktreesRoot: project.worktreesPath ?? join(this.deps.worktreesRoot, project.id),
          name: input.title,
          baseBranch: input.baseBranch,
        })
      : null
    if (worktree?.warning) {
      this.log.warn('worktree nasceu da branch padrão local', { warning: worktree.warning })
    }
    let task: Task
    try {
      task = this.tasks.createTask({
        projectId: project.id,
        title: input.title,
        description: input.description,
        kind: input.kind,
        worktreePath: worktree?.path ?? null,
        branch: worktree?.branch ?? null,
        baseBranch: worktree?.baseBranch ?? null,
        leadRoleId: input.leadRoleId ?? null,
        soloProvider: input.soloProvider ?? null,
        waitForTaskId,
      })
    } catch (error) {
      if (worktree) {
        await this.worktrees
          .remove({
            projectRoot: project.rootPath,
            worktreePath: worktree.path,
            branch: worktree.branch,
            deleteBranch: true,
            force: true,
          })
          .catch((cleanup: unknown) =>
            this.log.warn('worktree órfã não foi removida', { error: errorMessage(cleanup) }),
          )
      }
      throw error
    }
    // Terminal (avulso sem agente) so tem o shell: nao abre Lider.
    if (isTerminalTask(task)) return task
    // Esperando outra: o Lider abre quando a outra subir (releaseWaitingTasks). Se ela subiu
    // enquanto a worktree era criada, libera agora.
    if (task.workflowStatus === 'esperando_outra') {
      if (!this.isReleasable(task.id)) return task
      await this.releaseOne(task.id)
      return this.tasks.getTask(task.id)
    }
    // Abre o Lider em seguida. Erro aqui nao desfaz a tarefa: a tela chama leader.ensure
    // (que entra na mesma fila) e mostra o erro.
    this.track(
      this.ensureLeader(task.id).catch((error: unknown) =>
        this.log.warn('Líder não abriu ao criar a tarefa', {
          taskId: task.id,
          error: errorMessage(error),
        }),
      ),
    )
    return task
  }

  async archiveTask(
    taskId: TaskId,
    options: { removeWorktree: boolean },
    finalStatus: 'lancado' | 'cancelado' = 'lancado',
    /** Status personalizado com behavior 'done': arquiva como lancado e fica com o rotulo dele. */
    customStatusId?: string,
  ): Promise<Task> {
    const task = this.tasks.getTask(taskId)
    await this.closeTaskAgents(taskId)
    const archived = this.tasks.markTaskArchived(taskId, finalStatus, customStatusId)
    if (options.removeWorktree && task.worktreePath) {
      const project = this.tasks.getProject(task.projectId)
      await this.worktrees.remove({
        projectRoot: project.rootPath,
        worktreePath: task.worktreePath,
        branch: task.branch,
        deleteBranch: true,
        force: false,
      })
    }
    if (finalStatus === 'lancado') await this.releaseWaitingTasks()
    return archived
  }

  private async closeTaskAgents(taskId: TaskId): Promise<void> {
    // Avisa a abertura de Lider pendente (ainda sem sessao, ex.: canResume) que ela perdeu a vez.
    this.closeEpoch.set(taskId, (this.closeEpoch.get(taskId) ?? 0) + 1)
    this.closingTasks.add(taskId)
    try {
      this.deps.taskTerminals?.stopTask(taskId)
      for (const session of this.tasks.listSessions(taskId)) {
        if (session.status === 'exited') continue
        if (session.kind === 'member-acp') await this.closeMember(session.id)
        else this.stopLeader(session.id)
      }
    } finally {
      this.closingTasks.delete(taskId)
    }
  }

  /**
   * Status escolhido pelo usuario no menu da lista. 'lancado' e 'cancelado' passam pelo
   * archiveTask (fecha agentes; worktree fica). Sair deles reabre a tarefa arquivada (C7).
   */
  async setTaskStatus(taskId: TaskId, status: TaskWorkflowStatus): Promise<Task> {
    const result = await this.applyTaskStatus(taskId, status)
    if (releasesWaitingTasks(status)) await this.releaseWaitingTasks()
    return result
  }

  /**
   * Status personalizado escolhido pelo usuario (tasks.setStatus com customStatusId). O behavior
   * decide: active so troca; standby fecha os agentes como em_espera; done arquiva como lancado.
   */
  async setTaskCustomStatus(taskId: TaskId, customStatusId: string): Promise<Task> {
    const task = this.tasks.getTask(taskId)
    if (task.workflowStatus === 'personalizado' && task.customStatusId === customStatusId)
      return task
    // Status que nao existe segue para o TaskService, que recusa com not_found.
    const behavior = this.tasks.listTaskStatuses().find((d) => d.id === customStatusId)?.behavior
    if (behavior === 'done') {
      // Ja arquivada (lancado, cancelado ou outro 'done'): so troca o rotulo, sem fechar nada de novo.
      if (task.status === 'archived') {
        const relabeled = this.tasks.setTaskCustomStatus(taskId, customStatusId, 'user')
        await this.releaseWaitingTasks()
        return relabeled
      }
      return this.archiveTask(taskId, { removeWorktree: false }, 'lancado', customStatusId)
    }
    if (task.status === 'archived' && task.worktreePath && !existsSync(task.worktreePath)) {
      throw new DomainError(
        'unavailable',
        'a worktree desta tarefa foi removida; crie uma tarefa nova para continuar',
        { taskId, worktreePath: task.worktreePath },
      )
    }
    if (behavior === 'standby') await this.closeTaskAgents(taskId)
    return this.tasks.setTaskCustomStatus(taskId, customStatusId, 'user')
  }

  private async applyTaskStatus(taskId: TaskId, status: TaskWorkflowStatus): Promise<Task> {
    const task = this.tasks.getTask(taskId)
    if (task.workflowStatus === status) return task
    // So o app escreve esperando_outra (na criacao); nem o usuario escolhe.
    if (status === 'esperando_outra') {
      throw new DomainError('invalid_input', 'a tarefa só espera outra desde a criação', { taskId })
    }
    if (isArchivedWorkflowStatus(status)) {
      // Ja arquivada (lancado <-> cancelado): so troca o rotulo, sem fechar nada de novo.
      if (task.status === 'archived')
        return this.tasks.setTaskWorkflowStatus(taskId, status, 'user')
      return this.archiveTask(taskId, { removeWorktree: false }, status as 'lancado' | 'cancelado')
    }
    if (status === 'em_espera') {
      // Fecha Lider e membros como o arquivar, mas a tarefa segue aberta e a worktree fica.
      await this.closeTaskAgents(taskId)
    }
    if (task.status === 'archived' && task.worktreePath && !existsSync(task.worktreePath)) {
      throw new DomainError(
        'unavailable',
        'a worktree desta tarefa foi removida; crie uma tarefa nova para continuar',
        { taskId, worktreePath: task.worktreePath },
      )
    }
    return this.tasks.setTaskWorkflowStatus(taskId, status, 'user')
  }

  /**
   * Espera automatica: poe em Em espera (mesmo caminho do usuario, fecha os agentes) a tarefa
   * aberta parada ha mais que idleStandbyHours. Atividade = task.updatedAt. Pula Terminal,
   * tarefa em espera/lancada/cancelada e tarefa com subtarefa no meio de um turno.
   * Configuracao 0 = nada. Devolve as tarefas colocadas em espera.
   */
  async standbyIdleTasks(): Promise<TaskId[]> {
    const hours = this.tasks.getAgentLimitSettings().idleStandbyHours
    if (hours <= 0 || this.shuttingDown) return []
    const limit = hours * 3_600_000
    const moved: TaskId[] = []
    for (const project of this.tasks.listProjects()) {
      for (const task of this.tasks.listTasks(project.id, { includeArchived: false })) {
        if (task.status !== 'open' || isTerminalTask(task)) continue
        // subiu: quem cuida dela e completeReleasedTasks. esperando_outra: nao tem agente aberto.
        // personalizado: o status novo fica ate o usuario trocar.
        if (
          task.workflowStatus === 'em_espera' ||
          task.workflowStatus === 'subiu' ||
          task.workflowStatus === 'personalizado' ||
          task.workflowStatus === 'esperando_outra' ||
          isArchivedWorkflowStatus(task.workflowStatus)
        )
          continue
        if (this.now() - task.updatedAt < limit) continue
        if (this.isTaskBusy(task)) continue
        try {
          await this.setTaskStatus(task.id, 'em_espera')
          moved.push(task.id)
        } catch (error) {
          this.log.warn('espera automática falhou', { taskId: task.id, error: errorMessage(error) })
        }
      }
    }
    return moved
  }

  /** Grava a atividade da sessao e avisa a tela quando muda (null = sessao saiu). */
  private setActivity(sessionId: SessionId, activity: string | null): void {
    const before = this.lastActivity.get(sessionId)
    if (activity === null) this.lastActivity.delete(sessionId)
    else this.lastActivity.set(sessionId, activity)
    if (before === activity || !this.deps.onLeaderActivity) return
    this.safely('avisar atividade do Líder', () => {
      const taskId = this.tasks.getSession(sessionId).taskId
      this.deps.onLeaderActivity?.(
        taskId,
        activity === null ? 'none' : activity === 'working' ? 'working' : 'idle',
      )
    })
  }

  /** Estado do Lider da tarefa (pty ou ACP): turno aberto, parado ou sem Lider vivo. */
  leaderActivity(taskId: TaskId): LeaderActivityState {
    const leader = this.tasks.getLiveLeaderSession(taskId)
    if (!leader) return 'none'
    return this.lastActivity.get(leader.id) === 'working' ? 'working' : 'idle'
  }

  /** Turno em andamento (subtarefa, sessao ou Lider), ou pergunta aberta: nao mexer sozinho. */
  private isTaskBusy(task: Task): boolean {
    const working =
      this.tasks
        .listSubtasks(task.id)
        .some((s) => s.state === 'working' || s.state === 'submitted') ||
      this.tasks.listSessions(task.id).some((s) => s.status !== 'exited' && s.activeTurnId !== null)
    if (working) return true
    // A tela de espera esconde a QuestionBox: a pergunta ficaria sem resposta.
    if (
      task.workflowStatus === 'pergunta' ||
      this.tasks.listOpenQuestions(task.projectId).some((q) => q.taskId === task.id)
    )
      return true
    return this.leaderActivity(task.id) === 'working'
  }

  /**
   * Conclui sozinha (subiu -> lancado, mesmo caminho do usuario: arquiva e fecha agentes; a
   * worktree fica) a tarefa Lancada parada ha mais que releasedDoneHours. 0 = nunca.
   * Pula tarefa com turno em andamento. Devolve as tarefas concluidas.
   */
  async completeReleasedTasks(): Promise<TaskId[]> {
    const hours = this.tasks.getAgentLimitSettings().releasedDoneHours
    if (hours <= 0 || this.shuttingDown) return []
    const limit = hours * 3_600_000
    const moved: TaskId[] = []
    for (const project of this.tasks.listProjects()) {
      for (const task of this.tasks.listTasks(project.id, { includeArchived: false })) {
        if (task.status !== 'open' || task.workflowStatus !== 'subiu') continue
        if (this.now() - task.updatedAt < limit || this.isTaskBusy(task)) continue
        try {
          await this.setTaskStatus(task.id, 'lancado')
          moved.push(task.id)
        } catch (error) {
          this.log.warn('conclusão automática falhou', {
            taskId: task.id,
            error: errorMessage(error),
          })
        }
      }
    }
    return moved
  }

  /**
   * Unico ponto da espera entre tarefas. Para cada tarefa aberta em esperando_outra cuja outra
   * subiu (subiu ou lancado): traz o codigo da base (ff-only; erro vira aviso no log), vai a
   * a_fazer e abre o Lider. Roda quando uma tarefa vira subiu/lancado e uma vez na abertura do app.
   * A outra cancelada ou apagada nao libera. Devolve as tarefas liberadas.
   */
  async releaseWaitingTasks(): Promise<TaskId[]> {
    if (this.shuttingDown) return []
    const released: TaskId[] = []
    for (const project of this.tasks.listProjects()) {
      for (const listed of this.tasks.listTasks(project.id, { includeArchived: false })) {
        // Le de novo: o await do git de outra tarefa pode ter mudado esta (o usuario a pos em espera).
        const task = this.findTask(listed.id)
        if (!task || task.status !== 'open' || !task.waitForTaskId) continue
        if (task.workflowStatus === 'esperando_outra') {
          if (await this.releaseOne(task.id)) released.push(task.id)
        } else if (
          task.workflowStatus === 'a_fazer' &&
          !isTerminalTask(task) &&
          this.tasks.listSessions(task.id).every((session) => !isLeaderKind(session.kind))
        ) {
          // Liberada, mas o app fechou antes de abrir o Lider: abre agora.
          this.track(this.openLeaderAfterRelease(task.id))
        }
      }
    }
    await this.checkStackedTasks()
    return released
  }

  /** Branch padrao e branches locais do projeto, para a ferramenta projeto_branches. */
  async projectBranches(
    projectId: string,
  ): Promise<{ defaultBranch: string | null; branches: string[] }> {
    const root = this.tasks.getProject(projectId).rootPath
    const [defaultBranch, branches] = await Promise.all([
      this.worktrees.getDefaultBranch(root),
      this.worktrees.listLocalBranches(root),
    ])
    return { defaultBranch, branches }
  }

  /** A branch padrao do projeto, ou null se nao da para saber. */
  private async defaultBranchOf(task: Task): Promise<string | null> {
    try {
      return await this.worktrees.getDefaultBranch(this.tasks.getProject(task.projectId).rootPath)
    } catch {
      return null
    }
  }

  /** A branch de origem da tarefa quando ela e outra que a padrao (tarefa empilhada); senao null. */
  private async stackBaseOf(task: Task): Promise<string | null> {
    if (!task.worktreePath || !task.baseBranch) return null
    const defaultBranch = await this.defaultBranchOf(task)
    return defaultBranch && defaultBranch !== task.baseBranch ? task.baseBranch : null
  }

  /** Linha de pilha da tela (tasks.stackInfo); null se a tarefa nao e empilhada. */
  async getTaskStackInfo(taskId: TaskId): Promise<StackInfo | null> {
    const task = this.tasks.getTask(taskId)
    if (task.status !== 'open' || !task.worktreePath) return null
    const baseBranch = await this.stackBaseOf(task)
    const defaultBranch = baseBranch ? await this.defaultBranchOf(task) : null
    if (!baseBranch || !defaultBranch) return null
    try {
      const state = await this.worktrees.stackState({
        cwd: task.worktreePath,
        baseBranch,
        defaultBranch,
      })
      return {
        baseBranch,
        defaultBranch,
        state,
        message: describeStack(baseBranch, defaultBranch, state),
      }
    } catch (error) {
      // Worktree apagada ou git fora do ar: sem linha, a tela segue sem ela.
      this.log.warn('estado da pilha indisponível', { taskId, error: errorMessage(error) })
      return null
    }
  }

  /**
   * Quando a base de uma tarefa empilhada entra na main ou some, avisa o Lider e a tela uma vez
   * por mudanca. Roda junto da checagem de depois_de.
   */
  private async checkStackedTasks(): Promise<void> {
    for (const project of this.tasks.listProjects()) {
      for (const listed of this.tasks.listTasks(project.id, { includeArchived: false })) {
        try {
          if (this.shuttingDown) return
          const task = this.findTask(listed.id)
          const info = task ? await this.getTaskStackInfo(listed.id) : null
          if (!task || !info) {
            this.stackNotified.delete(listed.id)
            continue
          }
          const key = `${info.baseBranch}:${info.state}`
          const last = this.stackNotified.get(task.id)
          this.stackNotified.set(task.id, key)
          if (info.state === 'aberta' || last === key) continue
          this.deps.leaderNotices.notify(
            task.id,
            `[eclipse] ${info.message} O vings decide quando mover; não faça isso sozinho.`,
          )
          this.deps.alerts?.publish(task.id, `${task.name}: ${info.message}`)
        } catch (error) {
          this.log.warn('checar tarefa empilhada falhou', {
            taskId: listed.id,
            error: errorMessage(error),
          })
        }
      }
    }
  }

  /**
   * "Mover para a main": passa a branch da tarefa para cima da branch padrao (fetch e rebase,
   * sem push). Em conflito devolve { ok: false } e nada muda. Sucesso: a base da tarefa vira a
   * branch padrao e o Lider recebe o aviso de como subir (o vings manda).
   */
  async moveTaskToDefaultBranch(taskId: TaskId): Promise<MoveToDefaultResult> {
    const task = this.tasks.getTask(taskId)
    if (task.status !== 'open' || !task.worktreePath || !task.baseBranch) {
      throw new DomainError('invalid_input', 'A tarefa não tem worktree com branch de origem.')
    }
    const defaultBranch = await this.defaultBranchOf(task)
    if (!defaultBranch) {
      throw new DomainError(
        'invalid_input',
        'Não foi possível descobrir a branch padrão do projeto.',
      )
    }
    if (task.baseBranch === defaultBranch) {
      throw new DomainError('invalid_input', `A tarefa já está em cima da ${defaultBranch}.`)
    }
    const result = await this.worktrees.moveToDefaultBranch({
      worktreePath: task.worktreePath,
      baseBranch: task.baseBranch,
      defaultBranch,
    })
    if (!result.ok) return result
    this.tasks.setTaskBaseBranch(task.id, defaultBranch)
    this.stackNotified.delete(task.id)
    this.deps.leaderNotices.notify(
      task.id,
      `[eclipse] A branch foi movida para cima de ${result.target}. Quando o vings mandar: git push --force-with-lease e gh pr edit --base ${defaultBranch}. Não faça isso antes.`,
    )
    return result
  }

  /** A B pode sair da espera agora: aberta, esperando_outra e a A ainda subiu ou lancada. */
  private isReleasable(taskId: TaskId): boolean {
    const task = this.findTask(taskId)
    if (!task || task.status !== 'open' || task.workflowStatus !== 'esperando_outra') return false
    const other = task.waitForTaskId ? this.findTask(task.waitForTaskId) : null
    return !!other && this.releases(other)
  }

  /** A tarefa libera quem espera por ela: subiu, lancado ou personalizado com behavior 'done'. */
  private releases(task: Task): boolean {
    const behavior = task.customStatusId
      ? (this.tasks.listTaskStatuses().find((d) => d.id === task.customStatusId)?.behavior ?? null)
      : null
    return releasesWaitingTasks(task.workflowStatus, behavior)
  }

  private openLeaderAfterRelease(taskId: TaskId): Promise<unknown> {
    return this.ensureLeader(taskId).catch((error: unknown) =>
      this.log.warn('Líder não abriu ao liberar a tarefa', { taskId, error: errorMessage(error) }),
    )
  }

  /**
   * Libera uma tarefa em espera (uma liberacao por tarefa por vez). Confere de novo depois do
   * git e do desligamento: o usuario pode ter mudado a tarefa nesse meio. A checagem e a gravacao
   * sao sincronas, entao nada se mete entre elas. Devolve true se liberou.
   */
  private releaseOne(taskId: TaskId): Promise<boolean> {
    const run = async (): Promise<boolean> => {
      if (this.shuttingDown || this.releasing.has(taskId) || !this.isReleasable(taskId))
        return false
      this.releasing.add(taskId)
      try {
        const task = this.tasks.getTask(taskId)
        if (task.worktreePath && task.baseBranch) {
          try {
            await this.worktrees.fastForwardToBase({
              worktreePath: task.worktreePath,
              baseBranch: task.baseBranch,
            })
          } catch (error) {
            this.log.warn('não foi possível trazer o código da base', {
              taskId,
              error: errorMessage(error),
            })
          }
        }
        // Desligando: nao muda nada; a checagem da proxima abertura libera.
        if (this.shuttingDown || !this.isReleasable(taskId)) return false
        this.tasks.setTaskWorkflowStatus(taskId, 'a_fazer', 'user')
        this.track(this.openLeaderAfterRelease(taskId))
        return true
      } catch (error) {
        this.log.warn('liberar tarefa em espera falhou', { taskId, error: errorMessage(error) })
        return false
      } finally {
        this.releasing.delete(taskId)
      }
    }
    const promise = run()
    this.track(promise)
    return promise
  }

  /** A tarefa, ou null se foi apagada. */
  private findTask(taskId: TaskId): Task | null {
    try {
      return this.tasks.getTask(taskId)
    } catch {
      return null
    }
  }

  /** Linha de espera da tela (tasks.waitInfo); null se a tarefa nao espera nenhuma outra. */
  getTaskWaitInfo(taskId: TaskId): TaskWaitInfo | null {
    const task = this.tasks.getTask(taskId)
    if (!task.waitForTaskId) return null
    const other = this.findTask(task.waitForTaskId)
    const statusName = other ? taskStatusName(this.tasks.listTaskStatuses(), other) : undefined
    return { message: describeTaskWait(other, statusName) }
  }

  // -------------------------------------------------------------------------
  // Lider
  // -------------------------------------------------------------------------

  ensureLeader(taskId: TaskId): Promise<Session> {
    const running = this.leaderLocks.get(taskId)
    if (running) return running
    const job = this.openLeader(taskId).finally(() => this.leaderLocks.delete(taskId))
    this.leaderLocks.set(taskId, job)
    return job
  }

  private assertNotClosing(taskId: TaskId): void {
    if (this.closingTasks.has(taskId))
      throw new DomainError(
        'invalid_input',
        'a tarefa foi fechada ou posta em espera durante a abertura',
      )
  }

  /**
   * `mode` forca chat/terminal (troca de modo); `strict` nao aceita conversa nova no lugar da
   * retomada: a troca nunca perde a conversa em silencio. `resumeId` retoma esta conversa no
   * lugar da ultima sessao (rewind: a copia).
   */
  private async openLeader(
    taskId: TaskId,
    opts: { mode?: LeaderMode; strict?: boolean; resumeId?: string } = {},
  ): Promise<Session> {
    this.assertRunning()
    this.assertNotClosing(taskId)
    const task = this.tasks.getTask(taskId)
    if (task.status !== 'open') throw new DomainError('invalid_input', 'tarefa arquivada')
    if (isTerminalTask(task))
      throw new DomainError('invalid_input', 'tarefa de terminal não tem agente')
    if (task.workflowStatus === 'esperando_outra')
      throw new DomainError('invalid_input', 'a tarefa espera outra subir antes de abrir o Líder', {
        taskId,
      })

    const epoch = this.closeEpoch.get(taskId) ?? 0
    const live = this.tasks.getLiveLeaderSession(taskId)
    if (live) {
      if (this.isSessionAlive(live)) return live
      // Aberta no banco mas sem processo: nao ocupa vaga nem trava a tarefa.
      this.bridge.revokeSession(live.id)
      this.tasks.endSession(live.id, { reason: 'process_died', exitCode: null })
    }

    assertAgentCapacity({
      limits: resolveAgentLimits(this.deps.limits),
      kind: 'leader',
      taskId,
      openSessions: this.tasks.listOpenSessions(),
      liveness: { isAlive: (s) => this.isSessionAlive(s) },
    })

    const project = this.tasks.getProject(task.projectId)
    const cwd = task.worktreePath ?? project.rootPath
    const role = this.findRole(task.leadRoleId)
    const provider: Provider = role?.provider ?? task.soloProvider ?? 'claude'
    const latest = this.tasks.getLatestLeaderSession(taskId)
    let resumeId =
      opts.resumeId ?? (latest?.provider === provider ? latest.providerSessionId : null)
    // So Lider Claude de tarefa com time vai para o ACP. Vale o modo da ultima sessao de Lider;
    // sem sessao anterior, a configuracao leaderMode.
    const wantsChat =
      opts.mode !== undefined
        ? opts.mode === 'chat'
        : latest === null
          ? this.tasks.getAgentLimitSettings().leaderMode === 'chat'
          : latest.kind === 'leader-acp'
    const useAcp =
      !!this.deps.leaderAgents && task.kind === 'team' && provider === 'claude' && wantsChat
    if (
      resumeId &&
      !useAcp &&
      !(await this.leader.canResume({ provider, providerSessionId: resumeId, cwd }))
    ) {
      if (opts.strict)
        throw new DomainError(
          'unavailable',
          'A conversa do Líder não está mais no disco para retomar.',
          {
            reason: 'leader_resume_failed',
          },
        )
      // Conversa sumiu (nunca gravada ou limpa pelo provedor): --resume so falharia.
      this.log.warn('Líder sem conversa para retomar; abrindo sessão nova', {
        taskId,
        providerSessionId: resumeId,
      })
      resumeId = null
    }
    this.assertRunning()
    // Em espera/arquivar fechou os agentes durante o await: nao cria Lider depois do fechamento.
    this.assertNotClosing(taskId)
    if ((this.closeEpoch.get(taskId) ?? 0) !== epoch)
      throw new DomainError(
        'invalid_input',
        'a tarefa foi fechada ou posta em espera durante a abertura',
      )

    if (useAcp) return this.openAcpLeader({ task, role, cwd, resumeId, strict: !!opts.strict })

    const session = this.tasks.openSession({
      taskId,
      subtaskId: null,
      roleId: role?.id ?? null,
      kind: 'leader-pty',
      provider,
      model: role?.model ?? null,
      cwd,
      providerSessionId: resumeId,
    })
    const token = this.bridge.issueToken({
      role: 'leader',
      sessionId: session.id,
      taskId,
      subtaskId: null,
    })
    const size = this.deps.terminalSize ?? { cols: 120, rows: 32 }
    const leaderPrompt =
      task.kind === 'solo' && !role
        ? null
        : composeLeaderPrompt({
            task,
            cwd,
            template: role?.promptTemplate ?? null,
            stackBase: await this.stackBaseOf(task),
          })
    let launched
    try {
      launched = await this.leader.launcher.launch({
        sessionId: session.id,
        taskId,
        provider,
        model: role?.model ?? null,
        cwd,
        // Claude: papel no prompt de sistema (tambem no resume, para o papel editado valer
        // e sobreviver ao /compact) e primeira mensagem curta. Codex: papel como prompt inicial.
        systemPrompt: provider === 'claude' ? leaderPrompt : null,
        initialPrompt:
          resumeId || !leaderPrompt
            ? null
            : provider === 'claude'
              ? composeLeaderKickoff(task)
              : leaderPrompt,
        resumeProviderSessionId: resumeId,
        initialNotices: this.tasks
          .listPendingLeaderNotices(taskId)
          .map(({ id, text }) => ({ id, text })),
        mcpServer: this.bridge.launchSpec(token),
        env: { ...this.deps.leaderEnv },
        cols: size.cols,
        rows: size.rows,
      })
    } catch (error) {
      this.bridge.revokeSession(session.id)
      this.tasks.endSession(session.id, { reason: 'spawn_failed', exitCode: null })
      throw error
    }
    this.leaderPtys.set(session.id, launched.ptyId)
    this.ptyLeaders.set(launched.ptyId, session.id)

    const providerSessionId = launched.resumed
      ? resumeId
      : provider === 'claude'
        ? claudeSessionIdFor(session.id)
        : null
    const current = this.tasks.getSession(session.id)
    if (current.status === 'exited' || this.shuttingDown) {
      // Encerrada durante o launch (arquivar, fechar o app, stopLeader): o processo que
      // acabou de abrir nao tem dono e morre aqui (C4).
      this.closingLeaders.add(session.id)
      this.bridge.revokeSession(session.id)
      if (this.ptyHost.isAlive(launched.ptyId)) this.ptyHost.kill(launched.ptyId, 'SIGTERM')
      if (this.shuttingDown) return current
      return this.tasks.getSession(session.id)
    }
    // Troca de modo (strict): retomada que falha nao abre conversa nova sozinha.
    if (launched.resumed && !opts.strict) {
      this.resumedLeaders.set(session.id, { taskId, startedAt: this.now() })
    }
    this.log.info('Líder aberto', { taskId, sessionId: session.id, resumed: launched.resumed })
    return this.tasks.updateSession(session.id, {
      pid: launched.pid,
      status: 'running',
      ...(providerSessionId ? { providerSessionId } : {}),
    })
  }

  /**
   * Troca o Lider Claude de tarefa 'team' entre chat (leader-acp) e terminal (leader-pty) na
   * mesma conversa (mesmo providerSessionId). Nao troca com turno em andamento nem com a
   * sessao abrindo. A sessao antiga fecha como 'closed' (sem "Lider caiu"); se a retomada na
   * nova falha, volta ao modo anterior retomando de novo. Avisos pendentes ficam na fila
   * duravel e a sessao nova os recebe (nada se perde; no pior caso repete).
   */
  async switchLeaderMode(taskId: TaskId, mode: LeaderMode): Promise<Session> {
    this.assertRunning()
    const task = this.tasks.getTask(taskId)
    const role = this.findRole(task.leadRoleId)
    const provider: Provider = role?.provider ?? task.soloProvider ?? 'claude'
    if (task.kind !== 'team' || provider !== 'claude' || !this.deps.leaderAgents)
      throw new DomainError(
        'invalid_input',
        'Só o Líder Claude de uma tarefa com time troca de modo.',
        {
          reason: 'leader_mode_unsupported',
        },
      )
    const live = this.tasks.getLiveLeaderSession(taskId)
    const latest = live ?? this.tasks.getLatestLeaderSession(taskId)
    const current: LeaderMode = latest?.kind === 'leader-pty' ? 'terminal' : 'chat'
    if (live && current === mode) return live
    const busy = (reason: string) =>
      new DomainError('conflict', 'Espere o Líder terminar o turno ou aperte Parar.', { reason })
    if (this.leaderLocks.has(taskId) || (live && this.openingLeaders.has(live.id)))
      throw busy('leader_opening')
    if (this.leaderActivity(taskId) === 'working' || (live && this.leaderBusy.has(live.id)))
      throw busy('leader_working')
    const resumeId = latest?.provider === 'claude' ? latest.providerSessionId : null
    if (live && !resumeId)
      throw new DomainError('unavailable', 'O Líder ainda não tem conversa para retomar.', {
        reason: 'leader_resume_failed',
      })

    const job = (async (): Promise<Session> => {
      if (live) await this.closeLeaderForSwitch(live)
      try {
        return await this.openLeader(taskId, { mode, strict: true })
      } catch (error) {
        if (!live) throw error
        this.log.warn('troca de modo do Líder falhou; voltando ao modo anterior', {
          taskId,
          mode,
          error: errorMessage(error),
        })
        try {
          await this.openLeader(taskId, { mode: current, strict: true })
        } catch (rollback) {
          this.log.error('Líder não voltou ao modo anterior', {
            taskId,
            error: errorMessage(rollback),
          })
        }
        throw error instanceof DomainError
          ? error
          : new DomainError(
              'unavailable',
              `Não foi possível trocar o Líder: ${errorMessage(error)}`,
              {
                reason: 'leader_resume_failed',
              },
            )
      }
    })()
    this.leaderLocks.set(taskId, job)
    try {
      return await job
    } finally {
      if (this.leaderLocks.get(taskId) === job) this.leaderLocks.delete(taskId)
    }
  }

  /** Valida a mensagem do rewind: tarefa de time com Lider Claude no chat e um 'prompt' ativo do usuario. */
  private rewindTarget(taskId: TaskId, eventId: number) {
    const task = this.tasks.getTask(taskId)
    const role = this.findRole(task.leadRoleId)
    const provider: Provider = role?.provider ?? task.soloProvider ?? 'claude'
    const latest = this.tasks.getLatestLeaderSession(taskId)
    if (
      task.kind !== 'team' ||
      provider !== 'claude' ||
      !this.deps.leaderAgents ||
      latest?.kind !== 'leader-acp'
    )
      throw new DomainError('invalid_input', 'Só o chat do Líder Claude volta no tempo.', {
        reason: 'rewind_unsupported',
      })
    const event = this.tasks.listActiveLeaderEvents(taskId).find((e) => e.id === eventId)
    const payload = event?.payload
    if (!event || payload?.kind !== 'prompt' || payload.text.startsWith('[eclipse]'))
      throw new DomainError('invalid_input', 'Só dá para voltar para uma mensagem sua no chat.', {
        reason: 'rewind_invalid_event',
      })
    return { task, latest, prompt: { id: event.id, turnId: event.turnId, text: payload.text } }
  }

  private membersWorking(taskId: TaskId): boolean {
    return this.tasks
      .listSubtasks(taskId)
      .some((s) => s.state === 'working' || s.state === 'submitted')
  }

  private async rewindFilesState(
    task: Task,
    prompt: { turnId: string },
  ): Promise<LeaderRewindFiles> {
    if (!task.worktreePath) return 'no_worktree'
    if (this.membersWorking(task.id)) return 'members_working'
    const has = await this.deps.snapshots?.has(task.worktreePath, prompt.turnId).catch(() => false)
    return has ? 'available' : 'no_snapshot'
  }

  /** Os arquivos voltam junto com a conversa neste ponto? (leader.rewindInfo) */
  async leaderRewindInfo(taskId: TaskId, eventId: number): Promise<LeaderRewindFiles> {
    const { task, prompt } = this.rewindTarget(taskId, eventId)
    return this.rewindFilesState(task, prompt)
  }

  /**
   * "Voltar para cá": a conversa do Lider volta para ANTES da mensagem `eventId` (e os arquivos,
   * com `files`). Ordem: valida, copia a conversa, fecha o Lider, restaura os arquivos, reabre
   * na copia e so entao grava o evento 'rewind'. Falha em qualquer passo depois da copia: os
   * arquivos voltam pela foto "antes-", o Lider reabre na conversa original e nada e gravado.
   * Devolve o texto da mensagem para a caixa de envio. Subtarefas nao mudam.
   */
  async rewindLeader(taskId: TaskId, eventId: number, files: boolean): Promise<string> {
    this.assertRunning()
    const { task, latest, prompt } = this.rewindTarget(taskId, eventId)
    const copier = this.deps.sessionCopier
    const original = latest.providerSessionId
    if (!copier || !original)
      throw new DomainError('unavailable', 'O Líder ainda não tem conversa para copiar.', {
        reason: 'leader_resume_failed',
      })
    const live = this.tasks.getLiveLeaderSession(taskId)
    const busy = (reason: string) =>
      new DomainError('conflict', 'Espere o Líder terminar o turno ou aperte Parar.', { reason })
    if (this.leaderLocks.has(taskId) || (live && this.openingLeaders.has(live.id)))
      throw busy('leader_opening')
    if (this.leaderActivity(taskId) === 'working' || (live && this.leaderBusy.has(live.id)))
      throw busy('leader_working')

    // Marcado antes de qualquer await: a fila nao entrega nada no meio.
    this.rewinding.add(taskId)
    // Em espera/arquivar durante o rewind: o epoch muda e nada abre nem restaura depois.
    const epoch = this.closeEpoch.get(taskId) ?? 0
    const closed = () =>
      this.closingTasks.has(taskId) || (this.closeEpoch.get(taskId) ?? 0) !== epoch
    const assertOpen = () => {
      if (this.shuttingDown) throw new DomainError('unavailable', 'o app está fechando')
      if (closed())
        throw new DomainError(
          'conflict',
          'A tarefa foi posta em espera ou arquivada durante a volta.',
          {
            reason: 'rewind_task_closed',
          },
        )
    }
    const job = (async (): Promise<Session> => {
      if (files) {
        const state = await this.rewindFilesState(task, prompt)
        if (state !== 'available')
          throw new DomainError('unavailable', 'Os arquivos não voltam neste ponto.', {
            reason: `rewind_files_${state}`,
          })
      }
      assertOpen()
      const active = this.tasks.listActiveLeaderEvents(taskId)
      const same = active.filter(
        (e) => e.payload.kind === 'prompt' && sameUserText(e.payload.text, prompt.text),
      )
      // Prompts ativos iguais depois deste: o transcript tem os mesmos textos (ex.: "continua").
      const later = same.filter((e) => e.id > prompt.id).length
      const messages = await copier.messages(original, latest.cwd)
      assertOpen()
      // Turno que caiu (process_exited) grava o prompt no banco e pode nao estar no transcript:
      // com texto repetido e totais diferentes, contar do fim aponta para a mensagem errada.
      if (same.length > 1 && same.length !== countUserText(messages, prompt.text))
        throw new DomainError(
          'unavailable',
          'Há mensagens iguais a esta no chat e não consigo achar qual delas é. Volte para outra mensagem.',
          { reason: 'rewind_ambiguous' },
        )
      const upTo = findForkPoint(messages, prompt.text, later)
      const forkId = await copier.fork(original, latest.cwd, upTo)
      assertOpen()

      if (live) await this.closeLeaderForSwitch(live)
      let safety: string | null = null
      try {
        assertOpen()
        if (files && task.worktreePath && this.deps.snapshots) {
          // Sincrono, logo antes de restaurar: membro pode ter comecado durante a copia.
          if (this.membersWorking(taskId))
            throw new DomainError('unavailable', 'Os arquivos não voltam neste ponto.', {
              reason: 'rewind_files_members_working',
            })
          safety = (await this.deps.snapshots.restore(task.worktreePath, prompt.turnId)).safety
          this.log.info('rewind: arquivos voltaram; a foto "antes-" recupera o estado anterior', {
            taskId,
            safety,
          })
        }
        assertOpen()
        const session = await this.openLeader(taskId, {
          mode: 'chat',
          strict: true,
          resumeId: forkId,
        })
        if (session.kind !== 'leader-acp' || session.status === 'exited')
          throw new DomainError('unavailable', 'O chat não conseguiu abrir a conversa copiada.', {
            reason: 'leader_resume_failed',
          })
        // Sem 'rewind' gravado o chat nao mudou: com o app fechando, os arquivos tambem voltam.
        if (this.shuttingDown) throw new DomainError('unavailable', 'o app está fechando')
        assertOpen()
        this.tasks.appendLeaderActivity([
          {
            taskId,
            sessionId: session.id,
            turnId: randomUUID(),
            at: this.now(),
            payload: { kind: 'rewind', toEventId: prompt.id, files },
          },
        ])
        return session
      } catch (error) {
        this.log.warn('rewind do Líder falhou; voltando ao estado anterior', {
          taskId,
          error: errorMessage(error),
        })
        const current = this.tasks.getLiveLeaderSession(taskId)
        if (current) await this.closeLeaderForSwitch(current).catch(() => undefined)
        // Depois da falha a tarefa nao pode ficar apontando para a copia.
        for (const s of this.tasks.listSessions(taskId))
          if (s.providerSessionId === forkId)
            this.safely('desfazer o id da cópia', () =>
              this.tasks.updateSession(s.id, { providerSessionId: original }),
            )
        if (safety && task.worktreePath && this.deps.snapshots) {
          try {
            await this.deps.snapshots.restore(task.worktreePath, safety)
          } catch (rollback) {
            this.log.error('arquivos não voltaram pela foto de segurança', {
              taskId,
              safety,
              error: errorMessage(rollback),
            })
          }
        }
        // Tarefa em espera/arquivada: reabrir o Lider o poria vivo onde ele foi fechado de proposito.
        if (live && !closed()) {
          try {
            await this.openLeader(taskId, { mode: 'chat', strict: true, resumeId: original })
          } catch (rollback) {
            this.log.error('Líder não reabriu na conversa original', {
              taskId,
              error: errorMessage(rollback),
            })
          }
        }
        throw error instanceof DomainError
          ? error
          : new DomainError(
              'unavailable',
              `Não foi possível voltar a conversa: ${errorMessage(error)}`,
              { reason: 'rewind_failed' },
            )
      }
    })()
    // Rastreado: o desligar espera a restauracao (ou a volta pela "antes-") terminar.
    this.track(job)
    this.leaderLocks.set(taskId, job)
    try {
      await job
    } finally {
      this.rewinding.delete(taskId)
      if (this.leaderLocks.get(taskId) === job) this.leaderLocks.delete(taskId)
      // A fila segurada durante o rewind anda: o relay oferece de novo quando o Lider fica ocioso.
      const now = this.tasks.getLiveLeaderSession(taskId)
      if (now?.kind === 'leader-acp' && !this.leaderBusy.has(now.id))
        this.deps.emitLeaderEvent?.({ type: 'activity', sessionId: now.id, activity: 'idle' })
    }
    return rewindBoxText(prompt.text)
  }

  /** Fecha o Lider vivo e espera o processo sair: a conversa so abre em outro modo depois. */
  private async closeLeaderForSwitch(session: Session): Promise<void> {
    const ptyId = this.leaderPtys.get(session.id)
    this.stopLeader(session.id)
    if (session.kind === 'leader-acp') {
      await this.deps.leaderAgents?.close(session.id)
      this.setActivity(session.id, null)
      return
    }
    for (let i = 0; ptyId && this.ptyHost.isAlive(ptyId); i++) {
      if (i === 40) this.ptyHost.kill(ptyId, 'SIGKILL')
      if (i > 100) break
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    this.setActivity(session.id, null)
  }

  private stopLeader(sessionId: SessionId): void {
    this.closingLeaders.add(sessionId)
    this.bridge.revokeSession(sessionId)
    if (this.tasks.getSession(sessionId).kind === 'leader-acp') {
      const agents = this.deps.leaderAgents
      if (agents) this.track(agents.close(sessionId))
    } else {
      const ptyId = this.leaderPtys.get(sessionId)
      if (ptyId && this.ptyHost.isAlive(ptyId)) this.ptyHost.kill(ptyId, 'SIGTERM')
    }
    this.tasks.endSession(sessionId, { reason: 'closed', exitCode: null })
  }

  /** Lider pelo ACP: sessao, MCP, retomada (session/load) e primeiro turno de uma conversa nova. */
  private async openAcpLeader(input: {
    task: Task
    role: Role | null
    cwd: string
    resumeId: string | null
    strict: boolean
  }): Promise<Session> {
    const { task, role, cwd, resumeId } = input
    const agents = this.deps.leaderAgents!
    const session = this.tasks.openSession({
      taskId: task.id,
      subtaskId: null,
      roleId: role?.id ?? null,
      kind: 'leader-acp',
      provider: 'claude',
      model: role?.model ?? null,
      cwd,
      providerSessionId: resumeId,
    })
    // Abrindo: a fila nao pode abrir turno antes da sessao do provedor existir.
    this.leaderBusy.add(session.id)
    this.openingLeaders.add(session.id)
    const token = this.bridge.issueToken({
      role: 'leader',
      sessionId: session.id,
      taskId: task.id,
      subtaskId: null,
    })
    const request = {
      sessionId: session.id,
      taskId: task.id,
      subtaskId: null,
      provider: 'claude' as const,
      model: role?.model ?? null,
      cwd,
      access: role?.access ?? 'full',
      systemPrompt: composeLeaderPrompt({
        task,
        cwd,
        template: role?.promptTemplate ?? null,
        stackBase: await this.stackBaseOf(task),
      }),
      mcpServer: this.bridge.launchSpec(token),
      // Mesmo ambiente do Lider no pty (leader/commands.ts): lista de tarefas e prazo do MCP.
      env: {
        ...LEADER_CLAUDE_ENV,
        MCP_TOOL_TIMEOUT: String(MCP_TOOL_TIMEOUT_SECONDS * 1000),
        ...this.deps.leaderEnv,
      },
    }
    let handle: Awaited<ReturnType<MemberRuntime['startSession']>> | null = null
    try {
      if (resumeId) {
        try {
          handle = await agents.startSession({ ...request, resumeProviderSessionId: resumeId })
        } catch (error) {
          if (this.shuttingDown) throw error
          if (input.strict)
            throw new DomainError(
              'unavailable',
              'O chat não conseguiu retomar a conversa do Líder.',
              {
                reason: 'leader_resume_failed',
              },
            )
          this.log.warn('Líder não retomou a conversa; abrindo conversa nova', {
            taskId: task.id,
            providerSessionId: resumeId,
            error: errorMessage(error),
          })
        }
      }
      const resumed = handle !== null
      handle ??= await agents.startSession({ ...request, resumeProviderSessionId: null })
      this.openingLeaders.delete(session.id)
      const current = this.tasks.getSession(session.id)
      if (current.status === 'exited' || this.shuttingDown) {
        // Encerrada durante a abertura (C4): o processo novo nao tem dono e fecha aqui.
        this.closingLeaders.add(session.id)
        this.bridge.revokeSession(session.id)
        if (!this.shuttingDown) await agents.close(session.id)
        return this.tasks.getSession(session.id)
      }
      // Conversa nova: o turno de abertura mantem o Lider ocupado; retomado fica livre.
      if (resumed) this.leaderBusy.delete(session.id)
      const updated = this.tasks.updateSession(session.id, {
        pid: handle.pid,
        status: 'running',
        providerSessionId: handle.providerSessionId,
      })
      this.log.info('Líder aberto', { taskId: task.id, sessionId: session.id, resumed, acp: true })
      if (!resumed) this.track(this.runLeaderTurn(session.id, composeLeaderKickoff(task), []))
      return updated
    } catch (error) {
      this.openingLeaders.delete(session.id)
      this.leaderBusy.delete(session.id)
      this.bridge.revokeSession(session.id)
      this.safely('encerrar Líder que não abriu', () =>
        this.tasks.endSession(session.id, { reason: 'spawn_failed', exitCode: null }),
      )
      throw error
    }
  }

  /**
   * Um turno do Lider ACP: prompt, "Em andamento" ao comecar, idle ao fechar. `afterTurn` roda
   * antes do idle (o idle faz a fila andar; o aviso entregue ja precisa ter saido dela).
   */
  private async runLeaderTurn(
    sessionId: SessionId,
    text: string,
    attachments: readonly PromptBlock[],
    afterTurn?: (result: TurnResult, skipped?: boolean) => void,
    /** Tira a foto dos arquivos antes do prompt (turno da fila; o kickoff nao tira). */
    snapshot = false,
    /** Texto so das mensagens do usuario do lote: o que o chat grava se Parar cancelar na foto. */
    userText = '',
  ): Promise<void> {
    this.leaderBusy.add(sessionId)
    const agents = this.deps.leaderAgents!
    const taskId = this.tasks.getSession(sessionId).taskId
    this.setActivity(sessionId, 'working')
    this.safely('marcar tarefa em andamento', () => this.tasks.markTaskWorkStarted(taskId))
    const turnId = randomUUID()
    try {
      if (snapshot) {
        this.snapshotting.add(sessionId)
        try {
          await this.snapshotBeforeTurn(taskId, turnId)
        } finally {
          this.snapshotting.delete(sessionId)
        }
        // Fechou durante a foto: o turno nao abre e o aviso segue pendente.
        if (this.shuttingDown || !agents.isAlive(sessionId)) return
        // Parar durante a foto: o turno nao abre; a mensagem do usuario fica no chat como um turno
        // cancelado e sai da fila. Aviso do app nao vai ao chat nem sai da fila (o Lider nunca o
        // recebeu); lote so de avisos: Parar vale para esta oferta e o aviso sai na proxima.
        if (this.cancelledBeforeTurn.delete(sessionId)) {
          if (!userText) return
          const at = this.now()
          this.tasks.appendLeaderActivity([
            { taskId, sessionId, turnId, at, payload: { kind: 'prompt', text: userText } },
            {
              taskId,
              sessionId,
              turnId,
              at,
              payload: { kind: 'turn_end', stopReason: 'cancelled', error: null },
            },
          ])
          if (afterTurn)
            this.safely('fechar turno do Líder', () =>
              afterTurn(
                {
                  turnId,
                  sessionId,
                  outcome: { kind: 'stopped', stopReason: 'cancelled' },
                  finalText: '',
                  deliveries: [],
                  startedAt: at,
                  endedAt: at,
                },
                true,
              ),
            )
          return
        }
      }
      const result = await agents.prompt(sessionId, {
        turnId,
        text,
        blocks: [{ type: 'text', text }, ...attachments],
      })
      if (!this.shuttingDown && afterTurn)
        this.safely('fechar turno do Líder', () => afterTurn(result))
    } catch (error) {
      this.log.warn('turno do Líder não rodou', { sessionId, error: errorMessage(error) })
    } finally {
      this.cancelledBeforeTurn.delete(sessionId)
      this.leaderBusy.delete(sessionId)
      if (this.leaderBatch.delete(sessionId)) this.emitQueue(taskId)
      if (!this.shuttingDown) {
        this.setActivity(sessionId, 'idle')
        this.safely('marcar atividade da tarefa', () => this.tasks.touchTask(taskId))
        this.deps.emitLeaderEvent?.({ type: 'activity', sessionId, activity: 'idle' })
      }
    }
  }

  /** Foto dos arquivos antes do turno (chave = turnId do 'prompt'). Falha so vira log. */
  private async snapshotBeforeTurn(taskId: TaskId, turnId: string): Promise<void> {
    const snapshots = this.deps.snapshots
    if (!snapshots) return
    try {
      const worktree = this.tasks.getTask(taskId).worktreePath
      if (worktree) await snapshots.take(worktree, turnId)
    } catch (error) {
      this.log.warn('foto dos arquivos antes do turno falhou', {
        taskId,
        error: errorMessage(error),
      })
    }
  }

  /**
   * Fila de avisos do Lider ACP (relay.offer). Ocupado ou morto: devolve [] e o aviso fica
   * pendente. Ocioso: junta o que cabe num prompt so e abre o turno em segundo plano; os avisos
   * saem da fila quando o turno fecha sem a sessao cair (repetir e melhor que perder).
   */
  async offerLeaderNotices(
    sessionId: SessionId,
    offered: readonly { id: number; text: string }[],
  ): Promise<{ id: number; text: string }[]> {
    const agents = this.deps.leaderAgents
    if (
      !agents ||
      this.shuttingDown ||
      this.leaderBusy.has(sessionId) ||
      !agents.isAlive(sessionId)
    )
      return []
    const taskId = this.tasks.getSession(sessionId).taskId
    if (this.rewinding.has(taskId)) return []
    const ids = new Set(offered.map((n) => n.id))
    const pending = this.tasks.listPendingLeaderNotices(taskId).filter((n) => ids.has(n.id))
    const fits = new Set(fitInbox(pending).map((n) => n.id))
    const batch = pending.filter((n) => fits.has(n.id))
    if (batch.length === 0) return []
    this.leaderBusy.add(sessionId)
    this.leaderBatch.set(sessionId, new Set(batch.map((n) => n.id)))
    this.emitQueue(taskId)
    const { text, blocks } = composeLeaderPromptBlocks(batch)
    // Primeiro turno depois de um rewind: o Lider precisa saber (nao aparece no chat).
    const last = this.tasks.lastLeaderEvent(taskId)?.payload
    if (last?.kind === 'rewind')
      blocks.push({ type: 'text', text: composeLeaderRewindNote(last.files) })
    this.track(
      this.runLeaderTurn(
        sessionId,
        text,
        blocks,
        (result, skipped) => {
          const code = result.outcome.kind === 'error' ? result.outcome.error.code : null
          if (code === 'process_exited' || code === 'session_closed') return
          // Turno que nao abriu (Parar na foto): so a mensagem do usuario conta como entregue.
          for (const notice of batch)
            if (!skipped || notice.fromUser) this.tasks.markLeaderNoticeDelivered(notice.id)
        },
        true,
        composeLeaderPromptBlocks(batch.filter((n) => n.fromUser)).text,
      ),
    )
    return []
  }

  /** Mensagem do usuario ao Lider (chat): entra na fila como aviso, sem prefixo [eclipse]. */
  sendToLeader(
    taskId: TaskId,
    text: string,
    attachments: readonly LeaderNoticeAttachment[] = [],
  ): void {
    this.assertRunning()
    const body = text.trim()
    if (!body && attachments.length === 0) {
      throw new DomainError('invalid_input', 'a mensagem está vazia')
    }
    this.tasks.getTask(taskId)
    this.deps.leaderNotices.notify(taskId, body, undefined, attachments, true)
    this.emitQueue(taskId)
    // Responder ao Lider conversando fecha as perguntas abertas, como o Enter no terminal.
    this.safely('fechar as perguntas respondidas no chat', () =>
      this.tasks.closeQuestionsAnsweredInTerminal(taskId),
    )
  }

  private emitQueue(taskId: TaskId): void {
    this.safely('avisar a tela da fila do Líder', () => this.deps.onLeaderQueue?.(taskId))
  }

  /** Mensagens do usuario esperando o proximo turno: fora o lote em curso (ja oferecido ao Lider). */
  listLeaderQueue(taskId: TaskId): LeaderQueueItem[] {
    const live = this.tasks.getLiveLeaderSession(taskId)
    const inFlight = (live && this.leaderBatch.get(live.id)) ?? new Set<number>()
    return this.tasks
      .listPendingUserNotices(taskId)
      .filter((n) => !inFlight.has(n.id))
      .map((n) => ({
        id: n.id,
        text: n.text,
        attachments: n.attachments.map((a) => a.name),
        createdAt: n.createdAt,
      }))
  }

  /** So edita/exclui o que ainda esta na fila visivel; o lote em curso e conflito. */
  private assertQueued(taskId: TaskId, id: number): void {
    if (!this.listLeaderQueue(taskId).some((m) => m.id === id)) {
      throw new DomainError('conflict', 'A mensagem já foi enviada ao Líder.')
    }
  }

  editQueuedMessage(taskId: TaskId, id: number, text: string): void {
    this.assertQueued(taskId, id)
    this.tasks.editPendingUserNotice(taskId, id, text)
    this.emitQueue(taskId)
  }

  deleteQueuedMessage(taskId: TaskId, id: number): void {
    this.assertQueued(taskId, id)
    this.tasks.deletePendingUserNotice(taskId, id)
    this.emitQueue(taskId)
  }

  /** Parar e enviar: cancela o turno; ao ficar ocioso o relay entrega a fila sozinho. */
  async sendQueuedNow(taskId: TaskId): Promise<void> {
    await this.cancelLeader(taskId)
  }

  /** Para o turno em curso do Lider ACP (session/cancel); solta subtarefas_esperar. */
  async cancelLeader(taskId: TaskId): Promise<void> {
    const live = this.tasks.getLiveLeaderSession(taskId)
    if (live?.kind !== 'leader-acp') return
    if (this.snapshotting.has(live.id)) this.cancelledBeforeTurn.add(live.id)
    await this.deps.leaderAgents?.cancel(live.id)
  }

  recordLeaderCommands(sessionId: SessionId, commands: readonly AvailableCommand[]): void {
    this.safely('guardar comandos do Líder', () =>
      this.leaderCommands.set(this.tasks.getSession(sessionId).taskId, commands),
    )
  }

  /** Guarda o uso do contexto do Lider (so em memoria) e avisa a tela. So sessao de Lider ACP. */
  recordLeaderContext(sessionId: SessionId, usage: LeaderContextUsage): void {
    this.safely('guardar o contexto do Líder', () => {
      const session = this.tasks.getSession(sessionId)
      if (session.kind !== 'leader-acp') return
      this.leaderContext.set(session.taskId, usage)
      this.deps.onLeaderContext?.(session.taskId, usage)
    })
  }

  getLeaderContext(taskId: TaskId): LeaderContextUsage | null {
    return this.leaderContext.get(taskId) ?? null
  }

  /** Historico do session/load do Lider: o que veio do terminal entra no chat. Nao abre turno nem aviso. */
  importLeaderReplay(sessionId: SessionId, replay: readonly ActivityPayload[]): void {
    this.safely('importar o histórico do Líder', () => {
      // Rewind: o replay e a copia da conversa; o 'rewind' ainda nao foi gravado e nada entra.
      if (this.rewinding.has(this.tasks.getSession(sessionId).taskId)) return
      const added = this.tasks.importLeaderReplay(sessionId, replay)
      if (added.length > 0)
        this.log.info('Líder: trecho do terminal importado', { sessionId, events: added.length })
      // Sem trecho novo: igual ao banco ou sem casar (o import pula por segurança); o log ajuda a achar o caso.
      else if (replay.length > 0)
        this.log.info('Líder: histórico do session/load sem trecho novo', {
          sessionId,
          replay: replay.length,
        })
    })
  }

  getLeaderCommands(taskId: TaskId): readonly AvailableCommand[] {
    return this.leaderCommands.get(taskId) ?? []
  }

  private onAcpLeaderExit(sessionId: SessionId, exitCode: number | null): void {
    if (this.openingLeaders.has(sessionId)) return
    this.leaderBusy.delete(sessionId)
    this.setActivity(sessionId, null)
    if (this.shuttingDown) return
    this.bridge.revokeSession(sessionId)
    const closing = this.closingLeaders.delete(sessionId)
    const reason = closing ? 'closed' : exitCode === 0 ? 'exited' : 'process_died'
    this.safely('encerrar sessão do Líder', () =>
      this.tasks.endSession(sessionId, { reason, exitCode }),
    )
  }

  private onLeaderExit(sessionId: SessionId, exitCode: number | null, signal: string | null) {
    for (const listener of this.exitListeners) listener({ sessionId, exitCode, signal })
    const resumed = this.resumedLeaders.get(sessionId)
    this.resumedLeaders.delete(sessionId)
    if (this.shuttingDown) return
    this.bridge.revokeSession(sessionId)
    const closing = this.closingLeaders.has(sessionId)
    const reason = closing ? 'closed' : exitCode === 0 ? 'exited' : 'process_died'
    this.closingLeaders.delete(sessionId)
    const resumeFailed =
      !!resumed &&
      !closing &&
      exitCode !== 0 &&
      this.now() - resumed.startedAt <= this.resumeFailureWindowMs &&
      !this.leader.sessions.get(sessionId)?.hasTurnSignal
    this.safely('encerrar sessão do Líder', () => {
      // Retomada que falhou: esquece o id, senao todo ensure tentaria o mesmo --resume (C6).
      if (resumeFailed) this.tasks.updateSession(sessionId, { providerSessionId: null })
      this.tasks.endSession(sessionId, { reason, exitCode })
    })
    if (resumeFailed && resumed) {
      this.log.warn('--resume do Líder falhou; abrindo sessão nova', {
        taskId: resumed.taskId,
        sessionId,
        exitCode,
      })
      this.reopenLeaderFresh(resumed.taskId)
    }
  }

  /** Depois de uma retomada que falhou: uma tentativa de Lider novo (nunca em laco). */
  private reopenLeaderFresh(taskId: TaskId): void {
    const opening = this.leaderLocks.get(taskId) ?? Promise.resolve(null)
    this.track(
      opening
        .catch(() => null)
        .then(() => {
          if (this.shuttingDown) return null
          const task = this.tasks.getTask(taskId)
          if (task.status !== 'open') return null
          return this.ensureLeader(taskId)
        })
        .catch((error: unknown) =>
          this.log.warn('Líder novo não abriu depois do --resume', {
            taskId,
            error: errorMessage(error),
          }),
        ),
    )
  }

  /**
   * Aviso fora de turno ao Lider (membro nao abriu ou parou, resposta do usuario). Entra na
   * fila duravel e sai quando o Lider estiver vivo e ocioso; nunca e descartado (C5).
   */
  private notifyLeader(taskId: TaskId, text: string, subtaskId?: SubtaskId): void {
    this.deps.leaderNotices.notify(taskId, text, subtaskId)
  }

  // -------------------------------------------------------------------------
  // Terminal do Lider (tela)
  // -------------------------------------------------------------------------

  sessionForPty(ptyId: string): SessionId | null {
    return this.ptyLeaders.get(ptyId) ?? null
  }

  onLeaderTerminalExit(
    listener: (event: {
      sessionId: SessionId
      exitCode: number | null
      signal: string | null
    }) => void,
  ): Unsubscribe {
    this.exitListeners.add(listener)
    return () => this.exitListeners.delete(listener)
  }

  attachTerminal(sessionId: SessionId): TerminalAttachResult {
    const session = this.tasks.getSession(sessionId)
    if (session.kind !== 'leader-pty') {
      throw new DomainError('invalid_input', 'só o Líder tem terminal')
    }
    const ptyId = this.leaderPtys.get(sessionId)
    const size = (ptyId ? this.ptyHost.size(ptyId) : null) ??
      this.deps.terminalSize ?? { cols: 120, rows: 32 }
    return {
      sessionId,
      alive: ptyId ? this.ptyHost.isAlive(ptyId) : false,
      cols: size.cols,
      rows: size.rows,
      scrollback: ptyId ? this.ptyHost.scrollback(ptyId) : '',
    }
  }

  /**
   * Digitacao do usuario no terminal do Lider (so a tela chama; o relay de avisos escreve
   * direto no PtyHost e nao passa aqui). Enter fecha as perguntas abertas da tarefa como
   * 'answered_in_terminal': o usuario respondeu conversando com o Lider.
   */
  writeTerminal(sessionId: SessionId, data: string): void {
    const ptyId = this.livePty(sessionId)
    this.ptyHost.write(ptyId, data)
    this.leader.sessions.noteUserInput(sessionId, data)
    if (!/[\r\n]/.test(data)) return
    try {
      const session = this.tasks.getSession(sessionId)
      if (session.kind === 'leader-pty') this.tasks.closeQuestionsAnsweredInTerminal(session.taskId)
    } catch (error) {
      // A digitacao ja foi entregue; falhar aqui nao pode travar o terminal.
      this.log.warn('não fechou as perguntas respondidas no terminal', {
        sessionId,
        error: errorMessage(error),
      })
    }
  }

  resizeTerminal(sessionId: SessionId, cols: number, rows: number): void {
    const ptyId = this.leaderPtys.get(sessionId)
    if (ptyId && this.ptyHost.isAlive(ptyId)) this.ptyHost.resize(ptyId, cols, rows)
  }

  private livePty(sessionId: SessionId): string {
    const ptyId = this.leaderPtys.get(sessionId)
    if (!ptyId || !this.ptyHost.isAlive(ptyId)) {
      throw new DomainError('unavailable', 'o terminal desta sessão já terminou')
    }
    return ptyId
  }

  // -------------------------------------------------------------------------
  // Membros (McpTeamActions)
  // -------------------------------------------------------------------------

  async createSubtask(
    caller: McpCaller,
    input: { roleId: string; title: string; instructions: string; referenceTaskIds: SubtaskId[] },
  ): Promise<Subtask> {
    this.assertRunning()
    if (caller.role !== 'leader') throw new DomainError('forbidden', 'só o Líder cria subtarefas')
    assertAgentCapacity({
      limits: resolveAgentLimits(this.deps.limits),
      kind: 'member',
      taskId: caller.taskId,
      openSessions: this.tasks.listOpenSessions(),
      liveness: { isAlive: (s) => this.isSessionAlive(s) },
    })
    const subtask = this.tasks.createSubtask({
      taskId: caller.taskId,
      roleId: input.roleId,
      title: input.title,
      instructions: input.instructions,
      referenceTaskIds: input.referenceTaskIds,
    })
    this.track(this.startMember(subtask))
    return subtask
  }

  async answerSubtask(caller: McpCaller, subtaskId: SubtaskId, text: string): Promise<Subtask> {
    if (caller.role !== 'leader') throw new DomainError('forbidden', 'só o Líder responde')
    return this.answerMember(subtaskId, text, 'leader')
  }

  async cancelSubtask(
    caller: McpCaller,
    subtaskId: SubtaskId,
    reason: string | null,
  ): Promise<Subtask> {
    if (caller.role !== 'leader') throw new DomainError('forbidden', 'só o Líder cancela')
    const next = this.tasks.transitionSubtask(subtaskId, 'canceled', {
      statusMessage: reason ? `cancelada: ${reason}` : 'cancelada pelo Líder',
    })
    if (next.sessionId) this.track(this.closeMember(next.sessionId))
    return next
  }

  private async answerMember(
    subtaskId: SubtaskId,
    text: string,
    author: 'leader' | 'user',
  ): Promise<Subtask> {
    this.assertRunning()
    const subtask = this.tasks.getSubtask(subtaskId)
    if (subtask.state !== 'input_required') {
      throw new DomainError('invalid_transition', 'só se responde uma subtarefa em dúvida')
    }
    const sessionId = subtask.sessionId
    if (sessionId && this.members.isAlive(sessionId)) {
      const next = this.tasks.transitionSubtask(subtaskId, 'working')
      this.track(this.runTurn(sessionId, subtaskId, author, composeMemberAnswerPrompt(text)))
      return next
    }
    // Membro nao esta vivo (ex: o app reiniciou): reabre na mesma subtarefa (C8).
    assertAgentCapacity({
      limits: resolveAgentLimits(this.deps.limits),
      kind: 'member',
      taskId: subtask.taskId,
      openSessions: this.tasks.listOpenSessions(),
      liveness: { isAlive: (s) => this.isSessionAlive(s) },
    })
    // 'working' ja agora: o Lider que espera (subtarefas_esperar) nao recebe a subtarefa de
    // volta como parada, e uma segunda resposta e recusada enquanto o membro abre.
    const next = this.tasks.transitionSubtask(subtaskId, 'working')
    this.track(this.reopenMember(next, author, text))
    return next
  }

  /**
   * Reabre o membro de uma subtarefa parada (C8). Mesmo papel, cwd e token MCP do
   * startMember. Tenta session/load com o providerSessionId da ultima sessao do membro; se
   * nao houver ou falhar, abre conversa nova e o primeiro prompt leva o contexto.
   */
  private async reopenMember(
    subtask: Subtask,
    author: 'leader' | 'user',
    answer: string,
  ): Promise<void> {
    let session: Session | null = null
    let role: Role | null = null
    let prompt: string
    try {
      role = this.tasks.getRole(subtask.roleId)
      const task = this.tasks.getTask(subtask.taskId)
      const project = this.tasks.getProject(task.projectId)
      const cwd = task.worktreePath ?? project.rootPath
      const previous = subtask.sessionId ? this.tasks.getSession(subtask.sessionId) : null
      const resumeId =
        previous?.provider === role.provider ? (previous.providerSessionId ?? null) : null
      session = this.tasks.openSession({
        taskId: task.id,
        subtaskId: subtask.id,
        roleId: role.id,
        kind: 'member-acp',
        provider: role.provider,
        model: role.model,
        cwd,
        providerSessionId: null,
      })
      this.startingMembers.add(session.id)
      this.tasks.attachSubtaskSession(subtask.id, session.id)
      const token = this.bridge.issueToken({
        role: 'member',
        sessionId: session.id,
        taskId: task.id,
        subtaskId: subtask.id,
      })
      const request = {
        sessionId: session.id,
        taskId: task.id,
        subtaskId: subtask.id,
        provider: role.provider,
        model: role.model,
        cwd,
        access: role.access,
        systemPrompt: composeMemberSystemPrompt({
          task,
          subtask,
          cwd,
          template: role.promptTemplate,
        }),
        mcpServer: this.bridge.launchSpec(token),
        env: { ...this.deps.memberEnv },
      }
      let handle: Awaited<ReturnType<MemberRuntime['startSession']>> | null = null
      if (resumeId) {
        try {
          handle = await this.members.startSession({
            ...request,
            resumeProviderSessionId: resumeId,
          })
        } catch (error) {
          if (this.shuttingDown) throw error
          this.log.warn('membro não retomou a conversa; abrindo conversa nova', {
            subtaskId: subtask.id,
            providerSessionId: resumeId,
            error: errorMessage(error),
          })
        }
      }
      const resumed = handle !== null
      if (handle) {
        prompt = composeMemberResumePrompt(answer, task.worktreePath !== null)
      } else {
        handle = await this.members.startSession({ ...request, resumeProviderSessionId: null })
        prompt = composeMemberReopenPrompt({
          subtask,
          progress: this.memberProgress(subtask.id),
          answer,
        })
      }
      this.startingMembers.delete(session.id)
      if (this.shuttingDown) return
      if (isFinalSubtaskState(this.tasks.getSubtask(subtask.id).state)) {
        // Cancelada enquanto abria.
        await this.closeMember(session.id)
        return
      }
      this.tasks.updateSession(session.id, {
        providerSessionId: handle.providerSessionId,
        pid: handle.pid,
        status: 'running',
      })
      this.log.info('membro reaberto', {
        subtaskId: subtask.id,
        sessionId: session.id,
        resumed,
      })
    } catch (error) {
      this.failMemberStart(subtask, session, role, error)
      return
    }
    await this.runTurn(session.id, subtask.id, author, prompt)
  }

  /** O que o membro anterior ja relatou: texto final do ultimo turno ou a ultima mensagem dele. */
  private memberProgress(subtaskId: SubtaskId): string {
    const detail = this.tasks.getSubtaskDetail(subtaskId)
    const lastTurnText = [...detail.turns].reverse().find((t) => t.finalText?.trim())?.finalText
    if (lastTurnText?.trim()) return lastTurnText
    const lastMessage = [...detail.messages].reverse().find((m) => m.author === 'member')
    return (
      lastMessage?.parts
        .map((p) => (p.kind === 'text' ? p.text : ''))
        .join('\n')
        .trim() ?? ''
    )
  }

  /** Membro que nao abriu (ou nao reabriu): failed / spawn_failed e aviso ao Lider. */
  private failMemberStart(
    subtask: Subtask,
    session: Session | null,
    role: Role | null,
    error: unknown,
  ): void {
    if (session) {
      this.startingMembers.delete(session.id)
      this.bridge.revokeSession(session.id)
    }
    if (this.shuttingDown) return
    const message = errorMessage(error)
    this.log.warn('membro não abriu', { subtaskId: subtask.id, error: message })
    this.safely('marcar membro que não abriu', () => {
      if (session) this.tasks.endSession(session.id, { reason: 'spawn_failed', exitCode: null })
      const current = this.tasks.getSubtask(subtask.id)
      if (isFinalSubtaskState(current.state)) return
      this.tasks.transitionSubtask(subtask.id, 'failed', {
        failureCode: 'spawn_failed',
        statusMessage: `bloqueado: membro não abriu (${message.slice(0, 300)})`,
      })
      this.notifyLeader(
        subtask.taskId,
        composeSpawnFailureNotice(subtask, role?.name ?? subtask.roleId, message),
        subtask.id,
      )
    })
  }

  private async startMember(subtask: Subtask): Promise<void> {
    let session: Session | null = null
    let role: Role | null = null
    try {
      role = this.tasks.getRole(subtask.roleId)
      const task = this.tasks.getTask(subtask.taskId)
      const project = this.tasks.getProject(task.projectId)
      const cwd = task.worktreePath ?? project.rootPath
      session = this.tasks.openSession({
        taskId: task.id,
        subtaskId: subtask.id,
        roleId: role.id,
        kind: 'member-acp',
        provider: role.provider,
        model: role.model,
        cwd,
        providerSessionId: null,
      })
      this.startingMembers.add(session.id)
      this.tasks.attachSubtaskSession(subtask.id, session.id)
      const token = this.bridge.issueToken({
        role: 'member',
        sessionId: session.id,
        taskId: task.id,
        subtaskId: subtask.id,
      })
      const handle = await this.members.startSession({
        sessionId: session.id,
        taskId: task.id,
        subtaskId: subtask.id,
        provider: role.provider,
        model: role.model,
        cwd,
        access: role.access,
        systemPrompt: composeMemberSystemPrompt({
          task,
          subtask,
          cwd,
          template: role.promptTemplate,
        }),
        mcpServer: this.bridge.launchSpec(token),
        env: { ...this.deps.memberEnv },
        resumeProviderSessionId: null,
      })
      this.startingMembers.delete(session.id)
      if (this.shuttingDown) return
      if (isFinalSubtaskState(this.tasks.getSubtask(subtask.id).state)) {
        // Cancelada enquanto abria.
        await this.closeMember(session.id)
        return
      }
      this.tasks.updateSession(session.id, {
        providerSessionId: handle.providerSessionId,
        pid: handle.pid,
        status: 'running',
      })
      this.tasks.transitionSubtask(subtask.id, 'working')
    } catch (error) {
      this.failMemberStart(subtask, session, role, error)
      return
    }
    const references = subtask.referenceTaskIds.map((id) => this.tasks.getSubtask(id))
    await this.runTurn(
      session.id,
      subtask.id,
      'leader',
      composeMemberFirstPrompt(subtask, references),
    )
  }

  /** Um turno do membro: startTurn -> prompt -> finishTurn -> fecha se final. */
  private async runTurn(
    sessionId: SessionId,
    subtaskId: SubtaskId,
    author: 'leader' | 'user',
    text: string,
  ): Promise<void> {
    let turnId: string
    try {
      turnId = this.tasks.startTurn({
        sessionId,
        subtaskId,
        author,
        parts: [{ kind: 'text', text }],
      }).id
    } catch (error) {
      this.log.error('turno não começou', { subtaskId, error: errorMessage(error) })
      return
    }
    const startedAt = Date.now()
    let result: TurnResult
    try {
      result = await this.members.prompt(sessionId, { turnId, text })
    } catch (error) {
      result = {
        turnId,
        sessionId,
        outcome: {
          kind: 'error',
          error: { code: 'session_closed', message: errorMessage(error) },
        },
        finalText: '',
        deliveries: [],
        startedAt,
        endedAt: Date.now(),
      }
    }
    // Desligando: o turno fica aberto no banco e a recuperacao decide na proxima partida.
    if (this.shuttingDown) return
    const outcome = this.safely('fechar turno', () => this.tasks.finishTurn(result))
    if (!outcome) return
    if (isFinalSubtaskState(outcome.subtask.state)) await this.closeMember(sessionId)
  }

  private async closeMember(sessionId: SessionId): Promise<void> {
    this.closingMembers.add(sessionId)
    try {
      await this.members.close(sessionId)
    } finally {
      this.bridge.revokeSession(sessionId)
      if (!this.shuttingDown) {
        this.safely('encerrar sessão do membro', () =>
          this.tasks.endSession(sessionId, { reason: 'closed', exitCode: null }),
        )
      }
    }
  }

  private onMemberExit(sessionId: SessionId, exitCode: number | null): void {
    if (this.shuttingDown) return
    // Saida durante a partida (ex: session/load recusado): quem abriu decide (tenta conversa
    // nova ou marca spawn_failed). Sem isso a subtarefa viraria "processo morreu".
    if (this.startingMembers.has(sessionId)) return
    this.bridge.revokeSession(sessionId)
    const closing = this.closingMembers.delete(sessionId)
    this.safely('encerrar membro que saiu', () => {
      const session = this.tasks.getSession(sessionId)
      this.tasks.endSession(sessionId, {
        reason: closing ? 'closed' : exitCode === 0 ? 'exited' : 'process_died',
        exitCode,
      })
      // Com turno aberto quem fecha e o runTurn (o prompt resolve com process_exited).
      if (closing || session.activeTurnId !== null || !session.subtaskId) return
      const subtask = this.tasks.getSubtask(session.subtaskId)
      if (isFinalSubtaskState(subtask.state) || subtask.state === 'submitted') return
      this.tasks.transitionSubtask(subtask.id, 'failed', { failureCode: 'process_exited' })
      this.notifyLeader(
        subtask.taskId,
        composeMemberStoppedNotice(subtask, this.findRole(subtask.roleId)?.name ?? subtask.roleId),
        subtask.id,
      )
    })
  }

  // -------------------------------------------------------------------------
  // Perguntas ao usuario
  // -------------------------------------------------------------------------

  async answerUserQuestion(
    questionId: QuestionId,
    answers: QuestionAnswer[],
  ): Promise<UserQuestion> {
    const question = this.tasks.answerQuestion(questionId, answers)
    this.notifyLeader(question.taskId, composeQuestionNotice(question))
    return question
  }

  async dismissUserQuestion(questionId: QuestionId): Promise<UserQuestion> {
    const question = this.tasks.dismissQuestion(questionId)
    this.notifyLeader(question.taskId, composeQuestionNotice(question))
    return question
  }

  // -------------------------------------------------------------------------
  // Partida e desligamento
  // -------------------------------------------------------------------------

  /**
   * Fecha o que nao voltou (subtarefas ficam paradas esperando o Lider) e reabre cada
   * Lider que estava aberto com --resume / resume, em segundo plano.
   */
  async recoverOnStartup(): Promise<void> {
    await this.recover()
  }

  /** recoverOnStartup com o relatorio (o composition root registra os numeros). */
  async recover(): Promise<RecoveryReport> {
    const report = this.tasks.recoverAfterRestart({
      survivingSessionIds: new Set(),
      // Um aviso por subtarefa parada, na fila duravel e na mesma transacao.
      composeLostNotice: (subtask) =>
        composeSessionLostNotice(subtask, this.findRole(subtask.roleId)?.name ?? subtask.roleId),
    })
    const pausedTaskIds = new Set(report.pausedSubtasks.map((s) => s.taskId))
    const interrupted = new Set(report.interruptedLeaderTaskIds)
    for (const leader of report.leadersToResume) {
      // Lider pty: o transcript da sessao anterior diz se parou no meio do turno (ACP ja vem no relatorio).
      if (
        leader.kind === 'leader-pty' &&
        leader.providerSessionId &&
        !interrupted.has(leader.taskId)
      ) {
        const midTurn = await this.leader
          .wasMidTurn({
            provider: leader.provider,
            providerSessionId: leader.providerSessionId,
            cwd: leader.cwd,
          })
          .catch(() => false)
        if (midTurn) interrupted.add(leader.taskId)
      }
      if (interrupted.has(leader.taskId)) {
        // Interrompido: aviso proprio (tambem com subtarefa parada) e um wake quando ficar ocioso.
        this.notifyLeader(leader.taskId, composeLeaderInterruptedNotice())
        this.deps.leaderNotices.markLeaderInterrupted?.(leader.taskId)
      } else if (!pausedTaskIds.has(leader.taskId) && leader.kind !== 'leader-acp') {
        // Tarefa com subtarefa parada ja tem um aviso por subtarefa; as demais ganham o de reinicio.
        // Líder ACP ocioso volta com session/load sem turno: o aviso seria um turno pago por tarefa.
        this.notifyLeader(leader.taskId, composeLeaderResumedNotice())
      }
      this.track(
        this.ensureLeader(leader.taskId).catch((error: unknown) =>
          this.log.warn('Líder não voltou com --resume', {
            taskId: leader.taskId,
            error: errorMessage(error),
          }),
        ),
      )
    }
    return { ...report, interruptedLeaderTaskIds: [...interrupted] }
  }

  /**
   * Mata membros e Lideres sem gravar fim de sessao nem fechar turno: a proxima partida
   * recupera (C3) e reabre os Lideres com --resume.
   */
  async shutdown(): Promise<void> {
    if (this.shuttingDown) return
    this.shuttingDown = true
    this.toolHandler.dispose()
    for (const ptyId of this.leaderPtys.values()) {
      if (this.ptyHost.isAlive(ptyId)) this.ptyHost.kill(ptyId, 'SIGTERM')
    }
    // Sem encerrar a sessao no banco: a recuperacao retoma o Lider ACP com session/load.
    await Promise.all([this.members.dispose(), this.deps.leaderAgents?.dispose()])
    await this.idle()
    for (const off of this.unsubscribers.splice(0)) off()
  }

  /** Espera o trabalho em segundo plano (abrir membro, turnos, avisos). Para testes e desligar. */
  async idle(): Promise<void> {
    while (this.inflight.size > 0) {
      await Promise.allSettled([...this.inflight])
    }
  }

  // -------------------------------------------------------------------------
  // Utilidades
  // -------------------------------------------------------------------------

  private isSessionAlive(session: Session): boolean {
    if (session.kind === 'leader-acp') return !!this.deps.leaderAgents?.isAlive(session.id)
    if (session.kind === 'leader-pty') {
      const ptyId = this.leaderPtys.get(session.id)
      return !!ptyId && this.ptyHost.isAlive(ptyId)
    }
    return this.startingMembers.has(session.id) || this.members.isAlive(session.id)
  }

  private findRole(roleId: RoleId | null): Role | null {
    if (!roleId) return null
    try {
      return this.tasks.getRole(roleId)
    } catch {
      return null
    }
  }

  private assertRunning(): void {
    if (this.shuttingDown) throw new DomainError('unavailable', 'o app está fechando')
  }

  private track(promise: Promise<unknown>): void {
    const tracked = promise.catch((error: unknown) =>
      this.log.error('tarefa em segundo plano falhou', { error: errorMessage(error) }),
    )
    this.inflight.add(tracked)
    void tracked.finally(() => this.inflight.delete(tracked))
  }

  private safely<T>(what: string, fn: () => T): T | null {
    try {
      return fn()
    } catch (error) {
      this.log.error(`falha ao ${what}`, { error: errorMessage(error) })
      return null
    }
  }
}

/** Texto da linha de pilha (tasks.stackInfo e aviso ao Lider). */
function describeStack(base: string, defaultBranch: string, state: StackState): string {
  if (state === 'na_main')
    return `A branch ${base} entrou na ${defaultBranch}. Use Mover para a ${defaultBranch}.`
  if (state === 'sumiu')
    return `A branch ${base} não existe mais. Use Mover para a ${defaultBranch}.`
  return `Em cima de ${base}.`
}

/** Texto da mensagem para a caixa de envio: sem a linha "Anexos: ..." nem os avisos do app. */
function rewindBoxText(text: string): string {
  const parts = text.split('\n\n').filter((p) => !p.startsWith('[eclipse]'))
  if (parts.at(-1)?.startsWith('Anexos: ')) parts.pop()
  return parts.join('\n\n')
}

/**
 * Texto e blocos do prompt de um lote de avisos. O texto tambem vira a atividade 'prompt' do chat
 * (com os nomes dos anexos). Anexo que sumiu vira uma linha de texto e nao trava a fila.
 */
function composeLeaderPromptBlocks(notices: readonly LeaderNotice[]): {
  text: string
  blocks: PromptBlock[]
} {
  const lines = notices.map((n) => n.text).filter((t) => t.length > 0)
  const names: string[] = []
  const blocks: PromptBlock[] = []
  for (const attachment of notices.flatMap((n) => n.attachments)) {
    names.push(attachment.name)
    try {
      if (!existsSync(attachment.path)) throw new Error('sumiu')
      blocks.push(
        IMAGE_MIME_TYPES.has(attachment.mimeType)
          ? {
              type: 'image',
              data: readFileSync(attachment.path).toString('base64'),
              mimeType: attachment.mimeType,
            }
          : {
              type: 'resource_link',
              uri: pathToFileURL(attachment.path).href,
              name: attachment.name,
              ...(attachment.mimeType ? { mimeType: attachment.mimeType } : {}),
            },
      )
    } catch {
      lines.push(`(anexo não encontrado: ${attachment.name})`)
    }
  }
  if (names.length > 0) lines.push(`Anexos: ${names.join(', ')}`)
  return { text: lines.join('\n\n'), blocks }
}
