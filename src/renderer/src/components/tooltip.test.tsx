// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useTooltip } from './tooltip'

afterEach(cleanup)

function Row({ text }: { text: string | null }) {
  const { props, tip } = useTooltip(text)
  return (
    <div data-testid="row" {...props}>
      Linha
      {tip}
    </div>
  )
}

describe('useTooltip', () => {
  it('aparece no hover e some ao sair, sem title nativo', () => {
    render(<Row text="Descrição do agente" />)
    const row = screen.getByTestId('row')
    expect(row.getAttribute('title')).toBeNull()
    expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull()
    fireEvent.mouseEnter(row)
    expect(screen.getByRole('tooltip').textContent).toBe('Descrição do agente')
    expect(row.getAttribute('aria-describedby')).toBe(screen.getByRole('tooltip').id)
    fireEvent.mouseLeave(row)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('aparece no foco do teclado e Esc fecha', () => {
    render(<Row text="Dica" />)
    const row = screen.getByTestId('row')
    expect(row.tabIndex).toBe(0)
    fireEvent.focus(row)
    expect(screen.getByRole('tooltip')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('sai por portal no body, fora do contêiner com container-type', () => {
    render(
      <div data-testid="mid" style={{ containerType: 'inline-size' }}>
        <Row text="Dica" />
      </div>,
    )
    fireEvent.mouseEnter(screen.getByTestId('row'))
    const tip = screen.getByRole('tooltip')
    expect(tip.parentElement).toBe(document.body)
    expect(screen.getByTestId('mid').contains(tip)).toBe(false)
  })

  it('sem texto não muda o elemento', () => {
    render(<Row text="" />)
    const row = screen.getByTestId('row')
    expect(row.tabIndex).toBe(-1)
    expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull()
  })

  it('placement bottom abre a dica abaixo do elemento', () => {
    function Below() {
      const { props, tip } = useTooltip('Configurações', { placement: 'bottom' })
      return (
        <button data-testid="b" {...props}>
          x{tip}
        </button>
      )
    }
    render(<Below />)
    fireEvent.mouseEnter(screen.getByTestId('b'))
    const style = screen.getByRole('tooltip').style
    expect(style.top).not.toBe('')
    expect(style.bottom).toBe('')
  })
})
