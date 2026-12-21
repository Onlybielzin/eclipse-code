// @vitest-environment jsdom
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppStore } from '../store/appStore'
import { StoreProvider } from '../store/context'
import { FakeApi, makeTask, mockupData } from '../test/fakeApi'
import { NewTaskModal } from './NewTaskModal'

afterEach(cleanup)

function open() {
  const store = new AppStore(new FakeApi(mockupData()))
  const createTask = vi.spyOn(store, 'createTask').mockResolvedValue(undefined)
  render(
    <StoreProvider store={store}>
      <NewTaskModal onClose={() => undefined} />
    </StoreProvider>,
  )
  const button = screen.getByRole('button', { name: 'Criar tarefa' }) as HTMLButtonElement
  return { createTask, button }
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })

describe('NewTaskModal', () => {
  it('abre com o foco no Título e devolve o foco ao gatilho ao fechar', () => {
    const store = new AppStore(new FakeApi(mockupData()))
    function Host() {
      const [on, setOn] = useState(false)
      return (
        <StoreProvider store={store}>
          <button type="button" onClick={() => setOn(true)}>
            Nova tarefa
          </button>
          {on && <NewTaskModal onClose={() => setOn(false)} />}
        </StoreProvider>
      )
    }
    render(<Host />)
    const trigger = screen.getByRole('button', { name: 'Nova tarefa' })
    trigger.focus()
    fireEvent.click(trigger)
    expect(document.activeElement).toBe(screen.getByLabelText('Título'))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('cria só com a descrição: o título vira a 1ª linha', async () => {
    const { createTask, button } = open()
    expect(button.disabled).toBe(true)
    type('Descrição', 'linha 1\nlinha 2')
    expect(button.disabled).toBe(false)
    fireEvent.click(button)
    await waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
    expect(createTask.mock.calls[0]?.[0]).toMatchObject({
      title: 'linha 1',
      description: 'linha 1\nlinha 2',
    })
  })

  it('com título e descrição vazios o botão fica desabilitado', () => {
    const { button } = open()
    type('Título', '   ')
    type('Descrição', '  \n ')
    expect(button.disabled).toBe(true)
  })

  it('com título preenchido, o título digitado vale', async () => {
    const { createTask, button } = open()
    type('Título', ' meu título ')
    type('Descrição', 'outra coisa')
    fireEvent.click(button)
    await waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
    expect(createTask.mock.calls[0]?.[0]).toMatchObject({ title: 'meu título' })
  })

  it('não tem mais o cartão "Agente avulso"; Time e Terminal seguem', async () => {
    const { createTask, button } = open()
    expect(screen.queryByText('Agente avulso')).toBeNull()
    expect(screen.queryByText('Agente')).toBeNull()
    expect(screen.getAllByRole('radio', { name: /Com Líder e time|Terminal/ })).toHaveLength(2)
    type('Título', 'a')
    fireEvent.click(button)
    await waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
    expect(createTask.mock.calls[0]?.[0]).toMatchObject({ kind: 'team', useWorktree: true })
    fireEvent.click(screen.getByRole('radio', { name: /Terminal/ }))
    fireEvent.click(button)
    await waitFor(() => expect(createTask).toHaveBeenCalledTimes(2))
    const term = createTask.mock.calls[1]?.[0]
    expect(term).toMatchObject({ kind: 'solo', useWorktree: false })
    expect(term).not.toHaveProperty('soloProvider')
  })

  it('mostra o contador de título e descrição e atualiza ao digitar', () => {
    open()
    expect(screen.getByText('0 de 80 caracteres')).toBeTruthy()
    expect(screen.getByText('0 de 20.000 caracteres')).toBeTruthy()
    type('Título', 'abc')
    expect(screen.getByText('3 de 80 caracteres')).toBeTruthy()
    expect(screen.getByLabelText('Título').getAttribute('aria-describedby')).toBe('nt-title-count')
    expect(document.getElementById('nt-title-count')?.className).not.toContain('warn')
    type('Título', 'a'.repeat(72))
    expect(document.getElementById('nt-title-count')?.className).toContain('warn')
  })

  it('o título limita em 80 caracteres', () => {
    open()
    expect((screen.getByLabelText('Título') as HTMLInputElement).maxLength).toBe(80)
  })

  it('o nome vindo da descrição não corta palavra', async () => {
    const { createTask, button } = open()
    const line = `${'palavra '.repeat(11)}final`
    type('Descrição', line)
    fireEvent.click(button)
    await waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
    const title = createTask.mock.calls[0]?.[0].title as string
    expect(title.length).toBeLessThanOrEqual(80)
    expect(title.endsWith('palavra')).toBe(true)
  })

  describe('Branch de origem', () => {
    async function openStarted(configure?: (api: FakeApi) => void) {
      const data = mockupData()
      data.tasks = [
        makeTask('t1', 'Api de ofertas', { branch: 'feat/api' }),
        makeTask('old', 'Arquivada', { branch: 'feat/old', status: 'archived' }),
      ]
      const api = new FakeApi(data)
      configure?.(api)
      const store = new AppStore(api)
      await store.start()
      const createTask = vi.spyOn(store, 'createTask').mockResolvedValue(undefined)
      render(
        <StoreProvider store={store}>
          <NewTaskModal onClose={() => undefined} />
        </StoreProvider>,
      )
      type('Título', 'b')
      const field = screen.getByRole('combobox', { name: 'Branch de origem' })
      await waitFor(() => expect(screen.queryByText('Carregando branches...')).toBeNull())
      const create = () => fireEvent.click(screen.getByRole('button', { name: 'Criar tarefa' }))
      return { createTask, field, create }
    }

    it('lista padrão, tarefa aberta e branch; sem escolher não envia baseBranch', async () => {
      const { createTask, field, create } = await openStarted()
      expect((field as HTMLInputElement).value).toBe('Branch padrão (main)')
      fireEvent.click(field)
      const names = screen.getAllByRole('option').map((o) => o.textContent)
      expect(names).toEqual(['Branch padrão (main)', 'Api de ofertasfeat/api', 'develop'])
      expect(screen.getByText('Tarefas abertas')).toBeTruthy()
      expect(screen.getByText('Branches')).toBeTruthy()
      fireEvent.keyDown(field, { key: 'Escape' })
      create()
      await waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
      expect(createTask.mock.calls[0]?.[0]).not.toHaveProperty('baseBranch')
    })

    it('escolher a tarefa envia a branch dela e a prévia mostra a origem', async () => {
      const { createTask, field, create } = await openStarted()
      fireEvent.click(field)
      fireEvent.click(screen.getByRole('option', { name: /Api de ofertas/ }))
      expect((field as HTMLInputElement).value).toBe('feat/api')
      expect(screen.getByTestId('new-task-preview').textContent).toContain('a partir de feat/api')
      create()
      await waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
      expect(createTask.mock.calls[0]?.[0]).toMatchObject({ baseBranch: 'feat/api' })
    })

    it('a prévia usa o nome real da branch padrão', async () => {
      await openStarted()
      expect(screen.getByTestId('new-task-preview').textContent).toContain('a partir de main')
    })

    it('teclado: seta e Enter escolhem; Esc fecha só a lista', async () => {
      const { createTask, field, create } = await openStarted()
      fireEvent.keyDown(field, { key: 'ArrowDown' })
      expect(field.getAttribute('aria-expanded')).toBe('true')
      fireEvent.keyDown(field, { key: 'ArrowDown' })
      expect(field.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[1]?.id)
      fireEvent.keyDown(field, { key: 'Enter' })
      expect(field.getAttribute('aria-expanded')).toBe('false')
      expect(screen.getByRole('dialog')).toBeTruthy()
      fireEvent.keyDown(field, { key: 'ArrowDown' })
      fireEvent.keyDown(field, { key: 'Escape' })
      expect(field.getAttribute('aria-expanded')).toBe('false')
      expect(screen.getByRole('dialog')).toBeTruthy()
      create()
      await waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
      expect(createTask.mock.calls[0]?.[0]).toMatchObject({ baseBranch: 'feat/api' })
    })

    it('Esc com a lista aberta fecha só a lista; com ela fechada fecha o modal', async () => {
      const onClose = vi.fn()
      const store = new AppStore(new FakeApi(mockupData()))
      await store.start()
      render(
        <StoreProvider store={store}>
          <NewTaskModal onClose={onClose} />
        </StoreProvider>,
      )
      const field = screen.getByRole('combobox', { name: 'Branch de origem' })
      fireEvent.click(field)
      fireEvent.keyDown(field, { key: 'Escape' })
      expect(onClose).not.toHaveBeenCalled()
      fireEvent.keyDown(field, { key: 'Escape' })
      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('digitar filtra e aceita texto fora da lista', async () => {
      const { createTask, field, create } = await openStarted()
      fireEvent.change(field, { target: { value: 'dev' } })
      expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
        'develop',
        'Usar "dev"',
      ])
      fireEvent.change(field, { target: { value: 'release/1' } })
      create() // sem Enter: o texto digitado vale mesmo assim
      await waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
      expect(createTask.mock.calls[0]?.[0]).toMatchObject({ baseBranch: 'release/1' })
    })

    it('falha ao carregar mostra o erro e o campo segue aceitando digitação', async () => {
      const { createTask, field, create } = await openStarted((api) => {
        api.branches = new Error('sem git')
      })
      expect(screen.getByText(/Não foi possível carregar as branches/)).toBeTruthy()
      fireEvent.change(field, { target: { value: 'feat/x' } })
      fireEvent.keyDown(field, { key: 'Enter' })
      create()
      await waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
      expect(createTask.mock.calls[0]?.[0]).toMatchObject({ baseBranch: 'feat/x' })
    })

    it('"Pasta do projeto" esconde o campo e não envia baseBranch', async () => {
      const { createTask, field, create } = await openStarted()
      fireEvent.click(field)
      fireEvent.click(screen.getByRole('option', { name: /Api de ofertas/ }))
      fireEvent.click(screen.getByRole('radio', { name: 'Pasta do projeto' }))
      expect(screen.queryByRole('combobox', { name: 'Branch de origem' })).toBeNull()
      create()
      await waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
      expect(createTask.mock.calls[0]?.[0]).not.toHaveProperty('baseBranch')
    })
  })
})
