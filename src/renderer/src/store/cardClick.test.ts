import { describe, expect, it } from 'vitest'
import { cardClickAction } from './cardClick'

describe('cardClickAction', () => {
  it('cartão fechado não selecionado: seleciona (e a seleção abre)', () => {
    expect(cardClickAction({ selected: false, hasSubs: true })).toBe('select')
  })
  it('primeiro clique no cartão selecionado e fechado abre', () => {
    expect(cardClickAction({ selected: true, hasSubs: true })).toBe('toggle')
  })
  it('segundo clique no cartão aberto e selecionado fecha', () => {
    expect(cardClickAction({ selected: true, hasSubs: true })).toBe('toggle')
  })
  it('outro cartão: seleciona, mesmo que o atual esteja aberto', () => {
    expect(cardClickAction({ selected: false, hasSubs: true })).toBe('select')
  })
  it('sem subtarefas: só seleciona', () => {
    expect(cardClickAction({ selected: true, hasSubs: false })).toBe('select')
  })
})
