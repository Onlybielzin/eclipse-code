// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { LeaderMarkdown } from './leaderMarkdown'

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
