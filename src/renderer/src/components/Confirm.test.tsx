// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Confirm } from './Confirm'

afterEach(cleanup)

function setup() {
  const onConfirm = vi.fn()
  const onCancel = vi.fn()
  const view = render(
    <div className="team-page" style={{ containerType: 'inline-size' }}>
      <button type="button">Gatilho</button>
      <Confirm
        title="Remover X?"
        body="Efeito."
        confirmLabel="Remover X"
        cancelLabel="Cancelar"
        danger
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    </div>,
  )
  return { onConfirm, onCancel, ...view }
}

describe('Confirm', () => {
  it('abre fora do contêiner da página (portal no body), para o véu cobrir a janela', () => {
    const { container } = setup()
    const dialog = screen.getByRole('alertdialog')
    expect(container.contains(dialog)).toBe(false)
    expect(dialog.closest('.ui-scrim')?.parentElement).toBe(document.body)
  })

  it('Tab e Shift+Tab dão a volta dentro do diálogo', () => {
    setup()
    const cancel = screen.getByRole('button', { name: 'Cancelar' })
    const ok = screen.getByRole('button', { name: 'Remover X' })
    expect(document.activeElement).toBe(cancel)
    ok.focus()
    fireEvent.keyDown(ok, { key: 'Tab' })
    expect(document.activeElement).toBe(cancel)
    fireEvent.keyDown(cancel, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(ok)
  })

  it('com o foco fora do diálogo, Tab traz o foco de volta', () => {
    setup()
    ;(document.body as HTMLElement).focus()
    fireEvent.keyDown(document.body, { key: 'Tab' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancelar' }))
  })

  it('Esc fecha de qualquer lugar, mesmo com o foco no body', () => {
    const { onCancel } = setup()
    ;(document.activeElement as HTMLElement).blur()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('Esc não chega aos handlers de janela da página atrás', () => {
    setup()
    const page = vi.fn()
    window.addEventListener('keydown', page)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    window.removeEventListener('keydown', page)
    expect(page).not.toHaveBeenCalled()
  })

  it('clique no véu não tira o foco do diálogo e não confirma', () => {
    const { onConfirm } = setup()
    const scrim = document.querySelector('.ui-scrim') as HTMLElement
    fireEvent.mouseDown(scrim)
    fireEvent.click(scrim)
    expect(onConfirm).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog').contains(document.activeElement)).toBe(true)
  })

  it('o foco volta ao gatilho quando fecha', () => {
    const { rerender } = render(<button type="button">Abrir</button>)
    const trigger = screen.getByRole('button', { name: 'Abrir' })
    trigger.focus()
    const props = {
      title: 'T',
      body: 'B',
      confirmLabel: 'Ok',
      cancelLabel: 'Cancelar',
      onConfirm: vi.fn(),
      onCancel: vi.fn(),
    }
    rerender(
      <>
        <button type="button">Abrir</button>
        <Confirm {...props} />
      </>,
    )
    expect(document.activeElement).not.toBe(trigger)
    rerender(<button type="button">Abrir</button>)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Abrir' }))
  })
})
