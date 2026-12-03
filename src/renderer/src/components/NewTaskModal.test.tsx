// @vitest-environment jsdom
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
})
