// @vitest-environment jsdom
/// <reference types="node" />
import {
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { App } from './App'
import { AppStore } from './store/appStore'
import { FakeApi, mockupData } from './test/fakeApi'

const created = vi.hoisted(() => ({ n: 0 }))

// jsdom nao tem canvas/WebGL: o xterm vira um <pre>.
vi.mock('./terminal/createXterm', () => ({
  createXterm: (container: HTMLElement) => {
    created.n++
    container.appendChild(document.createElement('pre'))
    return {
      write: () => undefined,
      onData: () => () => undefined,
      fit: () => ({ cols: 100, rows: 30 }),
      resize: () => undefined,
      focus: () => undefined,
      dispose: () => undefined,
    }
  },
}))

async function renderApp() {
  const store = new AppStore(new FakeApi(mockupData()))
  const utils = render(<App store={store} />)
  await screen.findByTestId('task-t1')
  return utils
}

const sideOf = (id: string) =>
  screen.getByTestId(`panel-${id}`).closest<HTMLElement>('[data-side]')?.dataset.side
const mover = (title: string) => screen.getByRole('button', { name: `Mover o bloco ${title}` })
const pick = (title: string, item: string) => {
  fireEvent.click(mover(title))
  fireEvent.click(screen.getByRole('menuitem', { name: new RegExp(`^${item}`) }))
}
const saved = () => JSON.parse(localStorage.getItem('eclipse.panelLayout') ?? 'null')
const cols = (c: HTMLElement) => c.querySelector('.cols') as HTMLElement

beforeEach(() => {
  localStorage.clear()
  created.n = 0
})
afterEach(() => {
  cleanup()
  // @ts-expect-error limpa o mock de matchMedia
  delete window.matchMedia
})

describe('topo (F1)', () => {
  it('mostra a versão em uso e o botão Parede com texto visível', async () => {
    await renderApp()
    expect((await screen.findByTestId('app-version')).textContent).toBe('9.9.9')
    expect(screen.getByRole('button', { name: 'Parede' }).textContent).toContain('Parede')
  })
})

describe('arrastar para coluna vazia', () => {
  const ptr = (
    el: Element,
    type: 'pointerDown' | 'pointerMove' | 'pointerUp',
    x: number,
    y: number,
  ) => {
    const ev = createEvent[type](el, { pointerId: 1 })
    Object.defineProperty(ev, 'button', { value: 0 })
    Object.defineProperty(ev, 'buttons', { value: type === 'pointerUp' ? 0 : 1 })
    Object.defineProperty(ev, 'clientX', { value: x })
    Object.defineProperty(ev, 'clientY', { value: y })
    fireEvent(el, ev)
  }
  const box = (el: Element, left: number, top: number, w: number, h: number) =>
    (el.getBoundingClientRect = () =>
      ({
        left,
        top,
        right: left + w,
        bottom: top + h,
        width: w,
        height: h,
        x: left,
        y: top,
      }) as DOMRect)

  it('com tudo à direita, arrastar Atalhos para a esquerda vazia põe Atalhos lá', async () => {
    localStorage.setItem(
      'eclipse.panelLayout',
      JSON.stringify({ left: [], right: ['tasks', 'running', 'subtasks', 'shortcuts', 'brain'] }),
    )
    const { container } = await renderApp()
    expect(container.querySelector('[data-side="left"]')).toBeNull()
    const head = screen.getByTestId('panel-shortcuts').querySelector('.side-headrow')!
    ptr(head, 'pointerDown', 900, 300)
    ptr(head, 'pointerMove', 900, 320)
    const left = container.querySelector<HTMLElement>('[data-side="left"]')!
    expect(left).not.toBeNull()
    expect(left.textContent).toContain('Solte aqui')
    expect(cols(container).className).not.toContain('no-left')
    box(left, 0, 0, 320, 800)
    ptr(head, 'pointerMove', 100, 200)
    ptr(head, 'pointerUp', 100, 200)
    expect(saved().left).toEqual(['shortcuts'])
    expect(sideOf('shortcuts')).toBe('left')
    expect(container.querySelector('[data-side="left"]')?.textContent).not.toContain('Solte aqui')
  })

  it('sem arraste a coluna vazia continua sem desenho', async () => {
    localStorage.setItem(
      'eclipse.panelLayout',
      JSON.stringify({ left: [], right: ['tasks', 'running', 'subtasks', 'shortcuts', 'brain'] }),
    )
    const { container } = await renderApp()
    expect(container.querySelector('[data-side="left"]')).toBeNull()
    expect(cols(container).className).toContain('no-left')
  })
})

describe('blocos das colunas móveis', () => {
  it('começa com o padrão: Tarefas e Seguindo à esquerda, o resto à direita', async () => {
    await renderApp()
    expect(['tasks', 'running', 'subtasks', 'shortcuts', 'brain'].map(sideOf)).toEqual([
      'left',
      'left',
      'right',
      'right',
      'right',
    ])
  })

  it('pelo menu, Subtarefas vai para a esquerda e o layout é salvo', async () => {
    await renderApp()
    pick('Subtarefas', 'Mover para a esquerda')
    expect(sideOf('subtasks')).toBe('left')
    expect(saved()).toEqual({
      left: ['tasks', 'running', 'subtasks'],
      right: ['shortcuts', 'brain', 'github'],
    })
    // O foco volta ao botão Mover do bloco, que mudou de coluna.
    expect(document.activeElement).toBe(mover('Subtarefas'))
  })

  it('Tarefas vai para a direita e o item do menu passa a oferecer a volta', async () => {
    await renderApp()
    pick('Tarefas', 'Mover para a direita')
    expect(sideOf('tasks')).toBe('right')
    fireEvent.click(mover('Tarefas'))
    expect(screen.getByRole('menuitem', { name: /^Mover para a esquerda/ })).toBeTruthy()
  })

  it('Subir e Descer mudam a ordem; no limite ficam desabilitados com o motivo', async () => {
    await renderApp()
    fireEvent.click(mover('Tarefas'))
    const up = screen.getByRole('menuitem', { name: 'Subir' })
    expect(up.getAttribute('aria-disabled')).toBe('true')
    expect(document.getElementById(up.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      'Já é o primeiro da coluna',
    )
    fireEvent.click(up)
    expect(saved()).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: /^Descer/ }))
    expect(saved().left).toEqual(['running', 'tasks'])
  })

  it('teclado: setas percorrem os itens e Esc fecha devolvendo o foco', async () => {
    await renderApp()
    const btn = mover('Atalhos')
    btn.focus()
    fireEvent.click(btn)
    const items = screen.getAllByRole('menuitem')
    expect(document.activeElement).toBe(items[0])
    const menu = screen.getByRole('menu', { name: 'Mover Atalhos' })
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(items[1])
    fireEvent.keyDown(menu, { key: 'End' })
    expect(document.activeElement).toBe(items[2])
    fireEvent.keyDown(menu, { key: 'Escape' })
    expect(screen.queryByRole('menu', { name: 'Mover Atalhos' })).toBeNull()
    expect(document.activeElement).toBe(btn)
  })

  it('coluna sem bloco some (a classe no-left reduz a largura dela a zero no CSS)', async () => {
    const utils = await renderApp()
    pick('Tarefas', 'Mover para a direita')
    pick('Seguindo', 'Mover para a direita')
    expect(cols(utils.container).className).toContain('no-left')
    expect(utils.container.querySelector('[data-side="left"]')).toBeNull()
    expect(utils.container.querySelector('[data-side="right"]')).not.toBeNull()
    pick('Tarefas', 'Mover para a esquerda')
    expect(cols(utils.container).className).not.toContain('no-left')
  })

  it('recolher continua funcionando em Tarefas e Subtarefas', async () => {
    await renderApp()
    const tasksHead = within(screen.getByTestId('panel-tasks')).getByRole('button', {
      name: /^Tarefas/,
    })
    fireEvent.click(tasksHead)
    expect(tasksHead.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByTestId('task-t1')).toBeNull()
    fireEvent.click(tasksHead)
    expect(screen.getByTestId('task-t1')).toBeTruthy()
    pick('Subtarefas', 'Mover para a esquerda')
    const head = within(screen.getByTestId('panel-subtasks')).getByRole('button', {
      name: /^Subtarefas/,
    })
    expect(head.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(head)
    expect(head.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByTestId('subtask-bar')).toBeNull()
  })

  it('o layout volta do localStorage ao remontar', async () => {
    const first = await renderApp()
    pick('Subtarefas', 'Mover para a esquerda')
    first.unmount()
    await renderApp()
    expect(sideOf('subtasks')).toBe('left')
  })

  it('lixo salvo volta ao padrão', async () => {
    localStorage.setItem('eclipse.panelLayout', '{"left":"x","right":[1,"zzz"]}')
    await renderApp()
    expect(sideOf('tasks')).toBe('left')
    expect(sideOf('subtasks')).toBe('right')
  })

  it('celular ignora o layout salvo: abas Tarefas e Subtarefas seguem funcionando', async () => {
    localStorage.setItem(
      'eclipse.panelLayout',
      JSON.stringify({ left: ['subtasks'], right: ['tasks', 'running', 'shortcuts', 'brain'] }),
    )
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia
    const utils = await renderApp()
    expect(sideOf('tasks')).toBe('left')
    expect(sideOf('subtasks')).toBe('right')
    expect(cols(utils.container).dataset.col).toBe('tasks')
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Colunas' })).getByRole('button', {
        name: 'Subtarefas',
      }),
    )
    expect(cols(utils.container).dataset.col).toBe('subtasks')
  })

  it('celular: sem menu Mover, e recolher Tarefas mantém o cabeçalho para reabrir', async () => {
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia
    await renderApp()
    expect(screen.queryByRole('button', { name: /^Mover o bloco/ })).toBeNull()
    const head = within(screen.getByTestId('panel-tasks')).getByRole('button', { name: /^Tarefas/ })
    fireEvent.click(head)
    expect(head.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(head)
    expect(head.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByTestId('task-t1')).toBeTruthy()
  })

  it('Tarefas à direita: Configurações e Time marcam a classe e a lista continua clicável', async () => {
    const utils = await renderApp()
    pick('Tarefas', 'Mover para a direita')
    expect(cols(utils.container).className).toContain('tasks-right')
    expect(utils.container.querySelector('[data-side="right"]')?.className).toContain('has-tasks')
    expect(utils.container.querySelector('[data-side="left"]')?.className).not.toContain(
      'has-tasks',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Configurações' }))
    expect(screen.getByRole('main', { name: 'Configurações' })).toBeTruthy()
    expect(cols(utils.container).className).toContain('settings-open')
    fireEvent.click(screen.getByTestId('task-t1'))
    expect(screen.queryByRole('main', { name: 'Configurações' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Time' }))
    expect(cols(utils.container).className).toContain('team-open')
    expect(screen.getByTestId('task-t1')).toBeTruthy()
  })

  it('mover blocos de lado não recria o terminal do Líder', async () => {
    await renderApp()
    await screen.findByTestId('panel-tasks')
    await waitFor(() => expect(created.n).toBeGreaterThan(0))
    const before = created.n
    pick('Subtarefas', 'Mover para a esquerda')
    pick('Tarefas', 'Mover para a direita')
    pick('Atalhos', 'Descer')
    expect(created.n).toBe(before)
  })

  it('alça de altura: último da coluna cresce para cima; os outros, para baixo', async () => {
    await renderApp()
    const handle = (id: string) =>
      within(screen.getByTestId(`panel-${id}`)).getByRole('separator', { name: /^Altura do bloco/ })
    // Atalhos está no meio da coluna direita: alça na base, depois do corpo.
    const sc = handle('shortcuts')
    expect(sc.className).toContain('bottom')
    expect(sc.previousElementSibling?.className).toContain('side-body')
    const before = Number(sc.getAttribute('aria-valuenow'))
    fireEvent.keyDown(sc, { key: 'ArrowDown' })
    expect(Number(sc.getAttribute('aria-valuenow'))).toBeGreaterThan(before)
    // Seguindo é o último da esquerda: alça no topo, seta para cima cresce.
    const run = handle('running')
    expect(run.className).not.toContain('bottom')
    const b2 = Number(run.getAttribute('aria-valuenow'))
    fireEvent.keyDown(run, { key: 'ArrowUp' })
    expect(Number(run.getAttribute('aria-valuenow'))).toBeGreaterThan(b2)
  })

  it('Cérebro não tem alça de altura', async () => {
    await renderApp()
    expect(
      within(screen.getByTestId('panel-brain')).queryByRole('separator', { name: /^Altura/ }),
    ).toBeNull()
  })

  it('o menu Mover fecha ao rolar e liga o botão ao menu por aria-controls', async () => {
    await renderApp()
    const btn = mover('Atalhos')
    fireEvent.click(btn)
    const menu = screen.getByRole('menu', { name: 'Mover Atalhos' })
    expect(btn.getAttribute('aria-controls')).toBe(menu.id)
    // Rolagem de fora da coluna (o chat do Líder descendo) não fecha o menu.
    fireEvent.scroll(screen.getByTestId('panel-tasks'))
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.scroll(btn.closest('.col')!)
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(btn)
    fireEvent.resize(window)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('o botão Mover tem dica própria "Mover bloco"', async () => {
    await renderApp()
    fireEvent.mouseEnter(mover('Atalhos'))
    expect(screen.getByRole('tooltip').textContent).toBe('Mover bloco')
  })
})

describe('tela fixa', () => {
  // jsdom não mede layout: confere a regra que impede o documento de rolar.
  // Causa do bug: o .sr-only é absolute e, sem ancestral posicionado, escapava do overflow das listas e
  // esticava o documento (scrollHeight maior que a janela); um focus() então rolava a titlebar para fora.
  it('o .app é o bloco de contenção e corta o que passa dele (overflow: clip)', () => {
    const css = readFileSync(join(__dirname, 'styles.css'), 'utf8')
    const base = css.match(/\n\.app \{([^}]*)\}/)?.[1] ?? ''
    expect(base).toMatch(/position:\s*relative/)
    expect(base).toMatch(/overflow:\s*clip/)
  })
})
