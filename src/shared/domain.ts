/**
 * Modelo de dados do Eclipse Code novo.
 *
 * Segue o vocabulario do A2A v1.0 (Task, TaskState, Message, Part, Artifact,
 * referenceTaskIds), so por dentro do app: nao ha servidor A2A nem rede entre agentes.
 *
 * Mapa A2A -> app:
 *   contextId           -> Task (a tarefa do usuario, com worktree e Lider)
 *   Task + TaskState    -> Subtask (o trabalho de um membro)
 *   Message + Part      -> Message (historico da subtarefa)
 *   Artifact + Part     -> Artifact (a entrega do membro)
 *   AgentCard + skills  -> Role (papel do time)
 *
 * Invariantes (garantidas pelo TaskService no main, unico dono da escrita):
 *   I1. Estado final (completed | failed | canceled) nunca muda. Correcao vira
 *       subtarefa nova com referenceTaskIds apontando para a anterior.
 *   I2. Cada sessao pertence a uma tarefa. Cada tarefa tem no maximo um Lider vivo.
 *   I3. Toda escrita vai ao SQLite antes de qualquer evento para a tela.
 *
 * Tipos aqui sao dados puros e serializaveis (IPC, SQLite, MCP). Nada de classes,
 * exceto DomainError, que so atravessa fronteiras como DomainErrorPayload.
 */

// ---------------------------------------------------------------------------
// Primitivos
// ---------------------------------------------------------------------------

/** Milissegundos desde a epoca Unix (Date.now()). Todo horario do dominio usa isto. */
export type EpochMs = number

export type ProjectId = string
export type RoleId = string
export type TaskId = string
export type SubtaskId = string
export type MessageId = string
export type ArtifactId = string
export type SessionId = string
export type TurnId = string
export type QuestionId = string

/** Objeto JSON serializavel. */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }
export type JsonObject = { [key: string]: JsonValue }

/** Agentes suportados. So Claude e Codex. */
export const PROVIDERS = ['claude', 'codex'] as const
export type Provider = (typeof PROVIDERS)[number]

/**
 * Acesso do papel, imposto pelo app ao membro (nao so pedido no prompt):
 *   full      = tudo.
 *   no_commit = nao faz git commit, push nem merge.
 *   read_only = nao edita arquivo e tambem nao faz commit, push nem merge.
 * O Lider e sempre 'full'.
 */
export const ROLE_ACCESS = ['full', 'no_commit', 'read_only'] as const
export type RoleAccess = (typeof ROLE_ACCESS)[number]

export const PROVIDER_LABELS: Record<Provider, string> = {
  claude: 'Claude',
  codex: 'Codex',
}

// ---------------------------------------------------------------------------
// Project e Role
// ---------------------------------------------------------------------------

export interface Project {
  id: ProjectId
  name: string
  /** Pasta absoluta do repositorio git. Unica entre projetos. */
  rootPath: string
  /** Cor do nome no Seguindo (#rrggbb[aa]); null = sem cor. */
  textColor: string | null
  /** Cor de fundo da etiqueta no Seguindo (#rrggbb[aa]); null = sem cor. */
  bgColor: string | null
  /** Pasta absoluta das worktrees das tarefas novas; null = padrao do app. */
  worktreesPath: string | null
  createdAt: EpochMs
  updatedAt: EpochMs
}

/** Papel do time (AgentCard + skills no A2A). */
export interface Role {
  id: RoleId
  projectId: ProjectId
  /** Nome curto exibido na lista ("Revisor", "Frontend"). Unico por projeto. */
  name: string
  description: string
  provider: Provider
  /** Id do modelo passado ao CLI/ACP ("opus", "haiku", "gpt-5.5"). null = padrao do provedor. */
  model: string | null
  /**
   * Prompt do papel. Para membros vira o prompt de sistema da sessao ACP; para o
   * Lider vira o prompt inicial do terminal. Pode conter {{tarefa}}, {{subtarefa}},
   * {{instrucoes}}, {{worktree}}, {{branch}} (ver PROMPT_TEMPLATE_VARIABLES).
   */
  promptTemplate: string
  /** true para o papel de Lider. No maximo um por projeto. */
  isLead: boolean
  /** Acesso imposto ao membro deste papel. O Lider e sempre 'full'. */
  access: RoleAccess
  createdAt: EpochMs
  updatedAt: EpochMs
}

export const PROMPT_TEMPLATE_VARIABLES = [
  'tarefa',
  'subtarefa',
  'instrucoes',
  'worktree',
  'branch',
] as const
export type PromptTemplateVariable = (typeof PROMPT_TEMPLATE_VARIABLES)[number]

// ---------------------------------------------------------------------------
// Task (contextId no A2A)
// ---------------------------------------------------------------------------

/** 'team': Lider + subtarefas. 'solo': secao "Avulsos": agente (papel ou provedor) ou Terminal (sem os dois). */
export const TASK_KINDS = ['team', 'solo'] as const
export type TaskKind = (typeof TASK_KINDS)[number]

export const TASK_STATUSES = ['open', 'archived'] as const
export type TaskStatus = (typeof TASK_STATUSES)[number]

/**
 * Status de trabalho da tarefa (o que a lista mostra e agrupa), na ordem da tela.
 * Dono: TaskService. Regras automaticas em taskWorkflow.ts.
 *
 *   a_fazer -> em_andamento -> (pergunta <-> em_andamento) -> em_revisao
 *     -> pronto_lancar -> subiu -> lancado
 *   (subiu = "Lancada": o usuario subiu o codigo, mas a tarefa segue aberta e o chat continua
 *    visivel; nao arquiva)
 *   (esperando_outra: a tarefa nasceu com waitForTaskId e espera a outra subir; sem Lider)
 *   (cancelado fica depois de lancado: abandona a tarefa, com o mesmo efeito de arquivar)
 *   (em_espera: o usuario deixa a tarefa de lado; fecha os agentes mas a tarefa segue aberta)
 *
 * Invariantes:
 *   W1. pronto_lancar, subiu, esperando_outra, em_espera, lancado e cancelado so o usuario escolhe
 *       (USER_ONLY_TASK_WORKFLOW_STATUSES). Agente via MCP nunca escreve. Excecoes do app, sempre
 *       pelo mesmo caminho do usuario (TeamCoordinator):
 *       - "Colocar em espera apos X horas": standbyIdleTasks poe em_espera a tarefa parada (pula subiu e personalizado).
 *       - "Concluir lancadas apos X horas": completeReleasedTasks move subiu -> lancado.
 *       - esperando_outra: so o app escreve, na criacao com depois_de (o menu de status nao oferece);
 *         quando a outra vira subiu ou lancado, o app move a tarefa para a_fazer e abre o Lider.
 *   W2. lancado e cancelado sao finais para a automacao: nada automatico tira a tarefa de la.
 *   W3. status 'archived' <=> lancado, cancelado ou personalizado com behavior 'done' (lancar,
 *       cancelar ou escolher esse personalizado arquiva; sair para um status aberto desarquiva).
 *       statusArchives e a unica regra; o main entrega o resultado em TaskStatusDefinition.archives.
 *   W4. workflowStatus === 'personalizado' <=> customStatusId !== null. 'personalizado' e o valor
 *       embutido de todo status criado pelo usuario (custom_task_statuses); o id do status fica em
 *       customStatusId. So o usuario escolhe. O behavior do status decide o efeito nos agentes:
 *       'active' (padrao) os agentes seguem e work_started nao tira; 'standby' fecha os agentes como
 *       em_espera e work_started, pergunta e conclusao tiram; 'done' arquiva como lancado e a
 *       automacao nao tira (W2). Toda mudanca para outro status zera customStatusId, as automaticas tambem.
 */
export const TASK_WORKFLOW_STATUSES = [
  'a_fazer',
  'esperando_outra',
  'em_andamento',
  'pergunta',
  'em_revisao',
  'pronto_lancar',
  'subiu',
  'personalizado',
  'em_espera',
  'lancado',
  'cancelado',
] as const
export type TaskWorkflowStatus = (typeof TASK_WORKFLOW_STATUSES)[number]

export const TASK_WORKFLOW_STATUS_LABELS: Record<TaskWorkflowStatus, string> = {
  a_fazer: 'A fazer',
  esperando_outra: 'Esperando outra',
  em_andamento: 'Em andamento',
  pergunta: 'Pergunta para você',
  em_revisao: 'Em revisão',
  pronto_lancar: 'Pronto pra lançar',
  subiu: 'Lançada',
  personalizado: 'Personalizado',
  em_espera: 'Em espera',
  lancado: 'Concluída',
  cancelado: 'Cancelada',
}

/** Efeito de um status personalizado nos agentes (W4). */
export const CUSTOM_STATUS_BEHAVIORS = ['active', 'standby', 'done'] as const
export type CustomStatusBehavior = (typeof CUSTOM_STATUS_BEHAVIORS)[number]

/** Status embutido que arquiva a tarefa (W3). Para o personalizado, use statusArchives. */
export function isArchivedWorkflowStatus(status: TaskWorkflowStatus): boolean {
  return status === 'lancado' || status === 'cancelado'
}

/** Regra unica de W3: o status (embutido ou personalizado com o behavior dele) arquiva a tarefa? */
export function statusArchives(
  status: TaskWorkflowStatus,
  behavior: CustomStatusBehavior | null,
): boolean {
  return status === 'personalizado' ? behavior === 'done' : isArchivedWorkflowStatus(status)
}

/** Status que agente e automacao nunca escrevem (W1). */
export const USER_ONLY_TASK_WORKFLOW_STATUSES = [
  'pronto_lancar',
  'subiu',
  'esperando_outra',
  'personalizado',
  'em_espera',
  'lancado',
  'cancelado',
] as const

/** Quem pede a mudanca de status: o usuario (tela) ou um agente (MCP). */
export type TaskWorkflowActor = 'user' | 'agent'

export function isUserOnlyTaskWorkflowStatus(status: TaskWorkflowStatus): boolean {
  return (USER_ONLY_TASK_WORKFLOW_STATUSES as readonly TaskWorkflowStatus[]).includes(status)
}

export interface Task {
  id: TaskId
  projectId: ProjectId
  /** contextId do A2A. Estavel; agrupa subtarefas, mensagens e entregas da tarefa. */
  contextId: string
  /**
   * Pedido original do usuario. Nao muda e e o que vai nos prompts.
   */
  title: string
  /** Nome curto mostrado na tela. Comeca igual ao title; o Lider troca com tarefa_renomear. Nunca vazio. */
  name: string
  /** Detalhes do pedido, escritos na criacao. Imutavel como o title; '' quando nao ha. */
  description: string
  /** Issue do GitHub ligada pelo Lider (tarefa_vincular_issue), formato owner/repo#N. null = sem issue. */
  issueRef: string | null
  kind: TaskKind
  /**
   * Pasta onde o Lider e os membros rodam. null = sem worktree propria, roda na
   * raiz do projeto, na branch atual (vale para 'solo' e 'team').
   */
  worktreePath: string | null
  /** Branch da worktree. null quando worktreePath e null. */
  branch: string | null
  /** Branch de onde a worktree saiu. null quando nao ha worktree. */
  baseBranch: string | null
  /** Papel usado para abrir o Lider (ou o agente avulso). */
  leadRoleId: RoleId | null
  /** Provedor do agente avulso quando leadRoleId e null (kind 'solo'); sem os dois = Terminal. */
  soloProvider: Provider | null
  status: TaskStatus
  /** Status de trabalho mostrado na lista (ver TASK_WORKFLOW_STATUSES). */
  workflowStatus: TaskWorkflowStatus
  /** Id do status personalizado (W4). null quando workflowStatus nao e 'personalizado'. */
  customStatusId: string | null
  /**
   * Tarefa que esta precisa esperar (tarefa_iniciar com depois_de). Escrito so na criacao; null =
   * nao espera. Quem espera nasce em esperando_outra.
   */
  waitForTaskId: TaskId | null
  /** Comando da aba Iniciar (ex. `pnpm dev`). null = ainda nao configurado. */
  startCommand: string | null
  /** Subpasta relativa (dentro da pasta base da tarefa) onde o comando roda. */
  startDir: string | null
  createdAt: EpochMs
  updatedAt: EpochMs
  archivedAt: EpochMs | null
}

/**
 * Status como a tela mostra e edita (taskStatuses.list). `id` e a chave embutida ou o id do
 * personalizado. `name` ja vem resolvido (nome escolhido ou padrao).
 */
export interface TaskStatusDefinition {
  id: string
  builtin: boolean
  name: string
  /** Nome padrao do embutido; null nos personalizados. */
  defaultName: string | null
  /** '#rrggbb'; null = cor padrao do icone. */
  color: string | null
  /** Tarefas (de todos os projetos) neste status. */
  taskCount: number
  /** false so em esperando_outra: o usuario edita nome e cor, mas nao escolhe na tarefa. */
  selectable: boolean
  /** Efeito nos agentes (W4); null nos embutidos. */
  behavior: CustomStatusBehavior | null
  /** Tarefa neste status fica arquivada (W3), ja calculado pelo main. */
  archives: boolean
}

/** Status criado pelo usuario (tabela custom_task_statuses). */
export interface CustomTaskStatus {
  id: string
  name: string
  color: string
  behavior: CustomStatusBehavior
  createdAt: EpochMs
}

/** Nome e cor escolhidos para um status embutido; null = padrao. */
export interface TaskStatusOverride {
  status: TaskWorkflowStatus
  name: string | null
  color: string | null
}

export const TASK_STATUS_NAME_MAX = 40
export const TASK_STATUS_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/

/** Chave do status da tarefa nas definicoes: id do personalizado ou o status embutido. */
export function taskStatusKey(task: Pick<Task, 'workflowStatus' | 'customStatusId'>): string {
  return task.customStatusId ?? task.workflowStatus
}

/** A tarefa esta num status que arquiva (W3)? Usa o archives da definicao; sem ela, a regra do embutido. */
export function taskArchives(
  defs: readonly Pick<TaskStatusDefinition, 'id' | 'archives'>[],
  task: Pick<Task, 'workflowStatus' | 'customStatusId'>,
): boolean {
  const key = taskStatusKey(task)
  return defs.find((d) => d.id === key)?.archives ?? isArchivedWorkflowStatus(task.workflowStatus)
}

/** Nome do status da tarefa para qualquer texto: o resolvido da definicao ou o rotulo padrao. */
export function taskStatusName(
  defs: readonly Pick<TaskStatusDefinition, 'id' | 'name'>[],
  task: Pick<Task, 'workflowStatus' | 'customStatusId'>,
): string {
  const key = taskStatusKey(task)
  return defs.find((d) => d.id === key)?.name ?? TASK_WORKFLOW_STATUS_LABELS[task.workflowStatus]
}

/** Terminal: avulso sem agente (so o shell da aba Terminal, sem Sessão nem vaga). */
export function isTerminalTask(task: Pick<Task, 'kind' | 'leadRoleId' | 'soloProvider'>): boolean {
  return task.kind === 'solo' && !task.leadRoleId && !task.soloProvider
}

// ---------------------------------------------------------------------------
// Subtask (Task + TaskState no A2A)
// ---------------------------------------------------------------------------

/**
 * Estados da subtarefa, mesmos nomes do TaskState do A2A.
 *
 *   submitted -> working -> (input_required <-> working) -> completed | failed | canceled
 *
 * completed, failed e canceled sao finais (I1).
 */
export const SUBTASK_STATES = [
  'submitted',
  'working',
  'input_required',
  'completed',
  'failed',
  'canceled',
] as const
export type SubtaskState = (typeof SUBTASK_STATES)[number]

/** Rotulos da tela, em portugues. */
export const SUBTASK_STATE_LABELS: Record<SubtaskState, string> = {
  submitted: 'na fila',
  working: 'trabalhando',
  input_required: 'dúvida',
  completed: 'pronto',
  failed: 'bloqueado',
  canceled: 'cancelada',
}

export const FINAL_SUBTASK_STATES = ['completed', 'failed', 'canceled'] as const
export type FinalSubtaskState = (typeof FINAL_SUBTASK_STATES)[number]

export function isFinalSubtaskState(state: SubtaskState): state is FinalSubtaskState {
  return (FINAL_SUBTASK_STATES as readonly SubtaskState[]).includes(state)
}

/** Transicoes permitidas. Tudo que nao esta aqui e recusado com 'invalid_transition'. */
export const SUBTASK_TRANSITIONS: Readonly<Record<SubtaskState, readonly SubtaskState[]>> = {
  // failed: o membro nem abriu (spawn_failed). input_required: o app reiniciou antes de o
  // membro abrir; a subtarefa fica parada esperando o Lider.
  submitted: ['working', 'input_required', 'failed', 'canceled'],
  working: ['input_required', 'completed', 'failed', 'canceled'],
  // working: o Lider respondeu (novo session/prompt, ou membro reaberto depois do reinicio).
  // failed: o membro nao reabriu.
  input_required: ['working', 'failed', 'canceled'],
  completed: [],
  failed: [],
  canceled: [],
}

export function canTransitionSubtask(from: SubtaskState, to: SubtaskState): boolean {
  return SUBTASK_TRANSITIONS[from].includes(to)
}

/**
 * Motivo estruturado de uma subtarefa 'failed' (bloqueado) ou de um turno com erro.
 * O texto para a tela fica em Subtask.statusMessage.
 */
export const SUBTASK_FAILURE_CODES = [
  /** O membro chamou entregar com estado bloqueado. */
  'member_blocked',
  /** O processo do membro morreu no meio do turno ("bloqueado: processo morreu"). */
  'process_exited',
  /** Vigia de silencio: sem saida por tempo demais ("bloqueado: sem resposta"). */
  'silent_timeout',
  /** Tempo maximo por turno estourou. */
  'turn_timeout',
  /**
   * Sessao nao voltou depois de reiniciar o app ("bloqueado: sessao perdida"). Legado: hoje
   * o reinicio deixa a subtarefa parada em input_required, esperando o Lider.
   */
  'session_lost',
  /** Nao foi possivel abrir o processo do membro. */
  'spawn_failed',
  /** stopReason 'refusal' sem entrega. */
  'refusal',
  /** stopReason 'max_tokens' ou 'max_turn_requests' sem entrega. */
  'limit_reached',
  /** Erro de protocolo ACP ou erro inesperado. */
  'error',
] as const
export type SubtaskFailureCode = (typeof SUBTASK_FAILURE_CODES)[number]

export interface Subtask {
  id: SubtaskId
  taskId: TaskId
  roleId: RoleId
  title: string
  /** Instrucoes do Lider no subtarefa_criar. Imutavel. */
  instructions: string
  state: SubtaskState
  /** Ultima mensagem de estado (A2A TaskStatus.message, resumida em texto). */
  statusMessage: string | null
  /** Preenchido quando state = 'failed'. */
  failureCode: SubtaskFailureCode | null
  /** Subtarefas de origem (A2A referenceTaskIds). Correcao aponta para a anterior. */
  referenceTaskIds: SubtaskId[]
  /** Sessao ACP do membro. null enquanto 'submitted' sem processo. */
  sessionId: SessionId | null
  createdAt: EpochMs
  updatedAt: EpochMs
  /** Quando entrou num estado final. null enquanto nao e final. */
  finishedAt: EpochMs | null
}

// ---------------------------------------------------------------------------
// Part, Message, Artifact
// ---------------------------------------------------------------------------

/** Part do A2A v1.0: texto, arquivo ou dados estruturados. */
export type Part =
  | { kind: 'text'; text: string; metadata?: JsonObject }
  | {
      kind: 'file'
      /** Caminho relativo a worktree, caminho absoluto ou URI file://. */
      uri: string
      name?: string
      mediaType?: string
      metadata?: JsonObject
    }
  | { kind: 'data'; data: JsonObject; metadata?: JsonObject }

/** Quem falou. 'leader' e 'user' falam com o membro; 'member' responde; 'system' e o app. */
export const MESSAGE_AUTHORS = ['leader', 'member', 'user', 'system'] as const
export type MessageAuthor = (typeof MESSAGE_AUTHORS)[number]

/** Historico da subtarefa (Message do A2A). */
export interface Message {
  id: MessageId
  taskId: TaskId
  subtaskId: SubtaskId
  author: MessageAuthor
  parts: Part[]
  /** Turno que a mensagem abriu (leader/user) ou fechou (member). null para 'system'. */
  turnId: TurnId | null
  createdAt: EpochMs
}

/** Estado que o membro informa ao entregar: pronto, duvida ou bloqueado. */
export const DELIVERY_STATES = ['completed', 'input_required', 'failed'] as const
export type DeliveryState = (typeof DELIVERY_STATES)[number]

export const DELIVERY_STATE_LABELS: Record<DeliveryState, string> = {
  completed: 'pronto',
  input_required: 'dúvida',
  failed: 'bloqueado',
}

export interface ChangedFile {
  /** Caminho relativo a worktree da tarefa. */
  path: string
  change: 'added' | 'modified' | 'deleted' | 'renamed'
  note?: string
}

export interface TestRun {
  /** Comando rodado, ex: "pnpm test src/x.test.ts". */
  command: string
  /** Resultado real, ex: "12 passed". */
  result: string
  passed: boolean | null
}

export const MAX_QUESTION_ITEMS = 4
export const MAX_QUESTION_OPTIONS = 6

export interface QuestionOption {
  id: string
  label: string
  description?: string
}

/** Um item de pergunta (o card de pergunta do app antigo). */
export interface QuestionItem {
  id: string
  prompt: string
  /** 0 opcoes = so texto livre. */
  options: QuestionOption[]
  multiSelect: boolean
  allowFreeText: boolean
}

export interface QuestionAnswer {
  itemId: string
  optionIds: string[]
  text: string | null
}

/**
 * O que o membro entrega. Vem da ferramenta MCP 'entregar' (format 'structured')
 * ou e montado pelo app a partir do texto do turno (format 'unformatted').
 */
export interface Delivery {
  state: DeliveryState
  summary: string
  files: ChangedFile[]
  tests: TestRun[]
  /** Duvidas do membro (1 a MAX_QUESTION_ITEMS) quando state = 'input_required'. */
  questions: QuestionItem[]
}

/** 'structured': veio do entregar. 'unformatted': montado do texto final ("sem formato"). */
export const ARTIFACT_FORMATS = ['structured', 'unformatted'] as const
export type ArtifactFormat = (typeof ARTIFACT_FORMATS)[number]

/** Entrega gravada (Artifact do A2A). Imutavel depois de gravada. */
export interface Artifact {
  id: ArtifactId
  taskId: TaskId
  subtaskId: SubtaskId
  sessionId: SessionId
  turnId: TurnId
  format: ArtifactFormat
  delivery: Delivery
  /** Conteudo extra em partes A2A (anexos, dados). Pode ser vazio. */
  parts: Part[]
  createdAt: EpochMs
}

// ---------------------------------------------------------------------------
// Session e Turn
// ---------------------------------------------------------------------------

/**
 * 'leader-pty': Lider (ou avulso) num terminal interativo, retomavel com --resume.
 * 'leader-acp': Lider rodando pelo ACP, com tela de chat (atividade em leader_activity).
 * 'member-acp': membro rodando pelo ACP, sem terminal.
 */
export const SESSION_KINDS = ['leader-pty', 'leader-acp', 'member-acp'] as const
export type SessionKind = (typeof SESSION_KINDS)[number]

/** Sessao de Lider (terminal ou ACP): no maximo uma viva por tarefa. */
export function isLeaderKind(kind: SessionKind): boolean {
  return kind === 'leader-pty' || kind === 'leader-acp'
}

export const SESSION_STATUSES = ['starting', 'running', 'exited'] as const
export type SessionStatus = (typeof SESSION_STATUSES)[number]

export const SESSION_END_REASONS = [
  /** O processo saiu sozinho. */
  'exited',
  /** O app encerrou de proposito (pronto, cancelar, arquivar, fechar). */
  'closed',
  /** O processo morreu de forma inesperada (sinal, crash). */
  'process_died',
  /** Nao voltou ao reiniciar o app. */
  'lost_on_restart',
  /** Nao chegou a abrir. */
  'spawn_failed',
] as const
export type SessionEndReason = (typeof SESSION_END_REASONS)[number]

export interface Session {
  id: SessionId
  taskId: TaskId
  /** Subtarefa do membro. null para o Lider. */
  subtaskId: SubtaskId | null
  roleId: RoleId | null
  kind: SessionKind
  provider: Provider
  model: string | null
  cwd: string
  /**
   * Id da sessao no provedor, usado para retomar: `claude --resume <id>`,
   * `codex resume <id>`, ou session/load no ACP. null ate ser descoberto.
   */
  providerSessionId: string | null
  /** pid do processo raiz. Apenas diagnostico; nao e verdade duravel. */
  pid: number | null
  status: SessionStatus
  /** Turno em andamento (membro). null fora de turno ou para o Lider. */
  activeTurnId: TurnId | null
  startedAt: EpochMs
  endedAt: EpochMs | null
  endReason: SessionEndReason | null
  exitCode: number | null
}

/** Motivo de fim de turno do ACP (session/prompt response.stopReason). */
export const STOP_REASONS = [
  'end_turn',
  'max_tokens',
  'max_turn_requests',
  'refusal',
  'cancelled',
] as const
export type StopReason = (typeof STOP_REASONS)[number]

/** Erro que encerra um turno sem stopReason. Nunca silencio: todo turno termina com um destes ou com stopReason. */
export const TURN_ERROR_CODES = [
  'process_exited',
  'silent_timeout',
  'turn_timeout',
  'session_closed',
  'spawn_failed',
  'protocol_error',
  /** O app fechou com o turno aberto; a recuperacao na partida seguinte fechou o turno. */
  'app_restarted',
] as const
export type TurnErrorCode = (typeof TURN_ERROR_CODES)[number]

export interface TurnError {
  code: TurnErrorCode
  message: string
  exitCode?: number | null
  signal?: string | null
}

/** Um session/prompt de um membro. */
export interface Turn {
  id: TurnId
  sessionId: SessionId
  subtaskId: SubtaskId
  startedAt: EpochMs
  endedAt: EpochMs | null
  stopReason: StopReason | null
  error: TurnError | null
  /** Texto final montado do turno (ultimo trecho de texto depois da ultima ferramenta). */
  finalText: string | null
}

/** Como um turno terminou. Exatamente um dos dois; nunca "nada". */
export type TurnOutcome =
  { kind: 'stopped'; stopReason: StopReason } | { kind: 'error'; error: TurnError }

/**
 * Resultado de MemberRuntime.prompt. A promessa sempre resolve (nunca fica pendente):
 * processo morto, vigia de silencio e tempo maximo viram outcome.kind = 'error'.
 */
export interface TurnResult {
  turnId: TurnId
  sessionId: SessionId
  outcome: TurnOutcome
  /** Texto final montado do turno (ver assembleFinalText). Pode ser ''. */
  finalText: string
  /** Entregas gravadas pelo 'entregar' durante este turno, em ordem. */
  deliveries: Artifact[]
  startedAt: EpochMs
  endedAt: EpochMs
}

// ---------------------------------------------------------------------------
// ActivityEvent (aba "Atividade" do membro)
// ---------------------------------------------------------------------------

export const TOOL_CALL_STATUSES = ['pending', 'in_progress', 'completed', 'failed'] as const
export type ToolCallStatus = (typeof TOOL_CALL_STATUSES)[number]

/**
 * Diff de arquivo que o agente mandou numa ferramenta de edicao (ACP ToolCallContent "diff").
 * oldText null = arquivo novo. Textos cortados em MAX_ACTIVITY_TEXT_CHARS; ate
 * MAX_ACTIVITY_DIFFS por evento.
 */
export interface ActivityDiff {
  /** Caminho como o agente mandou (em geral absoluto, dentro da worktree). */
  path: string
  oldText: string | null
  newText: string
}

export const MAX_ACTIVITY_DIFFS = 20

/** Payload por tipo. Textos longos ja chegam cortados pelo runtime (MAX_ACTIVITY_TEXT_CHARS). */
export type ActivityPayload =
  /** O prompt que o app mandou neste turno. */
  | { kind: 'prompt'; text: string }
  /** Texto do agente. O runtime junta pedacos do mesmo bloco antes de gravar. */
  | { kind: 'text'; text: string }
  /** Raciocinio exibivel do agente, quando o provedor manda. */
  | { kind: 'thought'; text: string }
  | {
      kind: 'tool_call'
      toolCallId: string
      title: string
      /** Tipo ACP (read, edit, execute, search, fetch, think, other...). */
      toolKind: string | null
      status: ToolCallStatus
      input: JsonValue | null
      /** Diffs que chegaram com a chamada. Ausente em atividade gravada antes deste campo. */
      diffs?: ActivityDiff[]
    }
  | {
      kind: 'tool_result'
      toolCallId: string
      status: Extract<ToolCallStatus, 'completed' | 'failed'>
      output: string | null
      /** Diffs finais da ferramenta. Ausente em atividade gravada antes deste campo. */
      diffs?: ActivityDiff[]
    }
  | { kind: 'error'; message: string; code: TurnErrorCode | null }
  | { kind: 'turn_end'; stopReason: StopReason | null; error: TurnError | null }

export type ActivityKind = ActivityPayload['kind']

export const MAX_ACTIVITY_TEXT_CHARS = 16_000

export interface ActivityEvent {
  /** Sequencia crescente por sessao, comecando em 1. Chave de paginacao. */
  seq: number
  sessionId: SessionId
  subtaskId: SubtaskId
  turnId: TurnId
  at: EpochMs
  payload: ActivityPayload
}

/** O que o runtime emite; o TaskService atribui seq e grava. */
export type ActivityEventDraft = Omit<ActivityEvent, 'seq'>

/**
 * Payload do chat do Lider: o do membro, mais `origin: 'terminal'` no que foi importado do
 * historico da conversa (session/load) e aconteceu no terminal. Ausente = veio pelo chat.
 */
export type LeaderActivityPayload = (ActivityPayload | LeaderRewindPayload) & {
  origin?: 'terminal'
}

/**
 * A conversa voltou para antes do 'prompt' toEventId. O historico e append-only: nada some do
 * banco, este evento diz que os de id >= toEventId anteriores a ele deixaram de valer.
 * `files`: os arquivos da worktree voltaram junto.
 */
export type LeaderRewindPayload = { kind: 'rewind'; toEventId: number; files: boolean }

/** Eventos que valem depois dos rewinds (os cortados saem; o proprio 'rewind' fica). */
export function activeLeaderEvents<E extends { id: number; payload: { kind: string } }>(
  events: readonly E[],
): E[] {
  let active: E[] = []
  for (const event of events) {
    const payload = event.payload as Partial<LeaderRewindPayload>
    if (payload.kind === 'rewind' && typeof payload.toEventId === 'number') {
      const to = payload.toEventId
      active = active.filter((e) => e.id < to)
    }
    active.push(event)
  }
  return active
}

/** Atividade do Lider ACP (tela de chat). Mesmo payload do membro; chave por tarefa. */
export interface LeaderActivityEvent {
  /** Id crescente global (AUTOINCREMENT). Chave de paginacao. */
  id: number
  taskId: TaskId
  sessionId: SessionId
  turnId: TurnId
  at: EpochMs
  payload: LeaderActivityPayload
}

/** O que o coordenador emite; o TaskService atribui id e grava. */
export type LeaderActivityEventDraft = Omit<LeaderActivityEvent, 'id'>

// ---------------------------------------------------------------------------
// Pergunta repassada ao usuario ("Precisa de voce")
// ---------------------------------------------------------------------------

/**
 * Estados da pergunta ao usuario. So 'open' esta aberta; os outros sao finais.
 *
 *   open -> answered              usuario respondeu no card.
 *   open -> dismissed             usuario deixou a decisao com o Lider (ou a tarefa foi lancada).
 *   open -> superseded            o Lider repassou pergunta nova na mesma tarefa.
 *   open -> answered_in_terminal  usuario apertou Enter no terminal do Lider da tarefa.
 *
 * Invariante Q1: pergunta fechada nunca reabre e nunca conta em "Precisa de voce".
 */
export const USER_QUESTION_STATUSES = [
  'open',
  'answered',
  'dismissed',
  'superseded',
  'answered_in_terminal',
] as const
export type UserQuestionStatus = (typeof USER_QUESTION_STATUSES)[number]

export const USER_QUESTION_STATUS_LABELS: Record<UserQuestionStatus, string> = {
  open: 'aberta',
  answered: 'respondida',
  dismissed: 'decisão com o Líder',
  superseded: 'substituída',
  answered_in_terminal: 'respondida no terminal',
}

/** Duvida que o Lider repassou ao usuario. Aparece em "Precisa de voce". */
export interface UserQuestion {
  id: QuestionId
  taskId: TaskId
  /** Subtarefa em duvida que originou a pergunta. null se o Lider perguntou por conta propria. */
  subtaskId: SubtaskId | null
  items: QuestionItem[]
  status: UserQuestionStatus
  answers: QuestionAnswer[] | null
  createdAt: EpochMs
  answeredAt: EpochMs | null
}

/** Comando salvo com nome. projectId null = vale em todos os projetos. */
export interface Shortcut {
  id: string
  projectId: ProjectId | null
  name: string
  command: string
  position: number
  createdAt: EpochMs
  updatedAt: EpochMs
}

/** Variaveis aceitas no comando do atalho, como {nome}. O main troca antes de abrir o terminal. */
export const SHORTCUT_VARIABLES = [
  { name: 'worktree_path', label: 'Pasta da tarefa (ou a raiz do projeto, sem worktree)' },
  { name: 'project_path', label: 'Raiz do projeto' },
  { name: 'project_name', label: 'Nome do projeto' },
  { name: 'branch', label: 'Branch da tarefa' },
  { name: 'base_branch', label: 'Branch de origem da tarefa' },
  { name: 'task_id', label: 'Id da tarefa' },
  { name: 'task_name', label: 'Nome da tarefa' },
] as const
export type ShortcutVariableName = (typeof SHORTCUT_VARIABLES)[number]['name']

// ---------------------------------------------------------------------------
// Eventos de dominio (main -> tela)
// ---------------------------------------------------------------------------

/**
 * Emitidos pelo TaskService DEPOIS do commit no SQLite (I3). Carregam a entidade
 * inteira, para a tela substituir sem refazer consulta.
 */
export type DomainEvent =
  | { type: 'project.upserted'; project: Project }
  | { type: 'project.removed'; projectId: ProjectId }
  | { type: 'role.upserted'; role: Role }
  | { type: 'role.deleted'; roleId: RoleId; projectId: ProjectId }
  | { type: 'task.upserted'; task: Task }
  | { type: 'subtask.upserted'; subtask: Subtask }
  | { type: 'message.added'; message: Message }
  | { type: 'artifact.added'; artifact: Artifact }
  | { type: 'session.upserted'; session: Session }
  | { type: 'turn.upserted'; turn: Turn }
  | { type: 'activity.appended'; events: ActivityEvent[] }
  | { type: 'leader_activity.appended'; events: LeaderActivityEvent[] }
  | { type: 'question.upserted'; question: UserQuestion }
  | { type: 'shortcut.upserted'; shortcut: Shortcut }
  | { type: 'shortcut.removed'; shortcutId: string; projectId: ProjectId | null }
  /** A lista de status (nome, cor, personalizados) mudou: a tela recarrega taskStatuses.list. */
  | { type: 'task_statuses.changed' }

export type DomainEventType = DomainEvent['type']

export interface DomainEventEnvelope {
  /** Revisao global crescente, gravada junto com a escrita. A tela descarta revisao menor que a ja vista. */
  revision: number
  at: EpochMs
  event: DomainEvent
}

// ---------------------------------------------------------------------------
// Erros
// ---------------------------------------------------------------------------

export const DOMAIN_ERROR_CODES = [
  'invalid_input',
  'not_found',
  'invalid_transition',
  /** Tentativa de mudar subtarefa em estado final (I1). */
  'final_state',
  /** Quem chamou nao tem permissao (ex: membro tentando criar subtarefa). */
  'forbidden',
  /** Conflito de unicidade ou de dono (ex: segundo Lider vivo na mesma tarefa). */
  'conflict',
  /** Recurso externo indisponivel (git, CLI do provedor, limite de agentes). */
  'unavailable',
  /** Apagar status personalizado que ainda tem tarefa (details.task_count). */
  'status_in_use',
  'internal',
] as const
export type DomainErrorCode = (typeof DOMAIN_ERROR_CODES)[number]

export interface DomainErrorPayload {
  code: DomainErrorCode
  message: string
  details?: JsonObject
}

export class DomainError extends Error {
  readonly code: DomainErrorCode
  readonly details: JsonObject | undefined

  constructor(code: DomainErrorCode, message: string, details?: JsonObject) {
    super(message)
    this.name = 'DomainError'
    this.code = code
    this.details = details
  }

  toPayload(): DomainErrorPayload {
    return this.details === undefined
      ? { code: this.code, message: this.message }
      : { code: this.code, message: this.message, details: this.details }
  }
}

export function toDomainErrorPayload(error: unknown): DomainErrorPayload {
  if (error instanceof DomainError) return error.toPayload()
  const message = error instanceof Error ? error.message : String(error)
  return { code: 'internal', message }
}
