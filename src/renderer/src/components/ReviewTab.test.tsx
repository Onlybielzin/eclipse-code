// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { AppStore } from '../store/appStore'
import { FakeApi, mockupData } from '../test/fakeApi'
import type { ReviewChanges } from '@shared/review'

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

const ok = (value: unknown) => () => ({ ok: true as const, value })

async function openReview(changes: ReviewChanges) {
  const api = new FakeApi(mockupData())
  api.overrides.set('review.changes', ok(changes))
  api.overrides.set('review.tree', ok({ paths: ['src/a.ts', 'README.md'], truncated: false }))
  api.overrides.set(
    'review.diff',
    ok({
      path: 'src/a.ts',
      binary: false,
      truncated: false,
      lines: [
        { kind: 'hunk', oldNo: null, newNo: null, text: '@@ -1,2 +1,2 @@' },
        { kind: 'del', oldNo: 1, newNo: null, text: 'velho' },
        { kind: 'add', oldNo: null, newNo: 1, text: 'novo' },
      ],
    }),
  )
  api.overrides.set('review.file', (input) => ({
    ok: true as const,
    value: {
      path: (input as { path: string }).path,
      content: 'linha1\nlinha2',
      truncated: false,
      binary: false,
    },
  }))
  render(<App store={new AppStore(api)} />)
  fireEvent.click(await screen.findByTestId('task-t1'))
  fireEvent.click(await screen.findByRole('tab', { name: 'Revisão' }))
  return api
}

const file = {
  path: 'src/a.ts',
  oldPath: null,
  status: 'M' as const,
  added: 1,
  removed: 1,
  binary: false,
}

describe('Aba Revisão', () => {
  it('lista os mudados, mostra o diff e alterna para o arquivo inteiro', async () => {
    const api = await openReview({ base: 'main', hasWorktree: true, files: [file] })
    fireEvent.click(await screen.findByTestId('change-src/a.ts'))
    const diff = await screen.findByTestId('review-diff')
    expect(diff.querySelector('[data-kind="add"]')?.textContent).toContain('+novo')
    expect(diff.querySelector('[data-kind="del"]')?.textContent).toContain('-velho')

    fireEvent.click(screen.getByRole('button', { name: 'Arquivo inteiro' }))
    const whole = await screen.findByTestId('review-file')
    expect(whole.textContent).toContain('linha2')
    expect(api.callsTo('review.file')).toHaveLength(1)
  })

  it('o caminho do arquivo no cabeçalho tem dica própria com o caminho inteiro', async () => {
    await openReview({ base: 'main', hasWorktree: true, files: [file] })
    fireEvent.click(await screen.findByTestId('change-src/a.ts'))
    const head = (await screen.findByTestId('review-main')).querySelector('.review-path')!
    fireEvent.mouseEnter(head)
    expect(
      screen.getAllByRole('tooltip').some((t) => t.textContent === 'src/a.ts' && !t.hidden),
    ).toBe(true)
  })

  it('a árvore abre pastas e mostra o arquivo inteiro', async () => {
    await openReview({ base: 'main', hasWorktree: true, files: [file] })
    fireEvent.click(await screen.findByTestId('tree-dir-src'))
    fireEvent.click(await screen.findByTestId('tree-file-src/a.ts'))
    expect((await screen.findByTestId('review-file')).textContent).toContain('linha1')
  })

  it('estado vazio cita a base e Atualizar busca de novo', async () => {
    const api = await openReview({ base: 'main', hasWorktree: true, files: [] })
    expect((await screen.findByTestId('review-empty')).textContent).toBe(
      'Nenhuma mudança contra main.',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar' }))
    await waitFor(() => expect(api.callsTo('review.changes')).toHaveLength(2))
  })

  it('avisa quando a tarefa não tem worktree', async () => {
    await openReview({ base: 'HEAD', hasWorktree: false, files: [] })
    expect(await screen.findByTestId('review-no-worktree')).toBeTruthy()
  })
})
