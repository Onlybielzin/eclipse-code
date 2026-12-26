import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react'
import {
  activeLeaderEvents,
  SUBTASK_STATE_LABELS,
  type JsonValue,
  type Subtask,
  type Task,
} from '@shared/domain'
import {
  LEADER_MAX_ATTACHMENTS,
  LEADER_MAX_ATTACHMENT_BYTES,
  type LeaderQueueItem,
  type LeaderRewindFiles,
} from '@shared/ipc'
import { isRemote } from '../remote'
import { useAppState, useStore } from '../store/context'
import { clockHM } from '../store/format'
import { isLeaderWorking, mergeRewindDraft, pastedFiles } from '../store/leaderChat'
import {
  buildBlocks,
  groupItems,
  mcpName,
  EventRow,
  ReadsRow,
  ToolRow,
  type TimelineEvent,
  type ToolBlock,
} from './ActivityView'
import { partNumbers } from './overviewTimeline'
import { contextMeter, type ContextMeter } from './contextUsage'
import { useTooltip } from './tooltip'
import { QuestionBox } from './DeliveryView'
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  EditIcon,
  PlusIcon,
  StopSendIcon,
  TrashIcon,
} from './icons'
import { ConfirmBar } from './ConfirmBar'
import { LeaderMarkdown } from './leaderMarkdown'
import './leaderChat.css'

type RewindItem = { type: 'rewind'; key: string; files: boolean }
type Item = ReturnType<typeof groupItems>[number] | RewindItem
/** O que a mensagem do usuário precisa para "Voltar para cá". */
interface RewindCtx {
  /** Id do primeiro prompt do usuário: dele não há para onde voltar. */
  firstId: number | null
  /** Líder que não é Claude: o main sempre recusa o rewind, então não há botão. */
  supported: boolean
  working: boolean
  /** Mensagem com a confirmação aberta (só uma por vez) e a que está voltando agora. */
  asking: number | null
  setAsking: (eventId: number | null) => void
  busyId: number | null
  run: (eventId: number, files: boolean, hadFiles: boolean) => Promise<void>
}
const EMPTY: never[] = []
const EMPTY_SUBTASKS: Subtask[] = []
const NOTICE = '[eclipse]'
const noop = () => undefined

/** Hora HH:MM da mensagem. Na listra ela fica à esquerda do trilho; na mensagem do usuário vai no cabeçalho (ver leaderChat.css). */
function Stamp({ at }: { at?: number }) {
  return at === undefined ? null : <time className="lc-time">{clockHM(at)}</time>
}

function field(value: JsonValue | null, key: string): string | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const v = value[key]
    return typeof v === 'string' ? v : null
  }
  return null
}

/** "Anexos: a, b" e a ultima linha que o main poe no prompt com anexos. */
function splitAttachments(text: string): { body: string; names: string[] } {
  const m = /\n*Anexos: ([^\n]+)$/.exec(text)
  return m ? { body: text.slice(0, m.index), names: m[1]!.split(', ') } : { body: text, names: [] }
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="lc-notice" data-kind="notice">
      {children}
    </div>
  )
}

/** Ferramenta comum: uma linha recolhida; o clique mostra a linha completa com a saida. */
function ChatTool({
  block,
  worktree,
  label: given,
  summary,
}: {
  block: ToolBlock
  worktree: string | null
  label?: string
  summary?: string | null
}) {
  const [open, setOpen] = useState(false)
  const raw = block.input ?? (block.title || block.kind || 'ferramenta')
  // ToolSearch e similares listam "Tool: mcp__..."; a linha fica curta.
  const label = given ?? (/^Tool: /.test(raw) ? 'Carregou ferramentas' : raw)
  const state = block.failed ? 'falhou' : block.status === 'completed' ? 'concluída' : 'rodando'
  return (
    <div className="lc-tool">
      <button
        type="button"
        className="lc-tool-line"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span aria-hidden="true">
          {open ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
        </span>
        <span className={given ? 'lc-tool-name plain' : 'lc-tool-name'}>{label}</span>
        <span className={`lc-tool-state${block.failed ? ' bad' : ''}`}>
          {summary && !block.failed ? summary : state}
        </span>
      </button>
      {open && <ToolRow block={block} worktree={worktree} onSelect={noop} />}
    </div>
  )
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

/** Id da subtarefa no resultado de subtarefa_criar: JSON com "id" ou o texto "Subtarefa <id> criada". */
function createdId(output: string | null): string | null {
  if (!output) return null
  try {
    const id = field(JSON.parse(output) as JsonValue, 'id')
    if (id) return id
  } catch {
    // não é JSON: cai para o texto
  }
  return UUID.exec(output)?.[0] ?? null
}

function resultField(output: string | null, key: string): string | null {
  try {
    return output ? field(JSON.parse(output) as JsonValue, key) : null
  } catch {
    return null
  }
}

const MCP_LINES: Record<string, string> = {
  subtarefas_esperar: 'Esperou os membros',
  subtarefas_ver: 'Consultou as subtarefas',
  subtarefa_responder: 'Respondeu a parte',
  subtarefa_cancelar: 'Cancelou a parte',
  tarefa_renomear: 'Renomeou a tarefa',
  avisar: 'Avisou você',
  pergunta_repassar: 'Perguntou a você',
  tarefa_iniciar: 'Iniciou outra tarefa',
}
const MCP_CARDS = /^eclipse · (subtarefa_criar|tarefa_concluir)$/
const MCP_SHORT = new RegExp(`^eclipse · (${Object.keys(MCP_LINES).join('|')})$`)

/** "1 pronta" a partir do JSON de subtarefas_esperar. */
function waitSummary(output: string | null): string | null {
  try {
    const list = (JSON.parse(output ?? '') as { subtarefas?: { estado?: string }[] }).subtarefas
    if (!Array.isArray(list)) return null
    const ready = list.filter((x) => x.estado === 'pronto').length
    return ready === 1 ? '1 pronta' : `${ready} prontas`
  } catch {
    return null
  }
}

/** Ferramenta do Eclipse que não vira cartão: linha curta legível, detalhes ao clicar. */
function McpLine({
  block,
  taskId,
  worktree,
}: {
  block: ToolBlock
  taskId: string
  worktree: string | null
}) {
  const tool = mcpName(block.title)?.replace('eclipse · ', '') ?? ''
  const mine = useAppState((s) => s.subtasks[taskId]) ?? EMPTY_SUBTASKS
  let label = MCP_LINES[tool] ?? tool
  if (tool === 'subtarefa_responder' || tool === 'subtarefa_cancelar') {
    const id = createdId(block.output) ?? field(block.raw, 'subtarefa_id')
    const part = id ? partNumbers(mine).get(id) : undefined
    if (part) label = `${label} ${part}`
  }
  const summary = tool === 'subtarefas_esperar' ? waitSummary(block.output) : null
  return <ChatTool block={block} worktree={worktree} label={label} summary={summary} />
}

/** Selo de estado: um ícone (.ic desenha o fundo) e o texto. */
function CardState({ cls, text }: { cls: string; text: string }) {
  return (
    <span className={`lc-card-state ${cls.replace('st-', 'is-')}`}>
      <i className={`ic ${cls}`} aria-hidden="true" />
      {text}
    </span>
  )
}

function McpCard({ block, taskId }: { block: ToolBlock; taskId: string }) {
  const tool = mcpName(block.title)?.replace('eclipse · ', '') ?? ''
  // O agente do Claude manda o input vazio; o resultado traz titulo e papel.
  const role = field(block.raw, 'papel') ?? resultField(block.output, 'papel')
  const title = field(block.raw, 'titulo') ?? resultField(block.output, 'titulo')
  const mine = useAppState((s) => s.subtasks[taskId]) ?? EMPTY_SUBTASKS
  const roles = useAppState((s) => s.roles)
  const failed = block.failed
  const id = createdId(block.output)
  // Sem resultado (em curso), procura por título e papel só dentro desta tarefa.
  const subtask = failed
    ? null
    : id
      ? (mine.find((x) => x.id === id) ?? null)
      : (mine.find(
          (x) =>
            x.title === title &&
            (!role || roles[x.roleId]?.name.toLowerCase() === role.toLowerCase()),
        ) ?? null)
  const part = subtask ? partNumbers(mine).get(subtask.id) : undefined
  if (tool === 'subtarefa_criar') {
    return (
      <div className="lc-card lc-subcard" data-testid="mcp-subtask">
        {!failed && !role && !title ? (
          <span className="lc-card-title">Abrindo uma parte...</span>
        ) : (
          <>
            <span className="lc-card-title">{title ?? 'sem título'}</span>
            <div className="lc-card-meta">
              {failed && <CardState cls="st-failed" text="não abriu" />}
              {subtask && (
                <CardState cls={`st-${subtask.state}`} text={SUBTASK_STATE_LABELS[subtask.state]} />
              )}
              <span className="lc-role">{role ?? 'Membro'}</span>
              {part && <span className="lc-part">Parte {part}</span>}
            </div>
          </>
        )}
      </div>
    )
  }
  if (tool === 'tarefa_concluir') {
    return (
      <div className="lc-card" data-testid="mcp-done">
        <b>Concluiu a tarefa</b>
      </div>
    )
  }
  return null
}

const FILES_BLOCKED: Record<Exclude<LeaderRewindFiles, 'available'>, string> = {
  no_worktree: 'Esta tarefa não tem worktree própria.',
  no_snapshot: 'Não há foto dos arquivos desta mensagem.',
  members_working: 'Há membros trabalhando. Espere ou cancele as subtarefas.',
}

/** Por que "Conversa e arquivos" não está disponível; null com a escolha liberada. */
function filesReason(info: LeaderRewindFiles | 'loading' | 'error'): string | null {
  if (info === 'available') return null
  if (info === 'loading') return 'Verificando os arquivos desta mensagem...'
  if (info === 'error') return 'Não deu para verificar os arquivos desta mensagem.'
  return FILES_BLOCKED[info]
}

/** Botão de ícone "Voltar para cá": desabilitado com o Líder trabalhando, sempre com o motivo na dica. */
function RewindButton({
  at,
  preview,
  blocked,
  reason,
  asking,
  onClick,
  btnRef,
}: {
  at?: number
  /** Começo do texto da mensagem: duas mensagens no mesmo minuto ainda têm nomes diferentes. */
  preview: string
  blocked: boolean
  reason: string | null
  asking: boolean
  onClick: () => void
  btnRef: Ref<HTMLButtonElement>
}) {
  const hour = `(mensagem${at === undefined ? '' : ` das ${clockHM(at)}`}${preview ? `: ${preview}` : ''})`
  const { props, tip } = useTooltip(reason ?? 'Voltar para cá', { focusable: false })
  return (
    <button
      ref={btnRef}
      type="button"
      className="lc-rewind"
      aria-label={`Voltar para cá ${hour}`}
      aria-disabled={blocked || undefined}
      aria-expanded={asking}
      onClick={() => !blocked && onClick()}
      {...props}
    >
      <ArrowLeftIcon size={14} />
      {tip}
    </button>
  )
}

/** Confirmação no lugar: "Só a conversa", "Conversa e arquivos" (com o motivo se bloqueada) e Cancelar. */
function RewindBar({
  info,
  busy,
  eventId,
  onRun,
  onCancel,
}: {
  info: LeaderRewindFiles | 'loading' | 'error'
  busy: boolean
  eventId: number
  onRun: (files: boolean) => void
  onCancel: () => void
}) {
  const why = filesReason(info)
  const reasonId = `rw-why-${eventId}`
  return (
    <ConfirmBar
      label="Voltar a conversa para esta mensagem"
      confirmLabel="Só a conversa"
      busy={busy}
      onConfirm={() => onRun(false)}
      onCancel={onCancel}
      extra={
        <button
          type="button"
          className="primary"
          aria-disabled={busy || why !== null || undefined}
          aria-describedby={reasonId}
          onClick={() => !busy && why === null && onRun(true)}
        >
          Conversa e arquivos
        </button>
      }
    >
      {busy ? (
        <span role="status">Voltando...</span>
      ) : (
        <>
          Voltar a conversa para antes desta mensagem? O Líder esquece o que veio depois. O texto
          volta para a caixa.
          <span className="lc-rewind-note" id={reasonId}>
            {why ??
              'Conversa e arquivos: os arquivos da worktree voltam ao estado de antes desta mensagem. O que você, o Líder e os membros editaram depois é desfeito. Os commits ficam.'}
          </span>
        </>
      )}
    </ConfirmBar>
  )
}

function Bubble({
  text,
  at,
  eventId,
  taskId,
  rewind,
}: {
  text: string
  at?: number
  eventId: number
  taskId: string
  rewind: RewindCtx
}) {
  const store = useStore()
  const { body, names } = splitAttachments(text)
  const btn = useRef<HTMLButtonElement>(null)
  const [info, setInfo] = useState<LeaderRewindFiles | 'loading' | 'error'>('loading')
  const canRewind = rewind.supported && eventId !== rewind.firstId
  const busy = rewind.busyId === eventId
  const asking = rewind.asking === eventId || busy
  const open = () => {
    setInfo('loading')
    store.clearRewindError(taskId)
    rewind.setAsking(eventId)
    void store.rewindInfo(taskId, eventId).then((files) => setInfo(files ?? 'error'))
  }
  const close = () => {
    store.clearRewindError(taskId)
    rewind.setAsking(null)
    btn.current?.focus()
  }
  return (
    <div className="lc-you" data-kind="prompt" data-side="end" data-asking={asking || undefined}>
      <header className="lc-head">
        <b>Você</b>
        <Stamp at={at} />
        {canRewind && (
          <RewindButton
            at={at}
            preview={body.replace(/\s+/g, ' ').trim().slice(0, 40)}
            blocked={rewind.working || rewind.busyId !== null}
            reason={rewind.working ? 'Espere o Líder terminar ou aperte Parar.' : null}
            asking={asking}
            onClick={open}
            btnRef={btn}
          />
        )}
        {!canRewind && rewind.supported && <span className="lc-rewind-slot" aria-hidden="true" />}
      </header>
      <div className="lc-you-text">{body}</div>
      {names.length > 0 && (
        <div className="lc-you-files">
          {names.map((n) => (
            <span key={n} className="lc-chip">
              {n}
            </span>
          ))}
        </div>
      )}
      {canRewind && asking && (
        <RewindBar
          info={info}
          busy={busy}
          eventId={eventId}
          onRun={(files) => void rewind.run(eventId, files, names.length > 0)}
          onCancel={close}
        />
      )}
    </div>
  )
}

function Thought({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="lc-tool">
      <button
        type="button"
        className="lc-tool-line"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span aria-hidden="true">
          {open ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
        </span>
        <span className="lc-tool-name">Pensou</span>
      </button>
      {open && <p className="lc-thought">{text}</p>}
    </div>
  )
}

function ChatItem({
  item,
  taskId,
  worktree,
  rewind,
}: {
  item: Item
  taskId: string
  worktree: string | null
  rewind: RewindCtx
}) {
  if (item.type === 'rewind')
    return (
      <Notice>
        {item.files
          ? 'Conversa e arquivos voltaram para este ponto.'
          : 'Conversa voltou para este ponto.'}
      </Notice>
    )
  if (item.type === 'reads') return <ReadsRow group={item} />
  if (item.type === 'tool') {
    const mcp = mcpName(item.title) ?? ''
    if (MCP_CARDS.test(mcp)) return <McpCard block={item} taskId={taskId} />
    if (MCP_SHORT.test(mcp)) return <McpLine block={item} taskId={taskId} worktree={worktree} />
    return <ChatTool block={item} worktree={worktree} />
  }
  const p = item.ev.payload
  switch (p.kind) {
    case 'prompt':
      return p.text.startsWith(NOTICE) ? (
        <Notice>{p.text.slice(NOTICE.length).trim()}</Notice>
      ) : (
        <Bubble
          text={p.text}
          at={item.at}
          eventId={item.ev.id ?? -1}
          taskId={taskId}
          rewind={rewind}
        />
      )
    case 'text':
      return (
        <div className="lc-lead lc-msg">
          <header className="lc-head">
            <b>Líder</b>
            <Stamp at={item.at} />
          </header>
          <div className="lc-text">
            <LeaderMarkdown text={p.text} />
          </div>
        </div>
      )
    case 'thought':
      return <Thought text={p.text} />
    case 'turn_end':
      if (p.error) {
        return (
          <div className="lc-error">
            {p.error.code === 'app_restarted'
              ? 'O app reiniciou durante este turno.'
              : `O turno terminou com erro: ${p.error.message}`}
          </div>
        )
      }
      return p.stopReason === 'cancelled' ? <Notice>Você parou este turno.</Notice> : null
    case 'error':
      return <div className="lc-error">Erro: {p.message}</div>
    default:
      return <EventRow ev={item.ev} />
  }
}

function minutes(ms: number): string {
  const m = Math.floor(ms / 60_000)
  return m < 1 ? 'menos de 1 min' : `${m} min`
}

/** Medidor do uso do contexto: barra fina e percentual; os tokens vão na dica própria. */
function ContextGauge({ meter }: { meter: ContextMeter }) {
  const { props, tip } = useTooltip(meter.tokens)
  return (
    <div
      {...props}
      className="lc-meter"
      role="meter"
      aria-label="Uso do contexto"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={meter.percent}
      aria-valuetext={meter.text}
      data-level={meter.level}
    >
      <span className="lc-meter-label" aria-hidden="true">
        Contexto
      </span>
      <span className="lc-meter-track" aria-hidden="true">
        <span className="lc-meter-fill" style={{ width: `${meter.percent}%` }} />
      </span>
      <span className="lc-meter-pct" aria-hidden="true">
        {meter.percent}%
      </span>
      {meter.alert && (
        <span className="lc-meter-note" aria-hidden="true">
          quase cheio
        </span>
      )}
      {tip}
    </div>
  )
}

const EMPTY_QUEUE: LeaderQueueItem[] = []

/** Botão de ícone com dica própria e rótulo acessível. */
function QueueButton({
  label,
  onClick,
  children,
  btnRef,
}: {
  label: string
  onClick: () => void
  children: ReactNode
  btnRef?: Ref<HTMLButtonElement>
}) {
  const { props, tip } = useTooltip(label, { focusable: false })
  return (
    <button
      ref={btnRef}
      type="button"
      className="lc-queue-btn"
      aria-label={label}
      onClick={onClick}
      {...props}
    >
      {children}
      {tip}
    </button>
  )
}

/** Mensagem "Na fila": editar, excluir (com confirmação) e Parar e enviar (só com o Líder trabalhando). */
function QueueItem({
  item,
  taskId,
  working,
  onError,
  onGone,
}: {
  item: LeaderQueueItem
  taskId: string
  working: boolean
  onError: (message: string | null) => void
  /** O item saiu da fila com edição ou confirmação aberta; `byUser` quando foi ação dele. */
  onGone: (taskId: string, byUser: boolean) => void
}) {
  const store = useStore()
  const [mode, setMode] = useState<'view' | 'edit' | 'delete'>('view')
  const [draft, setDraft] = useState(item.text)
  const body = item.text || item.attachments.join(', ')
  const editBtn = useRef<HTMLButtonElement>(null)
  const deleteBtn = useRef<HTMLButtonElement>(null)
  // Botão que recebe o foco quando a edição ou a confirmação fecha.
  const back = useRef<'edit' | 'delete' | null>(null)
  const modeRef = useRef(mode)
  modeRef.current = mode
  // Ação do usuário em andamento: o item sair da fila por causa dela não é aviso.
  const acting = useRef(false)
  useEffect(
    () => () => {
      if (modeRef.current !== 'view' || acting.current) onGone(taskId, acting.current)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só no desmonte
    [],
  )
  useEffect(() => {
    if (mode !== 'view' || !back.current) return
    ;(back.current === 'edit' ? editBtn : deleteBtn).current?.focus()
    back.current = null
  }, [mode])
  const closeEdit = () => {
    back.current = 'edit'
    setMode('view')
  }
  const closeDelete = () => {
    back.current = 'delete'
    setMode('view')
  }
  const save = async () => {
    onError(null)
    acting.current = true
    const failure = await store.editQueuedMessage(taskId, item.id, draft)
    acting.current = false
    if (failure) onError(failure)
    else closeEdit()
  }
  const remove = async () => {
    onError(null)
    acting.current = true
    const failure = await store.deleteQueuedMessage(taskId, item.id)
    if (failure) {
      acting.current = false
      onError(failure)
    }
    setMode('view')
  }
  if (mode === 'edit') {
    return (
      <li data-kind="queued" data-mode="edit">
        <span className="lc-queue-tag">Na fila</span>
        <textarea
          className="lc-queue-edit"
          aria-label="Editar mensagem na fila"
          rows={2}
          value={draft}
          autoFocus
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation()
              closeEdit()
            } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void save()
            }
          }}
        />
        <button type="button" className="primary" onClick={() => void save()}>
          Salvar
        </button>
        <button type="button" className="ghost" onClick={closeEdit}>
          Cancelar
        </button>
      </li>
    )
  }
  return (
    <li data-kind="queued">
      <span className="lc-queue-tag">Na fila</span>
      <span className="lc-queue-text">{body}</span>
      {mode === 'delete' ? (
        <ConfirmBar
          label="Excluir mensagem da fila"
          confirmLabel="Excluir"
          onConfirm={() => void remove()}
          onCancel={closeDelete}
        >
          Excluir esta mensagem da fila? Ela não vai ao Líder.
        </ConfirmBar>
      ) : (
        <span className="lc-queue-actions">
          <QueueButton
            btnRef={editBtn}
            label="Editar mensagem"
            onClick={() => {
              setDraft(item.text)
              setMode('edit')
            }}
          >
            <EditIcon size={14} />
          </QueueButton>
          <QueueButton
            btnRef={deleteBtn}
            label="Excluir mensagem"
            onClick={() => setMode('delete')}
          >
            <TrashIcon size={14} />
          </QueueButton>
          {working && (
            <QueueButton label="Parar e enviar" onClick={() => void store.sendQueueNow(taskId)}>
              <StopSendIcon size={14} />
            </QueueButton>
          )}
        </span>
      )}
    </li>
  )
}

/** Tela de chat do Lider ACP: conversa ao vivo, caixa de escrever, menu / e anexos. */
export function LeaderChat({ task, visible = false }: { task: Task; visible?: boolean }) {
  const store = useStore()
  const all = useAppState((s) => s.leaderActivity[task.id]) ?? EMPTY
  // O chat mostra só o que vale depois dos rewinds.
  const events = useMemo(() => activeLeaderEvents(all), [all])
  const commands = useAppState((s) => s.leaderCommands[task.id]) ?? EMPTY
  const usage = useAppState((s) => s.leaderContext[task.id]) ?? null
  const context = usage ? contextMeter(usage.used, usage.size) : null
  const question = useAppState(
    (s) =>
      s.questions.find(
        (q) => q.taskId === task.id && q.subtaskId === null && q.status === 'open',
      ) ?? null,
  )
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading')
  const [attempt, setAttempt] = useState(0)
  const [text, setText] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [caretTick, setCaretTick] = useState(0)
  const draft = useAppState((s) => s.rewindDrafts[task.id]) ?? null
  const rewindState = useAppState((s) => s.rewindState[task.id]) ?? null
  const rewinding = rewindState !== null && rewindState.eventId !== null
  const rewindSupported = useAppState((s) =>
    task.leadRoleId ? s.roles[task.leadRoleId]?.provider === 'claude' : false,
  )
  const [askingId, setAskingId] = useState<number | null>(null)
  // Texto devolvido ainda não enviado: se a tela desmontar, volta ao store (ver o efeito abaixo).
  const returned = useRef<{ hadFiles: boolean } | null>(null)
  const textRef = useRef('')
  const mounted = useRef(true)
  const queue = useAppState((s) => s.leaderQueue[task.id]) ?? EMPTY_QUEUE
  const [dismissed, setDismissed] = useState(false)
  const [active, setActive] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const threadRef = useRef<HTMLDivElement | null>(null)
  const stickRef = useRef(true)
  const areaRef = useRef<HTMLTextAreaElement | null>(null)
  // Trocar de tarefa (ou voltar à aba Líder) já deixa a caixa pronta para digitar; no celular não, para o teclado não abrir sozinho.
  useEffect(() => {
    if (visible && !isRemote()) areaRef.current?.focus({ preventScroll: true })
  }, [visible, task.id])
  const pickRef = useRef<HTMLInputElement | null>(null)
  const taskIdRef = useRef(task.id)
  taskIdRef.current = task.id
  // Item que saiu da fila: foco na caixa e, se não foi ação do usuário, aviso do rascunho perdido.
  const itemGone = useCallback((id: string, byUser: boolean) => {
    if (id !== taskIdRef.current) return
    if (!byUser) setError('A mensagem já foi enviada ao Líder.')
    areaRef.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    let live = true
    setPhase('loading')
    void store.loadLeaderActivity(task.id).then((ok) => live && setPhase(ok ? 'ready' : 'error'))
    void store.loadLeaderCommands(task.id)
    void store.loadLeaderContext(task.id)
    void store.loadLeaderQueue(task.id)
    return () => {
      live = false
    }
  }, [store, task.id, attempt])

  const working = isLeaderWorking(events)
  // Anuncia só o fim de cada turno, nunca o texto em tempo real.
  const turnEnds = events.filter((e) => e.payload.kind === 'turn_end').length
  const seenEnds = useRef<{ taskId: string; n: number } | null>(null)
  const [announce, setAnnounce] = useState('')
  useEffect(() => {
    if (phase !== 'ready') return
    const seen = seenEnds.current
    if (seen && seen.taskId === task.id && turnEnds > seen.n) {
      // O espaço final força nova leitura quando a frase se repete.
      setAnnounce(`O Líder terminou de responder.${turnEnds % 2 ? '' : ' '}`)
    } else if (!seen || seen.taskId !== task.id || turnEnds < seen.n) {
      // Outra tarefa, ou um rewind cortou fins de turno: a contagem pode voltar ao mesmo número.
      setAnnounce('')
    }
    seenEnds.current = { taskId: task.id, n: turnEnds }
  }, [turnEnds, phase, task.id])
  useEffect(() => {
    if (!working) return
    const id = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(id)
  }, [working])
  const startedAt = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i -= 1) {
      if (events[i]!.payload.kind === 'prompt') return events[i]!.at
    }
    return now
  }, [events, now])

  // O 'rewind' vira uma linha no ponto da volta; os blocos de ferramenta não atravessam a volta.
  const items = useMemo(() => {
    const out: Item[] = []
    let part: TimelineEvent[] = []
    const flush = () => {
      out.push(...groupItems(buildBlocks(part)))
      part = []
    }
    for (const e of events) {
      const p = e.payload
      if (p.kind === 'rewind') {
        flush()
        out.push({ type: 'rewind', key: `rewind:${e.id}`, files: p.files })
      } else part.push({ ...e, payload: p })
    }
    flush()
    return out
  }, [events])
  const firstId = useMemo(
    () =>
      events.find((e) => e.payload.kind === 'prompt' && !e.payload.text.startsWith(NOTICE))?.id ??
      null,
    [events],
  )
  const rewind: RewindCtx = {
    firstId,
    supported: rewindSupported,
    working,
    asking: askingId,
    setAsking: setAskingId,
    busyId: rewindState?.eventId ?? null,
    run: async (eventId, files, hadFiles) => {
      setError(null)
      const failure = await store.rewindLeader(task.id, eventId, files, hadFiles)
      if (!failure) setAskingId(null)
    },
  }
  // Chaves dos blocos que abrem um trecho feito no terminal (a chave do bloco e a do 1o evento).
  const terminalStarts = useMemo(() => {
    const starts = new Set<string>()
    events.forEach((e, i) => {
      if (e.payload.origin === 'terminal' && events[i - 1]?.payload.origin !== 'terminal')
        starts.add(`${e.sessionId}:${e.id}`)
    })
    return starts
  }, [events])
  // Cartões de subtarefa seguidos viram uma grade só (a listra e o trilho seguem contínuos).
  const chunks = useMemo(() => {
    const out: { key: string; items: Item[]; cards: boolean }[] = []
    for (const it of items) {
      const card = it.type === 'tool' && mcpName(it.title) === 'eclipse · subtarefa_criar'
      const last = out.at(-1)
      if (card && last?.cards && !terminalStarts.has(it.key)) last.items.push(it)
      else out.push({ key: it.key, items: [it], cards: card })
    }
    return out
  }, [items, terminalStarts])

  useEffect(() => {
    const el = threadRef.current
    if (el && stickRef.current) el.scrollTop = el.scrollHeight
  }, [items, queue.length, question?.id, phase])

  // Texto devolvido pelo rewind: entra antes do rascunho (que nunca é apagado) e o cursor vai ao fim.
  useEffect(() => {
    if (!draft) return
    const taken = store.takeRewindDraft(task.id)
    if (!taken) return
    returned.current = { hadFiles: taken.hadFiles }
    setText((current) => mergeRewindDraft(taken.text, current))
    setNote(taken.hadFiles ? 'A mensagem tinha anexos. Anexe os arquivos de novo.' : null)
    setCaretTick((n) => n + 1)
  }, [draft, store, task.id])
  textRef.current = text
  // Saiu da tarefa antes de enviar o texto devolvido: guarda a caixa de volta no store.
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(
    () => () => {
      const pending = returned.current
      if (pending && textRef.current.trim())
        store.stashRewindDraft(taskIdRef.current, textRef.current, pending.hadFiles)
    },
    [store],
  )
  useEffect(() => {
    if (caretTick === 0) return
    const el = areaRef.current
    if (!el) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(el.value.length, el.value.length)
  }, [caretTick])

  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`
  }, [text])

  const query = /^\/(\S*)$/.exec(text)?.[1]?.toLowerCase() ?? null
  const matches =
    query === null || dismissed
      ? EMPTY
      : commands.filter((c) => c.name.replace(/^\//, '').toLowerCase().startsWith(query))
  const menuOpen = matches.length > 0
  const activeIndex = Math.min(active, Math.max(matches.length - 1, 0))

  const change = (value: string) => {
    setText(value)
    setDismissed(false)
    setActive(0)
  }
  const choose = (name: string) => {
    change(`/${name.replace(/^\//, '')} `)
    areaRef.current?.focus()
  }

  const addFiles = (list: FileList | File[]) => {
    const next = [...files, ...list]
    const big = next.find((f) => f.size > LEADER_MAX_ATTACHMENT_BYTES)
    if (big)
      return setError(
        `O arquivo "${big.name}" passa de ${Math.round(LEADER_MAX_ATTACHMENT_BYTES / 1_048_576)} MB.`,
      )
    if (next.length > LEADER_MAX_ATTACHMENTS) {
      return setError(`Envie no máximo ${LEADER_MAX_ATTACHMENTS} arquivos por mensagem.`)
    }
    setError(null)
    setNote(null)
    setFiles(next)
  }

  const send = async () => {
    const body = text.trim()
    if ((!body && files.length === 0) || busy || rewinding) return
    setBusy(true)
    setError(null)
    store.clearRewindError(task.id)
    // Zerado antes do await: trocar de tarefa durante o envio não guarda o texto já enviado.
    const pending = returned.current
    returned.current = null
    const taskId = task.id
    const ok = await store.sendToLeader(taskId, body, files)
    if (mounted.current) setBusy(false)
    if (!ok) {
      // Falhou: o texto devolvido não se perde (caixa montada ou store da tarefa).
      if (!mounted.current) {
        if (pending && body) store.stashRewindDraft(taskId, body, pending.hadFiles)
        return
      }
      returned.current = pending
      setError(store.getState().error ?? 'Não deu para enviar a mensagem.')
      store.clearError()
      return
    }
    setText('')
    setFiles([])
    setNote(null)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (menuOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const step = e.key === 'ArrowDown' ? 1 : -1
        setActive((activeIndex + step + matches.length) % matches.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        choose(matches[activeIndex]!.name)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setDismissed(true)
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void send()
    }
  }

  return (
    <div className="lc" data-testid="leader-chat">
      <div className="sr-only" role="status" aria-live="polite" data-testid="leader-announce">
        {announce}
      </div>
      <div
        className="lc-thread"
        ref={threadRef}
        onScroll={(e) => {
          const el = e.currentTarget
          stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
        }}
      >
        <div className="lc-col" data-rail={items.length > 0 || queue.length > 0 || !!question}>
          {phase === 'loading' && (
            <p className="lc-muted" role="status">
              Carregando a conversa...
            </p>
          )}
          {phase === 'error' && (
            <p className="lc-error" role="alert">
              Não deu para carregar a conversa.{' '}
              <button type="button" onClick={() => setAttempt((n) => n + 1)}>
                Tentar de novo
              </button>
            </p>
          )}
          {phase === 'ready' && items.length === 0 && queue.length === 0 && (
            <p className="lc-muted">O Líder ainda não começou.</p>
          )}
          {chunks.map(({ key, items: group, cards }) => {
            const it = group[0]!
            return (
              <Fragment key={key}>
                {(terminalStarts.has(it.key) ||
                  (it.type === 'reads' && it.tools.some((t) => terminalStarts.has(t.key)))) && (
                  <div className="lc-origin" role="separator">
                    <span>Feito no terminal</span>
                  </div>
                )}
                {cards ? (
                  <div className="lc-cards">
                    {group.map((g) => (
                      <ChatItem
                        key={g.key}
                        item={g}
                        taskId={task.id}
                        worktree={task.worktreePath}
                        rewind={rewind}
                      />
                    ))}
                  </div>
                ) : (
                  <ChatItem
                    item={it}
                    taskId={task.id}
                    worktree={task.worktreePath}
                    rewind={rewind}
                  />
                )}
              </Fragment>
            )
          })}
          {question && (
            <div className="lc-ask">
              <QuestionBox key={question.id} question={question} />
            </div>
          )}
        </div>
      </div>
      <div className="lc-composer">
        {rewinding && (
          <div className="lc-state" role="status">
            <span>Voltando a conversa...</span>
          </div>
        )}
        {working && (
          <div className="lc-state" role="status">
            <span className="lc-dot" aria-hidden="true" />
            <span>Trabalhando há {minutes(now - startedAt)}</span>
          </div>
        )}
        <div
          className="lc-box"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            addFiles(e.dataTransfer.files)
          }}
          onPaste={(e) => {
            // Texto colado segue normal; só arquivo (imagem do print, por exemplo) vira anexo.
            const pasted = pastedFiles(e.clipboardData, new Date())
            if (pasted.length === 0) return
            e.preventDefault()
            addFiles(pasted)
          }}
        >
          {menuOpen && (
            <div className="lc-cmds" role="listbox" id="lc-cmds" aria-label="Comandos">
              {matches.map((c, i) => (
                <div
                  key={c.name}
                  id={`lc-cmd-${i}`}
                  role="option"
                  aria-selected={i === activeIndex}
                  className="lc-cmd"
                  onMouseDown={(e) => {
                    e.preventDefault()
                    choose(c.name)
                  }}
                >
                  <b>/{c.name.replace(/^\//, '')}</b>
                  <span>{c.description}</span>
                </div>
              ))}
            </div>
          )}
          {/* A fila vem do main: mensagem enviada com o Líder trabalhando espera o turno seguinte. */}
          {queue.length > 0 && (
            <ul className="lc-queue" aria-label="Mensagens na fila">
              {queue.map((q) => (
                <QueueItem
                  key={q.id}
                  item={q}
                  taskId={task.id}
                  working={working}
                  onError={setError}
                  onGone={itemGone}
                />
              ))}
            </ul>
          )}
          {files.length > 0 && (
            <div className="lc-files">
              {files.map((f, i) => (
                <span key={`${f.name}:${i}`} className="lc-chip">
                  {f.name}
                  <button
                    type="button"
                    aria-label={`Remover ${f.name}`}
                    onClick={() => setFiles(files.filter((_, k) => k !== i))}
                  >
                    <CloseIcon size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
          <textarea
            ref={areaRef}
            rows={1}
            value={text}
            aria-label="Escreva para o Líder"
            placeholder="Escreva para o Líder"
            role="combobox"
            aria-expanded={menuOpen}
            aria-autocomplete="list"
            aria-controls={menuOpen ? 'lc-cmds' : undefined}
            aria-activedescendant={menuOpen ? `lc-cmd-${activeIndex}` : undefined}
            onChange={(e) => change(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <div className="lc-row">
            <button
              type="button"
              className="lc-icon"
              aria-label="Anexar arquivo"
              onClick={() => pickRef.current?.click()}
            >
              <PlusIcon />
            </button>
            <input
              ref={pickRef}
              type="file"
              multiple
              hidden
              aria-label="Escolher arquivos"
              onChange={(e) => {
                addFiles(e.target.files ?? [])
                e.target.value = ''
              }}
            />
            <span className="lc-hint">
              Enter envia. Shift+Enter quebra a linha.
              {!context && ' / mostra os comandos.'}
            </span>
            {context && <ContextGauge meter={context} />}
            {working && (
              <button
                type="button"
                className="lc-stop"
                onClick={() => void store.cancelLeader(task.id)}
              >
                <span className="lc-stop-ico" aria-hidden="true" />
                Parar
              </button>
            )}
            <button
              type="button"
              className="lc-send"
              disabled={busy || rewinding}
              onClick={() => void send()}
            >
              Enviar
            </button>
          </div>
        </div>
        {note && <p className="lc-muted">{note}</p>}
        {(error ?? rewindState?.error) && (
          <p className="lc-error" role="alert">
            {error ?? rewindState?.error}
          </p>
        )}
      </div>
    </div>
  )
}
