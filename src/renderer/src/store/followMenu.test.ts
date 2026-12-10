import { describe, expect, it } from 'vitest'
import { makeTask } from '../test/fakeApi'
import {
  filterFollowable,
  isFollowable,
  parseFollowStatuses,
  toggleFollowStatus,
} from './followMenu'
import { DEFAULT_STATUS_DEFS } from './statusDefs'

describe('followMenu', () => {
  it('padrão: abertos entram; Lançada, Concluída e Cancelada ficam fora; personalizado entra', () => {
    for (const k of [
      'a_fazer',
      'esperando_outra',
      'em_andamento',
      'pergunta',
      'em_revisao',
      'pronto_lancar',
      'em_espera',
      'abc-custom',
    ])
      expect(isFollowable(k, null)).toBe(true)
    for (const k of ['subiu', 'lancado', 'cancelado']) expect(isFollowable(k, null)).toBe(false)
  })

  it('com lista salva, só ela vale', () => {
    expect(isFollowable('a_fazer', ['em_andamento'])).toBe(false)
    expect(isFollowable('lancado', ['lancado'])).toBe(true)
  })

  it('leitura tolerante a valor quebrado', () => {
    expect(parseFollowStatuses(null)).toBeNull()
    expect(parseFollowStatuses('{quebrado')).toBeNull()
    expect(parseFollowStatuses('{"a":1}')).toBeNull()
    expect(parseFollowStatuses('["a_fazer",3,"x"]')).toEqual(['a_fazer', 'x'])
  })

  it('alterna a partir do padrão', () => {
    const next = toggleFollowStatus(null, 'a_fazer', DEFAULT_STATUS_DEFS)
    expect(next).not.toContain('a_fazer')
    expect(next).toContain('em_andamento')
    expect(next).not.toContain('lancado')
    expect(toggleFollowStatus(next, 'lancado', DEFAULT_STATUS_DEFS)).toContain('lancado')
  })

  it('filtra tarefas pelo status (embutido ou personalizado)', () => {
    const tasks = [
      makeTask('a', 'A', { workflowStatus: 'em_andamento' }),
      makeTask('b', 'B', { workflowStatus: 'lancado' }),
      makeTask('c', 'C', { workflowStatus: 'personalizado', customStatusId: 'x1' }),
    ]
    expect(filterFollowable(tasks, null).map((t) => t.id)).toEqual(['a', 'c'])
    expect(filterFollowable(tasks, ['x1']).map((t) => t.id)).toEqual(['c'])
  })
})
