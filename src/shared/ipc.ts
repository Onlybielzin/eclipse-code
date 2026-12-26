/**
 * Contrato IPC entre a tela (renderer) e o main.
 *
 * - Comandos: tela -> main, por ipcRenderer.invoke(IPC_INVOKE_CHANNEL, { channel, input }).
 *   O main valida `input` com o schema do comando ANTES de chamar o handler e sempre
 *   responde um IpcResult (nunca rejeita a promessa).
 * - Eventos: main -> tela, por webContents.send(IPC_EVENT_CHANNEL, { channel, payload }).
 *   Eventos de dominio sao emitidos so depois do commit no SQLite.
 *
 * A tela so le e pede operacoes. Quem escreve tarefas, subtarefas e entregas e o main.
 */
import { z } from 'zod'
import { ROLE_ACCESS } from './domain'
import { projectColorSchema } from './projectColor'
import type {
  ActivityEvent,
  LeaderActivityEvent,
  Artifact,
  DomainErrorPayload,
  DomainEventEnvelope,
  Message,
  Project,
  Role,
  Session,
  Shortcut,
  Subtask,
  Task,
  TaskStatusDefinition,
  Turn,
  UserQuestion,
} from './domain'
import {
  brainKeySchema,
  type ActivityEvent as BrainActivityEvent,
  type BrainGraph,
  type BrainStatus,
  type MemoryDetail,
} from './brain'
import type { AgentLimitSettings, MoveToDefaultResult, StackState } from './ports'
import { remoteSaveSchema, type RemoteStatus } from './remote'
import type { LeaderActivityState, RunningTask } from './running'
import type { WallSnapshot } from './wall'
import type { ReviewChanges, ReviewDiff, ReviewFileContent, ReviewTree } from './review'
import {
  absolutePathSchema,
  idSchema,
  providerSchema,
  questionAnswerSchema,
  taskKindSchema,
  customStatusBehaviorSchema,
  taskStatusColorSchema,
  taskStatusNameSchema,
  taskWorkflowStatusSchema,
  titleSchema,
  textSchema,
  MAX_DESCRIPTION_CHARS,
} from './schemas'

// ---------------------------------------------------------------------------
// Transporte
// ---------------------------------------------------------------------------

/** Unico canal ipcMain.handle. O nome do comando vai no corpo. */
export const IPC_INVOKE_CHANNEL = 'eclipse:invoke'
/** Unico canal de eventos main -> tela. */
export const IPC_EVENT_CHANNEL = 'eclipse:event'

export type IpcResult<T> = { ok: true; value: T } | { ok: false; error: DomainErrorPayload }

/**
 * Define um comando: o tipo da saida (so tipo) e o schema zod da entrada.
 * Uso: command<Task>()(z.object({...})). A entrada tipada sai do proprio schema.
 */
function command<TOutput>() {
  return <TInput extends z.ZodType>(input: TInput) => ({
    input,
    output: undefined as unknown as TOutput,
  })
}

const emptyInput = z.object({}).strict()

/** Limites da mensagem do usuario ao Lider (chat). O main confere o tamanho ja decodificado. */
export const LEADER_MAX_ATTACHMENTS = 5
export const LEADER_MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
/** Tamanho maximo do base64 de um anexo (4/3 do limite em bytes, com folga do preenchimento). */
const LEADER_MAX_ATTACHMENT_BASE64 = Math.ceil(LEADER_MAX_ATTACHMENT_BYTES / 3) * 4

const leaderAttachmentSchema = z
  .object({
    name: z
      .string()
      .min(1)
      .max(200)
      .refine((n) => !/[/\\\0]/.test(n) && n !== '.' && !n.includes('..'), {
        message: 'o nome do anexo não pode ter barra nem ".."',
      }),
    mimeType: z.string().min(1).max(200),
    dataBase64: z.string().max(LEADER_MAX_ATTACHMENT_BASE64),
  })
  .strict()

export type LeaderCommandInfo = { name: string; description: string }
/** Mensagem do usuario esperando na fila do Lider (fora do lote em curso). */
export interface LeaderQueueItem {
  id: number
  text: string
  /** Nomes dos anexos. */
  attachments: string[]
  createdAt: number
}

/** Se "Voltar para cá" pode devolver os arquivos da worktree junto com a conversa. */
export type LeaderRewindFiles = 'available' | 'no_worktree' | 'no_snapshot' | 'members_working'

/** Uso do contexto do modelo do Lider: tokens usados e tamanho da janela. */
export type LeaderContextUsage = { used: number; size: number }

const reviewPathSchema = z.string().min(1).max(4096)

/** Limite de agentes: inteiro de 1 a 100, ou null para sem limite. */
const agentLimitSchema = z.number().int().min(1).max(100).nullable()

/** Os limites e a espera automática gravados; o main também usa para ler o valor do SQLite. */
export const agentLimitSettingsSchema = z
  .object({
    maxLiveAgents: agentLimitSchema,
    maxLiveMembersPerTask: agentLimitSchema,
    // Inteiro de 0 a 720 (30 dias); 0 desliga. Ausente (valor salvo antes do campo) = 0.
    idleStandbyHours: z.number().int().min(0).max(720).default(0),
    // Inteiro de 0 a 720; 0 = nunca. Ausente (valor salvo antes do campo) = 24.
    releasedDoneHours: z.number().int().min(0).max(720).default(24),
    // Ausente (valor salvo antes do campo) = 'chat'.
    leaderMode: z.enum(['chat', 'terminal']).default('chat'),
  })
  .strict()

// ---------------------------------------------------------------------------
// Visoes de leitura
// ---------------------------------------------------------------------------

/** Pasta escolhida no explorador do sistema. Cancelar devolve null. */
export interface PickedFolder {
  path: string
  /** Nome sugerido: o nome da pasta. */
  name: string
  /** A pasta tem .git (tarefas precisam de repositorio para criar worktree). */
  isGitRepo: boolean
  /** Ja existe projeto com essa pasta. */
  alreadyAdded: boolean
}

/** Contadores de um projeto para o seletor do topo. */
export interface TaskWaitInfo {
  message: string
}

/** Linha de pilha da tarefa empilhada (tasks.stackInfo). message vem pronta para a tela. */
export interface StackInfo {
  baseBranch: string
  defaultBranch: string
  state: StackState
  message: string
}

/** PR da branch no GitHub (tasks.gitInfo). */
export type GitHubPrState = 'open' | 'draft' | 'merged' | 'closed'
export type GitHubChecks = 'passing' | 'failing' | 'pending' | 'none'
export type GitHubReview = 'approved' | 'changes_requested' | 'review_required' | 'none'
export interface GitHubPr {
  number: number
  title: string
  url: string
  state: GitHubPrState
  checks: GitHubChecks
  review: GitHubReview
}

/**
 * Estado git e GitHub da tarefa (tasks.gitInfo). Todo campo sempre presente.
 * baseBranch null = sem origem ou origem que o git nao acha (ahead/behind valem 0 e nao contam).
 * pushed: o local tem upstream; unpushed so vale com pushed (senao 0).
 * github.available false = a parte do GitHub falhou e reason diz o motivo curto; pr fica null.
 */
export interface TaskGitInfo {
  taskName: string
  /** null = HEAD solto (sem branch). */
  branch: string | null
  baseBranch: string | null
  /** false = a tarefa roda na raiz do projeto (sem worktree propria). */
  ownWorktree: boolean
  ahead: number
  behind: number
  dirty: boolean
  pushed: boolean
  unpushed: number
  pr: GitHubPr | null
  /**
   * Issue ligada a tarefa; null = tarefa sem issue. url vem sempre do ref. title null e state
   * 'unknown' quando o gh nao respondeu (nao muda github.available).
   */
  issue: null | {
    ref: string
    url: string
    title: string | null
    /** blocked = aberta com bloqueante aberta; not_planned = fechada como nao planejada ou duplicada. */
    state: 'open' | 'blocked' | 'closed' | 'not_planned' | 'unknown'
    /** Coluna Status do item no quadro (Projects); null = fora de quadro ou sem Status. */
    projectStatus: string | null
  }
  github: { available: boolean; reason: string | null }
}

export interface ProjectSummary {
  projectId: string
  /** Tarefas nao arquivadas. */
  openTasks: number
  /** Perguntas abertas ("precisa de voce"). */
  needsYou: number
}

/** Resposta de projects.summary: contadores de cada projeto e a home do usuario. */
export interface ProjectsSummary {
  /** Pasta home do usuario no main, para a tela encurtar caminhos com ~. */
  homeDir: string
  projects: ProjectSummary[]
}

export interface AppInfo {
  version: string
  appId: string
  userDataPath: string
  platform: string
  electron: string
}

/** Estado do auto-update. 'ready' = baixada; instala ao fechar ou em update.install. */
export interface UpdateState {
  status: 'idle' | 'downloading' | 'ready'
  version: string | null
}

/** Resposta de update.check: a versão em uso e a nova encontrada (null = já está na última). */
export interface UpdateCheck {
  current: string
  available: string | null
}

/** Notas da versao atual (seção do CHANGELOG.md), mostradas uma vez por versão. */
export interface WhatsNew {
  version: string
  notes: string
}

/** Tudo que a tela de entrega precisa de uma subtarefa. */
export interface SubtaskDetail {
  subtask: Subtask
  messages: Message[]
  artifacts: Artifact[]
  turns: Turn[]
  session: Session | null
}

/** Estado do terminal de uma sessao do Lider ao conectar a tela. */
export interface TerminalAttachResult {
  sessionId: string
  alive: boolean
  cols: number
  rows: number
  /** Saida recente (ring buffer do main) para repintar o xterm antes dos eventos novos. */
  scrollback: string
}

/** Maximo de terminais abertos (vivos ou ja encerrados e nao fechados) por tarefa. */
export const MAX_TASK_TERMINALS = 8

export const TASK_TERMINAL_STATUSES = ['running', 'exited'] as const
export type TaskTerminalStatus = (typeof TASK_TERMINAL_STATUSES)[number]

/** Um terminal da worktree da tarefa (aba interna da aba Terminal). So em memoria no main. */
export interface TaskTerminal {
  id: string
  taskId: string
  title: string
  /** null = shell interativo (`$SHELL -l`); senao roda `$SHELL -lc <command>`. */
  command: string | null
  /** Atalho que originou o terminal, se foi aberto por um. */
  shortcutId: string | null
  status: TaskTerminalStatus
  /** Codigo da saida; null enquanto roda ou se morreu por sinal. */
  exitCode: number | null
  /** Serve de sessionId em terminal.write/resize e nos eventos terminal.data/exit. */
  ptyId: string
  createdAt: number
}

export interface TaskTerminalAttach {
  terminal: TaskTerminal
  cols: number
  rows: number
  /** Saida recente (ring buffer do main), tambem depois que o processo saiu. */
  scrollback: string
  /** Pasta onde o terminal roda (worktree ou raiz do projeto). */
  cwd: string
}

export interface LeaderActivityPage {
  events: LeaderActivityEvent[]
  /** id do ultimo evento devolvido; use em afterId na proxima pagina. null se vazio. */
  lastId: number | null
  hasMore: boolean
}

export interface ActivityPage {
  events: ActivityEvent[]
  /** seq do ultimo evento devolvido; use em afterSeq na proxima pagina. null se vazio. */
  lastSeq: number | null
  hasMore: boolean
}

// ---------------------------------------------------------------------------
// Comandos (tela -> main)
// ---------------------------------------------------------------------------

const roleFields = {
  name: titleSchema,
  description: z.string().max(2_000),
  provider: providerSchema,
  model: z.string().trim().min(1).max(120).nullable(),
  promptTemplate: textSchema,
  isLead: z.boolean(),
  // Ausente: criacao vira 'full' e edicao mantem o atual (TaskService). O Lider so aceita 'full'.
  access: z.enum(ROLE_ACCESS).optional(),
}

export const ipcCommands = {
  'app.info': command<AppInfo>()(emptyInput),
  /** Notas da versão atual se ainda não vistas; senão null. */
  'app.whatsNew': command<WhatsNew | null>()(emptyInput),
  'app.whatsNewSeen': command<void>()(emptyInput),
  'update.state': command<UpdateState>()(emptyInput),
  /** Procura versão nova na hora. Erro se o updater está desligado ou a busca falha. */
  'update.check': command<UpdateCheck>()(emptyInput),
  /** Fecha o app e instala a versão baixada. Erro se não há versão pronta. */
  'update.install': command<void>()(emptyInput),

  'projects.list': command<Project[]>()(emptyInput),
  'projects.pickFolder': command<PickedFolder | null>()(emptyInput),
  /** Dialogo de pasta para as worktrees do projeto. Cancelar devolve null. */
  'projects.pickWorktreesFolder': command<{ path: string } | null>()(emptyInput),
  'projects.add': command<Project>()(
    z
      .object({
        rootPath: absolutePathSchema,
        name: titleSchema.optional(),
        /** Pasta sem git: roda git init e o primeiro commit vazio antes de adicionar. */
        initGit: z.boolean().optional(),
        worktreesPath: absolutePathSchema.optional(),
      })
      .strict(),
  ),
  'projects.update': command<Project>()(
    z
      .object({
        projectId: idSchema,
        name: titleSchema,
        /** Ausente = nao muda; null = tira a cor. */
        textColor: projectColorSchema.optional(),
        bgColor: projectColorSchema.optional(),
        /** Ausente = nao muda; null = volta a pasta padrao do app. */
        worktreesPath: absolutePathSchema.nullable().optional(),
      })
      .strict(),
  ),
  /** Ordem manual do seletor: todos os ids, sem repetir. Fora da lista do celular. */
  'projects.reorder': command<Project[]>()(
    z.object({ projectIds: z.array(idSchema).max(1000) }).strict(),
  ),
  'projects.remove': command<void>()(z.object({ projectId: idSchema }).strict()),
  /** Tarefas abertas e perguntas abertas de cada projeto (seletor de projeto do topo). */
  'projects.summary': command<ProjectsSummary>()(emptyInput),
  /** Branch padrão e branches locais do projeto (seletor de origem da Nova tarefa). */
  'projects.branches': command<{ defaultBranch: string | null; branches: string[] }>()(
    z.object({ projectId: idSchema }).strict(),
  ),

  /** Limites de agentes (null = sem limite). */
  'settings.get': command<AgentLimitSettings>()(emptyInput),
  'settings.save': command<AgentLimitSettings>()(agentLimitSettingsSchema),

  /** Acesso pelo celular (servidor remoto no main). So a tela do PC chama; o celular nao. */
  'remote.get': command<RemoteStatus>()(emptyInput),
  'remote.save': command<RemoteStatus>()(remoteSaveSchema),
  /** Token novo; derruba os celulares conectados. */
  'remote.rotateToken': command<RemoteStatus>()(emptyInput),
  /** Manda um aviso de teste ao ntfy; falha com a mensagem legivel. */
  'remote.testNotify': command<void>()(emptyInput),

  /** Plugin Cerebro. A chave sbk_ nunca volta para a tela: so brain.status (final da chave). */
  'brain.setKey': command<BrainStatus>()(z.object({ key: brainKeySchema.nullable() }).strict()),
  'brain.status': command<BrainStatus>()(emptyInput),
  'brain.graph': command<BrainGraph>()(emptyInput),
  'brain.memory': command<MemoryDetail>()(z.object({ id: z.string().min(1).max(500) }).strict()),
  /** Liga o SSE de atividade enquanto houver ao menos um assinante (contagem). */
  'brain.subscribe': command<void>()(emptyInput),
  'brain.unsubscribe': command<void>()(emptyInput),

  /** Retrato de todos os projetos para a Parede (tarefas abertas, diff das worktrees, numeros). */
  'wall.snapshot': command<WallSnapshot>()(emptyInput),
  /** "Rodando agora": tarefas abertas ativas de todos os projetos, mais as de watchedIds. Leve, sem git. */
  'tasks.running': command<RunningTask[]>()(
    z.object({ watchedIds: z.array(idSchema).max(200).default([]) }).strict(),
  ),

  /** Aba Revisao (so leitura). `path` e relativo a pasta da tarefa; o main recusa `..`, absoluto e symlink para fora. */
  'review.changes': command<ReviewChanges>()(z.object({ taskId: idSchema }).strict()),
  'review.diff': command<ReviewDiff>()(
    z.object({ taskId: idSchema, path: reviewPathSchema }).strict(),
  ),
  'review.tree': command<ReviewTree>()(z.object({ taskId: idSchema }).strict()),
  'review.file': command<ReviewFileContent>()(
    z.object({ taskId: idSchema, path: reviewPathSchema }).strict(),
  ),

  'roles.list': command<Role[]>()(z.object({ projectId: idSchema }).strict()),
  /** Cria (sem roleId) ou atualiza (com roleId) um papel. */
  'roles.save': command<Role>()(
    z.object({ projectId: idSchema, roleId: idSchema.optional(), ...roleFields }).strict(),
  ),
  'roles.delete': command<void>()(z.object({ roleId: idSchema }).strict()),

  'tasks.list': command<Task[]>()(
    z.object({ projectId: idSchema, includeArchived: z.boolean() }).strict(),
  ),
  /**
   * Cria a tarefa. kind 'team': abre o Lider (leadRoleId ou o papel isLead do projeto). kind
   * 'solo': avulso. Nos dois, useWorktree=true cria worktree + branch e false roda na raiz.
   * Solo sem leadRoleId e sem soloProvider = Terminal (shell, sem agente nem Lider).
   */
  'tasks.create': command<Task>()(
    z
      .object({
        projectId: idSchema,
        title: titleSchema,
        description: z.string().max(MAX_DESCRIPTION_CHARS).optional(),
        kind: taskKindSchema,
        leadRoleId: idSchema.optional(),
        soloProvider: providerSchema.optional(),
        baseBranch: z.string().trim().min(1).max(255).optional(),
        useWorktree: z.boolean(),
      })
      .strict(),
  ),
  /** Arquiva: fecha as sessoes vivas e, se removeWorktree, remove worktree e branch. */
  'tasks.archive': command<Task>()(
    z.object({ taskId: idSchema, removeWorktree: z.boolean() }).strict(),
  ),
  /**
   * Status escolhido pelo usuario no menu da lista. Qualquer um dos 8; 'lancado' e 'cancelado'
   * arquivam (fecha agentes, mantem a worktree) e sair deles reabre a tarefa.
   */
  'tasks.setStatus': command<Task>()(
    z.union([
      z
        .object({
          taskId: idSchema,
          // 'personalizado' so existe com um id: o pedido certo e { taskId, customStatusId }.
          status: taskWorkflowStatusSchema.exclude(['personalizado']),
        })
        .strict(),
      z.object({ taskId: idSchema, customStatusId: idSchema }).strict(),
    ]),
  ),

  /** Status (embutidos e personalizados) ja na ordem da tela, com nome resolvido e contagem. */
  'taskStatuses.list': command<TaskStatusDefinition[]>()(emptyInput),
  'taskStatuses.create': command<TaskStatusDefinition>()(
    z
      .object({
        name: taskStatusNameSchema,
        color: taskStatusColorSchema,
        behavior: customStatusBehaviorSchema.optional(),
      })
      .strict(),
  ),
  /** color null = cor padrao; name null (so embutido) = nome padrao. */
  'taskStatuses.update': command<TaskStatusDefinition>()(
    z
      .object({
        id: idSchema,
        name: taskStatusNameSchema.nullable().optional(),
        color: taskStatusColorSchema.nullable().optional(),
        /** So personalizado; status_in_use se ha tarefa nele. */
        behavior: customStatusBehaviorSchema.optional(),
      })
      .strict(),
  ),
  /** Falha com status_in_use (details.task_count) se ainda ha tarefa nele. Embutido nao apaga. */
  'taskStatuses.delete': command<void>()(z.object({ id: idSchema }).strict()),

  /**
   * Linha de espera da tarefa em esperando_outra, pronta do main ("Esperando: <nome> (<status>)" ou
   * o aviso de tarefa cancelada/apagada). null quando a tarefa nao espera nenhuma outra.
   */
  'tasks.waitInfo': command<TaskWaitInfo | null>()(z.object({ taskId: idSchema }).strict()),

  /**
   * Linha de pilha: null quando a tarefa nao tem worktree ou a base ja e a branch padrao. Senao
   * { baseBranch, defaultBranch, state: aberta | na_main | sumiu, message }. Nao faz fetch.
   */
  'tasks.stackInfo': command<StackInfo | null>()(z.object({ taskId: idSchema }).strict()),
  'tasks.gitInfo': command<TaskGitInfo>()(
    z.object({ taskId: idSchema, refresh: z.boolean().optional() }).strict(),
  ),
  /**
   * "Mover para a main": fetch + rebase --onto da branch padrao, sem push. Worktree com mudanca
   * sem commit = conflict; base sumida = not_found. Conflito no rebase NAO e erro: volta
   * { ok: false, conflicts } com a worktree como estava. Sucesso: { ok: true, target } e a
   * baseBranch da tarefa passa a ser a branch padrao.
   */
  'tasks.moveToDefaultBranch': command<MoveToDefaultResult>()(
    z.object({ taskId: idSchema }).strict(),
  ),

  'subtasks.list': command<Subtask[]>()(z.object({ taskId: idSchema }).strict()),
  'subtasks.detail': command<SubtaskDetail>()(z.object({ subtaskId: idSchema }).strict()),

  'activity.list': command<ActivityPage>()(
    z
      .object({
        subtaskId: idSchema,
        afterSeq: z.number().int().nonnegative().optional(),
        limit: z.number().int().min(1).max(1_000),
      })
      .strict(),
  ),

  'sessions.list': command<Session[]>()(z.object({ taskId: idSchema }).strict()),

  /** Garante o Lider vivo da tarefa: devolve o vivo, retoma com --resume ou abre novo. */
  'leader.ensure': command<Session>()(z.object({ taskId: idSchema }).strict()),

  /** Mensagem do usuario ao Lider ACP. Os anexos viram arquivos na pasta do app antes da fila. */
  'leader.send': command<void>()(
    z
      .object({
        taskId: idSchema,
        text: z.string().max(MAX_DESCRIPTION_CHARS),
        attachments: z.array(leaderAttachmentSchema).max(LEADER_MAX_ATTACHMENTS),
      })
      .strict()
      .refine((v) => v.text.trim().length > 0 || v.attachments.length > 0, {
        message: 'escreva uma mensagem ou anexe um arquivo',
      }),
  ),
  /**
   * Troca o Lider Claude de tarefa 'team' entre chat (ACP) e terminal (pty) na mesma conversa.
   * Recusa com o Lider trabalhando. Nao vai para o celular (ele nao tem terminal).
   */
  'leader.switchMode': command<Session>()(
    z.object({ taskId: idSchema, mode: z.enum(['chat', 'terminal']) }).strict(),
  ),
  /** Diz se o rewind a partir desta mensagem do usuario consegue voltar os arquivos. */
  'leader.rewindInfo': command<{ files: LeaderRewindFiles }>()(
    z.object({ taskId: idSchema, eventId: z.number().int().positive() }).strict(),
  ),
  /**
   * Volta a conversa do Lider para ANTES da mensagem (evento 'prompt' ativo) e, com files,
   * os arquivos da worktree. Devolve o texto da mensagem para a caixa de envio.
   */
  'leader.rewind': command<{ text: string }>()(
    z
      .object({ taskId: idSchema, eventId: z.number().int().positive(), files: z.boolean() })
      .strict(),
  ),
  /** Para o turno em curso do Lider (session/cancel). */
  'leader.cancel': command<void>()(z.object({ taskId: idSchema }).strict()),
  'leader.activity': command<LeaderActivityPage>()(
    z
      .object({
        taskId: idSchema,
        afterId: z.number().int().nonnegative().optional(),
        limit: z.number().int().min(1).max(1_000),
      })
      .strict(),
  ),
  /** Comandos com / que o Lider ACP anunciou. [] se ainda nao anunciou. */
  'leader.commands': command<LeaderCommandInfo[]>()(z.object({ taskId: idSchema }).strict()),
  'leader.context': command<LeaderContextUsage | null>()(z.object({ taskId: idSchema }).strict()),
  /** Mensagens do usuario na fila do Lider, da mais antiga para a mais nova. [] se nao ha. */
  'leader.queue': command<LeaderQueueItem[]>()(z.object({ taskId: idSchema }).strict()),
  /** Troca o texto de uma mensagem da fila (anexos ficam). 'conflict' se ela ja saiu. */
  'leader.queueEdit': command<void>()(
    z
      .object({
        taskId: idSchema,
        id: z.number().int().positive(),
        text: z.string().max(MAX_DESCRIPTION_CHARS),
      })
      .strict(),
  ),
  'leader.queueDelete': command<void>()(
    z.object({ taskId: idSchema, id: z.number().int().positive() }).strict(),
  ),
  /** Parar e enviar: cancela o turno em curso; a fila sai no turno seguinte. */
  'leader.queueSendNow': command<void>()(z.object({ taskId: idSchema }).strict()),

  'terminal.attach': command<TerminalAttachResult>()(z.object({ sessionId: idSchema }).strict()),
  'terminal.write': command<void>()(
    z.object({ sessionId: idSchema, data: z.string().max(1_000_000) }).strict(),
  ),
  'terminal.resize': command<void>()(
    z
      .object({
        sessionId: idSchema,
        cols: z.number().int().min(2).max(1_000),
        rows: z.number().int().min(1).max(1_000),
      })
      .strict(),
  ),

  /** Terminais da tarefa, na ordem de abertura. [] se nenhum. */
  'taskTerminals.list': command<TaskTerminal[]>()(z.object({ taskId: idSchema }).strict()),
  /** Abre um terminal novo na pasta da tarefa. Sem command abre um shell. Limite: MAX_TASK_TERMINALS. */
  'taskTerminals.open': command<TaskTerminal>()(
    z
      .object({
        taskId: idSchema,
        command: z.string().trim().min(1).max(2_000).optional(),
        title: titleSchema.optional(),
        shortcutId: idSchema.optional(),
      })
      .strict(),
  ),
  /** Mata o processo e tira o terminal da lista. */
  'taskTerminals.close': command<void>()(
    z.object({ taskId: idSchema, terminalId: idSchema }).strict(),
  ),
  /** Estado do terminal (sem abrir nada): para a tela ligar o xterm e repintar o scrollback. */
  'taskTerminals.attach': command<TaskTerminalAttach>()(
    z.object({ taskId: idSchema, terminalId: idSchema }).strict(),
  ),

  /** Atalhos do projeto mais os globais, na ordem de position. */
  'shortcuts.list': command<Shortcut[]>()(z.object({ projectId: idSchema }).strict()),
  /** Sem id cria; com id edita. projectId null = vale em todos os projetos. */
  'shortcuts.save': command<Shortcut>()(
    z
      .object({
        id: idSchema.optional(),
        projectId: idSchema.nullable(),
        name: z.string().trim().min(1).max(60),
        command: z.string().trim().min(1).max(2_000),
      })
      .strict(),
  ),
  'shortcuts.delete': command<void>()(z.object({ id: idSchema }).strict()),

  /** Perguntas abertas de "Precisa de voce" no projeto. */
  'questions.list': command<UserQuestion[]>()(z.object({ projectId: idSchema }).strict()),
  'questions.answer': command<UserQuestion>()(
    z
      .object({ questionId: idSchema, answers: z.array(questionAnswerSchema).min(1).max(4) })
      .strict(),
  ),
  'questions.dismiss': command<UserQuestion>()(z.object({ questionId: idSchema }).strict()),
} as const

export type IpcCommands = typeof ipcCommands
export type IpcCommandChannel = keyof IpcCommands
/** Entrada ja validada, como o handler do main recebe. */
export type IpcCommandInput<C extends IpcCommandChannel> = z.output<IpcCommands[C]['input']>
/** Entrada como a tela manda (antes de defaults/trim do schema). */
export type IpcCommandRequest<C extends IpcCommandChannel> = z.input<IpcCommands[C]['input']>
export type IpcCommandOutput<C extends IpcCommandChannel> = IpcCommands[C]['output']

export interface IpcInvokeRequest {
  channel: string
  input: unknown
}

/** Quem chamou: id do webContents. Handlers que nao precisam dele o ignoram. */
export interface IpcCallContext {
  senderId: number
}

/** Handlers que o main registra. Erros de dominio: lance DomainError. */
export type IpcCommandHandlers = {
  [C in IpcCommandChannel]: (
    input: IpcCommandInput<C>,
    context?: IpcCallContext,
  ) => Promise<IpcCommandOutput<C>>
}

export function isIpcCommandChannel(value: unknown): value is IpcCommandChannel {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ipcCommands, value)
}

/**
 * Valida o pedido cru vindo do renderer. Devolve o canal e a entrada tipada,
 * ou um erro 'invalid_input' pronto para responder.
 */
export function parseIpcInvokeRequest(
  raw: unknown,
):
  | { ok: true; channel: IpcCommandChannel; input: unknown }
  | { ok: false; error: DomainErrorPayload } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: { code: 'invalid_input', message: 'pedido IPC malformado' } }
  }
  const { channel, input } = raw as Partial<IpcInvokeRequest>
  if (!isIpcCommandChannel(channel)) {
    return {
      ok: false,
      error: { code: 'invalid_input', message: `comando IPC desconhecido: ${String(channel)}` },
    }
  }
  const parsed = ipcCommands[channel].input.safeParse(input ?? {})
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: 'invalid_input',
        message: `entrada inválida para ${channel}: ${z.prettifyError(parsed.error)}`,
      },
    }
  }
  return { ok: true, channel, input: parsed.data }
}

// ---------------------------------------------------------------------------
// Eventos (main -> tela)
// ---------------------------------------------------------------------------

/** Aviso rapido ao usuario (ferramenta avisar ou tarefa_concluir). Vive so em memoria no main. */
export interface UserNotice {
  id: string
  taskId: string
  taskName: string
  projectId: string
  projectName: string
  text: string
  createdAt: number
}

export interface IpcEvents {
  /** Mudanca de dominio, ja gravada no SQLite. */
  'domain.event': DomainEventEnvelope
  /** Lider da tarefa comecou ou parou um turno ('none' = sem Lider vivo). Leve; nao passa pelo SQLite. */
  'leader.activity': { taskId: string; activity: LeaderActivityState }
  /** Uso do contexto do Lider ACP mudou. Leve; nao passa pelo SQLite. */
  'leader.context': { taskId: string; used: number; size: number }
  /** A fila de mensagens do Lider mudou: a tela pede 'leader.queue' de novo. */
  'leader.queue': { taskId: string }
  /** Saida do terminal do Lider. Volume alto; nao passa pelo SQLite. */
  'terminal.data': { sessionId: string; data: string }
  'terminal.exit': { sessionId: string; exitCode: number | null; signal: string | null }
  /** A lista de terminais da tarefa mudou (abriu, fechou, saiu): a lista inteira, na ordem. */
  'taskTerminals.changed': { taskId: string; terminals: TaskTerminal[] }
  /** Um evento novo do SSE do second-brain. */
  'brain.activity': BrainActivityEvent
  /** Historico enviado ao abrir o SSE. */
  'brain.history': BrainActivityEvent[]
  'update.state': UpdateState
  /** Aviso novo para a tela (toast). */
  'notice.created': UserNotice
  /** Clique na notificacao do sistema: a tela abre a tarefa do aviso. */
  'notice.open': { taskId: string; projectId: string }
}

export type IpcEventChannel = keyof IpcEvents

export interface IpcEventMessage<C extends IpcEventChannel = IpcEventChannel> {
  channel: C
  payload: IpcEvents[C]
}

export const IPC_EVENT_CHANNELS = [
  'domain.event',
  'leader.activity',
  'leader.context',
  'leader.queue',
  'terminal.data',
  'terminal.exit',
  'taskTerminals.changed',
  'brain.activity',
  'brain.history',
  'update.state',
  'notice.created',
  'notice.open',
] as const satisfies readonly IpcEventChannel[]

// ---------------------------------------------------------------------------
// API exposta pelo preload em window.eclipse
// ---------------------------------------------------------------------------

export interface EclipseApi {
  invoke<C extends IpcCommandChannel>(
    channel: C,
    input: IpcCommandRequest<C>,
  ): Promise<IpcResult<IpcCommandOutput<C>>>
  /** Assina um evento. Devolve a funcao que cancela a assinatura. */
  on<C extends IpcEventChannel>(channel: C, listener: (payload: IpcEvents[C]) => void): () => void
  /** Caminho no disco de um arquivo solto no app (File.path nao existe no Electron 41). */
  pathForFile(file: File): string
}
