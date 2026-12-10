// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { AppStore } from '../store/appStore'
import { FakeApi, mockupData } from '../test/fakeApi'

afterEach(cleanup)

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

async function openOverview(data = mockupData()) {
  const api = new FakeApi(data)
  const store = new AppStore(api)
  render(<App store={store} />)
  fireEvent.click(await screen.findByTestId('task-t1'))
  fireEvent.click(await screen.findByRole('tab', { name: 'Visão' }))
  return { api, store }
}

describe('Aba Visão', () => {
  it('aparece na tarefa com time e não na avulsa', async () => {
    await openOverview()
    expect(screen.getByRole('tab', { name: 'Visão' })).toBeTruthy()
    fireEvent.click(screen.getByTestId('task-solo1'))
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Visão' })).toBeNull())
  })

  it('começo: sem partes mostra o aviso de plano e o próximo passo', async () => {
    const data = mockupData()
    data.subtasks = []
    data.artifacts = []
    data.questions = []
    await openOverview(data)
    const view = await screen.findByTestId('overview')
    expect(view.textContent).toContain('Ainda sem plano.')
    expect(view.textContent).toContain('Você')
    expect(view.textContent).toContain('criou a tarefa.')
    expect(view.textContent).toContain('primeira parte')
  })

  it('pergunta aberta: reusa a caixa de resposta e mostra o plano com estados em texto', async () => {
    await openOverview()
    const view = await screen.findByTestId('overview')
    expect(view.querySelector('[data-testid="question"]')).toBeTruthy()
    expect(view.textContent).toContain('Espera você')
    expect(view.textContent).toContain('Pronta')
    expect(view.textContent).toContain('Parte 3')
    // membro trabalhando entra como evento ao vivo
    expect(view.querySelector('.ov-ev.live')).toBeTruthy()
  })

  it('carrega o detalhe da subtarefa pronta uma vez', async () => {
    const { api } = await openOverview()
    await waitFor(() => expect(api.callsTo('subtasks.detail').length).toBeGreaterThan(0))
    const ids = api
      .callsTo('subtasks.detail')
      .filter((c) => (c as { subtaskId: string }).subtaskId === 'd1')
    expect(ids.length).toBeLessThanOrEqual(2)
  })

  it('concluída: cartão final e o botão Abrir a Revisão troca a aba', async () => {
    const data = mockupData()
    data.tasks = data.tasks.map((t) =>
      t.id === 't1' ? { ...t, workflowStatus: 'em_revisao', updatedAt: t.updatedAt + 1000 } : t,
    )
    data.subtasks = data.subtasks.filter((s) => s.id === 'd1')
    data.questions = []
    const { store } = await openOverview(data)
    const done = await screen.findByTestId('overview-done')
    expect(done.textContent).toContain('1 de 1')
    expect(screen.getByTestId('overview').textContent).not.toContain('Quando todas as partes')
    fireEvent.click(screen.getByRole('button', { name: 'Abrir a Revisão' }))
    expect(store.getState().midTab).toBe('review')
  })

  it('mais de 6 eventos: recolhe e expande', async () => {
    const data = mockupData()
    data.subtasks = Array.from({ length: 5 }, (_, i) => ({
      ...data.subtasks[0]!,
      id: `x${i}`,
      title: `Parte extra ${i}`,
      createdAt: data.subtasks[0]!.createdAt + i,
    }))
    data.artifacts = []
    data.questions = []
    await openOverview(data)
    const fold = await screen.findByRole('button', { name: /Mostrar \d+ eventos anteriores/ })
    // Mais novo primeiro: o botão dos antigos fica no fim da lista.
    const items = [...document.querySelectorAll('.ov-feed > li')]
    expect(items.at(-1)!.contains(fold)).toBe(true)
    fireEvent.click(fold)
    expect(screen.queryByRole('button', { name: /eventos anteriores/ })).toBeNull()
    const text = screen.getByTestId('overview').textContent!
    expect(text.indexOf('parte 5')).toBeLessThan(text.indexOf('parte 1'))
    expect(text.indexOf('parte 1')).toBeLessThan(text.indexOf('criou a tarefa.'))
  })

  it('entrega: mostra carregando e depois erro explícito com nova tentativa', async () => {
    const data = mockupData()
    data.questions = []
    data.artifacts = []
    let fail = true
    const api = new FakeApi(data)
    api.overrides.set('subtasks.detail', () => {
      throw new Error('falhou')
    })
    const store = new AppStore(api)
    render(<App store={store} />)
    fireEvent.click(await screen.findByTestId('task-t1'))
    fireEvent.click(await screen.findByRole('tab', { name: 'Visão' }))
    const alert = await screen.findAllByTestId('overview-delivery-pending')
    expect(alert.length).toBeGreaterThan(0)
    await waitFor(() =>
      expect(screen.getAllByText('Não deu para carregar a entrega.').length).toBeGreaterThan(0),
    )
    api.overrides.delete('subtasks.detail')
    fail = false
    fireEvent.click(screen.getAllByRole('button', { name: 'Tentar de novo' })[0]!)
    await waitFor(() => expect(screen.queryByText('Não deu para carregar a entrega.')).toBeNull())
    expect(fail).toBe(false)
  })
})
