import { describe, expect, it } from 'vitest'
import {
  DEFAULT_LAYOUT,
  isLastInColumn,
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
    expect(out.right).toEqual(['brain', 'processes', 'shortcuts'])
  })
  it('bloco que faltou entra no lado padrão, no fim', () => {
    expect(normalizeLayout({ left: ['brain'], right: ['tasks'] })).toEqual({
      left: ['brain', 'running'],
      right: ['tasks', 'subtasks', 'processes', 'shortcuts'],
    })
  })
})

describe('bloco novo em layout salvo', () => {
  it('layout salvo sem processes ganha o bloco depois dos outros da direita, no lado padrão', () => {
    const out = normalizeLayout({
      left: ['tasks', 'running'],
      right: ['subtasks', 'shortcuts', 'brain'],
    })
    expect(out.right).toEqual(['subtasks', 'shortcuts', 'brain', 'processes'])
    expect(out.left).toEqual(['tasks', 'running'])
  })
})

describe('mover', () => {
  const l: PanelLayout = DEFAULT_LAYOUT
  it('troca de lado indo para o fim da outra coluna', () => {
    const out = moveToSide(l, 'subtasks', 'left')
    expect(out.left).toEqual(['tasks', 'running', 'subtasks'])
    expect(out.right).toEqual(['processes', 'shortcuts', 'brain'])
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
    expect(moveWithin(l, 'shortcuts', 1).right).toEqual([
      'subtasks',
      'processes',
      'brain',
      'shortcuts',
    ])
  })
})

describe('alça de altura', () => {
  it('o último da coluna tem a alça no topo; os outros, na base', () => {
    expect(isLastInColumn(DEFAULT_LAYOUT, 'running')).toBe(true)
    expect(isLastInColumn(DEFAULT_LAYOUT, 'tasks')).toBe(false)
    expect(isLastInColumn(DEFAULT_LAYOUT, 'brain')).toBe(true)
  })
  it('alça no topo cresce para cima; na base cresce para baixo', () => {
    expect(resizeSign('ArrowUp', true)).toBe(1)
    expect(resizeSign('ArrowDown', true)).toBe(-1)
    expect(resizeSign('ArrowDown', false)).toBe(1)
    expect(resizeSign('ArrowUp', false)).toBe(-1)
  })
})
