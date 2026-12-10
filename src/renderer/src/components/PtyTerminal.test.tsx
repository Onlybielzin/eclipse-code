// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppStore } from '../store/appStore'
import { StoreProvider } from '../store/context'
import { FakeApi, mockupData } from '../test/fakeApi'
import { PtyTerminal } from './PtyTerminal'

afterEach(cleanup)

const focus = vi.fn()
vi.mock('../terminal/createXterm', () => ({
  createXterm: () => ({
    write: () => undefined,
    onData: () => () => undefined,
    fit: () => ({ cols: 100, rows: 30 }),
    resize: () => undefined,
    focus: () => focus(),
    dispose: () => undefined,
  }),
}))

const open = () => new Promise<never>(() => undefined)

function view(props: { visible: boolean; interactive?: boolean }) {
  const store = new AppStore(new FakeApi(mockupData()))
  return (
    <StoreProvider store={store}>
      <PtyTerminal open={open} {...props} />
    </StoreProvider>
  )
}

describe('PtyTerminal visible', () => {
  it('foca o xterm quando a aba volta a aparecer', () => {
    const { rerender } = render(view({ visible: false }))
    focus.mockClear()
    rerender(view({ visible: true }))
    expect(focus).toHaveBeenCalledTimes(1)
  })
  it('não foca se for só leitura', () => {
    const { rerender } = render(view({ visible: false, interactive: false }))
    focus.mockClear()
    rerender(view({ visible: true, interactive: false }))
    expect(focus).not.toHaveBeenCalled()
  })
})
