// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { AppStore } from '../store/appStore'
import { FakeApi, mockupData, makeRole, makeSubtask, type FakeData } from '../test/fakeApi'

afterEach(() => {
  cleanup()
  localStorage.clear()
  delete (window as { eclipseRemote?: boolean }).eclipseRemote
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

async function openTeam(data: FakeData = mockupData()) {
  const api = new FakeApi(data)
  const store = new AppStore(api)
  render(<App store={store} />)
  await screen.findByTestId('task-t1')
  fireEvent.click(screen.getByRole('button', { name: 'Time' }))
  const page = await screen.findByTestId('team-page')
  return { api, store, page }
}

const ficha = () => screen.getByTestId('team-ficha')
const type = (label: string, value: string) =>
  fireEvent.change(within(ficha()).getByLabelText(label), { target: { value } })

describe('Página Time', () => {
  it('o botão Time abre a página, o bloco Time não existe na lateral e Configurações troca com ela', async () => {
    const { store } = await openTeam()
    expect(screen.queryByRole('region', { name: 'Time' })).toBeNull()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Time do projeto ereemby')
    expect(screen.getByRole('button', { name: 'Time' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Configurações' }))
    expect(store.getState().teamOpen).toBe(false)
    expect(store.getState().settingsOpen).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Time' }))
    expect(store.getState().settingsOpen).toBe(false)
    expect(store.getState().teamOpen).toBe(true)
  })

  it('Esc fecha a página', async () => {
    const { store } = await openTeam()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(store.getState().teamOpen).toBe(false)
    expect(screen.queryByTestId('team-page')).toBeNull()
  })

  it('Ativos agora: trabalhando e esperando o Líder aparecem com o estado em texto; clicar abre a tarefa', async () => {
    const { store, page } = await openTeam()
    const working = within(page).getByTestId('active-t')
    expect(working.textContent).toContain('Testes')
    expect(working.textContent).toContain('Trabalhando')
    expect(working.textContent).toContain('Parte 3 de 3')
    const waiting = within(page).getByTestId('active-d2')
    expect(waiting.textContent).toContain('Esperando o Líder')
    expect(waiting.textContent).toContain('Dev')
    expect(waiting.textContent).toMatch(/há \d+ (min|h)/)
    fireEvent.click(waiting)
    expect(store.getState().teamOpen).toBe(false)
    expect(store.getState().selectedSubtaskId).toBe('d2')
    expect(store.getState().selectedTaskId).toBe('t1')
  })

  it('Ativos agora vazio mostra a frase', async () => {
    const data = mockupData()
    data.subtasks = [makeSubtask('x', 't1', { state: 'completed' })]
    const { page } = await openTeam(data)
    expect(within(page).getByText('Ninguém trabalhando agora.')).toBeTruthy()
  })

  it('lista: Líder primeiro com selo, provedor, modelo e acesso; ficha do primeiro aberta', async () => {
    const { page } = await openTeam()
    const nav = within(page).getByRole('navigation', { name: 'Agentes do projeto' })
    const rows = within(nav).getAllByRole('button')
    expect(rows[0]!.textContent).toContain('Líder')
    expect(rows[0]!.textContent).toContain('Claude · opus · Acesso total')
    expect(rows[2]!.textContent).toContain('Codex · Acesso total')
    expect((within(ficha()).getByLabelText('Nome') as HTMLInputElement).value).toBe('Líder')
  })

  it('Líder: Só leitura desabilitado com o motivo e Remover desabilitado com o motivo', async () => {
    await openTeam()
    const ro = within(ficha()).getByRole('radio', { name: 'Só leitura' })
    expect(ro.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(ro)
    expect(within(ficha()).getByRole('radio', { name: 'Total' }).getAttribute('aria-checked')).toBe(
      'true',
    )
    expect(ficha().textContent).toContain('só aceita acesso Total')
    const rm = within(ficha()).getByRole('button', { name: 'Remover agente' })
    expect(rm.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(rm)
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(ficha().textContent).toContain('Este papel não pode ser removido.')
  })

  it('editar e salvar chama roles.save com os campos certos; Descartar volta', async () => {
    const { api } = await openTeam()
    fireEvent.click(screen.getByTestId('team-agent-qa'))
    const save = () => within(ficha()).getByRole('button', { name: 'Salvar' }) as HTMLButtonElement
    const discard = within(ficha()).getByRole('button', { name: 'Descartar' }) as HTMLButtonElement
    expect(save().disabled).toBe(true)
    expect(discard.disabled).toBe(true)
    type('Nome', 'Testes 2')
    fireEvent.click(within(ficha()).getByRole('radio', { name: 'Só leitura' }))
    expect(screen.getByTestId('team-dirty').textContent).toBe('Alterações não salvas')
    fireEvent.click(discard)
    expect((within(ficha()).getByLabelText('Nome') as HTMLInputElement).value).toBe('Testes')
    expect(screen.queryByTestId('team-dirty')).toBeNull()

    type('Nome', 'Testes 2')
    type('Prompt', 'Revise tudo.')
    fireEvent.click(within(ficha()).getByRole('radio', { name: 'Só leitura' }))
    fireEvent.click(within(ficha()).getByRole('radio', { name: 'Claude' }))
    fireEvent.click(save())
    await waitFor(() => expect(api.callsTo('roles.save')).toHaveLength(1))
    expect(api.callsTo('roles.save')[0]).toEqual({
      projectId: 'p1',
      roleId: 'qa',
      name: 'Testes 2',
      description: '',
      provider: 'claude',
      model: null,
      promptTemplate: 'Revise tudo.',
      isLead: false,
      access: 'read_only',
    })
    await waitFor(() => expect(screen.queryByTestId('team-dirty')).toBeNull())
    expect(within(screen.getByTestId('team-agent-qa')).getByText('Testes 2')).toBeTruthy()
  })

  it('erro do main aparece na ficha com role=alert', async () => {
    const { api } = await openTeam()
    api.overrides.set('roles.save', () => ({
      ok: false,
      error: { code: 'conflict', message: 'já existe um papel chamado "Dev"' },
    }))
    fireEvent.click(screen.getByTestId('team-agent-qa'))
    type('Nome', 'Dev')
    fireEvent.click(within(ficha()).getByRole('button', { name: 'Salvar' }))
    const alert = await within(ficha()).findByRole('alert')
    expect(alert.textContent).toContain('já existe um papel chamado "Dev"')
  })

  it('Novo agente: ficha vazia, nome obrigatório e Salvar cria', async () => {
    const { api, page } = await openTeam()
    fireEvent.click(within(page).getByRole('button', { name: 'Novo agente' }))
    expect((within(ficha()).getByLabelText('Nome') as HTMLInputElement).value).toBe('')
    expect(within(ficha()).queryByRole('button', { name: 'Remover agente' })).toBeNull()
    type('Descrição', 'x')
    fireEvent.click(within(ficha()).getByRole('button', { name: 'Salvar' }))
    expect((await within(ficha()).findByRole('alert')).textContent).toBe(
      'Informe o nome do agente.',
    )
    expect(api.callsTo('roles.save')).toHaveLength(0)
    type('Nome', 'Docs')
    fireEvent.click(within(ficha()).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(api.callsTo('roles.save')).toHaveLength(1))
    expect(api.callsTo('roles.save')[0]).toMatchObject({
      projectId: 'p1',
      name: 'Docs',
      description: 'x',
      provider: 'claude',
      isLead: false,
      access: 'full',
    })
    expect(api.callsTo('roles.save')[0]).not.toHaveProperty('roleId')
    await waitFor(() =>
      expect(within(page).getAllByRole('button', { name: /^Docs/ })).toHaveLength(1),
    )
  })

  it('remover pede confirmação com o nome e chama roles.delete', async () => {
    const { api, page } = await openTeam()
    fireEvent.click(screen.getByTestId('team-agent-dev'))
    fireEvent.click(within(ficha()).getByRole('button', { name: 'Remover agente' }))
    const dialog = screen.getByRole('alertdialog')
    expect(dialog.textContent).toContain('Remover Dev?')
    expect(dialog.textContent).toContain('Subtarefas antigas continuam no histórico.')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }))
    expect(api.callsTo('roles.delete')).toHaveLength(0)
    fireEvent.click(within(ficha()).getByRole('button', { name: 'Remover agente' }))
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remover Dev' }),
    )
    await waitFor(() => expect(api.callsTo('roles.delete')).toEqual([{ roleId: 'dev' }]))
    await waitFor(() => expect(screen.queryByTestId('team-agent-dev')).toBeNull())
    expect(within(page).getByTestId('team-agent-lead')).toBeTruthy()
  })

  it('trocar de agente com alteração pergunta antes: Continuar editando fica, Descartar troca', async () => {
    await openTeam()
    type('Descrição', 'mudou')
    fireEvent.click(screen.getByTestId('team-agent-dev'))
    const dialog = screen.getByRole('alertdialog')
    expect(dialog.textContent).toContain('Alterações não salvas')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar editando' }))
    expect((within(ficha()).getByLabelText('Descrição') as HTMLInputElement).value).toBe('mudou')
    fireEvent.click(screen.getByTestId('team-agent-dev'))
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Descartar' }),
    )
    expect((within(ficha()).getByLabelText('Nome') as HTMLInputElement).value).toBe('Dev')
  })

  it('Esc com alteração pergunta antes de fechar', async () => {
    const { store } = await openTeam()
    type('Descrição', 'mudou')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(store.getState().teamOpen).toBe(true)
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Descartar' }),
    )
    expect(store.getState().teamOpen).toBe(false)
  })

  it('papel desconhecido numa subtarefa ativa aparece como Papel removido', async () => {
    const data = mockupData()
    data.subtasks = [makeSubtask('z', 't1', { roleId: 'sumiu', state: 'working' })]
    data.roles = [makeRole('lead', 'Líder', { isLead: true })]
    const { page } = await openTeam(data)
    expect(within(page).getByTestId('active-z').textContent).toContain('Papel removido')
  })

  it('celular: só leitura, sem Novo agente, Salvar nem Remover, e diz o motivo', async () => {
    ;(window as { eclipseRemote?: boolean }).eclipseRemote = true
    const { page } = await openTeam()
    expect(within(page).queryByRole('button', { name: 'Novo agente' })).toBeNull()
    expect(within(ficha()).queryByRole('button', { name: 'Salvar' })).toBeNull()
    expect(within(ficha()).queryByRole('button', { name: 'Remover agente' })).toBeNull()
    expect(ficha().textContent).toContain('só para consulta')
    expect((within(ficha()).getByLabelText('Nome') as HTMLInputElement).readOnly).toBe(true)
  })

  it('evento role.upserted de fora atualiza a lista', async () => {
    const { api, page } = await openTeam()
    act(() => api.emitDomain({ type: 'role.upserted', role: makeRole('novo', 'Auditor') }))
    expect(await within(page).findByTestId('team-agent-novo')).toBeTruthy()
  })
})
