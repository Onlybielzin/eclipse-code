// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { AppStore } from '../store/appStore'
import { FakeApi, mockupData } from '../test/fakeApi'

afterEach(cleanup)

// jsdom nao tem canvas/WebGL: o xterm do Lider vira um <pre>.
vi.mock('../terminal/createXterm', () => ({
  createXterm: (container: HTMLElement) => {
    const pre = document.createElement('pre')
    container.appendChild(pre)
    return {
      write: () => undefined,
      onData: () => () => undefined,
      fit: () => ({ cols: 100, rows: 30 }),
      focus: () => undefined,
      dispose: () => pre.remove(),
    }
  },
}))

describe('Tarefa em espera no meio', () => {
  it('não abre o Líder ao selecionar; o Retomar chama leader.ensure', async () => {
    const data = mockupData()
    data.tasks = data.tasks.map((t) => (t.id === 't1' ? { ...t, workflowStatus: 'em_espera' } : t))
    const api = new FakeApi(data)
    const store = new AppStore(api)
    render(<App store={store} />)
    fireEvent.click(await screen.findByTestId('task-t1'))

    await screen.findByText('Tarefa em espera. Os agentes estão fechados.')
    expect(api.callsTo('leader.ensure')).toHaveLength(0)
    expect(screen.queryByTestId('leader-terminal')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Retomar' }))
    await waitFor(() => expect(api.callsTo('leader.ensure')).toHaveLength(1))
    expect(screen.queryByText('Tarefa em espera. Os agentes estão fechados.')).toBeNull()
  })
})

describe('Tarefa esperando outra no meio', () => {
  function open(otherStatus: 'em_andamento' | 'cancelado') {
    const data = mockupData()
    data.tasks = data.tasks.map((t) =>
      t.id === 't1'
        ? { ...t, workflowStatus: 'esperando_outra', waitForTaskId: 'solo1' }
        : t.id === 'solo1'
          ? { ...t, workflowStatus: otherStatus }
          : t,
    )
    const api = new FakeApi(data)
    render(<App store={new AppStore(api)} />)
    return api
  }

  it('mostra a linha de espera no lugar do terminal e Iniciar agora manda para A fazer', async () => {
    const api = open('em_andamento')
    fireEvent.click(await screen.findByTestId('task-t1'))
    const line = await screen.findByText(/^Esperando: .* \(Em andamento\)$/)
    expect(line).toBeTruthy()
    expect(screen.queryByTestId('leader-terminal')).toBeNull()
    expect(api.callsTo('leader.ensure')).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'Iniciar agora' }))
    await waitFor(() =>
      expect(api.callsTo('tasks.setStatus')).toEqual([{ taskId: 't1', status: 'a_fazer' }]),
    )
    await waitFor(() => expect(api.callsTo('leader.ensure')).toHaveLength(1))
    expect(screen.queryByTestId('task-waiting')).toBeNull()
  })

  it('A cancelada: a linha pede para iniciar ou cancelar', async () => {
    open('cancelado')
    fireEvent.click(await screen.findByTestId('task-t1'))
    expect(await screen.findByText(/foi cancelada\. Inicie esta tarefa ou cancele\.$/)).toBeTruthy()
  })

  it('o menu de status da tarefa não oferece Esperando outra', async () => {
    open('em_andamento')
    fireEvent.click(await screen.findByTestId('task-t1'))
    await screen.findByTestId('task-waiting')
    fireEvent.click(screen.getByTestId('mid-status').querySelector('button') as HTMLElement)
    const options = screen.getAllByRole('menuitemradio').map((o) => o.textContent)
    expect(options).toContain('Lançada')
    expect(options).not.toContain('Esperando outra')
  })
})

describe('Tela do Líder conforme a sessão', () => {
  async function openLeader(kind: 'leader-acp' | 'leader-pty') {
    const api = new FakeApi({ ...mockupData(), leaderKind: kind })
    render(<App store={new AppStore(api)} />)
    fireEvent.click(await screen.findByTestId('task-t1'))
  }

  it('leader-acp abre o chat e não o terminal', async () => {
    await openLeader('leader-acp')
    expect(await screen.findByTestId('leader-chat')).toBeTruthy()
    expect(screen.queryByTestId('leader-terminal')).toBeNull()
  })

  it('leader-pty continua com o terminal', async () => {
    await openLeader('leader-pty')
    expect(await screen.findByTestId('leader-terminal')).toBeTruthy()
    expect(screen.queryByTestId('leader-chat')).toBeNull()
  })
})

describe('Trocar o Líder entre chat e terminal', () => {
  const working = [
    {
      id: 1,
      taskId: 't1',
      sessionId: 'ls',
      turnId: 'lt',
      at: 1000,
      payload: { kind: 'prompt', text: 'oi' },
    },
  ] as const
  async function open(extra: Record<string, unknown> = {}, taskId = 't1') {
    const api = new FakeApi({ ...mockupData(), leaderKind: 'leader-acp', ...extra })
    render(<App store={new AppStore(api)} />)
    fireEvent.click(await screen.findByTestId(`task-${taskId}`))
    return api
  }
  const button = (name: string) => screen.findByRole('button', { name })

  afterEach(() => {
    delete (window as { eclipseRemote?: boolean }).eclipseRemote
  })

  it('mostra Abrir no terminal no chat e troca para o terminal', async () => {
    const api = await open()
    const btn = await button('Abrir no terminal')
    await screen.findByTestId('leader-chat')
    fireEvent.click(btn)
    expect(btn.textContent).toBe('Trocando...')
    expect(await screen.findByTestId('leader-terminal')).toBeTruthy()
    expect(api.callsTo('leader.switchMode')).toEqual([{ taskId: 't1', mode: 'terminal' }])
    expect(screen.queryByTestId('leader-chat')).toBeNull()
    fireEvent.click(await button('Voltar para o chat'))
    expect(await screen.findByTestId('leader-chat')).toBeTruthy()
    expect(api.callsTo('leader.switchMode')).toHaveLength(2)
  })

  it('desabilita com o motivo quando o Líder trabalha', async () => {
    await open({ leaderActivity: working })
    const btn = await button('Abrir no terminal')
    await waitFor(() => expect(btn).toHaveProperty('disabled', true))
    // O motivo é dica no hover, não texto solto na barra.
    expect(screen.queryByText(/^Espere o Líder terminar/)).toBeNull()
    fireEvent.mouseEnter(btn.parentElement!)
    expect(screen.getByRole('tooltip').textContent).toBe(
      'Espere o Líder terminar o turno ou aperte Parar.',
    )
  })

  it('mostra a mensagem do main quando a troca falha', async () => {
    const api = await open()
    api.overrides.set('leader.switchMode', () => ({
      ok: false,
      error: { code: 'invalid_input', message: 'Espere o Líder terminar o turno ou aperte Parar.' },
    }))
    fireEvent.click(await button('Abrir no terminal'))
    expect((await screen.findByRole('alert')).textContent).toContain('Espere o Líder')
    expect(screen.getByTestId('leader-chat')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Abrir no terminal' })).toHaveProperty(
      'disabled',
      false,
    )
  })

  it('não aparece no modo remoto, em avulso, em Terminal nem com Líder Codex', async () => {
    ;(window as { eclipseRemote?: boolean }).eclipseRemote = true
    await open()
    await screen.findByTestId('leader-chat')
    expect(
      screen.queryByRole('button', { name: /Abrir no terminal|Voltar para o chat/ }),
    ).toBeNull()
    cleanup()
    delete (window as { eclipseRemote?: boolean }).eclipseRemote
    const data = mockupData()
    data.roles = data.roles.map((r) => (r.id === 'lead' ? { ...r, provider: 'codex' as const } : r))
    const api = new FakeApi({ ...data, leaderKind: 'leader-pty' })
    render(<App store={new AppStore(api)} />)
    fireEvent.click(await screen.findByTestId('task-t1'))
    await screen.findByTestId('leader-terminal')
    expect(
      screen.queryByRole('button', { name: /Abrir no terminal|Voltar para o chat/ }),
    ).toBeNull()
    cleanup()
    await open({ leaderKind: 'leader-pty' }, 'solo1')
    await screen.findByTestId('leader-terminal')
    expect(
      screen.queryByRole('button', { name: /Abrir no terminal|Voltar para o chat/ }),
    ).toBeNull()
  })
})

describe('Seguir no cabeçalho', () => {
  it('a estrela do cabeçalho segue a tarefa aberta e atualiza o bloco Seguindo', async () => {
    localStorage.clear()
    const api = new FakeApi(mockupData())
    api.running = [
      {
        taskId: 't1',
        projectId: 'p1',
        projectName: 'ereemby',
        taskName: 'feat-orfer-e-up',
        workflowStatus: 'em_andamento',
        statusName: 'Em andamento',
        leader: 'working',
        members: [],
        openQuestions: 0,
        updatedAt: 1,
      },
    ]
    render(<App store={new AppStore(api)} />)
    fireEvent.click(await screen.findByTestId('task-t1'))
    const mid = await screen.findByTestId('mid-status')
    fireEvent.click(within(mid).getByRole('button', { name: /^Seguir tarefa/ }))
    await screen.findByTestId('running-row-t1')
    expect(
      within(screen.getByTestId('mid-status'))
        .getByRole('button', { name: /^Deixar de seguir/ })
        .getAttribute('aria-pressed'),
    ).toBe('true')
  })
})

describe('Tarefa empilhada no cabeçalho', () => {
  const info = {
    baseBranch: 'feat/x',
    defaultBranch: 'main',
    state: 'aberta' as const,
    message: 'Em cima de feat/x.',
  }
  function open(stack: typeof info | null) {
    const api = new FakeApi(mockupData())
    api.stackInfo = stack
    render(<App store={new AppStore(api)} />)
    return api
  }

  it('mostra a linha e o botão quando há pilha', async () => {
    open(info)
    fireEvent.click(await screen.findByTestId('task-t1'))
    expect(await screen.findByText('Em cima de feat/x.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Mover para a main' })).toBeTruthy()
  })

  it('não mostra nada sem pilha', async () => {
    open(null)
    fireEvent.click(await screen.findByTestId('task-t1'))
    await screen.findByTestId('mid-status')
    expect(screen.queryByTestId('task-stack')).toBeNull()
  })

  it('confirmar chama moveToDefaultBranch, some a linha e avisa', async () => {
    const api = open(info)
    fireEvent.click(await screen.findByTestId('task-t1'))
    fireEvent.click(await screen.findByRole('button', { name: 'Mover para a main' }))
    expect(screen.getByText(/Refaz os commits desta tarefa em cima de origin\/main/)).toBeTruthy()
    expect(api.callsTo('tasks.moveToDefaultBranch')).toHaveLength(0)
    const bar = screen.getByRole('alertdialog')
    fireEvent.click(within(bar).getByRole('button', { name: 'Mover para a main' }))
    await waitFor(() =>
      expect(api.callsTo('tasks.moveToDefaultBranch')).toEqual([{ taskId: 't1' }]),
    )
    expect(await screen.findByText(/Tarefa movida para origin\/main/)).toBeTruthy()
    expect(screen.queryByText('Em cima de feat/x.')).toBeNull()
  })

  it('conflito lista os arquivos e diz que nada mudou', async () => {
    const api = open(info)
    api.moveResult = { ok: false, conflicts: ['src/a.ts', 'src/b.ts'] }
    fireEvent.click(await screen.findByTestId('task-t1'))
    fireEvent.click(await screen.findByRole('button', { name: 'Mover para a main' }))
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Mover para a main' }),
    )
    expect(await screen.findByText('src/a.ts')).toBeTruthy()
    expect(screen.getByText('src/b.ts')).toBeTruthy()
    expect(screen.getByText(/Nada mudou na worktree\. Resolva a ordem com o Líder\./)).toBeTruthy()
  })
})
