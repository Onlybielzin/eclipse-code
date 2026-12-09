import type {
  ActivityEvent,
  Artifact,
  ChangedFile,
  Role,
  Subtask,
  Task,
  UserQuestion,
} from '@shared/domain'
import { USER_QUESTION_STATUS_LABELS } from '@shared/domain'
import type { SubtaskDetail } from '@shared/ipc'

/** Regra da aba Visão: monta partes e eventos a partir do que a tela já tem. Sem IPC nem relógio. */

export type PartBar = 'done' | 'working' | 'queued' | 'blocked' | 'canceled' | 'question'

export interface OverviewPart {
  id: string
  n: number
  title: string
  roleName: string
  color: string
  bar: PartBar
  label: string
}

export interface OverviewDelivery {
  summary: string
  files: ChangedFile[]
  testsPassed: number
  testsTotal: number
}

export interface OverviewEvent {
  id: string
  at: number
  kind:
    | 'created'
    | 'part_opened'
    | 'delivered'
    | 'blocked'
    | 'canceled'
    | 'doubt'
    | 'question_open'
    | 'question_answered'
    | 'question_closed'
    | 'finished'
  who: string
  text: string
  sub?: string
  color: string
  tone: 'normal' | 'bad' | 'q'
  dim: boolean
  delivery?: OverviewDelivery | null
  blocked?: { title: string; message: string }
  question?: UserQuestion
  finished?: {
    partsDone: number
    partsTotal: number
    files: number
    testsPassed: number
    testsTotal: number
  }
}

export interface OverviewLive {
  id: string
  who: string
  text: string
  color: string
}

export interface Overview {
  parts: OverviewPart[]
  events: OverviewEvent[]
  live: OverviewLive[]
  next: string | null
  summary: string
}

const ROLE_COLORS = ['var(--st-blue)', 'var(--st-teal)', 'var(--st-violet)', 'var(--st-amber)']
const YOU_COLOR = 'var(--st-pink)'
const LEAD_COLOR = 'var(--st-violet)'
const BAD_COLOR = 'var(--st-red)'
const AFTER_WORK = new Set(['em_revisao', 'pronto_lancar', 'subiu', 'lancado', 'cancelado'])

export const COLLAPSE_ABOVE = 6
export const COLLAPSE_KEEP = 4

function roleColor(roleId: string): string {
  let h = 0
  for (const c of roleId) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return ROLE_COLORS[h % ROLE_COLORS.length]!
}

function latestArtifact(detail: SubtaskDetail | undefined): Artifact | null {
  let best: Artifact | null = null
  for (const a of detail?.artifacts ?? []) if (!best || a.createdAt >= best.createdAt) best = a
  return best
}

function firstLine(text: string): string {
  return text.split('\n').find((l) => l.trim())?.trim() ?? ''
}

/** Rótulo sem o sufixo "(Recomendado)", como a caixa de pergunta mostra. */
function plainLabel(label: string): string {
  return label.replace(/\s*\((recomendad|sugerid)[oa]\)\s*$/i, '')
}

function answerText(q: UserQuestion): string {
  const parts: string[] = []
  for (const a of q.answers ?? []) {
    const item = q.items.find((i) => i.id === a.itemId)
    for (const id of a.optionIds) {
      const label = item?.options.find((o) => o.id === id)?.label
      if (label) parts.push(plainLabel(label))
    }
    if (a.text?.trim()) parts.push(a.text.trim())
  }
  return parts.join('; ')
}

function liveText(events: readonly ActivityEvent[] | undefined, n: number): string {
  for (let i = (events?.length ?? 0) - 1; i >= 0; i--) {
    const p = events![i]!.payload
    if (p.kind === 'tool_call') return p.title
    if (p.kind === 'text' && firstLine(p.text)) return firstLine(p.text).slice(0, 100)
  }
  return `trabalhando na parte ${n}.`
}

/** Número da parte: posição na ordem de criação. Visão e chat do Líder usam esta regra. */
export function partNumbers(subtasks: readonly Subtask[]): Map<string, number> {
  const ordered = [...subtasks].sort((a, b) => a.createdAt - b.createdAt)
  return new Map(ordered.map((s, i) => [s.id, i + 1]))
}

export function buildOverview(
  task: Task,
  subtasks: readonly Subtask[],
  questions: readonly UserQuestion[],
  details: Record<string, SubtaskDetail | undefined>,
  roles: Record<string, Role | undefined>,
  activity: Record<string, ActivityEvent[] | undefined> = {},
): Overview {
  const ordered = [...subtasks].sort((a, b) => a.createdAt - b.createdAt)
  const num = partNumbers(subtasks)
  const roleName = (s: Subtask) => roles[s.roleId]?.name ?? 'Membro'
  const mine = questions.filter((q) => q.taskId === task.id)

  const parts: OverviewPart[] = ordered.map((s) => {
    const base = { id: s.id, n: num.get(s.id)!, title: s.title, roleName: roleName(s), color: roleColor(s.roleId) }
    switch (s.state) {
      case 'completed':
        return { ...base, bar: 'done', label: 'Pronta' }
      case 'working':
        return { ...base, bar: 'working', label: `${base.roleName} trabalhando` }
      case 'failed':
        return { ...base, bar: 'blocked', label: 'Bloqueada' }
      case 'canceled':
        return { ...base, bar: 'canceled', label: 'Cancelada' }
      case 'input_required':
        return { ...base, bar: 'question', label: 'Espera você' }
      default:
        return { ...base, bar: 'queued', label: 'Na fila' }
    }
  })

  const events: OverviewEvent[] = []
  const base = { dim: false, tone: 'normal' as const }
  events.push({
    ...base,
    id: 'created',
    at: task.createdAt,
    kind: 'created',
    who: 'Você',
    text: 'criou a tarefa.',
    sub: firstLine(task.description) || firstLine(task.title),
    color: YOU_COLOR,
  })

  let testsPassed = 0
  let testsTotal = 0
  const filePaths = new Set<string>()
  for (const s of ordered) {
    const n = num.get(s.id)!
    const color = roleColor(s.roleId)
    events.push({
      ...base,
      id: `open-${s.id}`,
      at: s.createdAt,
      kind: 'part_opened',
      who: 'Líder',
      text: `abriu a parte ${n} para ${roleName(s)}: ${s.title}`,
      color: LEAD_COLOR,
    })
    const end = s.finishedAt ?? s.updatedAt
    if (s.state === 'completed') {
      const d = latestArtifact(details[s.id])?.delivery
      const delivery: OverviewDelivery | null = d
        ? {
            summary: d.summary,
            files: d.files,
            testsPassed: d.tests.filter((t) => t.passed === true).length,
            testsTotal: d.tests.length,
          }
        : null
      if (delivery) {
        testsPassed += delivery.testsPassed
        testsTotal += delivery.testsTotal
        for (const f of delivery.files) filePaths.add(f.path)
      }
      events.push({ ...base, id: `end-${s.id}`, at: end, kind: 'delivered', who: roleName(s), text: `entregou a parte ${n}.`, color, delivery })
    } else if (s.state === 'failed') {
      events.push({
        ...base,
        id: `end-${s.id}`,
        at: end,
        kind: 'blocked',
        who: roleName(s),
        text: `bloqueou a parte ${n}.`,
        color: BAD_COLOR,
        tone: 'bad',
        blocked: { title: s.title, message: s.statusMessage ?? 'sem motivo informado' },
      })
    } else if (s.state === 'canceled') {
      events.push({ ...base, id: `end-${s.id}`, at: end, kind: 'canceled', who: `Parte ${n}`, text: 'cancelada.', color: 'var(--st-gray)', dim: true })
    } else if (s.state === 'input_required' && !mine.some((q) => q.subtaskId === s.id)) {
      events.push({ ...base, id: `doubt-${s.id}`, at: s.updatedAt, kind: 'doubt', who: roleName(s), text: `tem uma dúvida na parte ${n}.`, color: YOU_COLOR, tone: 'q' })
    }
  }

  for (const q of mine) {
    if (q.status === 'open') {
      const from = q.subtaskId ? ordered.find((s) => s.id === q.subtaskId) : undefined
      const who = from ? roleName(from) : 'Líder'
      const text = from ? `perguntou a você sobre a parte ${num.get(from.id)}.` : 'perguntou a você.'
      events.push({ ...base, id: `q-${q.id}`, at: q.createdAt, kind: 'question_open', who, text, color: YOU_COLOR, tone: 'q', question: q })
    } else if (q.status === 'answered') {
      events.push({ ...base, id: `q-${q.id}`, at: q.answeredAt ?? q.createdAt, kind: 'question_answered', who: 'Você', text: `respondeu: ${answerText(q)}`, color: YOU_COLOR })
    } else {
      const text = q.status === 'answered_in_terminal' ? 'respondeu no terminal.' : `pergunta ${USER_QUESTION_STATUS_LABELS[q.status]}.`
      events.push({ ...base, id: `q-${q.id}`, at: q.answeredAt ?? q.createdAt, kind: 'question_closed', who: 'Líder', text, color: 'var(--st-gray)', dim: true })
    }
  }

  const finished = AFTER_WORK.has(task.workflowStatus) && task.workflowStatus !== 'cancelado'
  const partsDone = ordered.filter((s) => s.state === 'completed').length
  if (finished) {
    events.push({
      ...base,
      id: 'finished',
      at: task.updatedAt,
      kind: 'finished',
      who: 'Líder',
      text: 'concluiu a tarefa.',
      color: 'var(--st-violet)',
      finished: { partsDone, partsTotal: ordered.length, files: filePaths.size, testsPassed, testsTotal },
    })
  }
  // sort estável: empate de horário mantém a ordem em que os eventos entraram.
  events.sort((a, b) => a.at - b.at)

  const live: OverviewLive[] = ordered
    .filter((s) => s.state === 'working')
    .map((s) => ({ id: s.id, who: roleName(s), text: liveText(activity[s.id], num.get(s.id)!), color: roleColor(s.roleId) }))

  const next = AFTER_WORK.has(task.workflowStatus)
    ? null
    : ordered.length === 0
      ? 'O Líder mostra o plano aqui quando abrir a primeira parte. Para acompanhar tudo, abra a aba Líder.'
      : 'Quando todas as partes ficarem prontas, o Líder faz o commit e manda a tarefa para a sua revisão.'

  const openQ = mine.some((q) => q.status === 'open')
  const summary =
    (ordered.length === 0
      ? 'O Líder ainda não abriu nenhuma parte.'
      : `${partsDone} de ${ordered.length} ${ordered.length === 1 ? 'parte pronta' : 'partes prontas'}.`) +
    (openQ ? ' Uma pergunta espera a sua resposta.' : '')

  return { parts, events, live, next, summary }
}

export const FILES_SHOWN = 8

/** Cartão da entrega: no máximo 8 arquivos, mais a contagem do resto. */
export function capFiles(files: readonly ChangedFile[]): { shown: ChangedFile[]; more: number } {
  return { shown: files.slice(0, FILES_SHOWN), more: Math.max(0, files.length - FILES_SHOWN) }
}

/** Mais de 6 eventos: mostra só os 4 mais novos, até o usuário expandir. */
export function collapseEvents<T>(events: readonly T[], expanded: boolean): { shown: T[]; hidden: number } {
  if (expanded || events.length <= COLLAPSE_ABOVE) return { shown: [...events], hidden: 0 }
  return { shown: events.slice(-COLLAPSE_KEEP), hidden: events.length - COLLAPSE_KEEP }
}
