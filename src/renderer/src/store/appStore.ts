/**
 * Store da tela. So le e pede operacoes ao main pelo contrato de src/shared/ipc.ts.
 *
 * Invariantes:
 *   S1. A tela nunca decide estado de dominio. Ela so substitui entidades inteiras
 *       que chegam do main (resposta de comando ou evento domain.event).
 *   S2. Evento com revision <= a ultima vista e descartado (chegou fora de ordem).
 *   S3. Atividade nao repete: a chave e sessionId + seq.
 *
 * Estado so da tela (derivado, nao duravel): projeto aberto, selecao, aba do meio,
 * tarefas expandidas.
 */
import type {
  ActivityEvent,
  DomainEvent,
  DomainEventEnvelope,
  LeaderActivityEvent,
  Project,
  Role,
  Session,
  Shortcut,
  Subtask,
  Task,
  TaskStatusDefinition,
  UserQuestion,
} from '@shared/domain'
import {
  TASK_WORKFLOW_STATUSES,
  type CustomStatusBehavior,
  type TaskWorkflowStatus,
} from '@shared/domain'
import type { BrainStatus } from '@shared/brain'
import type { WallSnapshot } from '@shared/wall'
import type { AgentLimitSettings, LeaderMode } from '@shared/ports'
import type {
  EclipseApi,
  IpcCommandChannel,
  IpcCommandOutput,
  IpcCommandRequest,
  LeaderCommandInfo,
  LeaderContextUsage,
  LeaderQueueItem,
  LeaderRewindFiles,
  PickedFolder,
  ProjectsSummary,
  SubtaskDetail,
  TaskTerminal,
  UpdateCheck,
  UpdateState,
  UserNotice,
  WhatsNew,
} from '@shared/ipc'
import { upsertById } from './format'
import type { RoleFields } from './team'
import { stopReason, stopTransitions } from './running'
import type { RunningTask } from '@shared/running'
import { mergeLeaderEvents, prepareLeaderAttachments, reduceImageWithCanvas } from './leaderChat'
import { isRemote } from '../remote'
import { DEFAULT_STATUS_DEFS } from './statusDefs'
import { readFollowStatuses, saveFollowStatuses, toggleFollowStatus } from './followMenu'
import { isMotion, isStyle, type Motion, type Style } from '../brain/looks'
import { readPref, savePref } from '../brain/prefs'
import { isShape, type Shape } from '../brain/shapes'

/** Máximo de avisos (toast) na tela ao mesmo tempo. */
export const MAX_TOASTS = 3

/** Efeito do cérebro (pequeno e grande). As chaves eclipse.brain.* já existiam na barra antiga. */
export interface BrainLook {
  shape: Shape
  motion: Motion
  style: Style
  twinkle: boolean
}

const isFlag = (v: unknown): v is '1' | '0' => v === '1' || v === '0'

export const defaultBrainLook: BrainLook = {
  shape: 'rodizio',
  motion: 'parado',
  style: 'tipo',
  twinkle: false,
}

function readBrainLook(): BrainLook {
  return {
    shape: readPref('eclipse.brain.shape', isShape, defaultBrainLook.shape),
    motion: readPref('eclipse.brain.motion', isMotion, defaultBrainLook.motion),
    style: readPref('eclipse.brain.style', isStyle, defaultBrainLook.style),
    twinkle: readPref('eclipse.brain.twinkle', isFlag, '0') === '1',
  }
}

/** Coluna visivel no layout de celular. */
export type MobileCol = 'tasks' | 'middle' | 'subtasks'

export type MidTab = 'overview' | 'leader' | 'delivery' | 'activity' | 'terminal' | 'review'

export interface AppState {
  status: 'loading' | 'ready'
  /** Ultimo erro de comando, para a faixa de aviso. */
  error: string | null
  projects: Project[]
  projectId: string | null
  roles: Record<string, Role>
  tasks: Task[]
  subtasks: Record<string, Subtask[]>
  questions: UserQuestion[]
  /** Definicoes de status (nome, cor, personalizados), na ordem da tela. Vem do main. */
  statusDefs: TaskStatusDefinition[]
  selectedTaskId: string | null
  selectedSubtaskId: string | null
  midTab: MidTab
  /** Terminais da aba Terminal por tarefa; o main manda a lista inteira a cada mudanca. */
  terminals: Record<string, TaskTerminal[]>
  /** Atalhos por projeto carregado: os do projeto mais os globais, na ordem de position. */
  shortcuts: Record<string, Shortcut[]>
  /** Terminal em foco na faixa interna, por tarefa (id). */
  selectedTerminal: Record<string, string | null>
  /** Coluna visivel no celular; no desktop nao muda nada. */
  mobileCol: MobileCol
  /** Cerebro grande aberto no painel do meio (so um motor WebGL por vez). */
  brainOpen: boolean
  /** Parede (todos os projetos) aberta no painel do meio. */
  wallOpen: boolean
  settingsOpen: boolean
  /** Página Time aberta (ocupa o meio e a direita, como Configurações; uma por vez). */
  teamOpen: boolean
  /** A página aberta (Time ou Configurações) tem alteração não salva. */
  unsaved: boolean
  /** Uma saída da página espera a resposta de "Descartar alterações?". */
  leaveAsk: boolean
  update: UpdateState
  /** Versão em uso (app.info); null até carregar. */
  appVersion: string | null
  /** Notas da versao atual ainda nao vistas; a janela abre enquanto houver. */
  whatsNew: WhatsNew | null
  /** Avisos na tela (toast), do mais antigo ao mais novo. */
  notices: UserNotice[]
  /** "Rodando agora": tarefas ativas de todos os projetos (vem do main). */
  running: RunningTask[]
  /** Ids das tarefas com estrela; so neste aparelho. */
  watched: string[]
  /** Status do menu Seguir; null = padrao. So neste aparelho. */
  followStatuses: string[] | null
  brainLook: BrainLook
  expanded: Record<string, boolean>
  details: Record<string, SubtaskDetail>
  activity: Record<string, ActivityEvent[]>
  /** Atividade do Lider ACP por tarefa, ordenada por id. */
  leaderActivity: Record<string, LeaderActivityEvent[]>
  /** Comandos com / que o Lider anunciou, por tarefa. */
  leaderCommands: Record<string, LeaderCommandInfo[]>
  leaderContext: Record<string, LeaderContextUsage | null>
  /** Mensagens do usuario na fila do Lider (vem do main), por tarefa. */
  leaderQueue: Record<string, LeaderQueueItem[]>
  /** Texto devolvido por "Voltar para cá", à espera da caixa de envio da tarefa (por tarefa). */
  rewindDrafts: Record<string, { text: string; hadFiles: boolean }>
  /** Rewind em andamento (eventId) e último erro, por tarefa: a tela pode desmontar e voltar. */
  rewindState: Record<string, { eventId: number | null; error: string | null }>
  lastRevision: number
}

export const initialState: AppState = {
  status: 'loading',
  error: null,
  projects: [],
  projectId: null,
  roles: {},
  tasks: [],
  subtasks: {},
  questions: [],
  statusDefs: DEFAULT_STATUS_DEFS,
  selectedTaskId: null,
  selectedSubtaskId: null,
  midTab: 'leader',
  terminals: {},
  shortcuts: {},
  selectedTerminal: {},
  mobileCol: 'tasks',
  brainOpen: false,
  wallOpen: false,
  settingsOpen: false,
  teamOpen: false,
  unsaved: false,
  leaveAsk: false,
  update: { status: 'idle', version: null },
  appVersion: null,
  whatsNew: null,
  notices: [],
  running: [],
  watched: [],
  followStatuses: null,
  brainLook: defaultBrainLook,
  expanded: {},
  details: {},
  activity: {},
  leaderActivity: {},
  leaderCommands: {},
  leaderContext: {},
  leaderQueue: {},
  rewindDrafts: {},
  rewindState: {},
  lastRevision: 0,
}

const PROJECT_KEY = 'eclipse.projectId'
const WATCHED_KEY = 'eclipse.watchedTasks'
const RUNNING_DEBOUNCE_MS = 300

function readWatched(): string[] {
  try {
    const parsed: unknown = JSON.parse(globalThis.localStorage?.getItem(WATCHED_KEY) ?? 'null')
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function saveWatched(ids: string[]): void {
  try {
    globalThis.localStorage?.setItem(WATCHED_KEY, JSON.stringify(ids))
  } catch {
    // armazenamento indisponivel: so perde a lembranca das estrelas
  }
}
const ACTIVITY_PAGE = 500

function readSavedProject(): string | null {
  try {
    return globalThis.localStorage?.getItem(PROJECT_KEY) ?? null
  } catch {
    return null
  }
}

function saveProject(id: string | null): void {
  try {
    if (id === null) globalThis.localStorage?.removeItem(PROJECT_KEY)
    else globalThis.localStorage?.setItem(PROJECT_KEY, id)
  } catch {
    // armazenamento indisponivel: so perde a lembranca do projeto
  }
}

const lastTaskKey = (projectId: string): string => `eclipse.lastTask.${projectId}`

function readLastTask(projectId: string): string | null {
  try {
    return globalThis.localStorage?.getItem(lastTaskKey(projectId)) ?? null
  } catch {
    return null
  }
}

function saveLastTask(projectId: string | null, taskId: string): void {
  if (projectId === null) return
  try {
    globalThis.localStorage?.setItem(lastTaskKey(projectId), taskId)
  } catch {
    // armazenamento indisponivel: so perde a lembranca da tarefa
  }
}

export class CommandError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'CommandError'
  }
}

export interface CreateTaskInput {
  title: string
  description?: string
  kind: 'team' | 'solo'
  soloProvider?: 'claude' | 'codex'
  useWorktree: boolean
  baseBranch?: string
}

export class AppStore {
  private state: AppState = initialState
  private readonly listeners = new Set<() => void>()
  /** Último chat de cada tarefa (subtarefa ou null = Líder); só em memória. */
  private readonly lastChat = new Map<string, string | null>()
  private unsubscribe: (() => void) | null = null
  private unsubscribeUpdate: (() => void) | null = null
  private unsubscribeTerminals: (() => void) | null = null
  private readonly ensuring = new Set<string>()
  private unsubscribeNotices: (() => void)[] = []
  private runningTimer: ReturnType<typeof setTimeout> | null = null
  /** null ate a primeira carga: ela nao gera aviso. */
  private runningPrev: RunningTask[] | null = null

  constructor(readonly api: EclipseApi) {
    this.state = {
      ...initialState,
      brainLook: readBrainLook(),
      watched: readWatched(),
      followStatuses: readFollowStatuses(),
    }
  }

  // -- assinatura (useSyncExternalStore) -------------------------------------

  getState = (): AppState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private set(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)): void {
    const delta = typeof patch === 'function' ? patch(this.state) : patch
    this.state = { ...this.state, ...delta }
    for (const l of this.listeners) l()
  }

  /** Chama o main e devolve o valor, ou lanca CommandError. Nunca engole erro. */
  async call<C extends IpcCommandChannel>(
    channel: C,
    input: IpcCommandRequest<C>,
  ): Promise<IpcCommandOutput<C>> {
    const result = await this.api.invoke(channel, input)
    if (!result.ok) throw new CommandError(result.error.code, result.error.message)
    return result.value
  }

  private async guard<T>(work: () => Promise<T>): Promise<T | undefined> {
    try {
      return await work()
    } catch (error) {
      this.set({ error: error instanceof Error ? error.message : String(error) })
      return undefined
    }
  }

  clearError(): void {
    this.set({ error: null })
  }

  // -- ciclo de vida ----------------------------------------------------------

  async start(): Promise<void> {
    if (this.unsubscribe === null) {
      this.unsubscribe = this.api.on('domain.event', (envelope) => this.applyEnvelope(envelope))
    }
    if (this.unsubscribeTerminals === null) {
      this.unsubscribeTerminals = this.api.on('taskTerminals.changed', ({ taskId, terminals }) =>
        this.applyTerminals(taskId, terminals),
      )
    }
    if (this.unsubscribeUpdate === null) {
      this.unsubscribeUpdate = this.api.on('update.state', (update) => this.set({ update }))
    }
    if (this.unsubscribeNotices.length === 0) {
      this.unsubscribeNotices = [
        this.api.on('notice.created', (notice) =>
          this.set((s) => ({
            notices: [...s.notices.filter((n) => n.id !== notice.id), notice].slice(-MAX_TOASTS),
          })),
        ),
        this.api.on('notice.open', ({ taskId, projectId }) => {
          void this.goToTask(projectId, taskId)
        }),
        this.api.on('leader.activity', () => this.scheduleRunning()),
        this.api.on('leader.queue', ({ taskId }) => void this.loadLeaderQueue(taskId)),
        this.api.on('leader.context', ({ taskId, used, size }) =>
          this.set((s) => ({ leaderContext: { ...s.leaderContext, [taskId]: { used, size } } })),
        ),
      ]
    }
    void this.reloadStatusDefs()
    void this.loadRunning()
    // Aviso de versao nao pode travar a partida: falha aqui so some em silencio.
    void Promise.all([this.call('update.state', {}), this.call('app.whatsNew', {})])
      .then(([update, whatsNew]) => this.set({ update, whatsNew }))
      .catch(() => undefined)
    void this.call('app.info', {})
      .then((info) => this.set({ appVersion: info.version }))
      .catch(() => undefined)
    await this.guard(async () => {
      const projects = await this.call('projects.list', {})
      const saved = readSavedProject()
      const projectId = projects.find((p) => p.id === saved)?.id ?? projects[0]?.id ?? null
      this.set({ projects })
      await this.loadProject(projectId)
    })
    this.set({ status: 'ready' })
  }

  stop(): void {
    this.unsubscribe?.()
    this.unsubscribe = null
    this.unsubscribeTerminals?.()
    this.unsubscribeTerminals = null
    this.unsubscribeUpdate?.()
    this.unsubscribeUpdate = null
    for (const off of this.unsubscribeNotices) off()
    this.unsubscribeNotices = []
    if (this.runningTimer !== null) clearTimeout(this.runningTimer)
    this.runningTimer = null
  }

  dismissNotice(id: string): void {
    this.set((s) => ({ notices: s.notices.filter((n) => n.id !== id) }))
  }

  /** Clique no aviso: fecha o toast e abre a tarefa (troca de projeto se precisar). */
  async openNotice(notice: UserNotice): Promise<void> {
    this.dismissNotice(notice.id)
    await this.goToTask(notice.projectId, notice.taskId)
  }

  /** Abre a tarefa no projeto certo (troca de projeto se precisar). */
  async goToTask(projectId: string, taskId: string): Promise<void> {
    if (this.leaveGuard(() => void this.goToTask(projectId, taskId))) return
    if (this.state.projectId !== projectId) await this.loadProject(projectId)
    if (this.state.tasks.some((t) => t.id === taskId)) this.selectTask(taskId, false)
  }

  /** Carrega o bloco "Seguindo". Falha mantem a lista anterior em silencio. */
  async loadRunning(): Promise<void> {
    try {
      const watched = this.state.watched
      const running = await this.call('tasks.running', { watchedIds: watched })
      // Seguida que nao volta (arquivada ou apagada) sai da lista e do localStorage.
      const gone = watched.filter((id) => !running.some((t) => t.taskId === id))
      if (gone.length > 0) {
        const kept = this.state.watched.filter((id) => !gone.includes(id))
        saveWatched(kept)
        this.set({ watched: kept })
      }
      const prev = this.runningPrev
      this.runningPrev = running
      this.set({ running })
      for (const t of stopTransitions(prev, running, this.state.watched)) {
        const notice: UserNotice = {
          id: `running:${t.taskId}:${Date.now()}`,
          taskId: t.taskId,
          taskName: t.taskName,
          projectId: t.projectId,
          projectName: t.projectName,
          text: stopReason(t) ?? '',
          createdAt: Date.now(),
        }
        this.set((s) => ({ notices: [...s.notices, notice].slice(-MAX_TOASTS) }))
      }
    } catch {
      // o proximo evento tenta de novo
    }
  }

  private scheduleRunning(): void {
    if (this.runningTimer !== null) clearTimeout(this.runningTimer)
    this.runningTimer = setTimeout(() => {
      this.runningTimer = null
      void this.loadRunning()
    }, RUNNING_DEBOUNCE_MS)
  }

  /** Liga ou desliga o seguir da tarefa e recarrega a lista com os ids novos. */
  /** Liga ou desliga um status no menu Seguir; vale na hora. */
  toggleFollowStatus(key: string): void {
    const next = toggleFollowStatus(this.state.followStatuses, key, this.state.statusDefs)
    saveFollowStatuses(next)
    this.set({ followStatuses: next })
  }

  toggleWatch(taskId: string): void {
    const cur = this.state.watched
    const watched = cur.includes(taskId) ? cur.filter((id) => id !== taskId) : [...cur, taskId]
    saveWatched(watched)
    this.set({ watched })
    void this.loadRunning()
  }

  /** Fecha o app e instala a versao baixada (quem confirma com o usuario e a tela). */
  async installUpdate(): Promise<void> {
    await this.guard(() => this.call('update.install', {}))
  }

  /** Procura versão nova na hora. Erro sobe para a página. */
  checkUpdate(): Promise<UpdateCheck> {
    return this.call('update.check', {})
  }

  /** "Entendi": fecha a janela e grava a versao como vista. */
  async dismissWhatsNew(): Promise<void> {
    this.set({ whatsNew: null })
    await this.guard(() => this.call('app.whatsNewSeen', {}))
  }

  /** Troca de projeto pedida pela pessoa: com alteração não salva, pergunta antes. */
  async openProject(projectId: string | null): Promise<void> {
    // Só o Time depende do projeto; Configurações fica aberta e mantém a alteração.
    if (this.state.teamOpen && this.leaveGuard(() => void this.openProject(projectId))) return
    await this.loadProject(projectId)
  }

  private async loadProject(projectId: string | null): Promise<void> {
    saveProject(projectId)
    this.set({
      projectId,
      roles: {},
      tasks: [],
      subtasks: {},
      questions: [],
      selectedTaskId: null,
      selectedSubtaskId: null,
      midTab: 'leader',
      details: {},
      activity: {},
    })
    if (projectId === null) return
    await this.guard(async () => {
      const [roles, tasks, questions, shortcuts] = await Promise.all([
        this.call('roles.list', { projectId }),
        // Arquivadas entram para o grupo "Lançado" (recolhido por padrao na lista).
        this.call('tasks.list', { projectId, includeArchived: true }),
        this.call('questions.list', { projectId }),
        this.call('shortcuts.list', { projectId }),
      ])
      const subtaskLists = await Promise.all(
        tasks.map((t) => this.call('subtasks.list', { taskId: t.id })),
      )
      if (this.state.projectId !== projectId) return
      const subtasks: Record<string, Subtask[]> = {}
      tasks.forEach((t, i) => {
        subtasks[t.id] = subtaskLists[i] ?? []
      })
      const open = tasks.filter((t) => t.status === 'open')
      const first = open.find((t) => t.kind === 'team') ?? open[0] ?? null
      // Ids de tarefa sao uuid globais: a ultima tarefa vista do projeto vale em qualquer status.
      const saved = readLastTask(projectId)
      const chosen = tasks.find((t) => t.id === saved) ?? first
      this.set((s) => ({
        roles: Object.fromEntries(roles.map((r) => [r.id, r])),
        tasks,
        subtasks,
        questions,
        shortcuts: { ...s.shortcuts, [projectId]: shortcuts },
        selectedTaskId: s.selectedTaskId ?? chosen?.id ?? null,
        expanded: chosen ? { ...s.expanded, [chosen.id]: true } : s.expanded,
      }))
      // So restaura o chat se a tarefa escolhida ficou selecionada (clique durante a carga vence).
      const sel = this.state.selectedTaskId
      const last = sel ? this.lastChat.get(sel) : null
      if (sel === chosen?.id && last && subtasks[sel]?.some((x) => x.id === last)) {
        await this.selectSubtask(last)
      }
    })
  }

  /** Abre o explorador de pastas do sistema. Cancelar devolve null. */
  async pickProjectFolder(): Promise<PickedFolder | null> {
    return (await this.guard(() => this.call('projects.pickFolder', {}))) ?? null
  }

  /** Abre o explorador para a pasta das worktrees. Cancelar devolve null. */
  async pickWorktreesFolder(): Promise<string | null> {
    return (await this.guard(() => this.call('projects.pickWorktreesFolder', {})))?.path ?? null
  }

  /** Retrato da Parede. Falha passa em silencio: o proximo ciclo tenta de novo. */
  async loadWallSnapshot(): Promise<WallSnapshot | null> {
    try {
      return await this.call('wall.snapshot', {})
    } catch {
      return null
    }
  }

  /** Contadores de cada projeto para o seletor do topo. Erro vai para a faixa e devolve null. */
  async loadProjectsSummary(): Promise<ProjectsSummary | null> {
    // Relista os projetos junto: projeto criado por fora (CLI, outro processo) aparece
    // no seletor sem reiniciar o app.
    return (
      (await this.guard(async () => {
        const [projects, summary] = await Promise.all([
          this.call('projects.list', {}),
          this.call('projects.summary', {}),
        ])
        this.set({ projects })
        return summary
      })) ?? null
    )
  }

  /** Limites de agentes. Erro sobe para o modal (nao vai para a faixa global). */
  loadAgentLimits(): Promise<AgentLimitSettings> {
    return this.call('settings.get', {})
  }

  saveAgentLimits(limits: AgentLimitSettings): Promise<AgentLimitSettings> {
    return this.call('settings.save', limits)
  }

  /** Plugin Cerebro: so "tem chave" e o final dela. Erro sobe para o modal. */
  loadBrainStatus(): Promise<BrainStatus> {
    return this.call('brain.status', {})
  }

  /** Salva a chave sbk_ ou, com null, apaga. */
  saveBrainKey(key: string | null): Promise<BrainStatus> {
    return this.call('brain.setKey', { key })
  }

  /** Devolve true se adicionou; o erro do main aparece pelo guard. */
  async addProject(
    rootPath: string,
    name?: string,
    initGit?: boolean,
    worktreesPath?: string | null,
  ): Promise<boolean> {
    return (
      (await this.guard(async () => {
        const project = await this.call('projects.add', {
          rootPath,
          ...(name && name.trim() ? { name: name.trim() } : {}),
          ...(initGit ? { initGit: true } : {}),
          ...(worktreesPath ? { worktreesPath } : {}),
        })
        this.set((s) => ({ projects: upsertById(s.projects, project) }))
        await this.loadProject(project.id)
        return true
      })) ?? false
    )
  }

  /** Devolve true se salvou; o erro do main aparece pelo guard. */
  async renameProject(
    projectId: string,
    name: string,
    colors: {
      textColor?: string | null
      bgColor?: string | null
      worktreesPath?: string | null
    } = {},
  ): Promise<boolean> {
    return (
      (await this.guard(async () => {
        const project = await this.call('projects.update', {
          projectId,
          name: name.trim(),
          ...colors,
        })
        this.set((s) => ({ projects: upsertById(s.projects, project) }))
        return true
      })) ?? false
    )
  }

  /** Ordem manual: mostra ja a ordem nova e volta a anterior se o main recusar. */
  async reorderProjects(projectIds: string[]): Promise<void> {
    const before = this.state.projects
    const byId = new Map(before.map((p) => [p.id, p]))
    this.set({ projects: projectIds.flatMap((id) => byId.get(id) ?? []) })
    const projects = await this.guard(() => this.call('projects.reorder', { projectIds }))
    this.set({ projects: projects ?? before })
  }

  /** Devolve true se excluiu; 'project.removed' tira da lista e troca de projeto. */
  async removeProject(projectId: string): Promise<boolean> {
    return (
      (await this.guard(async () => {
        await this.call('projects.remove', { projectId })
        return true
      })) ?? false
    )
  }

  // -- selecao ----------------------------------------------------------------

  /**
   * Clicar na tarefa volta o meio para o terminal do Lider. Vindo de outra tarefa, reabre o
   * último chat dela (restore=false força o Líder, ex.: pergunta do Líder).
   */
  selectTask(taskId: string, restore = true): void {
    if (this.leaveGuard(() => this.selectTask(taskId, restore))) return
    const last = this.lastChat.get(taskId)
    if (
      restore &&
      taskId !== this.state.selectedTaskId &&
      last &&
      this.state.subtasks[taskId]?.some((x) => x.id === last)
    ) {
      void this.selectSubtask(last)
      return
    }
    this.showTask(taskId)
    this.set({ settingsOpen: false, teamOpen: false }) // escolher uma tarefa volta ao Líder dela
  }

  /** Seleciona sem mexer em Configurações: a criação termina sozinha, sem clique do vings. */
  private showTask(taskId: string): void {
    this.lastChat.set(taskId, null)
    saveLastTask(this.state.projectId, taskId)
    this.set((s) => ({
      selectedTaskId: taskId,
      selectedSubtaskId: null,
      midTab: 'leader',
      mobileCol: 'middle',
      expanded: { ...s.expanded, [taskId]: true },
    }))
  }

  toggleExpanded(taskId: string): void {
    this.set((s) => ({ expanded: { ...s.expanded, [taskId]: !s.expanded[taskId] } }))
  }

  /** Clicar na subtarefa abre a entrega. */
  async selectSubtask(subtaskId: string): Promise<void> {
    if (this.leaveGuard(() => void this.selectSubtask(subtaskId))) return
    const subtask = this.findSubtask(subtaskId)
    if (subtask) {
      this.lastChat.set(subtask.taskId, subtaskId)
      saveLastTask(this.state.projectId, subtask.taskId)
    }
    this.set({
      selectedTaskId: subtask?.taskId ?? this.state.selectedTaskId,
      selectedSubtaskId: subtaskId,
      settingsOpen: false,
      teamOpen: false,
      mobileCol: 'middle',
      // Membro ainda trabalhando: abre no que ele esta fazendo. Terminou: abre na entrega.
      midTab: subtask && !isFinalOrWaiting(subtask.state) ? 'activity' : 'delivery',
    })
    await Promise.all([this.loadDetail(subtaskId), this.loadActivity(subtaskId)])
  }

  setMobileCol(col: MobileCol): void {
    this.set({ mobileCol: col })
  }

  setBrainOpen(open: boolean): void {
    this.set(open ? { brainOpen: true, wallOpen: false } : { brainOpen: false })
  }

  setWallOpen(open: boolean): void {
    this.set(open ? { wallOpen: true, brainOpen: false } : { wallOpen: false })
  }

  /** Uma ação que sai da página com alteração não salva espera a resposta da pergunta. */
  private leaveAction: (() => void) | null = null

  /** Devolve true se a ação ficou esperando a resposta (a pergunta aparece na tela). */
  private leaveGuard(action: () => void): boolean {
    if (!this.state.unsaved) return false
    this.leaveAction = action
    this.set({ leaveAsk: true })
    return true
  }

  setUnsaved(unsaved: boolean): void {
    if (this.state.unsaved === unsaved) return
    this.set(unsaved ? { unsaved } : { unsaved, leaveAsk: false })
    if (!unsaved) this.leaveAction = null
  }

  /** Descartar: a alteração se perde e a ação pedida segue. */
  confirmLeave(): void {
    const action = this.leaveAction
    this.leaveAction = null
    this.set({ unsaved: false, leaveAsk: false })
    action?.()
  }

  /** Continuar editando. */
  cancelLeave(): void {
    this.leaveAction = null
    this.set({ leaveAsk: false })
  }

  setSettingsOpen(open: boolean): void {
    if (open && this.state.settingsOpen) return
    if (this.leaveGuard(() => this.setSettingsOpen(open))) return
    this.set(open ? { settingsOpen: true, teamOpen: false } : { settingsOpen: false })
  }

  setTeamOpen(open: boolean): void {
    if (open && this.state.teamOpen) return
    if (this.leaveGuard(() => this.setTeamOpen(open))) return
    this.set(open ? { teamOpen: true, settingsOpen: false } : { teamOpen: false })
  }

  /** Cria (sem roleId) ou atualiza um papel do projeto aberto. O erro do main sobe para a ficha. */
  async saveRole(
    input: RoleFields & { roleId?: string },
    openedIn: string | null = this.state.projectId,
  ): Promise<Role> {
    const projectId = this.state.projectId
    if (projectId === null) throw new Error('Nenhum projeto aberto.')
    // A ficha foi aberta em outro projeto: gravar aqui criaria o papel no lugar errado.
    if (openedIn !== projectId) throw new Error('O projeto mudou. Abra a ficha de novo.')
    const role = await this.call('roles.save', { projectId, ...input })
    this.set((s) => ({ roles: { ...s.roles, [role.id]: role } }))
    return role
  }

  async deleteRole(roleId: string): Promise<void> {
    await this.call('roles.delete', { roleId })
    this.set((s) => {
      const roles = { ...s.roles }
      delete roles[roleId]
      return { roles }
    })
  }

  setBrainLook(patch: Partial<BrainLook>): void {
    const brainLook = { ...this.state.brainLook, ...patch }
    for (const [k, v] of Object.entries(patch)) {
      savePref(`eclipse.brain.${k}`, typeof v === 'boolean' ? (v ? '1' : '0') : String(v))
    }
    this.set({ brainLook })
  }

  setMidTab(tab: MidTab): void {
    this.set({ midTab: tab })
  }

  /** Guarda a lista do main; o foco cai no terminal que sobrou se o escolhido sumiu. */
  private applyTerminals(taskId: string, terminals: TaskTerminal[]): void {
    this.set((s) => {
      const current = s.selectedTerminal[taskId] ?? null
      const keep = terminals.some((t) => t.id === current)
      return {
        terminals: { ...s.terminals, [taskId]: terminals },
        selectedTerminal: {
          ...s.selectedTerminal,
          [taskId]: keep ? current : (terminals.at(-1)?.id ?? null),
        },
      }
    })
  }

  /** Carrega os terminais da tarefa; sem nenhum, abre um Shell (uma vez por vez). */
  async ensureTerminals(taskId: string): Promise<void> {
    if (this.ensuring.has(taskId)) return
    this.ensuring.add(taskId)
    try {
      await this.guard(async () => {
        const list = await this.call('taskTerminals.list', { taskId })
        this.applyTerminals(taskId, list)
        if (list.length === 0) await this.call('taskTerminals.open', { taskId })
      })
    } finally {
      this.ensuring.delete(taskId)
    }
  }

  /** Abre um terminal, mostra a aba Terminal e foca o novo. */
  async openTerminal(
    taskId: string,
    options: { command?: string; title?: string; shortcutId?: string } = {},
  ): Promise<TaskTerminal | null> {
    this.set({ midTab: 'terminal' })
    const terminal = await this.guard(() => this.call('taskTerminals.open', { taskId, ...options }))
    if (!terminal) return null
    this.set((s) => {
      const list = s.terminals[taskId] ?? []
      return {
        terminals: {
          ...s.terminals,
          [taskId]: list.some((t) => t.id === terminal.id) ? list : [...list, terminal],
        },
        selectedTerminal: { ...s.selectedTerminal, [taskId]: terminal.id },
      }
    })
    return terminal
  }

  async closeTerminal(taskId: string, terminalId: string): Promise<void> {
    await this.guard(() => this.call('taskTerminals.close', { taskId, terminalId }))
    this.applyTerminals(
      taskId,
      (this.state.terminals[taskId] ?? []).filter((t) => t.id !== terminalId),
    )
  }

  /** Cria (sem id) ou edita um atalho. Devolve a mensagem de erro do main, ou null se salvou. */
  async saveShortcut(input: {
    id?: string
    projectId: string | null
    name: string
    command: string
  }): Promise<string | null> {
    try {
      const sc = await this.call('shortcuts.save', input)
      this.set((s) => ({ shortcuts: mergeShortcut(s.shortcuts, sc) }))
      return null
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }

  /** Apaga o atalho; o evento shortcut.removed tira dos blocos. */
  async deleteShortcut(id: string): Promise<void> {
    await this.guard(() => this.call('shortcuts.delete', { id }))
    this.set((s) => ({
      shortcuts: Object.fromEntries(
        Object.entries(s.shortcuts).map(([k, list]) => [k, list.filter((x) => x.id !== id)]),
      ),
    }))
  }

  selectTerminal(taskId: string, terminalId: string): void {
    this.set((s) => ({ selectedTerminal: { ...s.selectedTerminal, [taskId]: terminalId } }))
  }

  findSubtask(subtaskId: string): Subtask | undefined {
    for (const list of Object.values(this.state.subtasks)) {
      const found = list.find((s) => s.id === subtaskId)
      if (found) return found
    }
    return undefined
  }

  async loadDetail(subtaskId: string): Promise<void> {
    await this.guard(async () => {
      const detail = await this.call('subtasks.detail', { subtaskId })
      this.set((s) => ({ details: { ...s.details, [subtaskId]: detail } }))
    })
  }

  /** Carrega a atividade inteira em paginas. Eventos ao vivo se juntam sem repetir (S3). */
  async loadActivity(subtaskId: string): Promise<void> {
    await this.guard(async () => {
      let afterSeq: number | undefined
      for (;;) {
        const page = await this.call('activity.list', {
          subtaskId,
          limit: ACTIVITY_PAGE,
          ...(afterSeq === undefined ? {} : { afterSeq }),
        })
        this.mergeActivity(page.events)
        if (!page.hasMore || page.lastSeq === null) break
        afterSeq = page.lastSeq
      }
    })
  }

  /** Carrega a atividade do Lider em paginas; eventos ao vivo se juntam sem repetir. */
  async loadLeaderActivity(taskId: string): Promise<boolean> {
    const ok = await this.guard(async () => {
      let afterId: number | undefined
      for (;;) {
        const page = await this.call('leader.activity', {
          taskId,
          limit: ACTIVITY_PAGE,
          ...(afterId === undefined ? {} : { afterId }),
        })
        this.mergeLeaderActivity(page.events)
        if (!page.hasMore || page.lastId === null) break
        afterId = page.lastId
      }
      return true
    })
    return ok === true
  }

  /** Troca o Lider entre chat e terminal. Devolve a sessao nova ou a mensagem do main (sem erro global). */
  async switchLeaderMode(
    taskId: string,
    mode: LeaderMode,
  ): Promise<{ session: Session } | { error: string }> {
    try {
      return { session: await this.call('leader.switchMode', { taskId, mode }) }
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }
    }
  }

  async loadLeaderCommands(taskId: string): Promise<void> {
    await this.guard(async () => {
      const commands = await this.call('leader.commands', { taskId })
      this.set((s) => ({ leaderCommands: { ...s.leaderCommands, [taskId]: commands } }))
    })
  }

  async loadLeaderContext(taskId: string): Promise<void> {
    await this.guard(async () => {
      const usage = await this.call('leader.context', { taskId })
      this.set((s) => ({ leaderContext: { ...s.leaderContext, [taskId]: usage } }))
    })
  }

  async loadLeaderQueue(taskId: string): Promise<void> {
    await this.guard(async () => {
      const queue = await this.call('leader.queue', { taskId })
      this.set((s) => ({ leaderQueue: { ...s.leaderQueue, [taskId]: queue } }))
    })
  }

  /** Edita uma mensagem da fila. Devolve a mensagem do main se falhou (sem erro global) e recarrega a fila. */
  async editQueuedMessage(taskId: string, id: number, text: string): Promise<string | null> {
    return this.queueCommand(taskId, () => this.call('leader.queueEdit', { taskId, id, text }))
  }

  async deleteQueuedMessage(taskId: string, id: number): Promise<string | null> {
    return this.queueCommand(taskId, () => this.call('leader.queueDelete', { taskId, id }))
  }

  /** Se "Voltar para cá" devolve os arquivos também; null se o main não respondeu (só a conversa segue possível). */
  async rewindInfo(taskId: string, eventId: number): Promise<LeaderRewindFiles | null> {
    try {
      return (await this.call('leader.rewindInfo', { taskId, eventId })).files
    } catch {
      return null
    }
  }

  private setRewindState(
    taskId: string,
    value: { eventId: number | null; error: string | null } | null,
  ) {
    this.set((s) => {
      const rest = { ...s.rewindState }
      if (value) rest[taskId] = value
      else delete rest[taskId]
      return { rewindState: rest }
    })
  }

  /**
   * Volta a conversa (e os arquivos, se pedido). O andamento e o erro ficam em rewindState (a
   * tela pode ter desmontado); o texto devolvido vai para rewindDrafts, e a caixa da tarefa
   * certa o recolhe quando montar. Devolve a mensagem do main se falhou, sem erro global.
   */
  async rewindLeader(
    taskId: string,
    eventId: number,
    files: boolean,
    hadFiles: boolean,
  ): Promise<string | null> {
    this.setRewindState(taskId, { eventId, error: null })
    try {
      const { text } = await this.call('leader.rewind', { taskId, eventId, files })
      this.set((s) => ({ rewindDrafts: { ...s.rewindDrafts, [taskId]: { text, hadFiles } } }))
      this.setRewindState(taskId, null)
      return null
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.setRewindState(taskId, { eventId: null, error: message })
      return message
    }
  }

  clearRewindError(taskId: string): void {
    if (this.state.rewindState[taskId]?.error) this.setRewindState(taskId, null)
  }

  /** Lê e apaga o texto devolvido: a segunda leitura dá null (o StrictMode roda o efeito duas vezes). */
  takeRewindDraft(taskId: string): { text: string; hadFiles: boolean } | null {
    const draft = this.state.rewindDrafts[taskId] ?? null
    if (!draft) return null
    this.set((s) => {
      const rest = { ...s.rewindDrafts }
      delete rest[taskId]
      return { rewindDrafts: rest }
    })
    return draft
  }

  /** A caixa desmontou com o texto devolvido ainda não enviado: guarda o que havia nela. */
  stashRewindDraft(taskId: string, text: string, hadFiles: boolean): void {
    this.set((s) => ({ rewindDrafts: { ...s.rewindDrafts, [taskId]: { text, hadFiles } } }))
  }

  async sendQueueNow(taskId: string): Promise<void> {
    await this.guard(() => this.call('leader.queueSendNow', { taskId }))
  }

  private async queueCommand(taskId: string, run: () => Promise<void>): Promise<string | null> {
    let message: string | null = null
    try {
      await run()
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    // Conflito: a mensagem ja saiu; a lista nova tira o item da tela.
    await this.loadLeaderQueue(taskId)
    return message
  }

  /** Manda a mensagem ao Lider; true se o main aceitou. */
  async sendToLeader(taskId: string, text: string, files: readonly File[] = []): Promise<boolean> {
    const ok = await this.guard(async () => {
      const attachments = await prepareLeaderAttachments(text, files, {
        remote: isRemote(),
        reduce: reduceImageWithCanvas,
      })
      await this.call('leader.send', { taskId, text, attachments })
      return true
    })
    return ok === true
  }

  async cancelLeader(taskId: string): Promise<void> {
    await this.guard(() => this.call('leader.cancel', { taskId }))
  }

  // -- comandos ---------------------------------------------------------------

  async createTask(input: CreateTaskInput): Promise<Task | undefined> {
    const projectId = this.state.projectId
    if (projectId === null) {
      this.set({ error: 'Abra um projeto antes de criar uma tarefa.' })
      return undefined
    }
    return this.guard(async () => {
      const task = await this.call('tasks.create', {
        projectId,
        title: input.title,
        ...(input.description ? { description: input.description } : {}),
        kind: input.kind,
        useWorktree: input.useWorktree,
        ...(input.kind === 'solo' && input.soloProvider
          ? { soloProvider: input.soloProvider }
          : {}),
        ...(input.baseBranch ? { baseBranch: input.baseBranch } : {}),
      })
      this.set((s) => ({
        tasks: upsertById(s.tasks, task),
        subtasks: { [task.id]: s.subtasks[task.id] ?? [], ...s.subtasks },
      }))
      this.showTask(task.id)
      return task
    })
  }

  /**
   * Status escolhido no menu do icone: chave embutida ou id de personalizado. O main decide; a
   * tela so troca pela resposta (S1).
   */
  async setTaskStatus(taskId: string, status: string): Promise<void> {
    await this.guard(async () => {
      const builtin = (TASK_WORKFLOW_STATUSES as readonly string[]).includes(status)
      const task = await this.call(
        'tasks.setStatus',
        builtin
          ? { taskId, status: status as Exclude<TaskWorkflowStatus, 'personalizado'> }
          : { taskId, customStatusId: status },
      )
      this.applyTask(task)
    })
  }

  /** Recarrega as definicoes de status. Falha deixa as atuais (a tela segue com nomes padrao). */
  async reloadStatusDefs(): Promise<void> {
    try {
      this.set({ statusDefs: await this.call('taskStatuses.list', {}) })
    } catch {
      // sem resposta do main: ficam as definicoes que ja estavam
    }
  }

  /** Criar, editar e apagar status: o erro sobe para a linha da pagina (nao vai para a faixa). */
  async createTaskStatus(
    name: string,
    color: string,
    behavior?: CustomStatusBehavior,
  ): Promise<TaskStatusDefinition> {
    const def = await this.call(
      'taskStatuses.create',
      behavior ? { name, color, behavior } : { name, color },
    )
    await this.reloadStatusDefs()
    return def
  }

  async updateTaskStatus(input: {
    id: string
    name?: string | null
    color?: string | null
    behavior?: CustomStatusBehavior
  }): Promise<TaskStatusDefinition> {
    const def = await this.call('taskStatuses.update', input)
    await this.reloadStatusDefs()
    return def
  }

  async deleteTaskStatus(id: string): Promise<void> {
    await this.call('taskStatuses.delete', { id })
    await this.reloadStatusDefs()
  }

  private applyTask(task: Task): void {
    this.set((s) => ({
      tasks: upsertById(s.tasks, task),
      subtasks: s.subtasks[task.id] ? s.subtasks : { ...s.subtasks, [task.id]: [] },
    }))
  }

  async answerQuestion(
    questionId: string,
    answers: { itemId: string; optionIds: string[]; text: string | null }[],
  ): Promise<void> {
    await this.guard(async () => {
      const q = await this.call('questions.answer', { questionId, answers })
      this.set((s) => ({ questions: upsertById(s.questions, q) }))
    })
  }

  async dismissQuestion(questionId: string): Promise<void> {
    await this.guard(async () => {
      const q = await this.call('questions.dismiss', { questionId })
      this.set((s) => ({ questions: upsertById(s.questions, q) }))
    })
  }

  // -- eventos do main --------------------------------------------------------

  applyEnvelope(envelope: DomainEventEnvelope): void {
    if (envelope.revision <= this.state.lastRevision) return // S2
    this.set({ lastRevision: envelope.revision })
    const t = envelope.event.type
    if (t === 'task.upserted' || t === 'subtask.upserted' || t === 'question.upserted') {
      this.scheduleRunning()
    }
    this.applyEvent(envelope.event)
  }

  private mergeActivity(events: readonly ActivityEvent[]): void {
    if (events.length === 0) return
    this.set((s) => {
      const next = { ...s.activity }
      for (const ev of events) {
        const list = next[ev.subtaskId] ?? []
        if (list.some((x) => x.sessionId === ev.sessionId && x.seq === ev.seq)) continue
        const merged = [...list, ev]
        merged.sort((a, b) => a.at - b.at || a.seq - b.seq)
        next[ev.subtaskId] = merged
      }
      return { activity: next }
    })
  }

  private mergeLeaderActivity(events: readonly LeaderActivityEvent[]): void {
    if (events.length === 0) return
    this.set((s) => {
      const next = { ...s.leaderActivity }
      for (const taskId of new Set(events.map((e) => e.taskId))) {
        next[taskId] = mergeLeaderEvents(
          next[taskId] ?? [],
          events.filter((e) => e.taskId === taskId),
        )
      }
      return { leaderActivity: next }
    })
  }

  private patchDetail(subtaskId: string, fn: (d: SubtaskDetail) => SubtaskDetail): void {
    const current = this.state.details[subtaskId]
    if (!current) return
    this.set((s) => ({ details: { ...s.details, [subtaskId]: fn(current) } }))
  }

  private applyEvent(event: DomainEvent): void {
    const s = this.state
    switch (event.type) {
      case 'project.upserted':
        this.set({ projects: upsertById(s.projects, event.project) })
        return
      case 'project.removed':
        this.set({ projects: s.projects.filter((p) => p.id !== event.projectId) })
        if (s.projectId === event.projectId) {
          void this.loadProject(this.state.projects[0]?.id ?? null)
        }
        return
      case 'role.upserted':
        if (event.role.projectId !== s.projectId) return
        this.set({ roles: { ...s.roles, [event.role.id]: event.role } })
        return
      case 'shortcut.upserted': {
        const sc = event.shortcut
        this.set({ shortcuts: mergeShortcut(s.shortcuts, sc) })
        return
      }
      case 'shortcut.removed':
        this.set({
          shortcuts: Object.fromEntries(
            Object.entries(s.shortcuts).map(([k, list]) => [
              k,
              list.filter((x) => x.id !== event.shortcutId),
            ]),
          ),
        })
        return
      case 'role.deleted': {
        const roles = { ...s.roles }
        delete roles[event.roleId]
        this.set({ roles })
        return
      }
      case 'task.upserted': {
        const task = event.task
        if (task.projectId !== s.projectId) return
        // Arquivada continua na lista, no grupo "Lançado".
        this.applyTask(task)
        return
      }
      case 'subtask.upserted': {
        const sub = event.subtask
        if (!s.tasks.some((t) => t.id === sub.taskId)) return
        this.set({
          subtasks: { ...s.subtasks, [sub.taskId]: upsertById(s.subtasks[sub.taskId] ?? [], sub) },
        })
        this.patchDetail(sub.id, (d) => ({ ...d, subtask: sub }))
        return
      }
      case 'message.added':
        this.patchDetail(event.message.subtaskId, (d) => ({
          ...d,
          messages: upsertById(d.messages, event.message),
        }))
        return
      case 'artifact.added':
        this.patchDetail(event.artifact.subtaskId, (d) => ({
          ...d,
          artifacts: upsertById(d.artifacts, event.artifact),
        }))
        return
      case 'turn.upserted':
        this.patchDetail(event.turn.subtaskId, (d) => ({
          ...d,
          turns: upsertById(d.turns, event.turn),
        }))
        return
      case 'session.upserted': {
        const session = event.session
        if (session.subtaskId === null) return
        this.patchDetail(session.subtaskId, (d) => ({ ...d, session }))
        return
      }
      case 'activity.appended':
        this.mergeActivity(event.events)
        return
      case 'leader_activity.appended':
        this.mergeLeaderActivity(event.events)
        return
      case 'task_statuses.changed':
        void this.reloadStatusDefs()
        return
      case 'question.upserted':
        if (!s.tasks.some((t) => t.id === event.question.taskId)) return
        this.set({ questions: upsertById(s.questions, event.question) })
        return
    }
  }
}

/** Subtarefa que ja tem algo para ler na entrega (pronta, bloqueada, cancelada ou em duvida). */
function isFinalOrWaiting(state: Subtask['state']): boolean {
  return state !== 'submitted' && state !== 'working'
}

/** Poe o atalho em cada lista que ele vale (global em todas; do projeto so na dele) e reordena. */
function mergeShortcut(all: Record<string, Shortcut[]>, sc: Shortcut): Record<string, Shortcut[]> {
  return Object.fromEntries(
    Object.entries(all).map(([projectId, list]) => {
      const without = list.filter((x) => x.id !== sc.id)
      if (sc.projectId !== null && sc.projectId !== projectId) return [projectId, without]
      return [
        projectId,
        [...without, sc].sort((a, b) => a.position - b.position || a.createdAt - b.createdAt),
      ]
    }),
  )
}
