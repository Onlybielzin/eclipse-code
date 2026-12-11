// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunningTask } from '@shared/running'
import { AppStore } from '../store/appStore'
import { StoreProvider } from '../store/context'
import { FakeApi, mockupData } from '../test/fakeApi'
import { SidePanels } from './SidePanels'
import { TaskList } from './TaskList'

const names: Record<string, string> = { t1: 'feat-orfer-e-up', solo1: 'conversa solta' }

function item(taskId: string, extra: Partial<RunningTask> = {}): RunningTask {
  return {
    taskId,
    projectId: 'p1',
    projectName: 'ereemby',
    taskName: names[taskId] ?? `Tarefa ${taskId}`,
    workflowStatus: 'em_andamento',
    statusName: 'Em andamento',
    leader: 'working',
    members: [{ subtaskId: `s-${taskId}`, role: 'Dev', title: 'x', state: 'working' }],
    openQuestions: 0,
    updatedAt: 1,
    ...extra,
  }
}

async function setup(running: RunningTask[] = [], watched: string[] = []) {
  localStorage.setItem('eclipse.watchedTasks', JSON.stringify(watched))
  const api = new FakeApi(mockupData())
  api.running = running
  const store = new AppStore(api)
  await store.start()
  render(
    <StoreProvider store={store}>
      <TaskList />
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

describe('Seguindo', () => {
  it('etiqueta com a cor do projeto; projeto sem cor fica como antes', async () => {
    const api = new FakeApi(mockupData())
    api.running = [item('t1'), item('t2', { projectId: 'p2', projectName: 'zeta' })]
    api.data.projects[0]!.textColor = '#5ab9fc'
    api.data.projects[0]!.bgColor = '#5ab9fc29'
    api.data.projects.push({
      ...api.data.projects[0]!,
      id: 'p2',
      name: 'zeta',
      textColor: null,
      bgColor: null,
      rootPath: '/z',
    })
    localStorage.setItem('eclipse.watchedTasks', JSON.stringify(['t1', 't2']))
    const store = new AppStore(api)
    await store.start()
    render(
      <StoreProvider store={store}>
        <SidePanels />
      </StoreProvider>,
    )
    const colored = within(screen.getByTestId('running-row-t1')).getByText('ereemby')
    expect(colored.className).toBe('rt-proj tag')
    expect(colored.style.color).not.toBe('')
    expect(colored.style.background).not.toBe('')
    const plain = within(screen.getByTestId('running-row-t2')).getByText('zeta')
    expect(plain.className).toBe('rt-proj')
    expect(plain.getAttribute('style')).toBeNull()
  })

  it('vazio', async () => {
    await setup()
    expect(
      screen.getByText(
        'Siga uma tarefa pelo alfinete na lista ou pelo botão + para acompanhar aqui.',
      ),
    ).toBeTruthy()
    expect(screen.getByTestId('panel-running-count').textContent).toBe('0')
  })

  it('só seguidas aparecem; parada vem antes; mostra estado, motivo e quem roda', async () => {
    await setup([item('a'), item('b', { leader: 'idle', members: [] }), item('c')], ['a', 'b'])
    const rows = screen.getAllByTestId(/^running-row-/)
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual([
      'running-row-b',
      'running-row-a',
    ])
    expect(within(rows[0]!).getByText('Parada')).toBeTruthy()
    expect(within(rows[0]!).getByText('Líder e membros pararam')).toBeTruthy()
    expect(within(rows[1]!).getByText('Rodando')).toBeTruthy()
    expect(within(rows[1]!).getByText('Líder trabalhando')).toBeTruthy()
    // Membro rodando aparece em linha própria, como na lista de tarefas.
    expect(within(rows[1]!).getByText(/^Dev · /)).toBeTruthy()
    expect(screen.getByTestId('panel-running-count').textContent).toBe('1 parada')
  })

  it('estrela da lista segue e deixa de seguir; atualiza o bloco e o localStorage', async () => {
    const { api } = await setup([item('t1')])
    expect(screen.queryByTestId('running-row-t1')).toBeNull()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Seguir tarefa: feat-orfer-e-up' }))
    })
    expect(JSON.parse(localStorage.getItem('eclipse.watchedTasks')!)).toEqual(['t1'])
    expect(api.callsTo('tasks.running').at(-1)).toEqual({ watchedIds: ['t1'] })
    expect(screen.getByTestId('running-row-t1')).toBeTruthy()
    const [star] = screen.getAllByRole('button', { name: 'Deixar de seguir: feat-orfer-e-up' })
    expect(star!.getAttribute('aria-pressed')).toBe('true')
    await act(async () => {
      fireEvent.click(star!)
    })
    expect(screen.queryByTestId('running-row-t1')).toBeNull()
    expect(JSON.parse(localStorage.getItem('eclipse.watchedTasks')!)).toEqual([])
  })

  it('deixar de seguir pela linha do bloco', async () => {
    await setup([item('a')], ['a'])
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Deixar de seguir: Tarefa a' }))
    })
    expect(screen.queryByTestId('running-row-a')).toBeNull()
    expect(JSON.parse(localStorage.getItem('eclipse.watchedTasks')!)).toEqual([])
  })

  it('seguida que sumiu da resposta sai da lista e do localStorage', async () => {
    const { store } = await setup([item('a'), item('b')], ['a', 'b'])
    expect(screen.getByTestId('running-row-b')).toBeTruthy()
    const api = (store as unknown as { api: FakeApi }).api
    api.running = [item('a')]
    await act(async () => store.loadRunning())
    expect(screen.queryByTestId('running-row-b')).toBeNull()
    expect(store.getState().watched).toEqual(['a'])
    expect(JSON.parse(localStorage.getItem('eclipse.watchedTasks')!)).toEqual(['a'])
  })

  it('clique na linha troca de projeto e abre a tarefa', async () => {
    localStorage.setItem('eclipse.watchedTasks', JSON.stringify(['t1']))
    const api = new FakeApi(mockupData())
    api.running = [item('t1', { projectId: 'p2', projectName: 'outro' })]
    const store = new AppStore(api)
    const goTo = vi.spyOn(store, 'goToTask').mockResolvedValue()
    await store.start()
    render(
      <StoreProvider store={store}>
        <TaskList />
        <SidePanels />
      </StoreProvider>,
    )
    fireEvent.click(within(screen.getByTestId('running-row-t1')).getByText('feat-orfer-e-up'))
    expect(goTo).toHaveBeenCalledWith('p2', 't1')
  })

  it('transição para parada avisa uma vez; primeira carga não avisa', async () => {
    const { api, store } = await setup([item('a', { leader: 'idle', members: [] })])
    store.toggleWatch('a')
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

describe('Menu Seguir', () => {
  const open = async () => {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Seguir uma tarefa de qualquer projeto' }))
    })
  }
  const hoverProject = async () => {
    await act(async () => {
      fireEvent.mouseEnter(screen.getByRole('menuitem', { name: /ereemby/ }))
    })
  }

  it('alfinete alterna com aria-pressed', async () => {
    await setup([item('t1')])
    const pin = screen.getByRole('button', { name: 'Seguir tarefa: feat-orfer-e-up' })
    expect(pin.getAttribute('aria-pressed')).toBe('false')
    expect(pin.querySelector('svg')).toBeTruthy()
    await act(async () => {
      fireEvent.click(pin)
    })
    expect(
      screen
        .getAllByRole('button', { name: 'Deixar de seguir: feat-orfer-e-up' })[0]!
        .getAttribute('aria-pressed'),
    ).toBe('true')
  })

  it('+ abre projetos; hover carrega tarefas com tasks.list; seguir atualiza o bloco sem fechar', async () => {
    const { api } = await setup([item('t1')])
    await open()
    expect(screen.getByRole('menu', { name: 'Projetos' })).toBeTruthy()
    await hoverProject()
    expect(api.callsTo('tasks.list').at(-1)).toEqual({ projectId: 'p1', includeArchived: false })
    const t1 = await screen.findByRole('menuitemcheckbox', {
      name: 'Seguir tarefa: feat-orfer-e-up',
    })
    expect(t1.getAttribute('aria-checked')).toBe('false')
    await act(async () => {
      fireEvent.click(t1)
    })
    expect(screen.getByTestId('running-row-t1')).toBeTruthy()
    expect(screen.getByRole('menu', { name: 'Projetos' })).toBeTruthy()
    expect(
      screen
        .getByRole('menuitemcheckbox', { name: 'Deixar de seguir: feat-orfer-e-up' })
        .getAttribute('aria-checked'),
    ).toBe('true')
  })

  it('só status configurados aparecem; teclado abre o submenu', async () => {
    const { api } = await setup()
    api.data.tasks.find((t) => t.id === 'solo1')!.workflowStatus = 'lancado'
    await open()
    const proj = screen.getByRole('menuitem', { name: /ereemby/ })
    await act(async () => {
      fireEvent.keyDown(proj, { key: 'ArrowRight' })
    })
    expect(await screen.findByRole('menuitemcheckbox', { name: /feat-orfer-e-up/ })).toBeTruthy()
    expect(screen.queryByRole('menuitemcheckbox', { name: /conversa solta/ })).toBeNull()
  })

  it('projeto sem tarefa nos status mostra aviso', async () => {
    const { store } = await setup()
    store.toggleFollowStatus('a_fazer')
    store.toggleFollowStatus('em_andamento')
    for (const k of ['pergunta', 'em_revisao', 'pronto_lancar', 'em_espera', 'esperando_outra'])
      store.toggleFollowStatus(k)
    await open()
    await hoverProject()
    expect(await screen.findByText('Nenhuma tarefa nesses status.')).toBeTruthy()
  })

  it('erro de carga é explícito', async () => {
    const { api } = await setup()
    api.overrides.set('tasks.list', () => ({
      ok: false,
      error: { code: 'internal', message: 'falhou' },
    }))
    await open()
    await hoverProject()
    expect(await screen.findByRole('alert')).toBeTruthy()
  })

  it('Esc e clique fora fecham; Esc devolve o foco ao +', async () => {
    await setup()
    await open()
    expect(screen.getByRole('menu', { name: 'Projetos' })).toBeTruthy()
    await act(async () => {
      fireEvent.keyDown(screen.getByRole('menuitem', { name: /ereemby/ }), { key: 'Escape' })
    })
    expect(screen.queryByRole('menu', { name: 'Projetos' })).toBeNull()
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Seguir uma tarefa de qualquer projeto' }),
    )
    await open()
    await act(async () => {
      fireEvent.mouseDown(document.body)
    })
    expect(screen.queryByRole('menu', { name: 'Projetos' })).toBeNull()
  })
})
