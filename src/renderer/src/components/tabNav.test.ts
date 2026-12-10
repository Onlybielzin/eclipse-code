import { describe, expect, it } from 'vitest'
import { nextTabId } from './tabNav'

describe('nextTabId', () => {
  const ids = ['a', 'b', 'c']
  it('anda com as setas e dá a volta', () => {
    expect(nextTabId(ids, 'a', 'ArrowRight')).toBe('b')
    expect(nextTabId(ids, 'c', 'ArrowRight')).toBe('a')
    expect(nextTabId(ids, 'a', 'ArrowLeft')).toBe('c')
  })
  it('Home e End vão às pontas', () => {
    expect(nextTabId(ids, 'b', 'Home')).toBe('a')
    expect(nextTabId(ids, 'b', 'End')).toBe('c')
  })
  it('ignora outras teclas e lista vazia', () => {
    expect(nextTabId(ids, 'a', 'x')).toBeNull()
    expect(nextTabId([], null, 'Home')).toBeNull()
  })
})
