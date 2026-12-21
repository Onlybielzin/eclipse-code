// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskGitInfo } from '@shared/ipc'
import { AppStore } from '../store/appStore'
import { StoreProvider } from '../store/context'
import { FakeApi, mockupData } from '../test/fakeApi'
import { GitHubPanel } from './GitHubPanel'

const info = (extra: Partial<TaskGitInfo> = {}): TaskGitInfo => ({
  taskName: 'Minha tarefa',
  branch: 'feat/minha',
  baseBranch: 'main',
  ownWorktree: true,
  ahead: 3,
  behind: 1,
  dirty: true,
  pushed: true,
  unpushed: 2,
  pr: null,
  issue: null,
  github: { available: true, reason: null },
  ...extra,
})

async function setup(gitInfo: TaskGitInfo | Error, openTask = true) {
  const data = mockupData()
  if (!openTask) data.tasks = []
  const api = new FakeApi(data)
  api.gitInfo = gitInfo
  const store = new AppStore(api)
  await store.start()
  render(
    <StoreProvider store={store}>
      <GitHubPanel />
    </StoreProvider>,
  )
  return { api, store }
}

const panel = () => screen.getByTestId('panel-github')
const gitCalls = (api: FakeApi) => api.calls.filter((c) => c.channel === 'tasks.gitInfo')

beforeEach(() => localStorage.clear())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('bloco GitHub', () => {
  it('sem tarefa aberta: vazio explícito', async () => {
    const { api } = await setup(info(), false)
    expect(within(panel()).getByText('Abra uma tarefa para ver a branch.')).toBeTruthy()
    expect(gitCalls(api)).toHaveLength(0)
  })

  it('carregando, depois branches, comparação, chips e sem PR', async () => {
    await setup(info())
    expect(within(panel()).getByText('Carregando…')).toBeTruthy()
    await screen.findByText('feat/minha')
    expect(within(panel()).queryByText('Minha tarefa')).toBeNull()
    expect(within(panel()).getByText('main')).toBeTruthy()
    expect(panel().textContent).toContain('3 à frente')
    expect(panel().textContent).toContain('1 atrás')
    for (const t of ['Sem commit', '2 não enviados', 'Nenhuma PR para esta branch']) {
      expect(within(panel()).getByText(t)).toBeTruthy()
    }
  })

  it('HEAD solto e raiz do projeto', async () => {
    await setup(
      info({ branch: null, baseBranch: null, ownWorktree: false, dirty: false, unpushed: 0 }),
    )
    expect(await screen.findByText('HEAD solto')).toBeTruthy()
    expect(within(panel()).getByText('raiz do projeto')).toBeTruthy()
    expect(panel().textContent).not.toContain('à frente')
  })

  it('nome completo da branch na dica própria, sem title=', async () => {
    await setup(info())
    const ref = await screen.findByText('feat/minha')
    expect(ref.getAttribute('title')).toBeNull()
    expect(ref.getAttribute('tabindex')).toBe('0') // teclado também lê o nome completo
    fireEvent.mouseEnter(ref)
    expect(screen.getByRole('tooltip').textContent).toBe('feat/minha')
  })

  it('com PR: título é o link, número, estado, checks e revisão em texto', async () => {
    await setup(
      info({
        pr: {
          number: 12,
          title: 'feat: algo',
          url: 'https://github.com/o/r/pull/12',
          state: 'draft',
          checks: 'failing',
          review: 'changes_requested',
        },
      }),
    )
    const link = (await screen.findByRole('link', { name: 'feat: algo #12' })) as HTMLAnchorElement
    expect(link.getAttribute('href')).toBe('https://github.com/o/r/pull/12')
    expect(link.getAttribute('target')).toBe('_blank')
    for (const t of ['Rascunho', 'Checks falharam', 'Mudanças pedidas']) {
      expect(within(panel()).getByText(t)).toBeTruthy()
    }
    expect(within(panel()).queryByText('Nenhuma PR para esta branch')).toBeNull()
    expect(panel().querySelectorAll('svg:not([aria-hidden="true"])')).toHaveLength(0)
  })

  describe('issue da tarefa', () => {
    const issue = (
      state: 'open' | 'blocked' | 'closed' | 'not_planned' | 'unknown',
      title: string | null = 'Vincular issue',
      projectStatus: string | null = null,
    ) => ({
      ref: 'ereemby/tasks#72',
      url: 'https://github.com/ereemby/tasks/issues/72',
      title,
      state,
      projectStatus,
    })
    it.each([
      ['open', 'Aberta'],
      ['blocked', 'Bloqueada'],
      ['closed', 'Fechada'],
      ['not_planned', 'Não planejada'],
    ] as const)('issue %s: link com ref, título e estado para leitor de tela', async (state, label) => {
      await setup(info({ issue: issue(state) }))
      const link = (await screen.findByRole('link', {
        name: new RegExp(`ereemby/tasks#72.*Vincular issue|${label}`),
      })) as HTMLAnchorElement
      expect(link.getAttribute('href')).toBe('https://github.com/ereemby/tasks/issues/72')
      expect(link.getAttribute('target')).toBe('_blank')
      expect(link.textContent).toContain('ereemby/tasks#72')
      expect(link.textContent).toContain('Vincular issue')
      const el = within(link).getByText(label)
      // Bloqueada fica visível (âmbar); os demais só para leitor de tela.
      expect(el.className).toContain(state === 'blocked' ? 'gh-issue-flag' : 'sr-only')
    })
    it('chip do status do quadro só quando há projectStatus', async () => {
      await setup(info({ issue: issue('open', 'Vincular issue', 'Em andamento') }))
      expect(await screen.findByText('Em andamento')).toBeTruthy()
    })
    it('sem projectStatus: nenhum chip na linha da issue', async () => {
      await setup(info({ issue: issue('open') }))
      await screen.findByRole('link', { name: /ereemby\/tasks#72/ })
      expect(panel().querySelector('.gh-issue-status')).toBeNull()
    })
    it('unknown: sem título, sem estado falado, ainda é link', async () => {
      await setup(info({ issue: issue('unknown', null) }))
      const link = await screen.findByRole('link', { name: /ereemby\/tasks#72/ })
      expect(link.textContent).not.toMatch(/Aberta|Fechada/)
    })
    it('aparece mesmo sem PR e fica antes do cartão da PR', async () => {
      await setup(info({ issue: issue('open') }))
      expect(await screen.findByText('Nenhuma PR para esta branch')).toBeTruthy()
      expect(screen.getByRole('link', { name: /ereemby\/tasks#72/ })).toBeTruthy()
    })
    it('sem issue: nenhuma linha de issue', async () => {
      await setup(info())
      await screen.findByText('Nenhuma PR para esta branch')
      expect(panel().querySelector('.gh-issue')).toBeNull()
    })
  })

  it('GitHub indisponível: mostra o local e o motivo', async () => {
    await setup(
      info({
        pushed: false,
        unpushed: 0,
        github: { available: false, reason: 'gh não instalado' },
      }),
    )
    expect(await screen.findByText('GitHub indisponível: gh não instalado')).toBeTruthy()
    expect(within(panel()).getByText('Não enviada')).toBeTruthy()
    expect(within(panel()).getByText('feat/minha')).toBeTruthy()
    expect(within(panel()).getByRole('status').textContent).toContain('GitHub indisponível')
  })

  it('erro do IPC não quebra a tela', async () => {
    await setup(new Error('boom'))
    expect(await screen.findByRole('alert')).toBeTruthy()
  })

  it('Atualizar chama com refresh: true', async () => {
    const { api } = await setup(info())
    await screen.findByText('feat/minha')
    expect(gitCalls(api)[0]?.input).toMatchObject({ refresh: false })
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar GitHub' }))
    await waitFor(() => expect(gitCalls(api)).toHaveLength(2))
    expect(gitCalls(api)[1]?.input).toMatchObject({ refresh: true })
  })

  it('recarrega a cada 60 s só com a janela visível e o bloco aberto', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { api } = await setup(info())
    await screen.findByText('feat/minha')
    const vis = vi.spyOn(document, 'visibilityState', 'get')
    vis.mockReturnValue('hidden')
    await act(async () => void vi.advanceTimersByTime(60_000))
    expect(gitCalls(api)).toHaveLength(1)
    vis.mockReturnValue('visible')
    await act(async () => void vi.advanceTimersByTime(60_000))
    expect(gitCalls(api)).toHaveLength(2)
    fireEvent.click(panel().querySelector('.side-head')!)
    await act(async () => void vi.advanceTimersByTime(120_000))
    expect(gitCalls(api)).toHaveLength(2)
    vis.mockRestore()
  })
})
