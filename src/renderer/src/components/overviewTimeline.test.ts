import { describe, expect, it } from 'vitest'
import type { Artifact, UserQuestion } from '@shared/domain'
import type { SubtaskDetail } from '@shared/ipc'
import { makeArtifact, makeRole, makeSubtask, makeTask } from '../test/fakeApi'
import { FILES_SHOWN, buildOverview, capFiles, collapseEvents, partNumbers } from './overviewTimeline'

const T0 = 1_700_000_000_000
const MIN = 60_000
const roles = {
  dev: makeRole('dev', 'Dev'),
  rev: makeRole('rev', 'Revisor'),
}
const task = makeTask('t1', 'Busca', { description: 'Filtrar por categoria\nsegunda linha', createdAt: T0 })

function detailOf(artifact: Artifact): SubtaskDetail {
  return { artifacts: [artifact] } as unknown as SubtaskDetail
}

function question(extra: Partial<UserQuestion> = {}): UserQuestion {
  return {
    id: 'q1',
    taskId: 't1',
    subtaskId: null,
    items: [
      {
        id: 'i1',
        prompt: 'Vazio?',
        options: [
          { id: 'o1', label: 'Todos (Recomendado)' },
          { id: 'o2', label: 'Nenhum' },
        ],
        multiSelect: false,
        allowFreeText: true,
      },
    ],
    status: 'open',
    answers: null,
    createdAt: T0 + 10 * MIN,
    answeredAt: null,
    ...extra,
  }
}

describe('buildOverview', () => {
  it('tarefa sem subtarefa: só o evento de criação, sem partes, com próximo passo de espera', () => {
    const o = buildOverview(task, [], [], {}, roles)
    expect(o.parts).toEqual([])
    expect(o.events).toHaveLength(1)
    expect(o.events[0]).toMatchObject({ kind: 'created', who: 'Você', sub: 'Filtrar por categoria' })
    expect(o.live).toEqual([])
    expect(o.next).toMatch(/primeira parte/)
    expect(o.summary).toMatch(/ainda não abriu/)
  })

  it('numera as partes pela ordem de criação e ordena os eventos no tempo', () => {
    const b = makeSubtask('b', 't1', { createdAt: T0 + 5 * MIN, title: 'Segunda', state: 'submitted' })
    const a = makeSubtask('a', 't1', {
      createdAt: T0 + 1 * MIN,
      title: 'Primeira',
      state: 'completed',
      finishedAt: T0 + 8 * MIN,
    })
    const o = buildOverview(task, [b, a], [], { a: detailOf(makeArtifact(a, 'Feito.')) }, roles)
    expect(o.parts.map((p) => [p.n, p.title, p.bar])).toEqual([
      [1, 'Primeira', 'done'],
      [2, 'Segunda', 'queued'],
    ])
    expect(o.events.map((e) => e.kind)).toEqual(['created', 'part_opened', 'part_opened', 'delivered'])
    expect(o.events[1]?.text).toBe('abriu a parte 1 para Dev: Primeira')
    const delivered = o.events[3]!
    expect(delivered.who).toBe('Dev')
    expect(delivered.text).toBe('entregou a parte 1.')
    expect(delivered.delivery).toMatchObject({
      summary: 'Feito.',
      files: [{ path: 'src/reports/report.ts', change: 'modified' }],
      testsPassed: 1,
      testsTotal: 1,
    })
    expect(o.summary).toMatch(/1 de 2 partes prontas/)
  })

  it('entrega sem detalhe carregado fica sem cartão', () => {
    const a = makeSubtask('a', 't1', { state: 'completed', finishedAt: T0 + MIN, createdAt: T0 })
    const o = buildOverview(task, [a], [], {}, roles)
    expect(o.events.find((e) => e.kind === 'delivered')?.delivery).toBeNull()
  })

  it('bloqueada vira cartão vermelho com a mensagem; cancelada vira linha apagada', () => {
    const f = makeSubtask('f', 't1', {
      state: 'failed',
      statusMessage: 'Falta a chave',
      createdAt: T0,
      finishedAt: T0 + MIN,
    })
    const c = makeSubtask('c', 't1', { state: 'canceled', createdAt: T0 + 1, finishedAt: T0 + 2 * MIN })
    const o = buildOverview(task, [f, c], [], {}, roles)
    expect(o.parts.map((p) => p.bar)).toEqual(['blocked', 'canceled'])
    expect(o.events.find((e) => e.kind === 'blocked')).toMatchObject({
      tone: 'bad',
      blocked: { title: 'subtarefa f', message: 'Falta a chave' },
    })
    expect(o.events.find((e) => e.kind === 'canceled')).toMatchObject({ dim: true })
  })

  it('pergunta aberta vira o evento de pergunta e a dúvida da subtarefa não duplica', () => {
    const s = makeSubtask('s', 't1', { state: 'input_required', createdAt: T0 })
    const q = question({ subtaskId: 's' })
    const o = buildOverview(task, [s], [q], {}, roles)
    const kinds = o.events.map((e) => e.kind)
    expect(kinds).toContain('question_open')
    expect(kinds).not.toContain('doubt')
    expect(o.events.find((e) => e.kind === 'question_open')?.question?.id).toBe('q1')
    expect(o.parts[0]?.bar).toBe('question')
  })

  it('pergunta aberta de um membro diz quem perguntou e a parte', () => {
    const s = makeSubtask('s', 't1', { state: 'input_required', createdAt: T0, roleId: 'dev' })
    const o = buildOverview(task, [s], [question({ subtaskId: 's' })], {}, roles)
    expect(o.events.find((e) => e.kind === 'question_open')).toMatchObject({
      who: 'Dev',
      text: 'perguntou a você sobre a parte 1.',
    })
  })

  it('pergunta do Líder continua como está', () => {
    const o = buildOverview(task, [], [question()], {}, roles)
    expect(o.events.find((e) => e.kind === 'question_open')).toMatchObject({ who: 'Líder', text: 'perguntou a você.' })
  })

  it('input_required sem pergunta registrada mostra a dúvida', () => {
    const s = makeSubtask('s', 't1', { state: 'input_required', createdAt: T0 })
    const o = buildOverview(task, [s], [], {}, roles)
    expect(o.events.find((e) => e.kind === 'doubt')?.text).toBe('tem uma dúvida na parte 1.')
  })

  it('pergunta respondida mostra os rótulos escolhidos e o texto livre', () => {
    const q = question({
      status: 'answered',
      answeredAt: T0 + 12 * MIN,
      answers: [{ itemId: 'i1', optionIds: ['o1'], text: 'e avise' }],
    })
    const o = buildOverview(task, [], [q], {}, roles)
    const ev = o.events.find((e) => e.kind === 'question_answered')!
    expect(ev.who).toBe('Você')
    expect(ev.text).toBe('respondeu: Todos; e avise')
  })

  it('pergunta dispensada vira linha apagada', () => {
    const q = question({ status: 'dismissed', answeredAt: T0 + 12 * MIN })
    const o = buildOverview(task, [], [q], {}, roles)
    expect(o.events.find((e) => e.kind === 'question_closed')).toMatchObject({ dim: true })
  })

  it('membro trabalhando vira evento ao vivo, com o último passo da atividade', () => {
    const s = makeSubtask('s', 't1', { state: 'working', createdAt: T0 })
    const activity = {
      s: [
        {
          seq: 1,
          sessionId: 'x',
          subtaskId: 's',
          turnId: 't',
          at: T0,
          payload: {
            kind: 'tool_call' as const,
            toolCallId: 'c',
            title: 'Editar search.ts',
            toolKind: 'edit',
            status: 'in_progress' as const,
            input: null,
          },
        },
      ],
    }
    const withAct = buildOverview(task, [s], [], {}, roles, activity)
    expect(withAct.live[0]).toMatchObject({ who: 'Dev', text: 'Editar search.ts' })
    const without = buildOverview(task, [s], [], {}, roles)
    expect(without.live[0]?.text).toBe('trabalhando na parte 1.')
    expect(without.parts[0]?.bar).toBe('working')
  })

  it('tarefa em revisão: cartão final com partes, arquivos e testes, sem próximo passo', () => {
    const a = makeSubtask('a', 't1', { state: 'completed', createdAt: T0, finishedAt: T0 + MIN })
    const b = makeSubtask('b', 't1', { state: 'completed', createdAt: T0 + 1, finishedAt: T0 + 2 * MIN })
    const done = { ...task, workflowStatus: 'em_revisao' as const, updatedAt: T0 + 5 * MIN }
    const details = { a: detailOf(makeArtifact(a, 'x')), b: detailOf(makeArtifact(b, 'y')) }
    const o = buildOverview(done, [a, b], [], details, roles)
    expect(o.next).toBeNull()
    const ev = o.events[o.events.length - 1]!
    expect(ev.kind).toBe('finished')
    expect(ev.finished).toEqual({ partsDone: 2, partsTotal: 2, files: 1, testsPassed: 2, testsTotal: 2 })
  })
})

describe('collapseEvents', () => {
  const mk = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ id: `e${i}` }) as unknown as ReturnType<typeof buildOverview>['events'][number])

  it('até 6 eventos: mostra todos', () => {
    expect(collapseEvents(mk(6), false)).toMatchObject({ hidden: 0 })
    expect(collapseEvents(mk(6), false).shown).toHaveLength(6)
  })

  it('mais de 6: mostra os 4 mais novos e conta os anteriores', () => {
    const r = collapseEvents(mk(9), false)
    expect(r.hidden).toBe(5)
    expect(r.shown.map((e) => e.id)).toEqual(['e5', 'e6', 'e7', 'e8'])
  })

  it('expandido: mostra todos', () => {
    expect(collapseEvents(mk(9), true).shown).toHaveLength(9)
    expect(collapseEvents(mk(9), true).hidden).toBe(0)
  })
})

describe('capFiles', () => {
  const files = (n: number) => Array.from({ length: n }, (_, i) => ({ path: `f${i}.ts`, change: 'added' as const }))
  it('até o limite mostra todos', () => {
    expect(capFiles(files(FILES_SHOWN))).toMatchObject({ more: 0 })
    expect(capFiles(files(FILES_SHOWN)).shown).toHaveLength(FILES_SHOWN)
  })
  it('acima do limite corta em 8 e conta o resto', () => {
    const r = capFiles(files(200))
    expect(r.shown).toHaveLength(8)
    expect(r.more).toBe(192)
  })
})

describe('partNumbers', () => {
  it('numera pela ordem de criação, igual à Visão', () => {
    const subs = [
      makeSubtask('b', 't1', { createdAt: 20 }),
      makeSubtask('a', 't1', { createdAt: 10 }),
    ]
    const map = partNumbers(subs)
    expect(map.get('a')).toBe(1)
    expect(map.get('b')).toBe(2)
    const ov = buildOverview(makeTask('t1', 'Busca'), subs, [], {}, {})
    expect(ov.parts.map((p) => [p.id, p.n])).toEqual([...map.entries()].sort((x, y) => x[1] - y[1]))
  })
})
