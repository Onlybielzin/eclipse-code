import { describe, expect, it, vi } from 'vitest'
import { createQuitGuard } from './quitGuard'

const tick = () => new Promise((r) => setTimeout(r, 0))

describe('createQuitGuard', () => {
  it('segura a saida, pergunta uma vez e sai so depois do "Fechar"', async () => {
    let answer: (ok: boolean) => void = () => {}
    const ask = vi.fn(() => new Promise<boolean>((r) => (answer = r)))
    const quit = vi.fn()
    const guard = createQuitGuard(ask, quit)
    expect(guard.check()).toBe(false)
    expect(guard.check()).toBe(false)
    expect(ask).toHaveBeenCalledTimes(1)
    answer(true)
    await tick()
    expect(quit).toHaveBeenCalledTimes(1)
    expect(guard.check()).toBe(true)
  })

  it('"Cancelar" mantem o app aberto e pergunta de novo no proximo pedido', async () => {
    const ask = vi.fn(() => Promise.resolve(false))
    const quit = vi.fn()
    const guard = createQuitGuard(ask, quit)
    expect(guard.check()).toBe(false)
    await tick()
    expect(quit).not.toHaveBeenCalled()
    expect(guard.check()).toBe(false)
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('erro na pergunta conta como cancelar; allow libera sem perguntar', async () => {
    const quit = vi.fn()
    const guard = createQuitGuard(() => Promise.reject(new Error('x')), quit)
    expect(guard.check()).toBe(false)
    await tick()
    expect(quit).not.toHaveBeenCalled()
    guard.allow()
    expect(guard.check()).toBe(true)
  })
})
