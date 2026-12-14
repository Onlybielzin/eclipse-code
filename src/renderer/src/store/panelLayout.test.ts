import { describe, expect, it } from 'vitest'
import {
  DEFAULT_LAYOUT,
  isLastInColumn,
  dropIndex,
  moveTo,
  moveToSide,
  moveWithin,
  normalizeLayout,
  resizeSign,
  type PanelLayout,
} from './panelLayout'

describe('normalizeLayout', () => {
  it('lixo ou vazio volta ao padrão', () => {
    for (const raw of [null, undefined, 'x', 7, [], { left: 'a', right: 3 }]) {
      expect(normalizeLayout(raw)).toEqual(DEFAULT_LAYOUT)
    }
  })
  it('mantém o que é válido, ignora id desconhecido e repetido', () => {
    const out = normalizeLayout({
      left: ['subtasks', 'zzz', 'tasks', 'subtasks'],
      right: ['brain', 'tasks', 7],
    })
    expect(out.left).toEqual(['subtasks', 'tasks', 'running'])
    expect(out.right).toEqual(['brain', 'shortcuts', 'github'])
  })
  it('bloco que faltou entra no lado padrão, no fim', () => {
    expect(normalizeLayout({ left: ['brain'], right: ['tasks'] })).toEqual({
      left: ['brain', 'running'],
      right: ['tasks', 'subtasks', 'shortcuts', 'github'],
    })
  })
})

describe('mover', () => {
  const l: PanelLayout = DEFAULT_LAYOUT
  it('troca de lado indo para o fim da outra coluna', () => {
    const out = moveToSide(l, 'subtasks', 'left')
    expect(out.left).toEqual(['tasks', 'running', 'subtasks'])
    expect(out.right).toEqual(['shortcuts', 'brain', 'github'])
  })
  it('mesmo lado não muda nada', () => {
    expect(moveToSide(l, 'tasks', 'left')).toBe(l)
  })
  it('permite esvaziar uma coluna', () => {
    const out = moveToSide(moveToSide(l, 'tasks', 'right'), 'running', 'right')
    expect(out.left).toEqual([])
  })
  it('sobe e desce dentro da coluna, sem passar dos limites', () => {
    expect(moveWithin(l, 'running', -1).left).toEqual(['running', 'tasks'])
    expect(moveWithin(l, 'tasks', 1).left).toEqual(['running', 'tasks'])
    expect(moveWithin(l, 'tasks', -1)).toBe(l)
    expect(moveWithin(l, 'running', 1)).toBe(l)
    expect(moveWithin(l, 'shortcuts', 1).right).toEqual(['subtasks', 'brain', 'shortcuts', 'github'])
  })
})

describe('alça de altura', () => {
  it('o último da coluna tem a alça no topo; os outros, na base', () => {
    expect(isLastInColumn(DEFAULT_LAYOUT, 'running')).toBe(true)
    expect(isLastInColumn(DEFAULT_LAYOUT, 'tasks')).toBe(false)
    expect(isLastInColumn(DEFAULT_LAYOUT, 'brain')).toBe(false)
    expect(isLastInColumn(DEFAULT_LAYOUT, 'github')).toBe(true)
  })
  it('alça no topo cresce para cima; na base cresce para baixo', () => {
    expect(resizeSign('ArrowUp', true)).toBe(1)
    expect(resizeSign('ArrowDown', true)).toBe(-1)
    expect(resizeSign('ArrowDown', false)).toBe(1)
    expect(resizeSign('ArrowUp', false)).toBe(-1)
  })
})

describe('moveTo', () => {
  const l: PanelLayout = DEFAULT_LAYOUT
  it('leva para o meio da outra coluna', () => {
    const out = moveTo(l, 'shortcuts', 'left', 1)
    expect(out.left).toEqual(['tasks', 'shortcuts', 'running'])
    expect(out.right).toEqual(['subtasks', 'brain', 'github'])
    expect(normalizeLayout(out)).toEqual(out)
  })
  it('índice no fim e além do fim põem o bloco por último', () => {
    expect(moveTo(l, 'tasks', 'right', 4).right).toEqual([
      'subtasks',
      'shortcuts',
      'brain',
      'github',
      'tasks',
    ])
    expect(moveTo(l, 'tasks', 'right', 99).right).toEqual([
      'subtasks',
      'shortcuts',
      'brain',
      'github',
      'tasks',
    ])
    expect(moveTo(l, 'tasks', 'left', 99).left).toEqual(['running', 'tasks'])
  })
  it('índice negativo vale o topo', () => {
    expect(moveTo(l, 'brain', 'right', -4).right).toEqual(['brain', 'subtasks', 'shortcuts', 'github'])
  })
  it('na mesma coluna, o índice é a posição final', () => {
    expect(moveTo(l, 'subtasks', 'right', 2).right).toEqual(['shortcuts', 'brain', 'subtasks', 'github'])
    expect(moveTo(l, 'brain', 'right', 0).right).toEqual(['brain', 'subtasks', 'shortcuts', 'github'])
  })
  it('mesma posição devolve o mesmo layout', () => {
    expect(moveTo(l, 'shortcuts', 'right', 1)).toBe(l)
    expect(moveTo(l, 'github', 'right', 99)).toBe(l)
  })
  it('coluna vazia recebe o bloco; a de origem pode esvaziar', () => {
    const one: PanelLayout = {
      left: [],
      right: ['tasks', 'running', 'subtasks', 'shortcuts', 'brain', 'github'],
    }
    expect(moveTo(one, 'brain', 'left', 0)).toEqual({
      left: ['brain'],
      right: ['tasks', 'running', 'subtasks', 'shortcuts', 'github'],
    })
    const out = moveTo(
      { left: ['tasks'], right: ['running', 'subtasks', 'shortcuts', 'brain', 'github'] },
      'tasks',
      'right',
      0,
    )
    expect(out.left).toEqual([])
    expect(normalizeLayout(out)).toEqual(out)
  })
})

describe('dropIndex', () => {
  it('conta quantos blocos (sem o arrastado) ficam acima do ponteiro', () => {
    expect(dropIndex([50, 150, 250], 10)).toBe(0)
    expect(dropIndex([50, 150, 250], 100)).toBe(1)
    expect(dropIndex([50, 150, 250], 900)).toBe(3)
    expect(dropIndex([], 5)).toBe(0)
  })
})
