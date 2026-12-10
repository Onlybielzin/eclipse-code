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

  it('asterisco solto ou de conta continua texto', () => {
    const { container } = render(<LeaderMarkdown text={'2 * 3 = 6 e a*b'} />)
    expect(container.querySelector('em')).toBeNull()
    expect(container.textContent).toBe('2 * 3 = 6 e a*b')
  })
})
