// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { LeaderMarkdown, MarkdownInline } from './leaderMarkdown'

afterEach(cleanup)

describe('LeaderMarkdown', () => {
  it('itálico com um asterisco, sem confundir com negrito nem com lista', () => {
    const { container } = render(
      <LeaderMarkdown
        text={'1. Aperte Super+K. *Esperado:* abre o kitty.\n\n**Forte** e *leve*'}
      />,
    )
    expect(container.querySelector('li em')?.textContent).toBe('Esperado:')
    expect(container.textContent).not.toContain('*')
    expect(container.querySelector('strong')?.textContent).toBe('Forte')
    expect([...container.querySelectorAll('em')].map((e) => e.textContent)).toEqual([
      'Esperado:',
      'leve',
    ])
  })

  it('tabela GFM vira <table>, com célula vazia e markdown dentro', () => {
    const text = [
      'Antes:',
      '| Caso | Som | Origem |',
      '|---|:---:|---|',
      '| Nova conversa | `new_chat.mp3` | **widget** |',
      '| Mensagem | `message.mp3` |',
      '| a \\| b | x | y |',
      'Depois.',
    ].join('\n')
    const { container } = render(<LeaderMarkdown text={text} />)
    const ths = [...container.querySelectorAll('th')].map((e) => e.textContent)
    expect(ths).toEqual(['Caso', 'Som', 'Origem'])
    const rows = container.querySelectorAll('tbody tr')
    expect(rows).toHaveLength(3)
    expect(rows[2]!.querySelector('td')?.textContent).toBe('a | b')
    expect(rows[0]!.querySelector('code')?.textContent).toBe('new_chat.mp3')
    expect(rows[0]!.querySelector('strong')?.textContent).toBe('widget')
    expect(rows[1]!.querySelectorAll('td')).toHaveLength(3)
    expect([...container.querySelectorAll('p')].map((e) => e.textContent)).toEqual([
      'Antes:',
      'Depois.',
    ])
  })

  it('linha com | sem separação continua parágrafo', () => {
    const { container } = render(<LeaderMarkdown text={'| a | b |\n| c | d |'} />)
    expect(container.querySelector('table')).toBeNull()
    expect(container.querySelector('p')?.textContent).toBe('| a | b | | c | d |')
  })

  it('asterisco solto ou de conta continua texto', () => {
    const { container } = render(<LeaderMarkdown text={'2 * 3 = 6 e a*b'} />)
    expect(container.querySelector('em')).toBeNull()
    expect(container.textContent).toBe('2 * 3 = 6 e a*b')
  })
})

describe('links', () => {
  const render1 = (t: string) => render(<LeaderMarkdown text={t} />).container
  it('[texto](url) vira <a> que abre fora', () => {
    const a = render1('Veja [Docs](https://exemplo.com) agora').querySelector('a')!
    expect(a.getAttribute('href')).toBe('https://exemplo.com')
    expect(a.getAttribute('target')).toBe('_blank')
    expect(a.getAttribute('rel')).toBe('noreferrer')
    expect(a.textContent).toBe('Docs')
  })
  it('URL solta perde a pontuação final', () => {
    const c = render1('veja https://exemplo.com/x.')
    expect(c.querySelector('a')?.getAttribute('href')).toBe('https://exemplo.com/x')
    expect(c.textContent).toBe('veja https://exemplo.com/x.')
  })
  it('esquema inseguro não vira <a>', () => {
    const c = render1('[x](javascript:alert(1))')
    expect(c.querySelector('a')).toBeNull()
    expect(c.textContent).toContain('x')
  })
  it('link em código não vira <a>', () => {
    const c = render1('`https://exemplo.com` e `[a](https://b.com)`')
    expect(c.querySelector('a')).toBeNull()
    expect(c.querySelectorAll('code')).toHaveLength(2)
  })
  it('MarkdownInline mostra só o texto, sem <a>', () => {
    const c = render(
      <button>
        <MarkdownInline text="[Docs](https://exemplo.com) e https://b.com/y." />
      </button>,
    ).container
    expect(c.querySelector('a')).toBeNull()
    expect(c.textContent).toBe('Docs e https://b.com/y.')
  })
  it.each(['[x](JAVASCRIPT:alert(1))', '[x](data:text/html,x)', '[x](file:///etc/passwd)'])(
    'href inseguro %s não vira <a>',
    (t) => {
      expect(render1(t).querySelector('a')).toBeNull()
    },
  )
  it('URL entre parênteses perde o ")" final', () => {
    const c = render1('(veja https://x.com)')
    expect(c.querySelector('a')?.getAttribute('href')).toBe('https://x.com')
    expect(c.textContent).toBe('(veja https://x.com)')
  })
  it('URL com parênteses pareados mantém o ")"', () => {
    const u = 'https://pt.wikipedia.org/wiki/Algo_(teste)'
    expect(render1(`veja ${u}.`).querySelector('a')?.getAttribute('href')).toBe(u)
  })
  it('rótulo com **negrito** vira <a><strong>', () => {
    const c = render1('[**Docs**](https://exemplo.com)')
    expect(c.querySelector('a > strong')?.textContent).toBe('Docs')
    expect(c.textContent).toBe('Docs')
  })
  it('duas URLs na mesma linha viram dois <a>', () => {
    const c = render1('https://a.com e https://b.com')
    expect([...c.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      'https://a.com',
      'https://b.com',
    ])
  })
  it('MarkdownInline formata o rótulo sem <a>', () => {
    const c = render(<MarkdownInline text="[**Docs**](https://exemplo.com)" />).container
    expect(c.querySelector('a')).toBeNull()
    expect(c.querySelector('strong')?.textContent).toBe('Docs')
  })
})
