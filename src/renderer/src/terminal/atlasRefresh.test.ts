// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { watchAtlasRefresh } from './atlasRefresh'

type Listener = () => void

// jsdom nao tem matchMedia: simula uma consulta com 'change' disparavel.
function fakeMatchMedia(): { queries: { query: string; fire: Listener; removed: boolean }[] } {
  const queries: { query: string; fire: Listener; removed: boolean }[] = []
  window.matchMedia = ((query: string) => {
    const listeners = new Set<Listener>()
    const entry = {
      query,
      removed: false,
      fire: () => [...listeners].forEach((l) => l()),
    }
    queries.push(entry)
    return {
      matches: true,
      media: query,
      addEventListener: (_: string, l: Listener) => listeners.add(l),
      removeEventListener: (_: string, l: Listener) => {
        listeners.delete(l)
        entry.removed = true
      },
    }
  }) as unknown as typeof window.matchMedia
  return { queries }
}

afterEach(() => vi.restoreAllMocks())

describe('watchAtlasRefresh', () => {
  it('focus, visibilitychange visivel, loadingdone e troca de dpr chamam a callback', () => {
    const mm = fakeMatchMedia()
    const fonts = new EventTarget()
    Object.defineProperty(document, 'fonts', { value: fonts, configurable: true })
    const refresh = vi.fn()
    const stop = watchAtlasRefresh(refresh)

    window.dispatchEvent(new Event('focus'))
    expect(refresh).toHaveBeenCalledTimes(1)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(refresh).toHaveBeenCalledTimes(2)
    fonts.dispatchEvent(new Event('loadingdone'))
    expect(refresh).toHaveBeenCalledTimes(3)
    mm.queries[0]!.fire()
    expect(refresh).toHaveBeenCalledTimes(4)
    // o listener do dpr e refeito para o valor novo
    expect(mm.queries).toHaveLength(2)
    expect(mm.queries[0]!.removed).toBe(true)

    stop()
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    fonts.dispatchEvent(new Event('loadingdone'))
    mm.queries[1]!.fire()
    expect(refresh).toHaveBeenCalledTimes(4)
    expect(mm.queries[1]!.removed).toBe(true)
  })

  it('visibilitychange para oculto nao chama a callback', () => {
    fakeMatchMedia()
    const refresh = vi.fn()
    const stop = watchAtlasRefresh(refresh)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(refresh).not.toHaveBeenCalled()
    stop()
  })
})
