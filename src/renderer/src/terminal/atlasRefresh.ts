/**
 * Gatilhos que invalidam o atlas de glifos do WebGL do xterm. O atlas e
 * compartilhado entre terminais com a mesma config; quando outro terminal, a
 * troca de monitor/zoom ou a carga de fonte o mexe, as posicoes ficam velhas e
 * as letras saem trocadas. Isolado do WebGL para testar com jsdom.
 * Devolve a funcao que remove todos os listeners.
 */
export function watchAtlasRefresh(refresh: () => void): () => void {
  const onVisible = (): void => {
    if (document.visibilityState === 'visible') refresh()
  }
  window.addEventListener('focus', refresh)
  document.addEventListener('visibilitychange', onVisible)
  document.fonts?.addEventListener('loadingdone', refresh)

  // devicePixelRatio nao tem evento: a consulta vale so para o valor atual, entao refaz a cada troca.
  let media: MediaQueryList | null = null
  const onDpr = (): void => {
    refresh()
    watchDpr()
  }
  const unwatchDpr = (): void => media?.removeEventListener('change', onDpr)
  const watchDpr = (): void => {
    unwatchDpr()
    media = window.matchMedia?.(`(resolution: ${window.devicePixelRatio}dppx)`) ?? null
    media?.addEventListener('change', onDpr)
  }
  watchDpr()

  return () => {
    window.removeEventListener('focus', refresh)
    document.removeEventListener('visibilitychange', onVisible)
    document.fonts?.removeEventListener('loadingdone', refresh)
    unwatchDpr()
  }
}
