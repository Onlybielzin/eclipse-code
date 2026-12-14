// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { AppStore } from '../store/appStore'
import { FakeApi, makeProject, makeSubtask, mockupData, type FakeData } from '../test/fakeApi'

afterEach(() => {
  cleanup()
  localStorage.clear()
})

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

async function boot(data: FakeData = mockupData()) {
  const api = new FakeApi(data)
  api.agentLimits = {
    maxLiveAgents: 12,
    maxLiveMembersPerTask: null,
    idleStandbyHours: 0,
    releasedDoneHours: 24,
    leaderMode: 'chat',
  }
  const store = new AppStore(api)
  render(<App store={store} />)
  await screen.findByTestId('task-t1')
  return { api, store }
}

async function teamDirty(data?: FakeData) {
  const ctx = await boot(data)
  fireEvent.click(screen.getByRole('button', { name: 'Time' }))
  const ficha = await screen.findByTestId('team-ficha')
  fireEvent.change(within(ficha).getByLabelText('Descrição'), { target: { value: 'mudou' } })
  return { ...ctx, ficha }
}

async function settingsDirty() {
  const ctx = await boot()
  fireEvent.click(screen.getByRole('button', { name: 'Configurações' }))
  const f = await screen.findByLabelText('Máximo de agentes vivos no app')
  await waitFor(() => expect(f).toHaveProperty('value', '12'))
  fireEvent.change(f, { target: { value: '20' } })
  return ctx
}

const discard = () =>
  fireEvent.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Descartar' }),
  )
const keep = () =>
  fireEvent.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Continuar editando' }),
  )

describe('a pergunta de sair nomeia a página e o efeito', () => {
  it('Time', async () => {
    await teamDirty()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByRole('alertdialog').textContent).toContain(
      'A página Time tem alterações não salvas. Descartar apaga essas alterações.',
    )
  })
  it('Configurações', async () => {
    await settingsDirty()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByRole('alertdialog').textContent).toContain(
      'A página Configurações tem alterações não salvas. Descartar apaga essas alterações.',
    )
  })
})

describe('sair da página Time com alteração não salva', () => {
  const exits: [string, () => void, (s: AppStore) => boolean][] = [
    ['Esc', () => fireEvent.keyDown(window, { key: 'Escape' }), (s) => !s.getState().teamOpen],
    [
      'botão Time',
      () => fireEvent.click(screen.getByRole('button', { name: 'Time' })),
      (s) => !s.getState().teamOpen,
    ],
    [
      'botão Configurações',
      () => fireEvent.click(screen.getByRole('button', { name: 'Configurações' })),
      (s) => s.getState().settingsOpen && !s.getState().teamOpen,
    ],
    [
      'clique numa tarefa',
      () => fireEvent.click(screen.getByTestId('task-solo1')),
      (s) => s.getState().selectedTaskId === 'solo1' && !s.getState().teamOpen,
    ],
    [
      'clique num cartão de Ativos agora',
      () => fireEvent.click(screen.getByTestId('active-t')),
      (s) => s.getState().selectedSubtaskId === 't' && !s.getState().teamOpen,
    ],
  ]
  it.each(exits)('%s pergunta; Continuar editando fica e Descartar sai', async (_n, exit, done) => {
    const { store } = await teamDirty()
    exit()
    expect(screen.getByText('Descartar alterações?')).toBeTruthy()
    expect(done(store)).toBe(false)
    keep()
    expect(screen.queryByText('Descartar alterações?')).toBeNull()
    expect(
      (within(screen.getByTestId('team-ficha')).getByLabelText('Descrição') as HTMLInputElement)
        .value,
    ).toBe('mudou')
    exit()
    discard()
    expect(done(store)).toBe(true)
    expect(store.getState().unsaved).toBe(false)
  })

  it('sem alteração não pergunta', async () => {
    const { store } = await boot()
    fireEvent.click(screen.getByRole('button', { name: 'Time' }))
    await screen.findByTestId('team-ficha')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByText('Descartar alterações?')).toBeNull()
    expect(store.getState().teamOpen).toBe(false)
  })

  it('trocar de projeto pergunta; Descartar apaga o rascunho de Novo agente', async () => {
    const data = mockupData()
    data.projects = [makeProject(), { ...makeProject(), id: 'p2', name: 'outro' }]
    const { store, api } = await boot(data)
    fireEvent.click(screen.getByRole('button', { name: 'Time' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Novo agente' }))
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Rascunho' } })
    void store.openProject('p2')
    expect(await screen.findByText('Descartar alterações?')).toBeTruthy()
    expect(store.getState().projectId).toBe('p1')
    discard()
    await waitFor(() => expect(store.getState().projectId).toBe('p2'))
    await waitFor(() =>
      expect((screen.getByLabelText('Nome') as HTMLInputElement).value).toBe('Líder'),
    )
    expect(api.callsTo('roles.save')).toHaveLength(0)
  })

  it('saveRole recusa se a ficha foi aberta em outro projeto', async () => {
    const { store, api } = await boot()
    await expect(
      store.saveRole(
        {
          name: 'X',
          description: '',
          provider: 'claude',
          model: null,
          promptTemplate: '',
          isLead: false,
          access: 'full',
        },
        'outro',
      ),
    ).rejects.toThrow('O projeto mudou')
    expect(api.callsTo('roles.save')).toHaveLength(0)
  })

  it('o foco volta ao botão Time quando a página fecha', async () => {
    await boot()
    const top = screen.getByRole('button', { name: 'Time' })
    fireEvent.click(top)
    await screen.findByTestId('team-ficha')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(document.activeElement).toBe(top)
  })

  it('a pergunta devolve o foco ao que estava focado ao fechar', async () => {
    await teamDirty()
    const desc = screen.getByLabelText('Descrição')
    desc.focus()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Continuar editando' }))
    keep()
    expect(document.activeElement).toBe(desc)
  })

  it('durante o salvamento os campos ficam bloqueados', async () => {
    const { store, ficha } = await teamDirty()
    let release: (r: never) => void = () => undefined
    vi.spyOn(store, 'saveRole').mockImplementation(
      () => new Promise((_ok, fail) => (release = fail as (r: never) => void)),
    )
    fireEvent.click(within(ficha).getByRole('button', { name: 'Salvar' }))
    await waitFor(() =>
      expect((within(ficha).getByLabelText('Descrição') as HTMLInputElement).readOnly).toBe(true),
    )
    release(new Error('falhou') as never)
    await waitFor(() =>
      expect((within(ficha).getByLabelText('Descrição') as HTMLInputElement).readOnly).toBe(false),
    )
  })

  it('remover conta as subtarefas pendentes do papel; sem pendência, texto curto', async () => {
    const data = mockupData()
    data.subtasks = [
      ...data.subtasks,
      makeSubtask('q1', 't1', { roleId: 'dev', state: 'submitted' }),
      makeSubtask('q2', 't1', { roleId: 'dev', state: 'input_required' }),
      makeSubtask('q3', 't1', { roleId: 'dev', state: 'completed' }),
    ]
    await boot(data)
    fireEvent.click(screen.getByRole('button', { name: 'Time' }))
    fireEvent.click(await screen.findByTestId('team-agent-dev'))
    fireEvent.click(screen.getByRole('button', { name: 'Remover agente' }))
    const body = screen.getByRole('alertdialog').textContent ?? ''
    expect(body).toContain('3 subtarefas deste papel ainda não terminaram')
    expect(body).toContain('vão falhar ao abrir')
  })

  it('sem projeto aberto o botão Time não aparece', async () => {
    const api = new FakeApi({ ...mockupData(), projects: [] })
    render(<App store={new AppStore(api)} />)
    await screen.findByText(/Nenhum projeto ainda/)
    expect(screen.queryByRole('button', { name: 'Time' })).toBeNull()
  })
})

describe('sair de Configurações com alteração não salva', () => {
  const exits: [string, () => void, (s: AppStore) => boolean][] = [
    ['Esc', () => fireEvent.keyDown(window, { key: 'Escape' }), (s) => !s.getState().settingsOpen],
    [
      'Voltar ao Líder',
      () => fireEvent.click(screen.getByRole('button', { name: 'Voltar ao Líder' })),
      (s) => !s.getState().settingsOpen,
    ],
    [
      'botão Time',
      () => fireEvent.click(screen.getByRole('button', { name: 'Time' })),
      (s) => s.getState().teamOpen && !s.getState().settingsOpen,
    ],
    [
      'clique numa tarefa',
      () => fireEvent.click(screen.getByTestId('task-solo1')),
      (s) => s.getState().selectedTaskId === 'solo1' && !s.getState().settingsOpen,
    ],
  ]
  it.each(exits)('%s pergunta; Continuar editando fica e Descartar sai', async (_n, exit, done) => {
    const { store } = await settingsDirty()
    exit()
    expect(screen.getByText('Descartar alterações?')).toBeTruthy()
    expect(done(store)).toBe(false)
    keep()
    expect(
      (screen.getByLabelText('Máximo de agentes vivos no app') as HTMLInputElement).value,
    ).toBe('20')
    exit()
    discard()
    expect(done(store)).toBe(true)
  })

  it('trocar de projeto não pergunta e mantém a alteração protegida', async () => {
    const { store } = await settingsDirty()
    await store.openProject('p2')
    expect(screen.queryByText('Descartar alterações?')).toBeNull()
    expect(store.getState().settingsOpen).toBe(true)
    expect(
      (screen.getByLabelText('Máximo de agentes vivos no app') as HTMLInputElement).value,
    ).toBe('20')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByText('Descartar alterações?')).toBeTruthy()
  })

  it('o foco volta à engrenagem quando a página fecha', async () => {
    await boot()
    const gear = screen.getByRole('button', { name: 'Configurações' })
    fireEvent.click(gear)
    fireEvent.click(await screen.findByRole('button', { name: 'Voltar ao Líder' }))
    expect(document.activeElement).toBe(gear)
  })
})
