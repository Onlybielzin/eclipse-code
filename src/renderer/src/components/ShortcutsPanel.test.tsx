// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Shortcut } from '@shared/domain'
import { AppStore } from '../store/appStore'
import { StoreProvider } from '../store/context'
import { FakeApi, mockupData } from '../test/fakeApi'
import { SubtaskPanel } from './SubtaskPanel'
import { SidePanels } from './SidePanels'

function sc(id: string, name: string, projectId: string | null, extra: Partial<Shortcut> = {}) {
  return {
    id,
    projectId,
    name,
    command: `pnpm ${id}`,
    position: 0,
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  } satisfies Shortcut
}

async function setup(shortcuts: Shortcut[] = [], openTask = true) {
  const data = mockupData()
  if (!openTask) data.tasks = []
  const api = new FakeApi(data)
  api.shortcuts = shortcuts
  const store = new AppStore(api)
  await store.start()
  render(
    <StoreProvider store={store}>
      <SubtaskPanel />
    </StoreProvider>,
  )
  return { api, store }
}

beforeEach(() => localStorage.clear())
afterEach(cleanup)

const panel = () => screen.getByTestId('panel-shortcuts')

describe('bloco Atalhos', () => {
  it('lista os do projeto e os globais, e o vazio explica', async () => {
    await setup([sc('dev', 'Subir dev', 'p1'), sc('lint', 'Lint', null), sc('x', 'Outro', 'p2')])
    expect(within(panel()).getByText('Subir dev')).toBeTruthy()
    expect(within(panel()).getByText('Lint')).toBeTruthy()
    expect(within(panel()).queryByText('Outro')).toBeNull()
    expect(within(panel()).getAllByText('todos os projetos')).toHaveLength(1)
  })

  it('vazio', async () => {
    await setup([])
    expect(screen.getByText('Nenhum atalho. Use o + para salvar um comando.')).toBeTruthy()
  })

  it('clique abre terminal com command, title e shortcutId', async () => {
    const { api } = await setup([sc('dev', 'Subir dev', 'p1')])
    fireEvent.click(screen.getByRole('button', { name: 'Rodar Subir dev' }))
    await waitFor(() =>
      expect(api.calls.some((c) => c.channel === 'taskTerminals.open')).toBe(true),
    )
    const call = api.calls.find((c) => c.channel === 'taskTerminals.open')
    expect(call?.input).toMatchObject({
      command: 'pnpm dev',
      title: 'Subir dev',
      shortcutId: 'dev',
    })
  })

  it('rodando mostra stop; o clique pede confirmação e fecha o terminal', async () => {
    const { api } = await setup([sc('dev', 'Subir dev', 'p1')])
    fireEvent.click(screen.getByRole('button', { name: 'Rodar Subir dev' }))
    const stop = await screen.findByRole('button', { name: 'Parar Subir dev' })
    expect(within(panel()).getByText('rodando')).toBeTruthy()
    fireEvent.click(stop)
    expect(api.calls.some((c) => c.channel === 'taskTerminals.close')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Parar terminal' }))
    await waitFor(() =>
      expect(api.calls.some((c) => c.channel === 'taskTerminals.close')).toBe(true),
    )
    expect(await screen.findByRole('button', { name: 'Rodar Subir dev' })).toBeTruthy()
  })

  it('sem tarefa aberta fica desabilitado com o motivo', async () => {
    await setup([sc('dev', 'Subir dev', 'p1')], false)
    const btn = screen.getByRole('button', { name: 'Rodar Subir dev' }) as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    expect(screen.getByText('Abra uma tarefa para rodar.')).toBeTruthy()
  })

  it('cria, edita trocando o escopo e apaga com confirmação', async () => {
    const { api } = await setup([])
    fireEvent.click(screen.getByRole('button', { name: 'Novo atalho' }))
    const dialog = screen.getByRole('dialog', { name: 'Novo atalho' })
    fireEvent.change(within(dialog).getByLabelText('Nome'), { target: { value: 'Testes' } })
    fireEvent.change(within(dialog).getByLabelText('Comando'), { target: { value: 'pnpm test' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar atalho' }))
    expect(await within(panel()).findByText('Testes')).toBeTruthy()
    expect(api.shortcuts[0]).toMatchObject({
      projectId: 'p1',
      name: 'Testes',
      command: 'pnpm test',
    })

    fireEvent.click(screen.getByRole('button', { name: 'Editar atalho Testes' }))
    const edit = screen.getByRole('dialog', { name: 'Editar atalho' })
    fireEvent.click(within(edit).getByRole('button', { name: 'Todos os projetos' }))
    fireEvent.click(within(edit).getByRole('button', { name: 'Salvar atalho' }))
    await waitFor(() => expect(api.shortcuts[0]?.projectId).toBeNull())
    expect(await within(panel()).findByText('todos os projetos')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Apagar atalho Testes' }))
    expect(api.shortcuts).toHaveLength(1)
    expect(screen.getByRole('alertdialog').textContent).toContain('Testes')
    fireEvent.click(screen.getByRole('button', { name: 'Apagar' }))
    await waitFor(() => expect(api.shortcuts).toHaveLength(0))
    expect(within(panel()).queryByText('Testes')).toBeNull()
  })

  it('valida nome e comando no editor e Esc fecha', async () => {
    const { api } = await setup([])
    fireEvent.click(screen.getByRole('button', { name: 'Novo atalho' }))
    const dialog = screen.getByRole('dialog', { name: 'Novo atalho' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar atalho' }))
    expect(within(dialog).getByText('Informe um nome.')).toBeTruthy()
    expect(within(dialog).getByText('Informe o comando.')).toBeTruthy()
    fireEvent.change(within(dialog).getByLabelText('Nome'), { target: { value: 'x'.repeat(61) } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar atalho' }))
    expect(within(dialog).getByText('Use até 60 caracteres.')).toBeTruthy()
    expect(api.calls.some((c) => c.channel === 'shortcuts.save')).toBe(false)
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('mostra o erro do main no modal', async () => {
    const { api } = await setup([])
    api.overrides.set('shortcuts.save', () => {
      throw new Error('Banco ocupado.')
    })
    fireEvent.click(screen.getByRole('button', { name: 'Novo atalho' }))
    const dialog = screen.getByRole('dialog', { name: 'Novo atalho' })
    fireEvent.change(within(dialog).getByLabelText('Nome'), { target: { value: 'A' } })
    fireEvent.change(within(dialog).getByLabelText('Comando'), { target: { value: 'ls' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar atalho' }))
    expect((await within(dialog).findByRole('alert')).textContent).toContain('Banco ocupado.')
  })
})

describe('altura dos blocos laterais', () => {
  it('seta muda 16 px, salva e duplo clique restaura', async () => {
    await setup([])
    const handle = within(panel()).getByRole('separator')
    expect(handle.getAttribute('aria-orientation')).toBe('horizontal')
    const start = Number(handle.getAttribute('aria-valuenow'))
    fireEvent.keyDown(handle, { key: 'ArrowUp' })
    expect(Number(handle.getAttribute('aria-valuenow'))).toBe(start + 16)
    fireEvent.keyDown(handle, { key: 'ArrowDown' })
    fireEvent.keyDown(handle, { key: 'ArrowDown' })
    expect(Number(handle.getAttribute('aria-valuenow'))).toBe(start - 16)
    expect(JSON.parse(localStorage.getItem('eclipse.sidePanels.height') ?? '{}')).toEqual({
      shortcuts: start - 16,
    })
    fireEvent.doubleClick(handle)
    expect(Number(handle.getAttribute('aria-valuenow'))).toBe(start)
    expect(JSON.parse(localStorage.getItem('eclipse.sidePanels.height') ?? '{}')).toEqual({})
  })

  it('respeita o mínimo de 80 px e lê a altura salva', async () => {
    localStorage.setItem('eclipse.sidePanels.height', JSON.stringify({ shortcuts: 90, lixo: 'x' }))
    await setup([])
    const handle = within(panel()).getByRole('separator')
    expect(handle.getAttribute('aria-valuenow')).toBe('90')
    fireEvent.keyDown(handle, { key: 'ArrowDown' })
    expect(handle.getAttribute('aria-valuenow')).toBe('80')
    fireEvent.keyDown(handle, { key: 'ArrowDown' })
    expect(handle.getAttribute('aria-valuenow')).toBe('80')
  })

  it('Seguindo e Time também têm a alça, sem quebrar o estado recolhido', async () => {
    localStorage.setItem('eclipse.sidePanels.collapsed', JSON.stringify({ team: true }))
    const store = new AppStore(new FakeApi(mockupData()))
    await store.start()
    render(
      <StoreProvider store={store}>
        <SidePanels />
      </StoreProvider>,
    )
    expect(within(screen.getByTestId('panel-running')).getByRole('separator')).toBeTruthy()
    expect(within(screen.getByTestId('panel-team')).queryByRole('separator')).toBeNull()
  })

  it('erro de campo é ligado ao campo e o foco vai ao primeiro inválido', async () => {
    await setup([])
    fireEvent.click(screen.getByRole('button', { name: 'Novo atalho' }))
    const dialog = screen.getByRole('dialog', { name: 'Novo atalho' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar atalho' }))
    const name = within(dialog).getByLabelText('Nome')
    expect(name.getAttribute('aria-describedby')).toBe('sc-name-err')
    expect(document.getElementById('sc-name-err')?.textContent).toBe('Informe um nome.')
    expect(document.activeElement).toBe(name)
  })

  it('o escopo é um grupo de botões alternáveis e o foco volta ao abridor', async () => {
    await setup([])
    const opener = screen.getByRole('button', { name: 'Novo atalho' })
    opener.focus()
    fireEvent.click(opener)
    const dialog = screen.getByRole('dialog', { name: 'Novo atalho' })
    const own = within(dialog).getByRole('button', { name: 'Este projeto' })
    expect(own.getAttribute('aria-pressed')).toBe('true')
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(document.activeElement).toBe(opener)
  })

  it('a confirmação de apagar recebe o foco em Cancelar e Esc cancela', async () => {
    const { api } = await setup([sc('a', 'Build', 'p1')])
    fireEvent.click(screen.getByRole('button', { name: 'Apagar atalho Build' }))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancelar' }))
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(api.shortcuts).toHaveLength(1)
  })

  it('o contador do bloco é lido por extenso e Home restaura a altura', async () => {
    await setup([sc('a', 'Build', 'p1')])
    const count = screen.getByTestId('panel-shortcuts-count')
    expect(count.getAttribute('aria-hidden')).toBe('true')
    expect(within(panel()).getByText('1 atalho')).toBeTruthy()
    const grip = screen.getByRole('separator', { name: 'Altura do bloco Atalhos' })
    fireEvent.keyDown(grip, { key: 'ArrowUp' })
    expect(grip.getAttribute('aria-valuenow')).toBe('236')
    fireEvent.keyDown(grip, { key: 'Home' })
    expect(grip.getAttribute('aria-valuenow')).toBe('220')
  })

  it('clicar fora só fecha o editor com os campos vazios', async () => {
    await setup([])
    fireEvent.click(screen.getByRole('button', { name: 'Novo atalho' }))
    const dialog = screen.getByRole('dialog', { name: 'Novo atalho' })
    const backdrop = dialog.parentElement!
    fireEvent.change(within(dialog).getByLabelText('Nome'), { target: { value: 'Testes' } })
    fireEvent.mouseDown(backdrop)
    expect(screen.queryByRole('dialog')).not.toBeNull()
    fireEvent.change(within(dialog).getByLabelText('Nome'), { target: { value: '' } })
    fireEvent.mouseDown(backdrop)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('o bloco Time usa dica própria no lugar do title', async () => {
    const data = mockupData()
    const role = Object.values(data.roles)[0]!
    role.description = 'Escreve o código das partes'
    const api = new FakeApi(data)
    const store = new AppStore(api)
    await store.start()
    await store.openProject('p1')
    render(
      <StoreProvider store={store}>
        <SidePanels />
      </StoreProvider>,
    )
    const row = screen.getByTestId(`team-row-${role.id}`)
    expect(row.getAttribute('title')).toBeNull()
    fireEvent.focus(row)
    expect(screen.getByRole('tooltip').textContent).toBe('Escreve o código das partes')
  })
})
