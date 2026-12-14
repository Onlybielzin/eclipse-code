import { describe, expect, it } from 'vitest'
import { makeSubtask, makeTask } from '../test/fakeApi'
import { clockHM, formatTaskAge, groupOpenTasks, subtaskProgress, subtaskSummary } from './format'

describe('subtaskSummary', () => {
  it('conta por estado e soma o tempo', () => {
    const subs = [
      makeSubtask('a', 't', { state: 'completed', createdAt: 0, finishedAt: 60 * 60_000 }),
      makeSubtask('b', 't', { state: 'completed', createdAt: 0, finishedAt: 2 * 60_000 }),
      makeSubtask('c', 't', { state: 'input_required', createdAt: 0, finishedAt: 0 }),
    ]
    expect(subtaskSummary(subs, 0)).toBe('2 prontas · 1 dúvida · 1 h 2 min')
  })
})

describe('groupOpenTasks', () => {
  it('mostra os grupos Esperando outra e Lançada, na ordem da tela', () => {
    const open = [
      makeTask('a', 'a', { workflowStatus: 'subiu' }),
      makeTask('b', 'b', { workflowStatus: 'esperando_outra' }),
      makeTask('c', 'c', { workflowStatus: 'a_fazer' }),
      makeTask('d', 'd', { workflowStatus: 'pronto_lancar' }),
    ]
    expect(groupOpenTasks(open).map((g) => g.label)).toEqual([
      'A fazer',
      'Esperando outra',
      'Pronto pra lançar',
      'Lançada',
    ])
  })
})

describe('formatTaskAge', () => {
  it('agora, minutos, horas e dias por extenso curto', () => {
    expect(formatTaskAge(0, 30_000)).toBe('agora')
    expect(formatTaskAge(0, 3 * 60_000)).toBe('3 min')
    expect(formatTaskAge(0, 61 * 60_000)).toBe('1 h')
    expect(formatTaskAge(0, 49 * 60 * 60_000)).toBe('2 d')
  })
  it('limites: 59 s, 60 min exato, data futura e NaN', () => {
    expect(formatTaskAge(0, 59_000)).toBe('agora')
    expect(formatTaskAge(0, 60 * 60_000)).toBe('1 h')
    expect(formatTaskAge(10 * 60_000, 0)).toBe('agora')
    expect(formatTaskAge(Number.NaN, 1000)).toBe('agora')
  })
})

describe('subtaskProgress', () => {
  const sub = (state: string) => ({ state }) as never
  it('sem subtarefas: 0/0 e sem barra', () => {
    expect(subtaskProgress([])).toEqual({ done: 0, total: 0, label: '0/0' })
  })
  it('conta so as prontas sobre o total', () => {
    const p = subtaskProgress([sub('completed'), sub('working'), sub('failed'), sub('completed')])
    expect(p).toEqual({ done: 2, total: 4, label: '2/4' })
  })
})

describe('clockHM', () => {
  it('formata HH:MM na hora local, com zero à esquerda', () => {
    expect(clockHM(new Date(2030, 0, 1, 9, 5).getTime())).toBe('09:05')
    expect(clockHM(new Date(2030, 0, 1, 0, 0).getTime())).toBe('00:00')
    expect(clockHM(new Date(2030, 0, 1, 23, 59, 59).getTime())).toBe('23:59')
  })
  it('data inválida vira texto vazio', () => {
    expect(clockHM(Number.NaN)).toBe('')
  })
})
