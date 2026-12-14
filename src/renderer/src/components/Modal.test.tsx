// @vitest-environment jsdom
import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Scrim, useDialog } from './Modal'

function Box({ onClose, label }: { onClose: () => void; label: string }) {
  const ref = useDialog<HTMLDivElement>(onClose)
  return (
    <Scrim onDismiss={onClose}>
      <div ref={ref} role="dialog" aria-label={label}>
        <button type="button">{label} a</button>
        <button type="button">{label} b</button>
      </div>
    </Scrim>
  )
}

function App({ onInner, onOuter }: { onInner: () => void; onOuter: () => void }) {
  const [inner, setInner] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setInner(true)}>
        abrir
      </button>
      <Box label="fora" onClose={onOuter} />
      {inner && (
        <Box
          label="dentro"
          onClose={() => {
            onInner()
            setInner(false)
          }}
        />
      )}
    </>
  )
}

describe('useDialog e Scrim', () => {
  it('foca o primeiro item, prende o Tab e devolve o foco ao fechar', () => {
    const { unmount } = render(
      <>
        <button type="button">origem</button>
        <Box label="x" onClose={() => {}} />
      </>,
    )
    expect(document.activeElement).toBe(screen.getByText('x a'))
    screen.getByText('x b').focus()
    fireEvent.keyDown(window, { key: 'Tab' })
    expect(document.activeElement).toBe(screen.getByText('x a'))
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(screen.getByText('x b'))
    unmount()
  })

  it('Esc fecha só o diálogo de cima', () => {
    const inner = vi.fn()
    const outer = vi.fn()
    render(<App onInner={inner} onOuter={outer} />)
    fireEvent.click(screen.getByText('abrir', { selector: 'button' }), {})
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(inner).toHaveBeenCalledTimes(1)
    expect(outer).not.toHaveBeenCalled()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(outer).toHaveBeenCalledTimes(1)
  })

  it('o clique no véu fecha só quando há onDismiss', () => {
    const close = vi.fn()
    render(<Box label="y" onClose={close} />)
    fireEvent.mouseDown(document.querySelector('.ui-scrim')!)
    expect(close).toHaveBeenCalledTimes(1)
    fireEvent.mouseDown(screen.getByRole('dialog'))
    expect(close).toHaveBeenCalledTimes(1)
  })
})
