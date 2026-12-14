// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { AppStore } from '../store/appStore'
import { FakeApi, makeTask, mockupData } from '../test/fakeApi'

// jsdom nao tem canvas/WebGL: o xterm vira um <pre>.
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

let api: FakeApi

beforeEach(() => localStorage.clear())
afterEach(cleanup)

async function renderApp(extra: (data: ReturnType<typeof mockupData>) => void = () => undefined) {
  const data = mockupData()
  extra(data)
  api = new FakeApi(data)
  const store = new AppStore(api)
  render(<App store={store} />)
  await screen.findByTestId('task-t1')
  return store
}

async function openStatusSection() {
  fireEvent.click(screen.getByRole('button', { name: 'Configurações' }))
  const page = screen.getByRole('main', { name: 'Configurações' })
  fireEvent.click(
    within(within(page).getByRole('navigation', { name: 'Seções' })).getByRole('button', {
      name: 'Status',
    }),
  )
  const list = await within(page).findByRole('list', { name: 'Status das tarefas' })
  return { page, list }
}

/** Escolhe uma opção da lista própria "Agentes do status ...". */
function pickBehavior(scope: HTMLElement, label: string, option: string) {
  fireEvent.click(within(scope).getByRole('combobox', { name: label }))
  fireEvent.click(
    within(screen.getByRole('listbox', { name: label })).getByRole('option', { name: option }),
  )
}

const CUSTOM = { id: 'c-1', name: 'Bloqueada', color: '#ff0000' }

/** Põe um personalizado nas definições do fake (como o main devolveria). */
function withCustom(api: FakeApi) {
  const at = api.statusDefs.findIndex((d) => d.id === 'em_espera')
  api.statusDefs.splice(at, 0, {
    id: CUSTOM.id,
    builtin: false,
    name: CUSTOM.name,
    defaultName: null,
    color: CUSTOM.color,
    taskCount: 0,
    selectable: true,
    behavior: 'active',
    archives: false,
  })
}

describe('seção Status das Configurações', () => {
  it('cria um status novo com nome e cor e ele entra na lista', async () => {
    await renderApp()
    const { page, list } = await openStatusSection()
    // Os 10 embutidos (sem o valor interno "personalizado"); nenhum novo ainda.
    expect(within(list).getAllByRole('listitem')).toHaveLength(10)
    fireEvent.click(within(page).getByRole('button', { name: 'Novo status' }))
    fireEvent.change(within(page).getByLabelText('Nome do novo status'), {
      target: { value: 'Bloqueada' },
    })
    fireEvent.click(within(page).getByRole('combobox', { name: 'Cor do novo status' }))
    fireEvent.click(screen.getByRole('option', { name: 'Vermelho' }))
    fireEvent.click(within(page).getByRole('button', { name: 'Criar status' }))
    await waitFor(() =>
      expect(api.callsTo('taskStatuses.create')).toEqual([
        { name: 'Bloqueada', color: '#ff8080', behavior: 'active' },
      ]),
    )
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(11))
    expect(within(list).getByLabelText('Nome do status Bloqueada')).toBeTruthy()
  })

  it('cria o status com o seletor Agentes escolhido', async () => {
    await renderApp()
    const { page } = await openStatusSection()
    fireEvent.click(within(page).getByRole('button', { name: 'Novo status' }))
    fireEvent.change(within(page).getByLabelText('Nome do novo status'), {
      target: { value: 'Entregue' },
    })
    const select = within(page).getByRole('combobox', { name: 'Agentes do status novo status' })
    expect(select.textContent).toBe('Continuam trabalhando')
    fireEvent.click(select)
    expect(
      within(screen.getByRole('listbox', { name: 'Agentes do status novo status' }))
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual([
      'Continuam trabalhando',
      'Param (como Em espera)',
      'Param e concluem a tarefa (como Concluída)',
    ])
    fireEvent.click(select)
    pickBehavior(
      page,
      'Agentes do status novo status',
      'Param e concluem a tarefa (como Concluída)',
    )
    fireEvent.click(within(page).getByRole('button', { name: 'Criar status' }))
    await waitFor(() =>
      expect(api.callsTo('taskStatuses.create')).toEqual([
        expect.objectContaining({ name: 'Entregue', behavior: 'done' }),
      ]),
    )
  })

  it('o personalizado mostra o seletor e grava a troca; embutido não tem seletor', async () => {
    const store = await renderApp()
    withCustom(api)
    await store.reloadStatusDefs()
    const { list } = await openStatusSection()
    expect(within(list).queryByLabelText('Agentes do status A fazer')).toBeNull()
    const select = within(list).getByRole('combobox', { name: 'Agentes do status Bloqueada' })
    expect(select.textContent).toBe('Continuam trabalhando')
    pickBehavior(list, 'Agentes do status Bloqueada', 'Param (como Em espera)')
    await waitFor(() =>
      expect(api.callsTo('taskStatuses.update')).toEqual([{ id: CUSTOM.id, behavior: 'standby' }]),
    )
    await waitFor(() =>
      expect(
        within(list).getByRole('combobox', { name: 'Agentes do status Bloqueada' }).textContent,
      ).toBe('Param (como Em espera)'),
    )
  })

  it('mudar o Agentes com tarefa no status mostra o erro do main na linha certa', async () => {
    const store = await renderApp()
    withCustom(api)
    await store.reloadStatusDefs()
    api.overrides.set('taskStatuses.update', () => ({
      ok: false,
      error: { code: 'status_in_use', message: 'Não dá para mudar: 2 tarefas estão neste status.' },
    }))
    const { list } = await openStatusSection()
    pickBehavior(list, 'Agentes do status Bloqueada', 'Param e concluem a tarefa (como Concluída)')
    const line = screen.getByTestId(`status-line-${CUSTOM.id}`)
    expect((await within(line).findByRole('alert')).textContent).toBe(
      'Não dá para mudar: 2 tarefas estão neste status.',
    )
    expect(
      within(list).getByRole('combobox', { name: 'Agentes do status Bloqueada' }).textContent,
    ).toBe('Continuam trabalhando')
  })

  it('nome vazio ou com mais de 40 letras mostra aviso na linha e não chama o main', async () => {
    await renderApp()
    const { page, list } = await openStatusSection()
    const name = within(list).getByLabelText('Nome do status A fazer')
    fireEvent.change(name, { target: { value: '   ' } })
    fireEvent.blur(name)
    const line = screen.getByTestId('status-line-a_fazer')
    expect((await within(line).findByRole('alert')).textContent).toBe(
      'O nome precisa ter de 1 a 40 letras.',
    )
    // maxLength do input não vale para fireEvent.change; o main nunca vê o texto longo.
    fireEvent.change(name, { target: { value: 'x'.repeat(41) } })
    fireEvent.blur(name)
    expect(within(line).getByRole('alert')).toBeTruthy()
    fireEvent.click(within(page).getByRole('button', { name: 'Novo status' }))
    fireEvent.click(within(page).getByRole('button', { name: 'Criar status' }))
    expect((await within(page).findAllByText('O nome precisa ter de 1 a 40 letras.')).length).toBe(
      2,
    )
    expect(api.callsTo('taskStatuses.update')).toEqual([])
    expect(api.callsTo('taskStatuses.create')).toEqual([])
  })

  it('Enter seguido de blur grava o nome uma vez só', async () => {
    await renderApp()
    const { list } = await openStatusSection()
    const name = within(list).getByLabelText('Nome do status A fazer')
    fireEvent.change(name, { target: { value: 'Backlog' } })
    fireEvent.keyDown(name, { key: 'Enter' })
    fireEvent.blur(name)
    await waitFor(() => expect(api.callsTo('taskStatuses.update')).toHaveLength(1))
    await new Promise((r) => setTimeout(r, 20))
    expect(api.callsTo('taskStatuses.update')).toHaveLength(1)
  })

  it('edita o nome e a cor de um embutido e restaura o padrão', async () => {
    await renderApp()
    const { list } = await openStatusSection()
    expect(within(list).queryByRole('button', { name: /Restaurar padrão/ })).toBeNull()
    const name = within(list).getByLabelText('Nome do status A fazer')
    fireEvent.change(name, { target: { value: 'Backlog' } })
    fireEvent.blur(name)
    await waitFor(() =>
      expect(api.callsTo('taskStatuses.update')).toEqual([{ id: 'a_fazer', name: 'Backlog' }]),
    )
    fireEvent.click(within(list).getByRole('combobox', { name: 'Cor do status A fazer' }))
    fireEvent.click(screen.getByRole('option', { name: 'Verde' }))
    await waitFor(() =>
      expect(api.callsTo('taskStatuses.update')).toContainEqual({
        id: 'a_fazer',
        color: '#4ade80',
      }),
    )
    // Depois de editado, o nome acessível continua o padrão e o botão aparece.
    const restore = await within(list).findByRole('button', { name: 'Restaurar padrão de A fazer' })
    fireEvent.click(restore)
    await waitFor(() =>
      expect(api.callsTo('taskStatuses.update')).toContainEqual({
        id: 'a_fazer',
        name: null,
        color: null,
      }),
    )
    await waitFor(() =>
      expect(
        (within(list).getByLabelText('Nome do status A fazer') as HTMLInputElement).value,
      ).toBe('A fazer'),
    )
  })

  it('Padrão mostra a cor real do status, e Home e End andam na lista de cores', async () => {
    await renderApp()
    const { list } = await openStatusSection()
    const combo = within(list).getByRole('combobox', { name: 'Cor do status A fazer' })
    fireEvent.click(combo)
    const options = screen.getAllByRole('option')
    expect(options[0]!.textContent).toContain('Padrão')
    expect(options.map((o) => o.textContent)).toContain('Cinza')
    fireEvent.keyDown(combo, { key: 'End' })
    expect(combo.getAttribute('aria-activedescendant')).toBe(options[options.length - 1]!.id)
    fireEvent.keyDown(combo, { key: 'Home' })
    expect(combo.getAttribute('aria-activedescendant')).toBe(options[0]!.id)
  })

  it('mostra o erro do main na linha certa (nome repetido)', async () => {
    await renderApp()
    api.overrides.set('taskStatuses.update', () => ({
      ok: false,
      error: { code: 'conflict', message: 'Já existe um status com esse nome.' },
    }))
    const { list } = await openStatusSection()
    const name = within(list).getByLabelText('Nome do status A fazer')
    fireEvent.change(name, { target: { value: 'Em andamento' } })
    fireEvent.blur(name)
    const line = screen.getByTestId('status-line-a_fazer')
    expect((await within(line).findByRole('alert')).textContent).toBe(
      'Já existe um status com esse nome.',
    )
    expect(within(screen.getByTestId('status-line-em_andamento')).queryByRole('alert')).toBeNull()
  })

  it('apagar com tarefa no status mostra "Não dá para apagar: N tarefas..." na linha', async () => {
    const store = await renderApp()
    withCustom(api)
    await store.reloadStatusDefs()
    api.overrides.set('taskStatuses.delete', () => ({
      ok: false,
      error: {
        code: 'status_in_use',
        message: 'Não dá para apagar: 2 tarefas estão neste status.',
        details: { task_count: 2 },
      },
    }))
    const { list } = await openStatusSection()
    fireEvent.click(within(list).getByRole('button', { name: 'Apagar o status Bloqueada' }))
    const line = screen.getByTestId('status-line-c-1')
    expect((await within(line).findByRole('alert')).textContent).toBe(
      'Não dá para apagar: 2 tarefas estão neste status.',
    )
    // O status continua na lista.
    expect(within(list).getByLabelText('Nome do status Bloqueada')).toBeTruthy()
  })

  it('apagar status livre remove a linha; só personalizado tem "Apagar"', async () => {
    const store = await renderApp()
    withCustom(api)
    await store.reloadStatusDefs()
    const { list } = await openStatusSection()
    expect(within(list).getAllByRole('button', { name: /^Apagar o status/ })).toHaveLength(1)
    fireEvent.click(within(list).getByRole('button', { name: 'Apagar o status Bloqueada' }))
    await waitFor(() => expect(api.callsTo('taskStatuses.delete')).toEqual([{ id: 'c-1' }]))
    await waitFor(() =>
      expect(within(list).queryByLabelText('Nome do status Bloqueada')).toBeNull(),
    )
  })
})

describe('status personalizado na lista e no menu', () => {
  it('menu mostra o personalizado antes de Em espera e escolher manda customStatusId', async () => {
    await renderApp((d) => d.tasks.push(makeTask('t9', 'outra', { workflowStatus: 'a_fazer' })))
    withCustom(api)
    // Recarrega pelo evento, como o main faz depois do commit.
    api.emitDomain({ type: 'task_statuses.changed' })
    const row = screen.getByTestId('task-t9')
    fireEvent.click(within(row).getByRole('button', { name: /Status de outra/ }))
    const menu = await screen.findByRole('menu', { name: 'Trocar status de outra' })
    await waitFor(() =>
      expect(
        within(menu)
          .getAllByRole('menuitemradio')
          .map((o) => o.textContent),
      ).toContain('Bloqueada'),
    )
    const names = within(menu)
      .getAllByRole('menuitemradio')
      .map((o) => o.textContent)
    expect(names.indexOf('Bloqueada')).toBe(names.indexOf('Em espera') - 1)
    fireEvent.click(within(menu).getByText('Bloqueada'))
    await waitFor(() =>
      expect(api.callsTo('tasks.setStatus')).toEqual([{ taskId: 't9', customStatusId: 'c-1' }]),
    )
    await waitFor(() =>
      expect(
        within(screen.getByTestId('task-t9')).getByRole('button', {
          name: /Status de outra: Bloqueada/,
        }),
      ).toBeTruthy(),
    )
  })

  it('"Por status" cria um grupo próprio para cada personalizado, na ordem da definição', async () => {
    await renderApp((d) => {
      d.tasks.push(
        makeTask('b1', 'travada um', {
          workflowStatus: 'personalizado',
          customStatusId: 'c-1',
        }),
      )
    })
    withCustom(api)
    api.emitDomain({ type: 'task_statuses.changed' })
    fireEvent.click(screen.getByRole('button', { name: /Filtros/ }))
    const pop = await screen.findByRole('dialog', { name: /Filtros/ })
    fireEvent.click(within(pop).getByRole('radio', { name: 'Por status' }))
    const group = await screen.findByTestId('group-c-1')
    expect(group.textContent).toContain('Bloqueada')
    expect(within(screen.getByTestId('task-b1').parentElement as HTMLElement)).toBeTruthy()
    // O filtro de Status também lista o personalizado.
    expect(within(pop).getByRole('checkbox', { name: /Bloqueada/ })).toBeTruthy()
  })
})
