import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { SUBTASK_STATE_LABELS, type JsonValue, type Subtask, type Task } from '@shared/domain'
import { LEADER_MAX_ATTACHMENTS, LEADER_MAX_ATTACHMENT_BYTES } from '@shared/ipc'
import { useAppState, useStore } from '../store/context'
import { isLeaderWorking } from '../store/leaderChat'
import {
  buildBlocks,
  groupItems,
  mcpName,
  EventRow,
  ReadsRow,
  ToolRow,
  type ToolBlock,
} from './ActivityView'
import { partNumbers } from './overviewTimeline'
import { QuestionBox } from './DeliveryView'
import { LeaderMarkdown } from './leaderMarkdown'
import './leaderChat.css'

type Item = ReturnType<typeof groupItems>[number]
const EMPTY: never[] = []
const EMPTY_SUBTASKS: Subtask[] = []
const NOTICE = '[eclipse]'
const noop = () => undefined

function clock(at: number): string {
  return new Date(at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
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
function ChatTool({ block, worktree }: { block: ToolBlock; worktree: string | null }) {
  const [open, setOpen] = useState(false)
  const label = block.input ?? (block.title || block.kind || 'ferramenta')
  const state = block.failed
    ? 'falhou'
    : block.status === 'completed'
      ? 'concluída'
      : 'rodando'
  return (
    <div className="lc-tool">
      <button
        type="button"
        className="lc-tool-line"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span aria-hidden="true">{open ? '▾' : '▸'}</span>
        <span className="lc-tool-name">{label}</span>
        <span className={`lc-tool-state${block.failed ? ' bad' : ''}`}>{state}</span>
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

function McpCard({ block, taskId }: { block: ToolBlock; taskId: string }) {
  const tool = mcpName(block.title)?.replace('eclipse · ', '') ?? ''
  const role = field(block.raw, 'papel')
  const title = field(block.raw, 'titulo')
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
      <div className="lc-card" data-testid="mcp-subtask">
        <span>
          {failed ? 'Não abriu a parte' : `Abriu a parte${part ? ` ${part}` : ''}`} para{' '}
          <b>{role ?? 'membro'}</b>: {title ?? 'sem título'}
        </span>
        {failed && <span className="lc-card-state st-failed">não abriu</span>}
        {subtask && (
          <span className={`lc-card-state st-${subtask.state}`}>
            {SUBTASK_STATE_LABELS[subtask.state]}
          </span>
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
  return <Notice>O Líder repassou uma pergunta para você.</Notice>
}

function Bubble({ text, at, queued }: { text: string; at?: number; queued?: boolean }) {
  const { body, names } = splitAttachments(text)
  return (
    <div className="lc-you" data-kind={queued ? 'queued' : 'prompt'}>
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
      <span className="lc-you-meta">
        {queued ? 'na fila' : at !== undefined ? clock(at) : ''}
      </span>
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
        <span aria-hidden="true">{open ? '▾' : '▸'}</span>
        <span className="lc-tool-name">Pensou</span>
      </button>
      {open && <p className="lc-thought">{text}</p>}
    </div>
  )
}

function ChatItem({ item, taskId, worktree }: { item: Item; taskId: string; worktree: string | null }) {
  if (item.type === 'reads') return <ReadsRow group={item} />
  if (item.type === 'tool') {
    const mcp = mcpName(item.title) ?? ''
    if (/^eclipse · (subtarefa_criar|pergunta_repassar|tarefa_concluir)$/.test(mcp)) {
      return <McpCard block={item} taskId={taskId} />
    }
    return <ChatTool block={item} worktree={worktree} />
  }
  const p = item.ev.payload
  switch (p.kind) {
    case 'prompt':
      return p.text.startsWith(NOTICE) ? (
        <Notice>{p.text.slice(NOTICE.length).trim()}</Notice>
      ) : (
        <Bubble text={p.text} at={item.at} />
      )
    case 'text':
      return (
        <div className="lc-lead">
          <span className="lc-av" aria-hidden="true">
            L
          </span>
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

/** Tela de chat do Lider ACP: conversa ao vivo, caixa de escrever, menu / e anexos. */
export function LeaderChat({ task }: { task: Task }) {
  const store = useStore()
  const events = useAppState((s) => s.leaderActivity[task.id]) ?? EMPTY
  const commands = useAppState((s) => s.leaderCommands[task.id]) ?? EMPTY
  const question = useAppState(
    (s) =>
      s.questions.find((q) => q.taskId === task.id && q.subtaskId === null && q.status === 'open') ??
      null,
  )
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading')
  const [attempt, setAttempt] = useState(0)
  const [text, setText] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [queued, setQueued] = useState<{ text: string; afterId: number }[]>([])
  const [dismissed, setDismissed] = useState(false)
  const [active, setActive] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const threadRef = useRef<HTMLDivElement | null>(null)
  const stickRef = useRef(true)
  const areaRef = useRef<HTMLTextAreaElement | null>(null)
  const pickRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    let live = true
    setPhase('loading')
    void store.loadLeaderActivity(task.id).then((ok) => live && setPhase(ok ? 'ready' : 'error'))
    void store.loadLeaderCommands(task.id)
    return () => {
      live = false
    }
  }, [store, task.id, attempt])

  const working = isLeaderWorking(events)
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

  const items = useMemo(() => groupItems(buildBlocks(events)), [events])
  // A mensagem na fila some quando o prompt dela chega na lista.
  const pending = queued.filter(
    (q) =>
      !events.some(
        (e) => e.id > q.afterId && e.payload.kind === 'prompt' && e.payload.text.includes(q.text),
      ),
  )

  useEffect(() => {
    const el = threadRef.current
    if (el && stickRef.current) el.scrollTop = el.scrollHeight
  }, [items, pending.length, question?.id, phase])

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
    if (big) return setError(`O arquivo "${big.name}" passa de 10 MB.`)
    if (next.length > LEADER_MAX_ATTACHMENTS) {
      return setError(`Envie no máximo ${LEADER_MAX_ATTACHMENTS} arquivos por mensagem.`)
    }
    setError(null)
    setFiles(next)
  }

  const send = async () => {
    const body = text.trim()
    if ((!body && files.length === 0) || busy) return
    setBusy(true)
    setError(null)
    const afterId = events.at(-1)?.id ?? 0
    const ok = await store.sendToLeader(task.id, body, files)
    setBusy(false)
    if (!ok) {
      setError(store.getState().error ?? 'Não deu para enviar a mensagem.')
      store.clearError()
      return
    }
    if (working) setQueued((q) => [...q, { text: body || files.map((f) => f.name).join(', '), afterId }])
    setText('')
    setFiles([])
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
      <div
        className="lc-thread"
        ref={threadRef}
        onScroll={(e) => {
          const el = e.currentTarget
          stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
        }}
      >
        <div className="lc-col">
          {phase === 'loading' && <p className="lc-muted" role="status">Carregando a conversa...</p>}
          {phase === 'error' && (
            <p className="lc-error" role="alert">
              Não deu para carregar a conversa.{' '}
              <button type="button" onClick={() => setAttempt((n) => n + 1)}>
                Tentar de novo
              </button>
            </p>
          )}
          {phase === 'ready' && items.length === 0 && pending.length === 0 && (
            <p className="lc-muted">O Líder ainda não começou.</p>
          )}
          {items.map((it) => (
            <ChatItem key={it.key} item={it} taskId={task.id} worktree={task.worktreePath} />
          ))}
          {pending.map((q, i) => (
            <Bubble key={i} text={q.text} queued />
          ))}
          {question && <QuestionBox key={question.id} question={question} />}
        </div>
      </div>
      <div className="lc-composer">
        {working && (
          <div className="lc-state" role="status">
            <span className="lc-dot" aria-hidden="true" />
            <span>Trabalhando há {minutes(now - startedAt)}</span>
            <button type="button" className="lc-stop" onClick={() => void store.cancelLeader(task.id)}>
              Parar
            </button>
          </div>
        )}
        <div
          className="lc-box"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            addFiles(e.dataTransfer.files)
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
                    ×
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
              +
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
            <span className="lc-hint">Enter envia. Shift+Enter quebra a linha. / mostra os comandos.</span>
            <button type="button" className="lc-send" disabled={busy} onClick={() => void send()}>
              Enviar
            </button>
          </div>
        </div>
        {error && (
          <p className="lc-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}
