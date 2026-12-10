// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConfirmBar } from './ConfirmBar'

afterEach(cleanup)

describe('ConfirmBar', () => {
  it('leva o foco para Cancelar ao abrir', () => {
    render(
      <ConfirmBar
        label="Apagar atalho"
        confirmLabel="Apagar"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      >
        Apagar o atalho build?
      </ConfirmBar>,
    )
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancelar' }))
  })

  it('Esc cancela sem confirmar', () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    render(
      <ConfirmBar
        label="Apagar atalho"
        confirmLabel="Apagar"
        onConfirm={onConfirm}
        onCancel={onCancel}
      >
        x
      </ConfirmBar>,
    )
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })
})
