import { execFile, spawn } from 'node:child_process'
import { accessSync, constants, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'

/**
 * Paginas internas de navegador Chromium (chrome://extensions). O shell.openExternal
 * manda o esquema chrome:// ao handler do sistema, que pode ser outro navegador; por
 * isso o main chama o executavel Chromium direto, sem shell.
 */
// eslint-disable-next-line no-control-regex -- barra caracteres de controle de proposito
const PAGE_RE = /^(?:chrome|brave|edge):\/\/[a-z0-9-]+(?:\/[^\s"'`;<>\\\u0000-\u001f\u007f]*)?$/
const MAX_LENGTH = 200
const CHROMIUM_NAME_RE = /chrom|brave|edge/i
const FALLBACKS = ['google-chrome-stable', 'chromium', 'brave', 'microsoft-edge']

export function isBrowserPageUrl(url: string): boolean {
  return url.length <= MAX_LENGTH && PAGE_RE.test(url) && !url.split('/').includes('..')
}

export interface BrowserPageDeps {
  platform: string
  env: Record<string, string | undefined>
  /** Nome do .desktop do navegador padrao (ex.: google-chrome.desktop). */
  defaultBrowser: () => Promise<string | undefined>
  readFile: (path: string) => string | undefined
  isExecutable: (path: string) => boolean
  spawn: (
    cmd: string,
    args: string[],
    opts: { detached: true; stdio: 'ignore' },
  ) => { unref(): void; on(ev: 'error', fn: (e: unknown) => void): unknown }
  log: (message: string) => void
}

// shortcut: Exec lido como primeiro token (aspas simples ou duplas); "env X=1 cmd" cai no PATH.
function execOf(desktop: string): string | undefined {
  const section = desktop.split(/^\[(?!Desktop Entry\])/m)[0] ?? ''
  const line = section.match(/^Exec=(.*)$/m)?.[1]?.trim()
  return line
    ?.match(/^"([^"]+)"|^'([^']+)'|^(\S+)/)
    ?.slice(1)
    .find(Boolean)
}

function chromiumFromDesktop(name: string, deps: BrowserPageDeps): string | undefined {
  if (!/^[\w.-]+\.desktop$/.test(name)) return undefined
  const home = deps.env['HOME'] ?? ''
  const dataDirs = (deps.env['XDG_DATA_DIRS'] || '/usr/local/share:/usr/share').split(':')
  const dirs = [
    join(deps.env['XDG_DATA_HOME'] || join(home, '.local/share'), 'applications'),
    ...dataDirs.map((d) => join(d, 'applications')),
  ]
  for (const dir of dirs) {
    const content = deps.readFile(join(dir, name))
    if (content === undefined) continue
    const exe = execOf(content)
    return exe && exe.startsWith('/') && CHROMIUM_NAME_RE.test(basename(exe)) ? exe : undefined
  }
  return undefined
}

function chromiumFromPath(deps: BrowserPageDeps): string | undefined {
  const dirs = (deps.env['PATH'] ?? '').split(':').filter(Boolean)
  for (const name of FALLBACKS)
    for (const dir of dirs) if (deps.isExecutable(join(dir, name))) return join(dir, name)
  return undefined
}

/** Abre a pagina no navegador Chromium. Devolve false se recusou ou nao achou navegador. */
export async function openBrowserPage(url: string, deps: BrowserPageDeps): Promise<boolean> {
  if (deps.platform !== 'linux' || !isBrowserPageUrl(url)) return false
  const name = await deps.defaultBrowser().catch(() => undefined)
  const exe = (name && chromiumFromDesktop(name, deps)) || chromiumFromPath(deps)
  if (!exe) {
    deps.log(`pagina de navegador sem navegador Chromium disponivel: ${url}`)
    return false
  }
  const child = deps.spawn(exe, [url], { detached: true, stdio: 'ignore' })
  child.on('error', (e) => deps.log(`falha ao abrir ${exe}: ${String(e)}`))
  child.unref()
  return true
}

export function createBrowserPageDeps(log: (message: string) => void): BrowserPageDeps {
  return {
    platform: process.platform,
    env: process.env,
    defaultBrowser: () =>
      new Promise((resolve) =>
        execFile('xdg-settings', ['get', 'default-web-browser'], { timeout: 3000 }, (err, out) =>
          resolve(err ? undefined : out.trim() || undefined),
        ),
      ),
    readFile: (p) => {
      try {
        return readFileSync(p, 'utf8')
      } catch {
        return undefined
      }
    },
    isExecutable: (p) => {
      try {
        accessSync(p, constants.X_OK)
        return true
      } catch {
        return false
      }
    },
    spawn: (cmd, args, opts) => spawn(cmd, args, opts),
    log,
  }
}
