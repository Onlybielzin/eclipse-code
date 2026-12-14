// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { PanelLayoutProvider } from './PanelMoveMenu'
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

describe('SidePanel: arrastar pelo cabeçalho', () => {
  const rect = (el: Element, top: number, height: number, left = 0, width = 300) =>
    (el.getBoundingClientRect = () =>
      ({
        top,
        bottom: top + height,
        left,
        right: left + width,
        width,
        height,
        x: left,
        y: top,
      }) as DOMRect)
  const ptr = (
    el: Element,
    type: 'pointerDown' | 'pointerMove' | 'pointerUp' | 'lostPointerCapture',
    x: number,
    y: number,
    buttons = type === 'pointerUp' || type === 'lostPointerCapture' ? 0 : 1,
  ) => {
    const ev = createEvent[type](el, { pointerId: 1, button: 0 })
    Object.defineProperty(ev, 'button', { value: 0 })
    Object.defineProperty(ev, 'buttons', { value: buttons })
    Object.defineProperty(ev, 'clientX', { value: x })
    Object.defineProperty(ev, 'clientY', { value: y })
    fireEvent(el, ev)
  }
  const setup = () => {
    const view = render(
      <PanelLayoutProvider>
        <div className="col col-left" data-side="left">
          <SidePanel id="tasks" title="Tarefas" collapsed={false} onToggle={() => {}}>
            a
          </SidePanel>
        </div>
        <div className="col col-right" data-side="right">
          <SidePanel id="subtasks" title="Subtarefas" collapsed={false} onToggle={() => {}}>
            b
          </SidePanel>
          <SidePanel id="shortcuts" title="Atalhos" collapsed={false} onToggle={() => {}}>
            c
          </SidePanel>
        </div>
      </PanelLayoutProvider>,
    )
    const q = (s: string) => view.container.querySelector(s)!
    rect(q('.col-left'), 0, 800, 0, 300)
    rect(q('.col-right'), 0, 800, 600, 300)
    rect(q('[data-panel-id="tasks"]'), 0, 200, 0, 300)
    rect(q('[data-panel-id="subtasks"]'), 0, 200, 600, 300)
    rect(q('[data-panel-id="shortcuts"]'), 200, 200, 600, 300)
    return q('[data-panel-id="shortcuts"] .side-headrow')
  }

  it('leva Atalhos para a coluna esquerda e salva o layout', () => {
    const head = setup()
    ptr(head, 'pointerDown', 650, 220)
    ptr(head, 'pointerMove', 400, 150)
    ptr(head, 'pointerMove', 100, 150)
    expect(document.querySelector('.panel-drop-line')).not.toBeNull()
    ptr(head, 'pointerUp', 100, 150)
    expect(JSON.parse(localStorage.getItem('eclipse.panelLayout')!)).toEqual({
      left: ['tasks', 'shortcuts', 'running'],
      right: ['subtasks', 'brain', 'github'],
    })
    expect(document.querySelector('.panel-drop-line')).toBeNull()
  })

  it('Esc cancela e soltar fora de coluna não muda nada', () => {
    const head = setup()
    ptr(head, 'pointerDown', 650, 220)
    ptr(head, 'pointerMove', 100, 150)
    fireEvent.keyDown(window, { key: 'Escape' })
    ptr(head, 'pointerUp', 100, 150)
    expect(localStorage.getItem('eclipse.panelLayout')).toBeNull()
    ptr(head, 'pointerDown', 650, 220)
    ptr(head, 'pointerMove', 450, 150)
    ptr(head, 'pointerUp', 450, 150)
    expect(localStorage.getItem('eclipse.panelLayout')).toBeNull()
  })

  it('movimento curto é clique: recolhe e não arrasta', () => {
    let toggled = 0
    render(
      <PanelLayoutProvider>
        <div className="col" data-side="right">
          <SidePanel id="shortcuts" title="Atalhos" collapsed={false} onToggle={() => toggled++}>
            c
          </SidePanel>
        </div>
      </PanelLayoutProvider>,
    )
    const head = document.querySelector('.side-headrow')!
    ptr(head, 'pointerDown', 10, 10)
    ptr(head, 'pointerMove', 12, 11)
    ptr(head, 'pointerUp', 12, 11)
    fireEvent.click(screen.getByRole('button', { name: 'Atalhos' }))
    expect(toggled).toBe(1)
    expect(document.querySelector('.panel-drop-line')).toBeNull()
  })

  it('soltar fora do cabeçalho antes dos 5 px não deixa arraste fantasma', () => {
    const head = setup()
    ptr(head, 'pointerDown', 650, 220)
    ptr(head, 'pointerMove', 652, 221)
    // o botão foi solto fora do cabeçalho: nenhum pointerup chegou aqui
    ptr(head, 'pointerMove', 100, 150, 0)
    ptr(head, 'pointerMove', 100, 160, 0)
    expect(document.querySelector('.panel-drop-line')).toBeNull()
    ptr(head, 'pointerUp', 100, 160)
    expect(localStorage.getItem('eclipse.panelLayout')).toBeNull()
  })

  it('pointerdown em botão limpa o press anterior: o clique em Mover não move o bloco', () => {
    const head = setup()
    ptr(head, 'pointerDown', 650, 220)
    const mover = head.querySelector('[data-move-for]')!
    ptr(mover, 'pointerDown', 700, 220)
    ptr(head, 'pointerMove', 100, 150)
    ptr(head, 'pointerUp', 100, 150)
    expect(localStorage.getItem('eclipse.panelLayout')).toBeNull()
  })

  it('perder a captura no meio do arraste volta tudo ao normal', () => {
    const head = setup()
    ptr(head, 'pointerDown', 650, 220)
    ptr(head, 'pointerMove', 100, 150)
    expect(document.querySelector('.panel-drop-line')).not.toBeNull()
    ptr(head, 'lostPointerCapture', 100, 150)
    expect(document.querySelector('.panel-drop-line')).toBeNull()
    expect(document.querySelector('.side-panel.dragging')).toBeNull()
  })

  it('movimento rápido que sai do cabeçalho antes dos 5 px ainda arrasta', () => {
    const head = setup()
    ptr(head, 'pointerDown', 650, 220)
    ptr(document.body, 'pointerMove', 100, 150)
    expect(document.querySelector('.panel-drop-line')).not.toBeNull()
    ptr(document.body, 'pointerUp', 100, 150)
    expect(JSON.parse(localStorage.getItem('eclipse.panelLayout')!).left).toContain('shortcuts')
  })

  it('o cabeçalho arrastável tem touch-action none', () => {
    const css = readFileSync(join(__dirname, '../styles.css'), 'utf8')
    expect(css).toMatch(/\.side-headrow\.draggable\s*\{[^}]*touch-action:\s*none/)
  })

  it('a dica "Arraste para mover" descreve o título', () => {
    setup()
    const btn = screen.getByRole('button', { name: 'Atalhos' })
    expect(document.getElementById(btn.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Arraste para mover',
    )
  })
})
