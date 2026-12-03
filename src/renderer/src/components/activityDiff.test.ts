import { describe, expect, it } from 'vitest'
import { diffText } from './activityDiff'

describe('diffText', () => {
  it('arquivo novo: todas as linhas são adições', () => {
    const d = diffText(null, 'a\nb\nc\n')
    expect(d.added).toBe(3)
    expect(d.removed).toBe(0)
    expect(d.lines.map((l) => l.kind)).toEqual(['add', 'add', 'add'])
  })

  it('corta prefixo e sufixo iguais e deixa 2 linhas de contexto', () => {
    const old = ['1', '2', '3', '4', 'velho', '6', '7', '8', '9'].join('\n')
    const novo = ['1', '2', '3', '4', 'novo', 'extra', '6', '7', '8', '9'].join('\n')
    const d = diffText(old, novo)
    expect(d.removed).toBe(1)
    expect(d.added).toBe(2)
    expect(d.lines.map((l) => `${l.kind}:${l.text}`)).toEqual([
      'context:3',
      'context:4',
      'del:velho',
      'add:novo',
      'add:extra',
      'context:6',
      'context:7',
    ])
  })

  it('textos iguais não geram linhas', () => {
    const d = diffText('x\ny', 'x\ny')
    expect(d).toEqual({ lines: [], added: 0, removed: 0 })
  })

  it('remoção pura conta só linhas removidas', () => {
    const d = diffText('a\nb\nc', 'a\nc')
    expect(d.removed).toBe(1)
    expect(d.added).toBe(0)
    expect(d.lines.map((l) => l.kind)).toEqual(['context', 'del', 'context'])
  })
})
