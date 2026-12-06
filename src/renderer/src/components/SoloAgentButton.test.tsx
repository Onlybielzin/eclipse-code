// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppStore } from '../store/appStore'
import { StoreProvider } from '../store/context'
import { FakeApi, mockupData } from '../test/fakeApi'
import { SOLO_PROVIDER_KEY, SoloAgentButton } from './SoloAgentButton'
import { TaskList } from './TaskList'

beforeEach(() => localStorage.clear())
afterEach(cleanup)

async function setup(ui: 'button' | 'list' = 'button') {
  const store = new AppStore(new FakeApi(mockupData()))
  await store.start()
  const createTask = vi.spyOn(store, 'createTask').mockResolvedValue(undefined)
  render(
    <StoreProvider store={store}>{ui === 'list' ? <TaskList /> : <SoloAgentButton />}</StoreProvider>,
  )
  return { createTask }
}

const plus = () => screen.getByRole('button', { name: '+ agente' })

describe('SoloAgentButton', () => {
  it('um clique cria o avulso do padrão, sem abrir modal', async () => {
    const { createTask } = await setup('list')
    expect(plus().getAttribute('title')).toBe('Abre o Claude na hora, sem perguntas')
    fireEvent.click(plus())
    await waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
    expect(createTask).toHaveBeenCalledWith({
      title: 'Claude',
      kind: 'solo',
      useWorktree: true,
      soloProvider: 'claude',
    })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('trocar o padrão para Codex muda o próximo create e fica salvo', async () => {
    const { createTask } = await setup()
    const arrow = screen.getByRole('button', { name: 'Escolher agente padrão' })
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(arrow)
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Codex' }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(localStorage.getItem(SOLO_PROVIDER_KEY)).toBe('codex')
    fireEvent.click(plus())
    await waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
    expect(createTask.mock.calls[0]?.[0]).toMatchObject({ soloProvider: 'codex' })
  })

  it('Esc e clique fora fecham o menu', async () => {
    await setup()
    const arrow = screen.getByRole('button', { name: 'Escolher agente padrão' })
    fireEvent.click(arrow)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(arrow)
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('valor inválido no localStorage cai em claude', async () => {
    localStorage.setItem(SOLO_PROVIDER_KEY, 'gemini')
    const { createTask } = await setup()
    fireEvent.click(plus())
    await waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
    expect(createTask.mock.calls[0]?.[0]).toMatchObject({ soloProvider: 'claude' })
  })
})
