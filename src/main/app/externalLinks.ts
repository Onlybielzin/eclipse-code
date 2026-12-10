import { isBrowserPageUrl } from './browserPages'

/** Links externos abrem no navegador padrao; o app nunca abre janela nova para eles. */

/** So http, https e mailto chegam ao shell.openExternal. */
export function isExternalUrl(url: string): boolean {
  try {
    return ['http:', 'https:', 'mailto:'].includes(new URL(url).protocol)
  } catch {
    return false
  }
}

export interface ExternalLinkDeps {
  openExternal: (url: string) => unknown
  /** chrome://, brave:// e edge:// nunca passam pelo openExternal. */
  openBrowserPage?: (url: string) => unknown
  /** A URL e a do proprio renderer (dev server ou file://)? */
  isAppUrl: (url: string) => boolean
}

interface ContentsLike {
  setWindowOpenHandler(handler: (details: { url: string }) => { action: 'deny' }): void
  on(
    event: 'will-navigate',
    listener: (details: { url: string; preventDefault(): void }) => void,
  ): unknown
}

// Falha do navegador nao derruba o main com rejeicao sem tratamento.
const open = (deps: ExternalLinkDeps, url: string): void => {
  const run = isBrowserPageUrl(url)
    ? deps.openBrowserPage
    : isExternalUrl(url)
      ? deps.openExternal
      : undefined
  if (run) void Promise.resolve(run(url)).catch(() => {})
}

export function attachExternalLinks(contents: ContentsLike, deps: ExternalLinkDeps): void {
  contents.setWindowOpenHandler(({ url }) => {
    open(deps, url)
    return { action: 'deny' }
  })
  contents.on('will-navigate', (details) => {
    if (deps.isAppUrl(details.url)) return
    details.preventDefault()
    open(deps, details.url)
  })
}
