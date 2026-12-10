// @vitest-environment jsdom
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { SidePanel } from './SidePanels'

function heightOf(el: Element, value: number) {
  Object.defineProperty(el, 'clientHeight', { configurable: true, value })
}

// jsdom nao tem PointerEvent: o clientY some se passado no init.
function pointer(el: Element, type: 'pointerDown' | 'pointerMove', clientY: number) {
  const ev = createEvent[type](el, { pointerId: 1 })
  Object.defineProperty(ev, 'clientY', { value: clientY })
  fireEvent(el, ev)
}

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('SidePanel: teto da alca', () => {
  it('numa coluna, mede a coluna e nao o wrapper com a altura dos blocos', () => {
    const { container } = render(
      <div className="col col-left">
        <div className="wrap">
          <SidePanel
            id="running"
            title="Seguindo"
            count={0}
            countLabel="0"
            collapsed={false}
            onToggle={() => {}}
          >
            x
          </SidePanel>
        </div>
      </div>,
    )
    heightOf(container.querySelector('.col-left')!, 1000)
    heightOf(container.querySelector('.wrap')!, 150)
    heightOf(container.querySelector('.side-body')!, 220)

    const handle = screen.getByRole('separator', { name: 'Altura do bloco Seguindo' })
    pointer(handle, 'pointerDown', 500)
    pointer(handle, 'pointerMove', 300)

    expect(handle.getAttribute('aria-valuemax')).toBe('600')
    expect(container.querySelector<HTMLElement>('.side-body')!.style.height).toBe('420px')
  })

  it('fora de uma coluna, continua usando o pai direto', () => {
    const { container } = render(
      <div className="review-side">
        <SidePanel
          id="x"
          title="Atalhos"
          count={0}
          countLabel="0"
          collapsed={false}
          onToggle={() => {}}
        >
          x
        </SidePanel>
      </div>,
    )
    heightOf(container.querySelector('.review-side')!, 500)
    const handle = screen.getByRole('separator', { name: 'Altura do bloco Atalhos' })
    fireEvent.keyDown(handle, { key: 'ArrowUp' })
    expect(handle.getAttribute('aria-valuemax')).toBe('300')
  })
})
