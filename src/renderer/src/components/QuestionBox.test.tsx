// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { AppStore } from '../store/appStore'
import { FakeApi, mockupData } from '../test/fakeApi'

afterEach(cleanup)

vi.mock('../terminal/createXterm', () => ({
  createXterm: (container: HTMLElement) => {
    const pre = document.createElement('pre')
    container.appendChild(pre)
    return {
      write: () => undefined,
      onData: () => () => undefined,
      fit: () => ({ cols: 100, rows: 30 }),
      focus: () => undefined,
      dispose: () => pre.remove(),
    }
  },
}))

async function openCard(prompt: string, description: string) {
  const api = new FakeApi(mockupData())
  const base = api.data.questions[0]!
  const first = base.items[0]!
  api.data.questions = [
    {
      ...base,
      items: [
        {
          ...first,
          prompt,
          options: [{ ...first.options[0]!, description }, ...first.options.slice(1)],
        },
      ],
    },
  ]
  render(<App store={new AppStore(api)} />)
  await screen.findByTestId('task-t1')
  fireEvent.click(screen.getByTestId('need-you'))
  const card = await screen.findByTestId('question')
  return card
}

describe('markdown no cartão de pergunta', () => {
  it('renderiza negrito, lista e código no prompt', async () => {
    const card = await openCard('**importante**\n\n- a\n- b\n\nuse `código`', 'x')
    expect(card.querySelector('.q-prompt strong')?.textContent).toBe('importante')
    expect(card.querySelectorAll('.q-prompt ul li')).toHaveLength(2)
    expect(card.querySelector('.q-prompt code')?.textContent).toBe('código')
  })

  it('descrição da opção só tem conteúdo inline dentro do botão', async () => {
    const card = await openCard('Pergunta?', 'veja **negrito** aqui')
    const btn = card.querySelector('.q-opt-d')!.closest('button')!
    expect(within(btn).getByText('negrito').tagName).toBe('STRONG')
    expect(btn.querySelector('p, ul, ol, pre, table, div')).toBeNull()
  })

  it('HTML cru aparece como texto', async () => {
    const card = await openCard('<b>x</b>', '<i>y</i>')
    expect(card.querySelector('.q-prompt b')).toBeNull()
    expect(card.querySelector('.q-opt-d i')).toBeNull()
    expect(card.querySelector('.q-prompt')?.textContent).toBe('<b>x</b>')
  })
})
