import { describe, expect, it } from 'vitest'
import { changesLine, pushLine } from './githubLabels'

describe('changesLine', () => {
  it('à frente, atrás e sujeira', () => {
    expect(changesLine({ baseBranch: 'main', ahead: 3, behind: 1, dirty: true })).toBe(
      '3 commits à frente de main · 1 atrás · mudanças sem commit',
    )
  })
  it('singular e sem atrás', () => {
    expect(changesLine({ baseBranch: 'main', ahead: 1, behind: 0, dirty: false })).toBe(
      '1 commit à frente de main',
    )
  })
  it('igual à origem', () => {
    expect(changesLine({ baseBranch: 'main', ahead: 0, behind: 0, dirty: false })).toBe('Igual a main')
  })
  it('só atrás', () => {
    expect(changesLine({ baseBranch: 'main', ahead: 0, behind: 2, dirty: false })).toBe('2 atrás')
  })
  it('sem origem', () => {
    expect(changesLine({ baseBranch: null, ahead: 0, behind: 0, dirty: false })).toBe('Sem mudanças pendentes')
    expect(changesLine({ baseBranch: null, ahead: 0, behind: 0, dirty: true })).toBe('mudanças sem commit')
  })
})

describe('pushLine', () => {
  it('três casos', () => {
    expect(pushLine({ pushed: false, unpushed: 0 })).toBe('Não enviada')
    expect(pushLine({ pushed: true, unpushed: 0 })).toBe('Enviada')
    expect(pushLine({ pushed: true, unpushed: 2 })).toBe('Enviada · 2 commits não enviados')
    expect(pushLine({ pushed: true, unpushed: 1 })).toBe('Enviada · 1 commit não enviado')
  })
})
