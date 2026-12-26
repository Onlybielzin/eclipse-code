/**
 * EclipseApi falsa para os testes da tela. Responde comandos a partir de dados em
 * memoria e deixa o teste emitir eventos como o main faria.
 */
import type { BrainGraph, MemoryDetail } from '@shared/brain'
import type {
  ActivityEvent,
  Artifact,
  DomainEvent,
  LeaderActivityEvent,
  Project,
  Role,
  Session,
  SessionKind,
  Shortcut,
  Subtask,
  Task,
  TaskStatusDefinition,
  UserQuestion,
} from '@shared/domain'
import type { WallSnapshot } from '@shared/wall'
import type { RunningTask } from '@shared/running'
import { isArchivedWorkflowStatus, taskStatusKey, type CustomStatusBehavior } from '@shared/domain'
import { DEFAULT_STATUS_DEFS } from '../store/statusDefs'
import type { MoveToDefaultResult } from '@shared/ports'
import { describeTaskWait } from '@shared/taskWorkflow'
import type {
  StackInfo,
  TaskGitInfo,
  TaskTerminal,
  EclipseApi,
  IpcCommandChannel,
  IpcEventChannel,
  IpcEvents,
  IpcResult,
  PickedFolder,
  UpdateCheck,
  UpdateState,
  WhatsNew,
} from '@shared/ipc'

const T0 = 1_700_000_000_000

export function makeProject(): Project {
  return {
    id: 'p1',
    name: 'ereemby',
    rootPath: '/repo/ereemby',
    textColor: null,
    bgColor: null,
    worktreesPath: null,
    createdAt: T0,
    updatedAt: T0,
  }
}

export function makeRole(id: string, name: string, extra: Partial<Role> = {}): Role {
  return {
    id,
    projectId: 'p1',
    name,
    description: '',
    provider: 'claude',
    model: 'sonnet',
    promptTemplate: '',
    isLead: false,
    access: 'full',
    createdAt: T0,
    updatedAt: T0,
    ...extra,
  }
}

export function makeTask(id: string, title: string, extra: Partial<Task> = {}): Task {
  return {
    id,
    projectId: 'p1',
    contextId: `ctx-${id}`,
    title,
    name: title,
    description: '',
    kind: 'team',
    worktreePath: `/repo/wt/${id}`,
    branch: id,
    baseBranch: 'main',
    leadRoleId: 'lead',
    soloProvider: null,
    status: 'open',
    workflowStatus: 'em_andamento',
    customStatusId: null,
    waitForTaskId: null,
    startCommand: null,
    startDir: null,
    issueRef: null,
    createdAt: T0,
    updatedAt: T0,
    archivedAt: null,
    ...extra,
  }
}

export function makeSubtask(id: string, taskId: string, extra: Partial<Subtask> = {}): Subtask {
  return {
    id,
    taskId,
    roleId: 'dev',
    title: `subtarefa ${id}`,
    instructions: 'faça o trabalho',
    state: 'working',
    statusMessage: null,
    failureCode: null,
    referenceTaskIds: [],
    sessionId: `sess-${id}`,
    createdAt: T0,
    updatedAt: T0,
    finishedAt: null,
    ...extra,
  }
}

export function makeArtifact(subtask: Subtask, summary: string): Artifact {
  return {
    id: `art-${subtask.id}`,
    taskId: subtask.taskId,
    subtaskId: subtask.id,
    sessionId: subtask.sessionId ?? 's',
    turnId: 'turn1',
    format: 'structured',
    delivery: {
      state: 'completed',
      summary,
      files: [{ path: 'src/reports/report.ts', change: 'modified' }],
      tests: [{ command: 'npm run analise', result: 'limpo', passed: true }],
      questions: [],
    },
    parts: [],
    createdAt: T0 + 1000,
  }
}

export function makeActivity(
  subtask: Subtask,
  seq: number,
  payload: ActivityEvent['payload'],
): ActivityEvent {
  return {
    seq,
    sessionId: subtask.sessionId ?? 's',
    subtaskId: subtask.id,
    turnId: 'turn1',
    at: T0 + seq * 1000,
    payload,
  }
}

export interface FakeData {
  projects: Project[]
  roles: Role[]
  tasks: Task[]
  subtasks: Subtask[]
  artifacts: Artifact[]
  activity: ActivityEvent[]
  /** Atividade do Lider ACP, ordenada por id. Opcional: o padrao e vazia. */
  leaderActivity?: LeaderActivityEvent[]
  /** Tipo da sessao que leader.ensure devolve. Opcional: o padrao e 'leader-pty'. */
  leaderKind?: SessionKind
  questions: UserQuestion[]
  scrollback: Record<string, string>
}

type Listener = (payload: unknown) => void

export class FakeApi implements EclipseApi {
  readonly calls: { channel: string; input: unknown }[] = []
  private readonly listeners = new Map<string, Set<Listener>>()
  private revision = 0
  pathForFile = (file: File): string => `/fake/${file.name}`
  /** Respostas fixas que sobrescrevem a logica padrao. */
  readonly overrides = new Map<string, (input: unknown) => IpcResult<unknown>>()

  /** Resposta do explorador de pastas no proximo projects.pickFolder (null = cancelou). */
  nextPickedFolder: PickedFolder | null = null
  /** Resposta do projects.pickWorktreesFolder (null = cancelou). */
  nextWorktreesFolder: { path: string } | null = null

  /** Limites devolvidos por settings.get / gravados por settings.save. */
  agentLimits: {
    maxLiveAgents: number | null
    maxLiveMembersPerTask: number | null
    idleStandbyHours: number
    releasedDoneHours: number
    leaderMode: 'chat' | 'terminal'
  } = {
    leaderMode: 'chat',
    idleStandbyHours: 0,
    releasedDoneHours: 24,
    maxLiveAgents: null,
    maxLiveMembersPerTask: null,
  }

  /** Definicoes devolvidas por taskStatuses.list; create/update/delete do fake mexem aqui. */
  statusDefs: TaskStatusDefinition[] = DEFAULT_STATUS_DEFS.map((d) => ({ ...d }))
  /** Resposta de projects.branches; um Error faz a chamada falhar. */
  branches: { defaultBranch: string | null; branches: string[] } | Error = {
    defaultBranch: 'main',
    branches: ['main', 'develop', 'feat/api'],
  }
  /** Resposta de tasks.stackInfo; null = tarefa nao empilhada. */
  stackInfo: StackInfo | null = null
  /** Resposta de tasks.gitInfo; um Error faz a chamada falhar. */
  gitInfo: TaskGitInfo | Error = {
    taskName: 'Tarefa',
    branch: 'feat/x',
    baseBranch: 'main',
    ownWorktree: true,
    ahead: 0,
    behind: 0,
    dirty: false,
    pushed: false,
    unpushed: 0,
    pr: null,
    issue: null,
    github: { available: true, reason: null },
  }
  moveResult: MoveToDefaultResult = { ok: true, target: 'origin/main' }

  /** Chave do Cerebro guardada pelo fake (so o final sai em brain.status). */
  brainKey: string | null = null
  brainGraph: BrainGraph = { nodes: [], edges: [] }
  brainMemory: MemoryDetail = {
    id: 'm1',
    type: 'learning',
    scope: 'global',
    importance: 5,
    created: '2026-11-01T00:00:00Z',
    body: 'corpo',
    links: [],
    backlinks: [],
  }

  /** Estado devolvido por update.state e notas devolvidas por app.whatsNew (ate app.whatsNewSeen). */
  updateState: UpdateState = { status: 'idle', version: null }
  whatsNew: WhatsNew | null = null
  /** Resultado devolvido por update.check. */
  updateCheck: UpdateCheck = { current: '0.1.3', available: null }
  /** Retrato devolvido por wall.snapshot. */
  wallSnapshot: WallSnapshot = {
    at: T0,
    tasks: [],
    workingAgents: 0,
    maxLiveAgents: null,
    doneToday: 0,
    inReview: 0,
    openQuestions: 0,
  }

  /** Atalhos guardados (shortcuts.*); a lista filtra por projeto mais globais. */
  shortcuts: Shortcut[] = []
  private shortcutSeq = 0

  /** Lista devolvida por tasks.running. */
  running: RunningTask[] = []

  /** Terminais por tarefa (aba Terminal). */
  readonly terminals = new Map<string, TaskTerminal[]>()
  private terminalSeq = 0

  /** Muda o estado de um terminal e avisa a tela, como o main faz. */
  setTerminal(taskId: string, id: string, patch: Partial<TaskTerminal>): void {
    const list = (this.terminals.get(taskId) ?? []).map((t) =>
      t.id === id ? { ...t, ...patch } : t,
    )
    this.terminals.set(taskId, list)
    this.emit('taskTerminals.changed', { taskId, terminals: list })
  }

  /** Home devolvida em projects.summary. */
  homeDir = '/home/vings'

  constructor(readonly data: FakeData) {}

  invoke: EclipseApi['invoke'] = async (channel, input) => {
    this.calls.push({ channel, input })
    const override = this.overrides.get(channel)
    if (override) return override(input) as never
    return { ok: true, value: this.handle(channel, input as Record<string, unknown>) } as never
  }

  on: EclipseApi['on'] = (channel, listener) => {
    const set = this.listeners.get(channel) ?? new Set<Listener>()
    set.add(listener as Listener)
    this.listeners.set(channel, set)
    return () => {
      set.delete(listener as Listener)
    }
  }

  emit<C extends IpcEventChannel>(channel: C, payload: IpcEvents[C]): void {
    for (const l of this.listeners.get(channel) ?? []) l(payload)
  }

  /** Emite um domain.event com revisao nova (ou a informada). */
  emitDomain(event: DomainEvent, revision?: number): void {
    const rev = revision ?? ++this.revision
    this.revision = Math.max(this.revision, rev)
    this.emit('domain.event', { revision: rev, at: Date.now(), event })
  }

  callsTo(channel: IpcCommandChannel): unknown[] {
    return this.calls.filter((c) => c.channel === channel).map((c) => c.input)
  }

  private handle(channel: IpcCommandChannel, input: Record<string, unknown>): unknown {
    const d = this.data
    switch (channel) {
      case 'projects.list':
        return d.projects
      case 'projects.branches':
        if (this.branches instanceof Error) throw this.branches
        return this.branches
      case 'projects.pickFolder':
        return this.nextPickedFolder
      case 'projects.pickWorktreesFolder':
        return this.nextWorktreesFolder
      case 'projects.add': {
        const rootPath = String(input.rootPath)
        const project: Project = {
          id: `p-new-${d.projects.length + 1}`,
          rootPath,
          textColor: null,
          bgColor: null,
          worktreesPath: (input.worktreesPath as string | undefined) ?? null,
          name: (input.name as string | undefined) ?? rootPath.split('/').pop() ?? rootPath,
          createdAt: T0,
          updatedAt: T0,
        }
        d.projects.push(project)
        return project
      }
      case 'projects.update': {
        const project = d.projects.find((p) => p.id === input.projectId)
        if (!project) throw new Error('projeto não encontrado')
        project.name = String(input.name)
        if (input.textColor !== undefined) project.textColor = input.textColor as string | null
        if (input.bgColor !== undefined) project.bgColor = input.bgColor as string | null
        if (input.worktreesPath !== undefined)
          project.worktreesPath = input.worktreesPath as string | null
        return project
      }
      case 'projects.reorder': {
        const ids = input.projectIds as string[]
        d.projects = ids.map((id) => d.projects.find((p) => p.id === id) as Project)
        return d.projects
      }
      case 'projects.remove':
        d.projects = d.projects.filter((p) => p.id !== input.projectId)
        return undefined
      case 'update.state':
        return this.updateState
      case 'update.check':
        return this.updateCheck
      case 'update.install':
      case 'app.whatsNewSeen':
        if (channel === 'app.whatsNewSeen') this.whatsNew = null
        return undefined
      case 'app.whatsNew':
        return this.whatsNew
      case 'app.info':
        return {
          version: '9.9.9',
          appId: 'app.eclipsecode.next',
          userDataPath: '/tmp',
          platform: 'linux',
          electron: '41',
        }
      case 'settings.get':
        return this.agentLimits
      case 'settings.save':
        this.agentLimits = input as typeof this.agentLimits
        return this.agentLimits
      case 'brain.status':
      case 'brain.setKey':
        if (channel === 'brain.setKey') this.brainKey = input.key as string | null
        return {
          hasKey: this.brainKey !== null,
          keyLast4: this.brainKey?.slice(-4) ?? null,
          connected: false,
          lastError: null,
        }
      case 'wall.snapshot':
        return this.wallSnapshot
      case 'tasks.running':
        return this.running
      case 'brain.graph':
        return this.brainGraph
      case 'brain.memory':
        return this.brainMemory
      case 'brain.subscribe':
      case 'brain.unsubscribe':
        return undefined
      case 'projects.summary':
        return {
          homeDir: this.homeDir,
          projects: d.projects.map((p) => {
            const taskIds = new Set(d.tasks.filter((t) => t.projectId === p.id).map((t) => t.id))
            return {
              projectId: p.id,
              openTasks: d.tasks.filter((t) => t.projectId === p.id && t.status === 'open').length,
              needsYou: d.questions.filter((q) => q.status === 'open' && taskIds.has(q.taskId))
                .length,
            }
          }),
        }
      case 'roles.list':
        return d.roles
      case 'roles.save': {
        const old = d.roles.find((r) => r.id === input.roleId)
        const fields: Record<string, unknown> = { ...input }
        delete fields.roleId // o id vem do papel, não do campo
        delete fields.projectId
        const access = (input.access as Role['access'] | undefined) ?? old?.access ?? 'full'
        // Como o main (taskService.saveRole): o Líder só aceita acesso total.
        if (input.isLead && access !== 'full') {
          throw new Error('invalid_input: o Líder precisa de acesso total')
        }
        const role: Role = {
          ...(old ?? makeRole(`role-${d.roles.length + 1}`, String(input.name))),
          ...(fields as Partial<Role>),
          id: old?.id ?? `role-${d.roles.length + 1}`,
          access,
        }
        d.roles = old ? d.roles.map((r) => (r.id === role.id ? role : r)) : [...d.roles, role]
        return role
      }
      case 'roles.delete':
        d.roles = d.roles.filter((r) => r.id !== input.roleId)
        return undefined
      case 'shortcuts.list':
        return this.shortcuts.filter((x) => x.projectId === null || x.projectId === input.projectId)
      case 'shortcuts.save': {
        const id = (input.id as string | undefined) ?? `sc-${++this.shortcutSeq}`
        const old = this.shortcuts.find((x) => x.id === id)
        const sc: Shortcut = {
          id,
          projectId: input.projectId as string | null,
          name: String(input.name),
          command: String(input.command),
          position: old?.position ?? this.shortcuts.length,
          createdAt: old?.createdAt ?? T0,
          updatedAt: T0,
        }
        this.shortcuts = old
          ? this.shortcuts.map((x) => (x.id === id ? sc : x))
          : [...this.shortcuts, sc]
        return sc
      }
      case 'shortcuts.delete':
        this.shortcuts = this.shortcuts.filter((x) => x.id !== input.id)
        return undefined
      case 'tasks.list':
        return d.tasks.filter((t) => t.projectId === input.projectId)
      case 'questions.list': {
        const taskIds = new Set(
          d.tasks.filter((t) => t.projectId === input.projectId).map((t) => t.id),
        )
        return d.questions.filter((q) => q.status === 'open' && taskIds.has(q.taskId))
      }
      case 'subtasks.list':
        return d.subtasks.filter((s) => s.taskId === input.taskId)
      case 'subtasks.detail': {
        const subtask = d.subtasks.find((s) => s.id === input.subtaskId)
        if (!subtask) throw new Error('subtarefa inexistente no fake')
        return {
          subtask,
          messages: [],
          artifacts: d.artifacts.filter((a) => a.subtaskId === subtask.id),
          turns: [],
          session: null,
        }
      }
      case 'activity.list': {
        const after = (input.afterSeq as number | undefined) ?? 0
        const events = d.activity.filter((e) => e.subtaskId === input.subtaskId && e.seq > after)
        return { events, lastSeq: events.at(-1)?.seq ?? null, hasMore: false }
      }
      case 'leader.activity': {
        const after = (input.afterId as number | undefined) ?? 0
        const all = (d.leaderActivity ?? []).filter(
          (e) => e.taskId === input.taskId && e.id > after,
        )
        const events = all.slice(0, input.limit as number)
        return { events, lastId: events.at(-1)?.id ?? null, hasMore: all.length > events.length }
      }
      case 'leader.context':
        return null
      case 'leader.queue':
        return []
      case 'leader.queueEdit':
      case 'leader.queueDelete':
      case 'leader.queueSendNow':
        return undefined
      case 'leader.commands':
        return [{ name: 'compact', description: 'Resume a conversa' }]
      case 'leader.rewindInfo':
        return { files: 'available' }
      case 'leader.rewind': {
        const sent = (d.leaderActivity ?? []).find((e) => e.id === input.eventId)
        return { text: sent && sent.payload.kind === 'prompt' ? sent.payload.text : '' }
      }
      case 'leader.send':
      case 'leader.cancel':
        return undefined
      case 'leader.switchMode':
      case 'leader.ensure': {
        if (channel === 'leader.switchMode')
          d.leaderKind = input.mode === 'terminal' ? 'leader-pty' : 'leader-acp'
        const session: Session = {
          id: `lead-${String(input.taskId)}`,
          taskId: String(input.taskId),
          subtaskId: null,
          roleId: 'lead',
          kind: d.leaderKind ?? 'leader-pty',
          provider: 'claude',
          model: 'opus',
          cwd: '/repo',
          providerSessionId: null,
          pid: 1,
          status: 'running',
          activeTurnId: null,
          startedAt: T0,
          endedAt: null,
          endReason: null,
          exitCode: null,
        }
        return session
      }
      case 'terminal.attach':
        return {
          sessionId: input.sessionId,
          alive: true,
          cols: 80,
          rows: 24,
          scrollback: d.scrollback[String(input.sessionId)] ?? '',
        }
      case 'terminal.write':
      case 'terminal.resize':
        return undefined
      case 'taskTerminals.list':
        return this.terminals.get(String(input.taskId)) ?? []
      case 'taskTerminals.open': {
        const taskId = String(input.taskId)
        const n = ++this.terminalSeq
        const terminal: TaskTerminal = {
          id: `term-${n}`,
          taskId,
          title:
            (input.title as string | undefined) ??
            (input.command ? String(input.command) : 'Shell'),
          command: (input.command as string | undefined) ?? null,
          shortcutId: (input.shortcutId as string | undefined) ?? null,
          status: 'running',
          exitCode: null,
          ptyId: `pty-term-${n}`,
          createdAt: T0 + n,
        }
        const list = [...(this.terminals.get(taskId) ?? []), terminal]
        this.terminals.set(taskId, list)
        this.emit('taskTerminals.changed', { taskId, terminals: list })
        return terminal
      }
      case 'taskTerminals.close': {
        const taskId = String(input.taskId)
        const list = (this.terminals.get(taskId) ?? []).filter((t) => t.id !== input.terminalId)
        this.terminals.set(taskId, list)
        this.emit('taskTerminals.changed', { taskId, terminals: list })
        return undefined
      }
      case 'taskTerminals.attach': {
        const terminal = (this.terminals.get(String(input.taskId)) ?? []).find(
          (t) => t.id === input.terminalId,
        )
        if (!terminal) throw new Error('terminal inexistente no fake')
        return {
          terminal,
          cols: 80,
          rows: 24,
          scrollback: d.scrollback[terminal.ptyId] ?? '',
          cwd: '/repo/wt',
        }
      }
      case 'tasks.create': {
        const task = makeTask(`t-new-${d.tasks.length + 1}`, String(input.title), {
          kind: input.kind as Task['kind'],
          description: typeof input.description === 'string' ? input.description : '',
          leadRoleId: input.kind === 'team' ? 'lead' : null,
          soloProvider: (input.soloProvider as Task['soloProvider']) ?? null,
          createdAt: T0 + 10_000,
        })
        d.tasks.push(task)
        return task
      }
      case 'tasks.waitInfo': {
        const current = d.tasks.find((t) => t.id === input.taskId)
        if (!current?.waitForTaskId) return null
        const other = d.tasks.find((t) => t.id === current.waitForTaskId)
        return { message: describeTaskWait(other ?? null) }
      }
      case 'tasks.stackInfo':
        return this.stackInfo
      case 'tasks.gitInfo':
        if (this.gitInfo instanceof Error) throw this.gitInfo
        return this.gitInfo
      case 'tasks.moveToDefaultBranch':
        this.stackInfo = null
        return this.moveResult
      case 'taskStatuses.list':
        return this.statusDefs.map((def) => ({
          ...def,
          taskCount: d.tasks.filter((t) => taskStatusKey(t) === def.id).length,
        }))
      case 'taskStatuses.create': {
        const def: TaskStatusDefinition = {
          id: `custom-${this.statusDefs.length + 1}`,
          builtin: false,
          name: String(input.name),
          defaultName: null,
          color: String(input.color),
          taskCount: 0,
          selectable: true,
          behavior: (input.behavior as CustomStatusBehavior | undefined) ?? 'active',
          archives: input.behavior === 'done',
        }
        const at = this.statusDefs.findIndex((x) => x.id === 'em_espera')
        this.statusDefs.splice(at, 0, def)
        return def
      }
      case 'taskStatuses.update': {
        const current = this.statusDefs.find((x) => x.id === input.id)
        if (!current) throw new Error('status inexistente no fake')
        if ('name' in input)
          current.name = (input.name as string | null) ?? current.defaultName ?? current.name
        if ('color' in input) current.color = input.color as string | null
        if (input.behavior !== undefined) {
          const n = d.tasks.filter((t) => taskStatusKey(t) === current.id).length
          if (n > 0 && input.behavior !== current.behavior) {
            throw new Error(`Não dá para mudar: ${n} tarefas estão neste status.`)
          }
          current.behavior = input.behavior as CustomStatusBehavior
          current.archives = current.behavior === 'done'
        }
        return current
      }
      case 'taskStatuses.delete':
        this.statusDefs = this.statusDefs.filter((x) => x.id !== input.id)
        return undefined
      case 'tasks.setStatus': {
        const current = d.tasks.find((t) => t.id === input.taskId)
        if (!current) throw new Error('tarefa inexistente no fake')
        if (typeof input.customStatusId === 'string') {
          const archives =
            this.statusDefs.find((x) => x.id === input.customStatusId)?.archives === true
          const next: Task = {
            ...current,
            workflowStatus: 'personalizado',
            customStatusId: input.customStatusId,
            status: archives ? 'archived' : 'open',
            archivedAt: archives ? T0 + 60_000 : null,
            updatedAt: current.updatedAt + 1,
          }
          d.tasks = d.tasks.map((t) => (t.id === next.id ? next : t))
          return next
        }
        const status = input.status as Task['workflowStatus']
        const next: Task = {
          ...current,
          workflowStatus: status,
          customStatusId: null,
          status: isArchivedWorkflowStatus(status) ? 'archived' : 'open',
          archivedAt: isArchivedWorkflowStatus(status) ? T0 + 60_000 : null,
          updatedAt: current.updatedAt + 1,
        }
        d.tasks = d.tasks.map((t) => (t.id === next.id ? next : t))
        return next
      }
      case 'questions.answer':
      case 'questions.dismiss': {
        const q = d.questions.find((x) => x.id === input.questionId)
        if (!q) throw new Error('pergunta inexistente no fake')
        const next: UserQuestion = {
          ...q,
          status: channel === 'questions.answer' ? 'answered' : 'dismissed',
          answers:
            channel === 'questions.answer' ? (input.answers as UserQuestion['answers']) : null,
        }
        d.questions = d.questions.map((x) => (x.id === q.id ? next : x))
        return next
      }
      case 'remote.get':
      case 'remote.save':
      case 'remote.rotateToken':
        return {
          ntfyEnabled: false,
          ntfyServer: 'https://ntfy.vings.dev',
          ntfyTopic: 'eclipse-falso',
          ntfyTokenSet: false,
          publicUrl: null,
          enabled: false,
          port: 47821,
          token: 'token-falso',
          pairUrlPath: '/pair?token=token-falso',
          running: false,
          error: null,
        }
      case 'remote.testNotify':
        return undefined
      default:
        throw new Error(`comando sem resposta no fake: ${channel}`)
    }
  }
}

/** Cenario da maquete: uma tarefa de time com 3 subtarefas, uma duvida aberta e um avulso. */
export function mockupData(): FakeData {
  const d1 = makeSubtask('d1', 't1', {
    title: 'group_by=offer em report.ts',
    state: 'completed',
    finishedAt: T0 + 5 * 60_000,
  })
  const d2 = makeSubtask('d2', 't1', {
    title: 'source_name da venda mais recente',
    state: 'input_required',
  })
  const tst = makeSubtask('t', 't1', { roleId: 'qa', title: 'Cobrir by_offer', state: 'working' })
  return {
    projects: [makeProject()],
    roles: [
      makeRole('lead', 'Líder', { model: 'opus', isLead: true }),
      makeRole('dev', 'Dev'),
      makeRole('qa', 'Testes', { provider: 'codex', model: null }),
    ],
    tasks: [
      makeTask('t1', 'feat-orfer-e-up'),
      makeTask('solo1', 'conversa solta', {
        kind: 'solo',
        leadRoleId: null,
        soloProvider: 'claude',
        worktreePath: null,
        branch: null,
        baseBranch: null,
        workflowStatus: 'a_fazer',
      }),
      makeTask('old1', 'checkout antigo', {
        status: 'archived',
        workflowStatus: 'lancado',
        archivedAt: T0 + 1000,
      }),
    ],
    subtasks: [d1, d2, tst],
    artifacts: [makeArtifact(d1, 'Adicionei group_by=offer e computeAdditionalRevenueByOffer.')],
    activity: [
      makeActivity(d1, 1, { kind: 'prompt', text: 'faça o group_by' }),
      makeActivity(d1, 2, {
        kind: 'tool_call',
        toolCallId: 'c1',
        title: 'Ler report.ts',
        toolKind: 'read',
        status: 'completed',
        input: null,
      }),
      makeActivity(d1, 3, { kind: 'text', text: 'Pronto, group_by adicionado.' }),
      makeActivity(d1, 4, { kind: 'turn_end', stopReason: 'end_turn', error: null }),
    ],
    questions: [
      {
        id: 'q1',
        taskId: 't1',
        subtaskId: 'd2',
        items: [
          {
            id: 'i1',
            prompt: 'Quando a venda mais recente não tem source_name, o relatório mostra:',
            options: [
              { id: 'o1', label: 'Vazio (null)' },
              { id: 'o2', label: 'Sem origem' },
            ],
            multiSelect: false,
            allowFreeText: false,
          },
        ],
        status: 'open',
        answers: null,
        createdAt: T0,
        answeredAt: null,
      },
    ],
    scrollback: { 'lead-t1': 'vings: plano já está feito\r\n' },
  }
}
