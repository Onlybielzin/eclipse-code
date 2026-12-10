// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { installFocusRedirect, pickFocusTarget, shouldRedirect } from './focusTarget'

const key = (init: KeyboardEventInit = {}) => new KeyboardEvent('keydown', { key: 'a', ...init })

function mount(html: string) {
  document.body.innerHTML = html
}
afterEach(() => {
  document.body.innerHTML = ''
})

const MID = `<section class="col col-mid"><div class="mid-layer" id="L"><textarea aria-label="Escreva para o Líder"></textarea></div></section><input id="o"><button id="b">x</button>`

describe('pickFocusTarget', () => {
  it('acha a caixa do chat na coluna do meio', () => {
    mount(MID)
    expect(pickFocusTarget(document)?.tagName).toBe('TEXTAREA')
  })
  it('acha o textarea do xterm', () => {
    mount(
      `<section class="col col-mid"><div class="xterm"><textarea class="xterm-helper-textarea"></textarea></div></section>`,
    )
    expect(pickFocusTarget(document)?.className).toBe('xterm-helper-textarea')
  })
  it('ignora alvo dentro de [hidden] e fora do meio', () => {
    mount(
      `<section class="col col-mid"><div hidden><textarea aria-label="Escreva para o Líder"></textarea></div></section><textarea class="xterm-helper-textarea"></textarea>`,
    )
    expect(pickFocusTarget(document)).toBeNull()
  })
  it('ignora o meio quando Configurações está aberta', () => {
    mount(`<div class="cols settings-open">${MID}</div>`)
    expect(pickFocusTarget(document)).toBeNull()
  })
})

describe('shouldRedirect', () => {
  it('tecla imprimível com body ativo redireciona', () => {
    mount(MID)
    expect(shouldRedirect(key(), document)).toBe(true)
  })
  it('foco num input não muda', () => {
    mount(MID)
    document.getElementById('o')!.focus()
    expect(shouldRedirect(key(), document)).toBe(false)
  })
  it('foco num contenteditable não muda', () => {
    mount(`${MID}<div id="c" contenteditable="true" tabindex="0"></div>`)
    document.getElementById('c')!.focus()
    expect(shouldRedirect(key(), document)).toBe(false)
  })
  it('modal, diálogo ou menu aberto não muda', () => {
    for (const attrs of ['aria-modal="true"', 'role="dialog"', 'role="menu"']) {
      mount(`${MID}<div ${attrs}></div>`)
      expect(shouldRedirect(key(), document)).toBe(false)
    }
  })
  it('ctrl, meta, alt e teclas não imprimíveis não mudam', () => {
    mount(MID)
    expect(shouldRedirect(key({ ctrlKey: true }), document)).toBe(false)
    expect(shouldRedirect(key({ metaKey: true }), document)).toBe(false)
    expect(shouldRedirect(key({ altKey: true }), document)).toBe(false)
    expect(shouldRedirect(key({ key: 'Enter' }), document)).toBe(false)
  })
  it('Espaço com foco num botão segue o nativo', () => {
    mount(MID)
    document.getElementById('b')!.focus()
    expect(shouldRedirect(key({ key: ' ' }), document)).toBe(false)
    expect(shouldRedirect(key({ key: 'a' }), document)).toBe(true)
  })
  it('sem alvo visível não redireciona', () => {
    mount(`<button id="b">x</button>`)
    expect(shouldRedirect(key(), document)).toBe(false)
  })
})

describe('installFocusRedirect', () => {
  it('foca o chat ao digitar e remove o listener', () => {
    mount(MID)
    const off = installFocusRedirect(document)
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    expect(document.activeElement?.tagName).toBe('TEXTAREA')
    ;(document.activeElement as HTMLElement).blur()
    off()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    expect(document.activeElement).toBe(document.body)
  })
})
