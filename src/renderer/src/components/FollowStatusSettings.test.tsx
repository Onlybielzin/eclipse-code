// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppStore } from '../store/appStore'
import { StoreProvider } from '../store/context'
import { FakeApi, mockupData } from '../test/fakeApi'
import { FollowStatusSettings } from './FollowStatusSettings'

beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('Status no menu Seguir', () => {
  it('padrão, alterna na hora e salva neste aparelho', async () => {
    const store = new AppStore(new FakeApi(mockupData()))
    await store.start()
    render(
      <StoreProvider store={store}>
        <FollowStatusSettings />
      </StoreProvider>,
    )
    const done = screen.getByRole('button', { name: 'Concluída' })
    const todo = screen.getByRole('button', { name: 'A fazer' })
    expect(done.getAttribute('aria-pressed')).toBe('false')
    expect(todo.getAttribute('aria-pressed')).toBe('true')
    await act(async () => {
      fireEvent.click(done)
      fireEvent.click(todo)
    })
    expect(done.getAttribute('aria-pressed')).toBe('true')
    expect(todo.getAttribute('aria-pressed')).toBe('false')
    const saved = JSON.parse(localStorage.getItem('eclipse.followMenuStatuses')!) as string[]
    expect(saved).toContain('lancado')
    expect(saved).not.toContain('a_fazer')
  })

  it('valor quebrado no localStorage cai no padrão', async () => {
    localStorage.setItem('eclipse.followMenuStatuses', '{quebrado')
    const store = new AppStore(new FakeApi(mockupData()))
    expect(store.getState().followStatuses).toBeNull()
  })
})
