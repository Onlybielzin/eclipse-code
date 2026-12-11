import { describe, expect, it } from 'vitest'
import { truncateAtWord } from './taskName'

describe('truncateAtWord', () => {
  it('não mexe em texto dentro do limite', () => {
    expect(truncateAtWord('abc def', 7)).toBe('abc def')
  })
  it('corta no último espaço, sem partir a palavra', () => {
    expect(truncateAtWord('aaa bbb ccc', 9)).toBe('aaa bbb')
  })
  it('mantém a palavra que termina exatamente no limite', () => {
    expect(truncateAtWord('aaa bbb ccc', 7)).toBe('aaa bbb')
  })
  it('sem espaço, corta seco', () => {
    expect(truncateAtWord('abcdefghij', 4)).toBe('abcd')
  })
})
