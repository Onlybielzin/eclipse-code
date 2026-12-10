import { useEffect, useMemo, useRef, useState } from 'react'
import {
  SUBTASK_STATE_LABELS,
  type ActivityDiff,
  type ActivityEvent,
  type ActivityPayload,
  type JsonValue,
  type Role,
  type Subtask,
} from '@shared/domain'
import { STATE_BADGE_CLASS } from '../store/format'
import { diffText, type FileDiff } from './activityDiff'
import { ChevronDownIcon, ChevronRightIcon } from './icons'
import { useTooltip } from './tooltip'

const EMPTY: ActivityEvent[] = []

/** Evento de atividade de membro (seq) ou do Lider (id): so isto a linha do tempo usa. */
export interface TimelineEvent {
  sessionId: string
  at: number
  payload: ActivityPayload
  seq?: number
  id?: number
}

// Cada ActivityDiff e imutavel: o diff dele se calcula uma vez so, nao a cada render.
const diffCache = new WeakMap<ActivityDiff, FileDiff>()
function diffOf(d: ActivityDiff): FileDiff {
  let r = diffCache.get(d)
  if (!r) {
    r = diffText(d.oldText, d.newText)
    diffCache.set(d, r)
  }
  return r
}
/** Linhas de saida e de diff mostradas antes de "mais N linhas". */
const OUTPUT_LINES = 12
/** Etiquetas "chave valor" por entrada ou saida de ferramenta. */
const MAX_CHIPS = 4

const STOP_TEXT: Record<string, string> = {
  end_turn: 'fim normal',
  max_tokens: 'limite de tokens',
  max_turn_requests: 'limite de pedidos',
  refusal: 'recusa',
  cancelled: 'cancelado',
}

/** Titulos genericos que o ACP manda antes do titulo real chegar numa atualizacao. */
const GENERIC_TITLES = new Set(['Terminal', 'terminal', 'Read', 'Edit', 'Write', ''])

function clock(at: number): string {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
}

/** "4 min 12 s" / "12 s". */
function duration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(total / 60)
  return m === 0 ? `${total} s` : `${m} min ${total % 60} s`
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

/** Entrada que e so uma frase: comando, caminho, busca. Objetos outros viram etiquetas. */
function inputText(value: JsonValue | null): string | null {
  if (value === null) return null
  if (typeof value === 'string') return value
  if (typeof value === 'object' && !Array.isArray(value)) {
    for (const key of ['command', 'file_path', 'path', 'pattern', 'url', 'query']) {
      const v = (value as Record<string, JsonValue>)[key]
      if (typeof v === 'string' && v) return v
    }
  }
  return null
}

/** Tira a cerca ``` que o adaptador poe em volta da saida. */
function cleanOutput(text: string): string {
  return text.replace(/^```[^\n]*\n?/, '').replace(/\n?```\s*$/, '')
}

/** mcp__servidor__acao vira "servidor · acao". */
export function mcpName(title: string): string | null {
  const m = /^mcp__(.+?)__(.+)$/.exec(title)
  return m ? `${m[1]} · ${m[2]}` : null
}

function shortValue(v: JsonValue): string {
  if (typeof v === 'string') {
    // Ids (uuid ou token comprido sem espaco) ficam com 8 letras.
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(v) || /^[A-Za-z0-9_-]{24,}$/.test(v)) return v.slice(0, 8)
    return v.length > 32 ? `${v.slice(0, 31)}…` : v
  }
  if (Array.isArray(v)) return plural(v.length, 'item', 'itens')
  if (v !== null && typeof v === 'object') return plural(Object.keys(v).length, 'campo', 'campos')
  return String(v)
}

export interface Chip {
  key: string
  value: string
}

/** Objeto JSON vira ate 4 etiquetas "chave valor"; o resto some. */
export function chipsOf(value: JsonValue | null): Chip[] {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return []
  return Object.entries(value)
    .filter(([, v]) => v !== null && v !== '')
    .slice(0, MAX_CHIPS)
    .map(([key, v]) => ({ key, value: shortValue(v) }))
}

function jsonObject(text: string | null): JsonValue | null {
  if (!text || !text.trimStart().startsWith('{')) return null
  try {
    return JSON.parse(text) as JsonValue
  } catch {
    return null
  }
}

function relPath(path: string, worktree: string | null | undefined): string {
  return worktree && path.startsWith(`${worktree}/`) ? path.slice(worktree.length + 1) : path
}

function splitPath(rel: string): { dir: string; name: string } {
  const i = rel.lastIndexOf('/')
  return i < 0 ? { dir: '', name: rel } : { dir: rel.slice(0, i + 1), name: rel.slice(i + 1) }
}

export interface ToolBlock {
  type: 'tool'
  key: string
  at: number
  title: string
  kind: string | null
  status: string
  input: string | null
  raw: JsonValue | null
  output: string | null
  /** Quando o resultado chegou; com `at` da a duracao do comando. */
  doneAt: number | null
  failed: boolean
  diffs: ActivityDiff[]
}

export interface ReadGroup {
  type: 'reads'
  key: string
  at: number
  tools: ToolBlock[]
}

export type Block = ToolBlock | { type: 'event'; key: string; at: number; ev: TimelineEvent }
export type Item = Block | ReadGroup

/** Junta as atualizacoes de cada ferramenta (titulo, estado, entrada, saida, diffs) num bloco so. */
export function buildBlocks(events: readonly TimelineEvent[]): Block[] {
  const blocks: Block[] = []
  const tools = new Map<string, ToolBlock>()
  for (const ev of events) {
    const p = ev.payload
    if (p.kind === 'tool_call') {
      const existing = tools.get(p.toolCallId)
      const input = inputText(p.input)
      const hasRaw =
        p.input !== null && !(typeof p.input === 'object' && !Object.keys(p.input).length)
      if (existing) {
        if (!GENERIC_TITLES.has(p.title) || GENERIC_TITLES.has(existing.title)) {
          existing.title = p.title || existing.title
        }
        existing.status = p.status
        existing.kind = p.toolKind ?? existing.kind
        if (input) existing.input = input
        if (hasRaw) existing.raw = p.input
        if (p.diffs?.length) existing.diffs = p.diffs
        if (p.status === 'failed') existing.failed = true
        continue
      }
      const block: ToolBlock = {
        type: 'tool',
        key: `${ev.sessionId}:${ev.seq ?? ev.id}`,
        at: ev.at,
        title: p.title,
        kind: p.toolKind,
        status: p.status,
        input,
        raw: hasRaw ? p.input : null,
        output: null,
        doneAt: null,
        failed: p.status === 'failed',
        diffs: p.diffs ?? [],
      }
      tools.set(p.toolCallId, block)
      blocks.push(block)
      continue
    }
    if (p.kind === 'tool_result') {
      const block = tools.get(p.toolCallId)
      if (block) {
        block.status = p.status
        block.failed = p.status === 'failed'
        block.doneAt = ev.at
        if (p.output) block.output = cleanOutput(p.output)
        // O resultado traz os diffs finais: substitui, nao soma com os da chamada.
        if (p.diffs?.length) block.diffs = p.diffs
        continue
      }
    }
    // O main grava o texto em pedaços por tempo (cortes no meio da palavra): pedaços seguidos
    // do mesmo tipo e da mesma sessão viram um bloco só. Copia o evento; o da store não muda.
    const last = blocks[blocks.length - 1]
    if (
      (p.kind === 'text' || p.kind === 'thought') &&
      last?.type === 'event' &&
      last.ev.sessionId === ev.sessionId &&
      last.ev.payload.kind === p.kind &&
      originOf(last.ev.payload) === originOf(p)
    ) {
      const prev = last.ev.payload as typeof p
      last.ev = { ...last.ev, payload: { ...prev, text: prev.text + p.text } }
      continue
    }
    blocks.push({ type: 'event', key: `${ev.sessionId}:${ev.seq ?? ev.id}`, at: ev.at, ev })
  }
  return blocks
}

/** Chat do Líder marca o que veio do terminal; o membro não tem o campo. */
const originOf = (p: ActivityPayload): string | undefined => (p as { origin?: string }).origin

const isDeliver = (b: ToolBlock): boolean => b.title.startsWith('mcp__eclipse__entregar')
const isRead = (b: ToolBlock): boolean =>
  b.diffs.length === 0 && (b.kind === 'read' || b.kind === 'search')

/** Leituras e buscas seguidas viram um grupo so. */
export function groupItems(blocks: readonly Block[]): Item[] {
  const items: Item[] = []
  for (const b of blocks) {
    if (b.type === 'tool' && isRead(b)) {
      const last = items[items.length - 1]
      if (last?.type === 'reads') last.tools.push(b)
      else items.push({ type: 'reads', key: b.key, at: b.at, tools: [b] })
    } else items.push(b)
  }
  return items
}

interface FileEntry {
  path: string
  dir: string
  name: string
  isNew: boolean
  added: number
  removed: number
  diffs: ActivityDiff[]
}

/** Um arquivo por caminho, na ordem em que o membro mexeu nele. */
function collectFiles(blocks: readonly Block[], worktree: string | null | undefined): FileEntry[] {
  const files = new Map<string, FileEntry>()
  for (const b of blocks) {
    if (b.type !== 'tool') continue
    for (const d of b.diffs) {
      const { added, removed } = diffOf(d)
      let f = files.get(d.path)
      if (!f) {
        f = {
          path: d.path,
          ...splitPath(relPath(d.path, worktree)),
          isNew: d.oldText === null,
          added: 0,
          removed: 0,
          diffs: [],
        }
        files.set(d.path, f)
      }
      f.added += added
      f.removed += removed
      f.diffs.push(d)
    }
  }
  return [...files.values()]
}

function Counts({ added, removed }: { added: number; removed: number }) {
  return (
    <>
      {added > 0 && <span className="ac-g">+{added}</span>}
      {removed > 0 && <span className="ac-r">−{removed}</span>}
    </>
  )
}

function Row({
  icon,
  cls,
  at,
  children,
}: {
  icon: string
  cls: string
  at: number
  children: React.ReactNode
}) {
  return (
    <div className="ac-row">
      <span className={`ac-ic ac-ic-${cls}`} aria-hidden="true">
        {icon}
      </span>
      <div className="ac-body">{children}</div>
      <span className="ac-t">{clock(at)}</span>
    </div>
  )
}

function Chips({ chips }: { chips: Chip[] }) {
  if (chips.length === 0) return null
  return (
    <span className="ac-chips">
      {chips.map((c) => (
        <span key={c.key} className="ac-chip">
          <i>{c.key}</i> <span>{c.value}</span>
        </span>
      ))}
    </span>
  )
}

/** Ultimas linhas da saida; "mais N linhas" mostra tudo. */
function OutputTail({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const lines = text.split('\n')
  const hidden = open ? 0 : Math.max(0, lines.length - OUTPUT_LINES)
  const shown = hidden > 0 ? lines.slice(-OUTPUT_LINES) : lines
  return (
    <>
      <pre className="ac-out">{shown.join('\n')}</pre>
      {hidden > 0 && (
        <button type="button" className="ac-more" onClick={() => setOpen(true)}>
          mais {plural(hidden, 'linha', 'linhas')}
        </button>
      )}
    </>
  )
}

function statusBadge(block: ToolBlock): { text: string; cls: string } {
  if (block.failed) return { text: 'falhou', cls: 'ac-bad' }
  if (block.status === 'completed') return { text: 'passou', cls: 'ac-ok' }
  return { text: 'rodando', cls: 'ac-run' }
}

function FileRow({
  d,
  at,
  worktree,
  onSelect,
}: {
  d: ActivityDiff
  at: number
  worktree: string | null | undefined
  onSelect: (path: string) => void
}) {
  const { added, removed } = diffOf(d)
  const rel = relPath(d.path, worktree)
  const tip = useTooltip(rel, { focusable: false })
  const isNew = d.oldText === null
  return (
    <Row icon={isNew ? '+' : 'E'} cls={isNew ? 'new' : 'edit'} at={at}>
      <span>{isNew ? 'Criou' : 'Editou'}</span>{' '}
      <button
        type="button"
        className="ac-link"
        aria-describedby={tip.props['aria-describedby']}
        onMouseEnter={tip.props.onMouseEnter}
        onMouseLeave={tip.props.onMouseLeave}
        onFocus={tip.props.onFocus}
        onBlur={tip.props.onBlur}
        onClick={() => onSelect(d.path)}
      >
        {splitPath(rel).name}
      </button>
      {tip.tip} <Counts added={added} removed={removed} />
    </Row>
  )
}

export function ToolRow({
  block,
  worktree,
  onSelect,
}: {
  block: ToolBlock
  worktree: string | null | undefined
  onSelect: (path: string) => void
}) {
  const running = block.status === 'pending' || block.status === 'in_progress'
  if (isDeliver(block)) {
    const resumo =
      block.raw && typeof block.raw === 'object' && !Array.isArray(block.raw)
        ? block.raw['resumo']
        : null
    return (
      <Row icon="✓" cls="done" at={block.at}>
        <div className="ac-deliver">
          <b>Entregou</b>
          {typeof resumo === 'string' && <span>{resumo}</span>}
        </div>
      </Row>
    )
  }
  if (block.diffs.length > 0) {
    return (
      <>
        {block.diffs.map((d, i) => (
          <FileRow
            key={`${block.key}:${i}`}
            d={d}
            at={block.at}
            worktree={worktree}
            onSelect={onSelect}
          />
        ))}
      </>
    )
  }
  if (block.kind === 'execute') {
    const badge = statusBadge(block)
    return (
      <Row icon="$" cls="cmd" at={block.at}>
        <div className="ac-cmd">
          <div className="ac-cmd-head">
            <code>{block.input ?? block.title}</code>
            {block.doneAt !== null && (
              <span className="ac-dur">{duration(block.doneAt - block.at)}</span>
            )}
            <span className={`ac-sel ${badge.cls}`}>{badge.text}</span>
          </div>
          {block.output && <OutputTail text={block.output} />}
        </div>
      </Row>
    )
  }
  const mcp = mcpName(block.title)
  const outChips = mcp ? chipsOf(jsonObject(block.output)) : []
  const inChips = block.input ? [] : chipsOf(block.raw)
  return (
    <Row icon={mcp ? '◆' : '•'} cls={mcp ? 'mcp' : 'read'} at={block.at}>
      <b className={mcp ? 'ac-mono' : undefined}>
        {mcp ?? (block.title || block.kind || 'ferramenta')}
      </b>
      {block.input && block.input !== block.title && (
        <span className="ac-arg"> ({block.input})</span>
      )}
      <Chips chips={inChips} />
      {running && <span className="ac-muted"> rodando...</span>}
      {block.failed && <span className="ac-sel ac-bad">falhou</span>}
      <Chips chips={outChips} />
      {block.output && outChips.length === 0 && <OutputTail text={block.output} />}
    </Row>
  )
}

function ReadChip({ text, label }: { text: string; label: string }) {
  const { props, tip } = useTooltip(text)
  return (
    <span className="ac-chip" {...props}>
      {label}
      {tip}
    </span>
  )
}

export function ReadsRow({ group }: { group: ReadGroup }) {
  const [open, setOpen] = useState(false)
  const reads = group.tools.filter((t) => t.kind === 'read').length
  const searches = group.tools.length - reads
  const parts: string[] = []
  if (reads > 0) parts.push(`Leu ${plural(reads, 'arquivo', 'arquivos')}`)
  if (searches > 0) {
    parts.push(`${reads > 0 ? 'e buscou' : 'Buscou'} ${plural(searches, 'vez', 'vezes')}`)
  }
  return (
    <Row icon="R" cls="read" at={group.at}>
      <button
        type="button"
        className="ac-link ac-grp"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {parts.join(' ')}{' '}
        <span aria-hidden="true" className="ac-chev">
          {open ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
        </span>
      </button>
      {open && (
        <span className="ac-chips">
          {group.tools.map((t) => {
            const text = t.input ?? t.title
            return (
              <ReadChip
                key={t.key}
                text={text}
                label={t.kind === 'read' ? splitPath(text).name : `busca: "${shortValue(text)}"`}
              />
            )
          })}
        </span>
      )}
    </Row>
  )
}

export function EventRow({ ev }: { ev: TimelineEvent }) {
  const p = ev.payload
  switch (p.kind) {
    case 'prompt':
      return (
        <Row icon=">" cls="plain" at={ev.at}>
          <span className="ac-muted ac-clamp">{p.text}</span>
        </Row>
      )
    case 'text':
      return (
        <Row icon="●" cls="plain" at={ev.at}>
          <span className="ac-say">{p.text}</span>
        </Row>
      )
    case 'thought':
      return (
        <Row icon="✻" cls="plain" at={ev.at}>
          <span className="ac-think">{p.text}</span>
        </Row>
      )
    case 'error':
      return (
        <Row icon="✗" cls="bad" at={ev.at}>
          <span className="ac-bad">{p.message}</span>
        </Row>
      )
    case 'turn_end':
      return (
        <div className="ac-end" role="separator">
          fim do turno ·{' '}
          {p.error
            ? `erro: ${p.error.message}`
            : p.stopReason
              ? STOP_TEXT[p.stopReason]
              : 'sem motivo'}{' '}
          · {clock(ev.at)}
        </div>
      )
    default:
      return null
  }
}

function DiffBody({ diff }: { diff: ActivityDiff }) {
  const [open, setOpen] = useState(false)
  const { lines } = diffOf(diff)
  const hidden = open ? 0 : Math.max(0, lines.length - OUTPUT_LINES)
  const shown = hidden > 0 ? lines.slice(0, OUTPUT_LINES) : lines
  return (
    <div className="ac-diff">
      {shown.map((l, i) => (
        <div key={i} className={`ac-dl ac-dl-${l.kind}`}>
          <span className="ac-sg" aria-hidden="true">
            {l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}
          </span>
          <span className="ac-tx">{l.text || ' '}</span>
        </div>
      ))}
      {hidden > 0 && (
        <button type="button" className="ac-more" onClick={() => setOpen(true)}>
          Mostrar mais {plural(hidden, 'linha', 'linhas')}
        </button>
      )}
    </div>
  )
}

function FileCard({ file }: { file: FileEntry }) {
  const ref = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: 'nearest' })
  }, [file.path])
  return (
    <div className="ac-card" ref={ref}>
      <div className="ac-card-head">
        <span className={`ac-tag ${file.isNew ? 'ac-tag-n' : 'ac-tag-e'}`}>
          {file.isNew ? 'novo' : 'editado'}
        </span>
        <span className="ac-path">
          <i>{file.dir}</i>
          {file.name}
        </span>
        <span className="ac-sp" />
        <Counts added={file.added} removed={file.removed} />
      </div>
      {file.diffs.map((d, i) => (
        <DiffBody key={i} diff={d} />
      ))}
    </div>
  )
}

/** Tempo do turno atual: do prompt mais recente ate agora, ou ate o fim do turno. */
function turnMs(events: readonly ActivityEvent[], now: number): number | null {
  let start = -1
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i]!.payload.kind === 'prompt') {
      start = i
      break
    }
  }
  const first = events[start < 0 ? 0 : start]
  if (!first) return null
  const end = events.slice(start < 0 ? 0 : start).find((e) => e.payload.kind === 'turn_end')
  return (end ? end.at : now) - first.at
}

/** So este pedaco renderiza a cada segundo; a linha do tempo fica quieta. */
function TurnClock({ events, working }: { events: readonly ActivityEvent[]; working: boolean }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!working) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [working])
  const elapsed = turnMs(events, now)
  if (elapsed === null) return null
  return (
    <div>
      <b>{duration(elapsed)}</b>
      <span>neste turno</span>
    </div>
  )
}

/**
 * Aba "Atividade": o que o membro (Claude ou Codex sem tela) esta fazendo. A esquerda a linha
 * do tempo; a direita os arquivos mexidos e os comandos. Segue o fim enquanto voce nao rolar.
 */
export function ActivityView({
  events = EMPTY,
  working = false,
  subtask,
  role,
  worktreePath,
}: {
  events?: ActivityEvent[]
  working?: boolean
  subtask?: Subtask | null
  role?: Role | null
  worktreePath?: string | null
}) {
  const listRef = useRef<HTMLDivElement | null>(null)
  const stickRef = useRef(true)
  const [selected, setSelected] = useState<string | null>(null)
  const blocks = useMemo(() => buildBlocks(events), [events])
  const items = useMemo(() => groupItems(blocks), [blocks])
  const files = useMemo(() => collectFiles(blocks, worktreePath), [blocks, worktreePath])
  const commands = useMemo(
    () =>
      blocks.filter(
        (b): b is ToolBlock => b.type === 'tool' && b.kind === 'execute' && !b.diffs.length,
      ),
    [blocks],
  )
  // Sem escolha do usuario, o cartao mostra o ultimo arquivo editado.
  const latestPath = useMemo(() => {
    for (let i = blocks.length - 1; i >= 0; i--) {
      const b = blocks[i]!
      if (b.type === 'tool' && b.diffs.length > 0) return b.diffs[b.diffs.length - 1]!.path
    }
    return null
  }, [blocks])
  const selectedFile = files.find((f) => f.path === (selected ?? latestPath)) ?? null
  const added = files.reduce((n, f) => n + f.added, 0)
  const removed = files.reduce((n, f) => n + f.removed, 0)

  useEffect(() => {
    const el = listRef.current
    if (el && stickRef.current) el.scrollTop = el.scrollHeight
  }, [events])

  const dirs = new Map<string, FileEntry[]>()
  for (const f of files) dirs.set(f.dir, [...(dirs.get(f.dir) ?? []), f])

  return (
    <div className="act2" data-testid="activity">
      {subtask && (
        <header className="act2-head">
          <span className="act2-av" aria-hidden="true">
            {(role?.name ?? '?').slice(0, 1).toUpperCase()}
          </span>
          <div className="act2-who">
            <b>
              {role?.name ?? 'Membro'} · {subtask.title}
            </b>
            {role?.model && <span>{role.model}</span>}
          </div>
          <span className={`badge ${STATE_BADGE_CLASS[subtask.state]}`}>
            {SUBTASK_STATE_LABELS[subtask.state]}
          </span>
          <div className="act2-stats">
            <TurnClock events={events} working={working} />
            <div>
              <b>
                <span className="ac-g">+{added}</span> <span className="ac-r">−{removed}</span>
              </b>
              <span>{plural(files.length, 'arquivo', 'arquivos')}</span>
            </div>
          </div>
        </header>
      )}
      <div className="act2-split">
        <div
          className="act2-tl"
          ref={listRef}
          onScroll={(e) => {
            const el = e.currentTarget
            stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
          }}
        >
          {items.length === 0 && (
            <p className="ac-muted">Nada ainda. O que o membro fizer aparece aqui ao vivo.</p>
          )}
          {items.map((it) =>
            it.type === 'reads' ? (
              <ReadsRow key={it.key} group={it} />
            ) : it.type === 'tool' ? (
              <ToolRow key={it.key} block={it} worktree={worktreePath} onSelect={setSelected} />
            ) : (
              <EventRow key={it.key} ev={it.ev} />
            ),
          )}
          {selectedFile && <FileCard key={selectedFile.path} file={selectedFile} />}
          {working && (
            <div className="ac-working" role="status">
              <span className="ac-spin" aria-hidden="true">
                ✻
              </span>{' '}
              trabalhando...
            </div>
          )}
        </div>
        <aside className="act2-side">
          <section aria-label="Arquivos mexidos">
            <h4>Arquivos mexidos</h4>
            {files.length === 0 && <p className="ac-muted ac-pad">Nenhum arquivo mexido ainda.</p>}
            {[...dirs].map(([dir, list]) => (
              <div key={dir} className="ac-tree">
                {dir && <div className="ac-dir">{dir}</div>}
                {list.map((f) => (
                  <button
                    key={f.path}
                    type="button"
                    className={`ac-file ${dir ? 'ac-indent' : ''} ${f.path === selected ? 'ac-sel-file' : ''}`}
                    aria-pressed={f.path === selected}
                    onClick={() => setSelected(f.path)}
                  >
                    <span className={`ac-tag ${f.isNew ? 'ac-tag-n' : 'ac-tag-e'}`}>
                      {f.isNew ? 'N' : 'E'}
                    </span>
                    <span className="ac-name">{f.name}</span>
                    <span className="ac-sp" />
                    <Counts added={f.added} removed={f.removed} />
                  </button>
                ))}
              </div>
            ))}
          </section>
          <section aria-label="Comandos">
            <h4>Comandos</h4>
            {commands.length === 0 && <p className="ac-muted ac-pad">Nenhum comando ainda.</p>}
            {commands.map((c) => {
              const badge = statusBadge(c)
              return (
                <div key={c.key} className="ac-crow">
                  <code>{c.input ?? c.title}</code>
                  <span className={`ac-sel ${badge.cls}`}>{badge.text}</span>
                </div>
              )
            })}
          </section>
        </aside>
      </div>
    </div>
  )
}
