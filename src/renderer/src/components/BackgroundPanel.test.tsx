// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BackgroundProcess } from '@shared/ipc'
import { AppStore } from '../store/appStore'
import { StoreProvider } from '../store/context'
import { DEFAULT_LAYOUT } from '../store/panelLayout'
import { FakeApi, mockupData, type FakeData } from '../test/fakeApi'
import { BackgroundPanel } from './BackgroundPanel'

const proc = (over: Partial<BackgroundProcess> = {}): BackgroundProcess => ({
  id: 'bg-1',
  command: 'pnpm dev',
  state: 'running',
  summary: null,
  output: ['vite pronto', 'local: http://localhost:5173'],
  startedAt: Date.now(),
  endedAt: null,
  ...over,
})

async function setup(extra: Partial<FakeData> = {}, openTask = true) {
  const api = new FakeApi({ ...mockupData(), ...extra })
  const store = new AppStore(api)
  await store.start()
  if (openTask) await store.openProject('p1')
  render(
    <StoreProvider store={store}>
      <BackgroundPanel />
    </StoreProvider>,
  )
  return { api, store }
}

beforeEach(() => localStorage.clear())
afterEach(cleanup)

const panel = () => screen.getByTestId('panel-processes')

describe('bloco Segundo plano', () => {
  it('fica no padrão da coluna direita, logo depois de Subtarefas', () => {
    expect(DEFAULT_LAYOUT.right.slice(0, 2)).toEqual(['subtasks', 'processes'])
  })

  it('sem tarefa aberta, o vazio é explícito e o bloco não some', async () => {
    await setup({}, false)
    expect(within(panel()).getByText('Segundo plano')).toBeTruthy()
    expect(within(panel()).getByText('Nenhum processo em segundo plano.')).toBeTruthy()
  })

  it('sem processo, o vazio é explícito', async () => {
    await setup()
    expect(within(panel()).getByText('Nenhum processo em segundo plano.')).toBeTruthy()
  })

  it('mostra comando, estado em texto, contagem de vivos; a saída abre e fecha', async () => {
    await setup({ leaderProcesses: { t1: [proc()] } })
    expect(await screen.findByText('pnpm dev')).toBeTruthy()
    expect(screen.getByText('rodando')).toBeTruthy()
    expect(screen.getByTestId('panel-processes-count').textContent).toBe('1')
    // A saída começa oculta.
    expect(screen.queryByText(/local: http:\/\/localhost:5173/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar saída' }))
    expect(screen.getByText(/local: http:\/\/localhost:5173/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ocultar saída' }))
    expect(screen.queryByText(/local: http:\/\/localhost:5173/)).toBeNull()
  })

  it('Parar pede confirmação que nomeia o comando e só então chama a API', async () => {
    const { api } = await setup({ leaderProcesses: { t1: [proc()] } })
    fireEvent.click(await screen.findByRole('button', { name: 'Parar pnpm dev' }))
    expect(screen.getByRole('alertdialog').textContent).toContain('pnpm dev')
    expect(api.callsTo('leader.stopProcess')).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Parar processo' }))
    await waitFor(() =>
      expect(api.callsTo('leader.stopProcess')).toEqual([{ taskId: 't1', processId: 'bg-1' }]),
    )
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('Cancelar na confirmação não para nada', async () => {
    const { api } = await setup({ leaderProcesses: { t1: [proc()] } })
    fireEvent.click(await screen.findByRole('button', { name: 'Parar pnpm dev' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(api.callsTo('leader.stopProcess')).toEqual([])
  })

  it('a confirmação some se o processo acabar', async () => {
    const { api } = await setup({ leaderProcesses: { t1: [proc()] } })
    fireEvent.click(await screen.findByRole('button', { name: 'Parar pnpm dev' }))
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    act(() =>
      api.emit('leader.processes', {
        taskId: 't1',
        processes: [proc({ state: 'completed', endedAt: Date.now() })],
      }),
    )
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  })

  it('estado final aparece como texto, sem botão Parar', async () => {
    await setup({
      leaderProcesses: {
        t1: [
          proc({
            id: 'a',
            command: 'pnpm test',
            state: 'failed',
            summary: 'saiu com código 1',
            endedAt: Date.now(),
          }),
          proc({ id: 'b', command: 'pnpm build', state: 'completed', endedAt: Date.now() }),
          proc({ id: 'c', command: 'pnpm lint', state: 'stopped', endedAt: Date.now() }),
        ],
      },
    })
    expect(await screen.findByText('falhou')).toBeTruthy()
    expect(screen.getByText(/saiu com código 1/)).toBeTruthy()
    expect(screen.getByText('concluído')).toBeTruthy()
    expect(screen.getByText('parado')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Parar / })).toBeNull()
    expect(screen.getByTestId('panel-processes-count').textContent).toBe('0')
  })

  it('processo que acabou há mais de 1 minuto sai da lista', async () => {
    await setup({
      leaderProcesses: { t1: [proc({ state: 'completed', endedAt: Date.now() - 61_000 })] },
    })
    expect(within(panel()).getByText('Nenhum processo em segundo plano.')).toBeTruthy()
    expect(screen.queryByText('pnpm dev')).toBeNull()
  })

  it('a lista chega ao vivo pelo evento, só da tarefa aberta', async () => {
    const { api } = await setup()
    act(() => api.emit('leader.processes', { taskId: 't1', processes: [proc()] }))
    expect(await screen.findByText('pnpm dev')).toBeTruthy()
    act(() =>
      api.emit('leader.processes', { taskId: 't2', processes: [proc({ command: 'outra' })] }),
    )
    expect(screen.queryByText('outra')).toBeNull()
  })
})
