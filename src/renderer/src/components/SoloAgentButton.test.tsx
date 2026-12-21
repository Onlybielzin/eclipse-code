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
    <StoreProvider store={store}>
      {ui === 'list' ? <TaskList /> : <SoloAgentButton />}
    </StoreProvider>,
  )
  return { createTask }
}

const plus = () => screen.getByRole('button', { name: '+ agente' })

describe('SoloAgentButton', () => {
  it('um clique cria o avulso do padrão, sem abrir modal', async () => {
    const { createTask } = await setup('list')
    fireEvent.mouseEnter(plus().parentElement!)
    expect(screen.getByRole('tooltip').textContent).toBe(
      'Abre o Claude na pasta do projeto, sem perguntas',
    )
    fireEvent.click(plus())
    await waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
    expect(createTask).toHaveBeenCalledWith({
      title: 'Claude',
      kind: 'solo',
      useWorktree: false,
      soloProvider: 'claude',
    })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('sem projeto o botão fica desabilitado e a dica do invólucro diz o motivo', () => {
    const store = new AppStore(new FakeApi(mockupData()))
    render(
      <StoreProvider store={store}>
        <SoloAgentButton />
      </StoreProvider>,
    )
    expect((plus() as HTMLButtonElement).disabled).toBe(true)
    fireEvent.mouseEnter(plus().parentElement!)
    expect(screen.getByRole('tooltip').textContent).toBe(
      'Selecione um projeto para abrir um agente',
    )
  })

  it('o botão principal mostra o rótulo "agente"', async () => {
    await setup()
    expect(plus().textContent).toBe('agente')
  })

  it('Abrir com Codex abre o avulso na hora com Codex, guarda o padrão e fecha o menu', async () => {
    const { createTask } = await setup()
    const arrow = screen.getByRole('button', { name: 'Abrir com outro agente' })
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(arrow)
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      'Abrir com Claude',
      'Abrir com Codex',
    ])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Abrir com Codex' }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(localStorage.getItem(SOLO_PROVIDER_KEY)).toBe('codex')
    await waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
    expect(createTask.mock.calls[0]?.[0]).toMatchObject({
      title: 'Codex',
      useWorktree: false,
      soloProvider: 'codex',
    })
    // O clique seguinte no botão principal já usa o novo padrão.
    await waitFor(() => expect((plus() as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(plus())
    await waitFor(() => expect(createTask).toHaveBeenCalledTimes(2))
    expect(createTask.mock.calls[1]?.[0]).toMatchObject({ soloProvider: 'codex' })
  })

  it('Esc e clique fora fecham o menu', async () => {
    await setup()
    const arrow = screen.getByRole('button', { name: 'Abrir com outro agente' })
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
