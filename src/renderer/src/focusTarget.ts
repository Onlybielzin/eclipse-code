import { isRemote } from './remote'

const TARGETS = '.xterm-helper-textarea, textarea[aria-label="Escreva para o Líder"]'
const EDITABLE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]'
const OVERLAY = '[aria-modal="true"], [role="dialog"], [role="menu"]'

/** Alvo de teclado visível: chat do Líder ou xterm na coluna do meio, fora de [hidden]. */
export function pickFocusTarget(doc: Document): HTMLElement | null {
  const mid = doc.querySelector('section.col-mid')
  if (!mid || mid.closest('.settings-open')) return null
  for (const el of mid.querySelectorAll<HTMLElement>(TARGETS)) {
    if (!el.closest('[hidden]')) return el
  }
  return null
}

/** Tecla imprimível sem foco editável nem sobreposição aberta, com alvo visível. */
export function shouldRedirect(e: KeyboardEvent, doc: Document): boolean {
  if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return false
  const active = doc.activeElement
  if (active?.closest(EDITABLE)) return false
  // Espaço num botão ou link ativa o controle.
  if (e.key === ' ' && active?.closest('button, a, [role="button"], [role="tab"]')) return false
  if (doc.querySelector(OVERLAY)) return false
  return pickFocusTarget(doc) !== null
}

/** Registra uma vez o redirecionamento do foco; devolve a função que desfaz. */
export function installFocusRedirect(doc: Document = document): () => void {
  if (isRemote()) return () => undefined
  const onKey = (e: KeyboardEvent) => {
    if (!shouldRedirect(e, doc)) return
    // Sem preventDefault: o caractere cai no elemento recém-focado.
    pickFocusTarget(doc)?.focus({ preventScroll: true })
  }
  doc.addEventListener('keydown', onKey, true)
  return () => doc.removeEventListener('keydown', onKey, true)
}
