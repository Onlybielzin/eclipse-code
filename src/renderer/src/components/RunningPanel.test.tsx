// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunningTask } from '@shared/running'
import { AppStore } from '../store/appStore'
import { StoreProvider } from '../store/context'
import { FakeApi, mockupData } from '../test/fakeApi'
import { SidePanels } from './SidePanels'

function item(taskId: string, extra: Partial<RunningTask> = {}): RunningTask {
  return {
    taskId,
    projectId: 'p1',
    projectName: 'ereemby',
    taskName: `Tarefa ${taskId}`,
    workflowStatus: 'em_andamento',
    statusName: 'Em andamento',
    leader: 'working',
    members: [{ subtaskId: `s-${taskId}`, role: 'Dev', title: 'x', state: 'working' }],
    openQuestions: 0,
    updatedAt: 1,
    ...extra,
  }
}

async function setup(running: RunningTask[] = []) {
  const api = new FakeApi(mockupData())
  api.running = running
  const store = new AppStore(api)
  await store.start()
  render(
    <StoreProvider store={store}>
      <SidePanels />
    </StoreProvider>,
  )
  return { api, store }
}

const flush = () => act(async () => void (await vi.advanceTimersByTimeAsync(350)))

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers({ shouldAdvanceTime: true })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('Rodando agora', () => {
  it('vazio', async () => {
    await setup()
    expect(screen.getByText('Nenhum agente rodando agora.')).toBeTruthy()
    expect(screen.getByTestId('panel-running-count').textContent).toBe('0')
  })

  it('fica acima de Time', async () => {
    await setup([item('a')])
    const running = screen.getByTestId('panel-running')
    const team = screen.getByTestId('panel-team')
    expect(running.compareDocumentPosition(team) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('acompanhadas primeiro; mostra Líder, membros e contagem', async () => {
    await setup([item('a'), item('b', { leader: 'idle' })])
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: /^Acompanhar: Tarefa b/ })[0]!)
    })
    const rows = screen.getAllByTestId(/^running-row-/)
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual([
      'running-row-b',
      'running-row-a',
    ])
    expect(within(rows[1]!).getByText('Líder trabalhando')).toBeTruthy()
    expect(within(rows[0]!).getByText('Líder parado')).toBeTruthy()
    expect(within(rows[1]!).getByText('Dev trabalhando')).toBeTruthy()
    expect(screen.getByTestId('panel-running-count').textContent).toBe('2')
  })

  it('estrela grava no localStorage e manda watchedIds', async () => {
    const { api } = await setup([item('a')])
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Acompanhar: Tarefa a' }))
    })
    expect(JSON.parse(localStorage.getItem('eclipse.watchedTasks')!)).toEqual(['a'])
    expect(api.callsTo('tasks.running').at(-1)).toEqual({ watchedIds: ['a'] })
    const star = screen.getByRole('button', { name: 'Deixar de acompanhar: Tarefa a' })
    expect(star.getAttribute('aria-pressed')).toBe('true')
  })

  it('clique na linha troca de projeto e abre a tarefa', async () => {
    const api = new FakeApi(mockupData())
    api.running = [item('t1', { projectId: 'p2', projectName: 'outro' })]
    const store = new AppStore(api)
    const goTo = vi.spyOn(store, 'goToTask').mockResolvedValue()
    await store.start()
    render(
      <StoreProvider store={store}>
        <SidePanels />
      </StoreProvider>,
    )
    fireEvent.click(screen.getByText('Tarefa t1'))
    expect(goTo).toHaveBeenCalledWith('p2', 't1')
  })

  it('transição para parada avisa uma vez; primeira carga não avisa', async () => {
    const { api, store } = await setup([item('a', { leader: 'idle', members: [] })])
    await store.toggleWatch('a')
    await flush()
    expect(store.getState().notices).toEqual([]) // já começou parada

    api.running = [item('a')]
    api.emit('leader.activity', { taskId: 'a', activity: 'working' })
    await flush()
    expect(store.getState().notices).toEqual([])

    api.running = [item('a', { openQuestions: 1 })]
    api.emit('leader.activity', { taskId: 'a', activity: 'idle' })
    await flush()
    api.emit('leader.activity', { taskId: 'a', activity: 'idle' })
    await flush()
    const notices = store.getState().notices
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({
      taskId: 'a',
      projectId: 'p1',
      text: 'Espera você: pergunta aberta',
    })
    expect(screen.getByText('Espera você: pergunta aberta')).toBeTruthy()
  })

  it('falha na carga mantém a lista anterior', async () => {
    const { api, store } = await setup([item('a')])
    api.overrides.set('tasks.running', () => ({
      ok: false,
      error: { code: 'internal', message: 'x' },
    }))
    await store.loadRunning()
    expect(store.getState().running).toHaveLength(1)
  })
})
