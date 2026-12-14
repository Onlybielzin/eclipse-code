// @vitest-environment jsdom
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppStore } from '../store/appStore'
import { StoreProvider } from '../store/context'
import { FakeApi, mockupData } from '../test/fakeApi'
import { NewTaskModal } from './NewTaskModal'

afterEach(cleanup)

function open() {
  const store = new AppStore(new FakeApi(mockupData()))
  const createTask = vi.spyOn(store, 'createTask').mockResolvedValue(undefined)
  render(
    <StoreProvider store={store}>
      <NewTaskModal onClose={() => undefined} />
    </StoreProvider>,
  )
  const button = screen.getByRole('button', { name: 'Criar tarefa' }) as HTMLButtonElement
  return { createTask, button }
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })

describe('NewTaskModal', () => {
  it('abre com o foco no Título e devolve o foco ao gatilho ao fechar', () => {
    const store = new AppStore(new FakeApi(mockupData()))
    function Host() {
      const [on, setOn] = useState(false)
      return (
        <StoreProvider store={store}>
          <button type="button" onClick={() => setOn(true)}>
            Nova tarefa
          </button>
          {on && <NewTaskModal onClose={() => setOn(false)} />}
        </StoreProvider>
      )
    }
    render(<Host />)
    const trigger = screen.getByRole('button', { name: 'Nova tarefa' })
    trigger.focus()
    fireEvent.click(trigger)
    expect(document.activeElement).toBe(screen.getByLabelText('Título'))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('cria só com a descrição: o título vira a 1ª linha', async () => {
    const { createTask, button } = open()
    expect(button.disabled).toBe(true)
    type('Descrição', 'linha 1\nlinha 2')
    expect(button.disabled).toBe(false)
    fireEvent.click(button)
    await waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
    expect(createTask.mock.calls[0]?.[0]).toMatchObject({
      title: 'linha 1',
      description: 'linha 1\nlinha 2',
    })
  })

  it('com título e descrição vazios o botão fica desabilitado', () => {
    const { button } = open()
    type('Título', '   ')
    type('Descrição', '  \n ')
    expect(button.disabled).toBe(true)
  })

  it('com título preenchido, o título digitado vale', async () => {
    const { createTask, button } = open()
    type('Título', ' meu título ')
    type('Descrição', 'outra coisa')
    fireEvent.click(button)
    await waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
    expect(createTask.mock.calls[0]?.[0]).toMatchObject({ title: 'meu título' })
  })

  it('não tem mais o cartão "Agente avulso"; Time e Terminal seguem', async () => {
    const { createTask, button } = open()
    expect(screen.queryByText('Agente avulso')).toBeNull()
    expect(screen.queryByText('Agente')).toBeNull()
    expect(screen.getAllByRole('radio', { name: /Com Líder e time|Terminal/ })).toHaveLength(2)
    type('Título', 'a')
    fireEvent.click(button)
    await waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
    expect(createTask.mock.calls[0]?.[0]).toMatchObject({ kind: 'team', useWorktree: true })
    fireEvent.click(screen.getByRole('radio', { name: /Terminal/ }))
    fireEvent.click(button)
    await waitFor(() => expect(createTask).toHaveBeenCalledTimes(2))
    const term = createTask.mock.calls[1]?.[0]
    expect(term).toMatchObject({ kind: 'solo', useWorktree: false })
    expect(term).not.toHaveProperty('soloProvider')
  })

  it('mostra o contador de título e descrição e atualiza ao digitar', () => {
    open()
    expect(screen.getByText('0 de 80 caracteres')).toBeTruthy()
    expect(screen.getByText('0 de 20.000 caracteres')).toBeTruthy()
    type('Título', 'abc')
    expect(screen.getByText('3 de 80 caracteres')).toBeTruthy()
    expect(screen.getByLabelText('Título').getAttribute('aria-describedby')).toBe('nt-title-count')
    expect(document.getElementById('nt-title-count')?.className).not.toContain('warn')
    type('Título', 'a'.repeat(72))
    expect(document.getElementById('nt-title-count')?.className).toContain('warn')
  })

  it('o título limita em 80 caracteres', () => {
    open()
    expect((screen.getByLabelText('Título') as HTMLInputElement).maxLength).toBe(80)
  })

  it('o nome vindo da descrição não corta palavra', async () => {
    const { createTask, button } = open()
    const line = `${'palavra '.repeat(11)}final`
    type('Descrição', line)
    fireEvent.click(button)
    await waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
    const title = createTask.mock.calls[0]?.[0].title as string
    expect(title.length).toBeLessThanOrEqual(80)
    expect(title.endsWith('palavra')).toBe(true)
  })
})
