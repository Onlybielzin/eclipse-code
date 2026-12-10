import { describe, expect, it } from 'vitest'
import { findUrls } from './findUrls'

describe('findUrls', () => {
  it('acha no inicio, meio e fim com a posicao (coluna 0)', () => {
    expect(findUrls('https://a.com abc')).toEqual([{ text: 'https://a.com', start: 0, end: 13 }])
    expect(findUrls('veja http://a.com/x ok')).toEqual([
      { text: 'http://a.com/x', start: 5, end: 19 },
    ])
    expect(findUrls('fim https://a.com/p?q=1')).toEqual([
      { text: 'https://a.com/p?q=1', start: 4, end: 23 },
    ])
  })
  it('deixa a pontuacao final fora da URL', () => {
    expect(findUrls('(https://a.com/x).')[0]?.text).toBe('https://a.com/x')
    expect(findUrls('ver https://a.com, e')[0]?.text).toBe('https://a.com')
    expect(findUrls('ver https://a.com.')[0]?.text).toBe('https://a.com')
  })
  it('acha varias e ignora linha sem URL', () => {
    expect(findUrls('http://a.com e https://b.com').map((u) => u.text)).toEqual([
      'http://a.com',
      'https://b.com',
    ])
    expect(findUrls('nada aqui ftp://x')).toEqual([])
  })
})

describe('findUrls paginas de navegador', () => {
  it('acha chrome://, brave:// e edge:// e tira a pontuacao final', () => {
    expect(findUrls('abra chrome://extensions.')).toEqual([
      { text: 'chrome://extensions', start: 5, end: 24 },
    ])
    expect(findUrls('brave://settings/shields e edge://flags/#a, ok').map((u) => u.text)).toEqual([
      'brave://settings/shields',
      'edge://flags/#a',
    ])
    expect(findUrls('chrome:// sozinho')).toEqual([])
  })
})
