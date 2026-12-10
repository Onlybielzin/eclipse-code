import { describe, expect, it, vi } from 'vitest'
import { isBrowserPageUrl, openBrowserPage, type BrowserPageDeps } from './browserPages'

describe('isBrowserPageUrl', () => {
  it('aceita paginas internas de chrome, brave e edge', () => {
    for (const u of [
      'chrome://extensions',
      'chrome://extensions/',
      'brave://settings/shields',
      'edge://flags/#a-b',
      'chrome://net-internals/#dns',
    ])
      expect(isBrowserPageUrl(u)).toBe(true)
  })
  it('recusa host invalido, caminho perigoso e tamanho excessivo', () => {
    const bad = [
      'chrome://../',
      'chrome://',
      'chrome://Extensions',
      'chrome://a/../b',
      'chrome://extensions /x',
      'chrome://extensions"',
      "chrome://extensions'x",
      'chrome://extensions;rm',
      'chrome://extensions\n',
      'chrome://ext\u0000',
      'firefox://about',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'xchrome://extensions',
      `chrome://a/${'b'.repeat(200)}`,
    ]
    for (const u of bad) expect(isBrowserPageUrl(u)).toBe(false)
  })
})

const desktop = (exec: string) =>
  `[Desktop Entry]\nName=X\nExec=${exec}\n[Desktop Action new]\nExec=/bin/outro\n`

function deps(
  over: Partial<BrowserPageDeps> = {},
): BrowserPageDeps & { spawn: ReturnType<typeof vi.fn>; log: ReturnType<typeof vi.fn> } {
  const child = { unref: vi.fn(), on: vi.fn() }
  return {
    platform: 'linux',
    env: { HOME: '/home/u', XDG_DATA_DIRS: '/usr/share', PATH: '/bin:/usr/bin' },
    defaultBrowser: async () => 'google-chrome.desktop',
    readFile: (p: string) =>
      p === '/usr/share/applications/google-chrome.desktop'
        ? desktop('/usr/bin/google-chrome-stable %U')
        : undefined,
    isExecutable: () => false,
    spawn: vi.fn(() => child),
    log: vi.fn(),
    ...over,
  } as never
}

describe('openBrowserPage', () => {
  it('usa o navegador padrao Chromium, sem shell e sem %U', async () => {
    const d = deps()
    expect(await openBrowserPage('chrome://extensions', d)).toBe(true)
    expect(d.spawn).toHaveBeenCalledWith('/usr/bin/google-chrome-stable', ['chrome://extensions'], {
      detached: true,
      stdio: 'ignore',
    })
  })
  it('prefere o .desktop do usuario', async () => {
    const d = deps({
      readFile: (p: string) =>
        p === '/home/u/.local/share/applications/google-chrome.desktop'
          ? desktop('"/opt/c/chrome" %U')
          : undefined,
    })
    await openBrowserPage('chrome://flags', d)
    expect(d.spawn.mock.calls[0]?.[0]).toBe('/opt/c/chrome')
  })
  it('padrao nao Chromium cai na lista do PATH, na ordem', async () => {
    const d = deps({
      defaultBrowser: async () => 'firefox.desktop',
      readFile: () => desktop('firefox %u'),
      isExecutable: (p: string) => p === '/usr/bin/chromium' || p === '/bin/brave',
    })
    expect(await openBrowserPage('chrome://extensions', d)).toBe(true)
    expect(d.spawn.mock.calls[0]?.[0]).toBe('/usr/bin/chromium')
  })
  it('sem navegador servindo, nao faz nada e registra', async () => {
    const d = deps({ defaultBrowser: async () => undefined })
    expect(await openBrowserPage('chrome://extensions', d)).toBe(false)
    expect(d.spawn).not.toHaveBeenCalled()
    expect(d.log).toHaveBeenCalled()
  })
  it('recusa URL invalida e outros sistemas', async () => {
    const d = deps()
    expect(await openBrowserPage('chrome://../', d)).toBe(false)
    expect(await openBrowserPage('chrome://extensions', deps({ platform: 'win32' }))).toBe(false)
    expect(d.spawn).not.toHaveBeenCalled()
  })
})
