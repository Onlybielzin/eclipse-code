// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ActivityPayload, LeaderActivityEvent } from '@shared/domain'
import { AppStore } from '../store/appStore'
import { StoreProvider } from '../store/context'
import { FakeApi, makeSubtask, mockupData, type FakeData } from '../test/fakeApi'
import { clockHM } from '../store/format'
import { LeaderChat } from './LeaderChat'

afterEach(cleanup)

// O jsdom nao implementa File.arrayBuffer; o Chromium do app implementa.
File.prototype.arrayBuffer ??= function (this: File) {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(this)
  })
}

const ev = (id: number, payload: ActivityPayload): LeaderActivityEvent => ({
  id,
  taskId: 't1',
  sessionId: 'ls',
  turnId: 'lt',
  at: Date.UTC(2026, 11, 9, 12, 0, id),
  payload,
})
const prompt = (id: number, text: string) => ev(id, { kind: 'prompt', text })
const text = (id: number, t: string) => ev(id, { kind: 'text', text: t })
const end = (id: number) => ev(id, { kind: 'turn_end', stopReason: 'end_turn', error: null })

async function open(events: LeaderActivityEvent[], extra: Partial<FakeData> = {}) {
  const api = new FakeApi({ ...mockupData(), leaderActivity: events, ...extra })
  const store = new AppStore(api)
  await store.start()
  await store.openProject('p1')
  const task = store.getState().tasks.find((t) => t.id === 't1')!
  render(
    <StoreProvider store={store}>
      <LeaderChat task={task} />
    </StoreProvider>,
  )
  return { api, store }
}

const fromTerminal = (e: LeaderActivityEvent): LeaderActivityEvent => ({
  ...e,
  payload: { ...e.payload, origin: 'terminal' },
})

const box = () => screen.getByRole('combobox', { name: 'Escreva para o Líder' })

describe('LeaderChat: listra', () => {
  it('cada mensagem do Líder e do usuário mostra o nome e a hora HH:MM', async () => {
    const events = [prompt(1, 'Oi'), text(2, 'Olá, vou começar.'), end(3)]
    await open(events)
    const lead = (await screen.findByText('Olá, vou começar.')).closest('.lc-msg')!
    expect(lead.querySelector('.lc-head b')?.textContent).toBe('Líder')
    expect(lead.querySelector('.lc-time')?.textContent).toBe(clockHM(events[1]!.at))
    expect(lead.querySelector('.lc-time')?.textContent).toMatch(/^\d{2}:\d{2}$/)
    const you = screen.getByText('Oi').closest('.lc-you')!
    expect(you.querySelector('.lc-head b')?.textContent).toBe('Você')
    expect(you.querySelector('.lc-time')?.textContent).toBe(clockHM(events[0]!.at))
  })

  it('a mensagem do usuário fica do lado direito, sem marcador de trilho; a do Líder segue no trilho', async () => {
    await open([prompt(1, 'Oi'), text(2, 'Olá, vou começar.'), end(3)])
    const you = (await screen.findByText('Oi')).closest('.lc-you')!
    expect(you.getAttribute('data-side')).toBe('end')
    expect(you.classList.contains('lc-msg')).toBe(false)
    expect(you.querySelector('.lc-time')?.closest('.lc-head')).not.toBeNull()
    const lead = screen.getByText('Olá, vou começar.').closest('.lc-msg')!
    expect(lead.classList.contains('lc-lead')).toBe(true)
    expect(lead.hasAttribute('data-side')).toBe(false)
  })

  it('cartões de subtarefa seguidos ficam na mesma grade; aviso e ferramenta ficam fora', async () => {
    const card = (id: number, c: string, titulo: string) => [
      ev(id, {
        kind: 'tool_call',
        toolCallId: c,
        title: 'mcp__eclipse__subtarefa_criar',
        toolKind: 'other',
        status: 'completed',
        input: { papel: 'Dev', titulo, instrucoes: 'x' },
      }),
    ]
    await open([
      text(1, 'Plano'),
      ...card(2, 'a', 'Parte A'),
      ...card(3, 'b', 'Parte B'),
      text(4, 'Depois'),
      ...card(5, 'c', 'Parte C'),
      end(6),
    ])
    const grids = await screen
      .findAllByTestId('mcp-subtask')
      .then(() => document.querySelectorAll('.lc-cards'))
    expect(grids).toHaveLength(2)
    expect(grids[0]!.querySelectorAll('[data-testid="mcp-subtask"]')).toHaveLength(2)
    expect(grids[1]!.querySelectorAll('[data-testid="mcp-subtask"]')).toHaveLength(1)
  })

  it('conversa vazia não desenha o trilho', async () => {
    await open([])
    expect(await screen.findByText('O Líder ainda não começou.')).toBeTruthy()
    expect(document.querySelector('.lc-col')?.getAttribute('data-rail')).toBe('false')
  })
})

describe('LeaderChat: conversa', () => {
  it('mostra o prompt do usuário, o aviso [eclipse] e o texto do Líder', async () => {
    await open([
      prompt(1, 'Quero filtrar por categoria.'),
      prompt(2, '[eclipse] Dev entregou a parte 1.'),
      text(3, 'Vou ler o **código** antes.\n\n- item um\n- item `dois`'),
      end(4),
    ])
    expect(await screen.findByText('Quero filtrar por categoria.')).toBeTruthy()
    const notice = screen.getByText('Dev entregou a parte 1.')
    expect(notice.closest('[data-kind="notice"]')).toBeTruthy()
    expect(screen.queryByText(/\[eclipse\]/)).toBeNull()
    expect(screen.getByText('código').tagName).toBe('STRONG')
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByText('dois').tagName).toBe('CODE')
  })

  it('trecho feito no terminal começa com a divisória "Feito no terminal", uma vez só', async () => {
    await open([
      prompt(1, 'pelo chat'),
      text(2, 'resposta no chat'),
      end(3),
      fromTerminal(prompt(4, 'pelo terminal')),
      fromTerminal(text(5, 'resposta do terminal')),
      fromTerminal(end(6)),
      prompt(7, 'de volta ao chat'),
    ])
    expect(await screen.findByText('pelo terminal')).toBeTruthy()
    const dividers = screen.getAllByText('Feito no terminal')
    expect(dividers).toHaveLength(1)
    const order = [
      screen.getByText('resposta no chat'),
      dividers[0]!,
      screen.getByText('pelo terminal'),
      screen.getByText('de volta ao chat'),
    ]
    for (let i = 1; i < order.length; i += 1) {
      expect(
        order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    }
  })

  it('recolhe a ferramenta comum e abre a saída com clique', async () => {
    await open([
      prompt(1, 'rode'),
      ev(2, {
        kind: 'tool_call',
        toolCallId: 'c1',
        title: 'pnpm test',
        toolKind: 'execute',
        status: 'completed',
        input: { command: 'pnpm test' },
      }),
      ev(3, { kind: 'tool_result', toolCallId: 'c1', status: 'completed', output: '14 passaram' }),
      end(4),
    ])
    const row = await screen.findByRole('button', { name: /pnpm test/ })
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('14 passaram')).toBeNull()
    fireEvent.click(row)
    expect(screen.getByText('14 passaram')).toBeTruthy()
  })

  it('subtarefa_criar vira cartão com o estado atual da subtarefa', async () => {
    const data = mockupData()
    data.subtasks = [
      ...data.subtasks,
      makeSubtask('n1', 't1', { title: 'Filtro por categoria', state: 'completed' }),
    ]
    await open(
      [
        prompt(1, 'planeje'),
        ev(2, {
          kind: 'tool_call',
          toolCallId: 'c1',
          title: 'mcp__eclipse__subtarefa_criar',
          toolKind: 'other',
          status: 'completed',
          input: { papel: 'Dev', titulo: 'Filtro por categoria', instrucoes: 'faça' },
        }),
        end(3),
      ],
      { subtasks: data.subtasks },
    )
    const card = await screen.findByTestId('mcp-subtask')
    const n = data.subtasks.filter((s) => s.taskId === 't1').length
    expect(card.querySelector('.lc-role')?.textContent).toBe('Dev')
    expect(card.querySelector('.lc-part')?.textContent).toBe(`Parte ${n}`)
    expect(card.querySelector('.lc-card-title')?.textContent).toBe('Filtro por categoria')
    expect(card.textContent).toContain('pronto')
  })

  const call = (
    id: number,
    callId: string,
    titulo: string,
    status: 'completed' | 'failed' = 'completed',
  ) =>
    ev(id, {
      kind: 'tool_call',
      toolCallId: callId,
      title: 'mcp__eclipse__subtarefa_criar',
      toolKind: 'other',
      status,
      input: { papel: 'Dev', titulo, instrucoes: 'x' },
    })
  const result = (
    id: number,
    callId: string,
    output: string,
    status: 'completed' | 'failed' = 'completed',
  ) => ev(id, { kind: 'tool_result', toolCallId: callId, status, output })

  it('acha a subtarefa pelo id do resultado, só na tarefa atual', async () => {
    const data = mockupData()
    const mk = (id: string, taskId: string, state: 'completed' | 'failed', at: number) =>
      makeSubtask(id, taskId, { title: 'Mesmo título', state, createdAt: at })
    await open(
      [
        call(1, 'c1', 'Mesmo título'),
        result(2, 'c1', JSON.stringify({ id: 'mine-2', titulo: 'Mesmo título', papel: 'Dev' })),
        end(3),
      ],
      {
        subtasks: [
          ...data.subtasks,
          mk('other-1', 't2', 'failed', 1),
          mk('mine-2', 't1', 'completed', Date.UTC(2030, 0, 1)),
        ],
      },
    )
    const card = await screen.findByTestId('mcp-subtask')
    expect(card.textContent).toContain('pronto')
    expect(card.textContent).not.toContain('falhou')
    const n = data.subtasks.filter((s) => s.taskId === 't1').length + 1
    expect(card.querySelector('.lc-part')?.textContent).toBe(`Parte ${n}`)
  })

  it('chamada que falhou mostra "não abriu" e não consome número', async () => {
    const data = mockupData()
    const mine = data.subtasks.filter((s) => s.taskId === 't1').length
    await open(
      [
        call(1, 'c1', 'Quebrou', 'failed'),
        result(2, 'c1', 'not_found: papel inexistente', 'failed'),
        call(3, 'c2', 'Deu certo'),
        result(4, 'c2', 'Subtarefa ok-1 criada para Dev'),
        end(5),
      ],
      {
        subtasks: [
          ...data.subtasks,
          makeSubtask('ok-1', 't1', { title: 'Deu certo', createdAt: Date.UTC(2030, 0, 1) }),
        ],
      },
    )
    const cards = await screen.findAllByTestId('mcp-subtask')
    expect(cards[0]!.textContent).toContain('não abriu')
    expect(cards[1]!.querySelector('.lc-part')?.textContent).toBe(`Parte ${mine + 1}`)
  })

  // Payloads reais gravados em leader_activity: o tool_call vem com input vazio.
  const real = (id: number, callId: string, name: string) =>
    ev(id, {
      kind: 'tool_call',
      toolCallId: callId,
      title: `mcp__eclipse__${name}`,
      toolKind: 'other',
      status: 'pending',
      input: {},
    })
  const realOut = (id: number, callId: string, output: string) =>
    ev(id, { kind: 'tool_result', toolCallId: callId, status: 'completed', output })
  const SUB = 'f59f6631-0000-4000-8000-000000000001'

  it('subtarefa_criar com input vazio lê id, titulo e papel do resultado e mostra um só ícone', async () => {
    const data = mockupData()
    await open(
      [
        real(1, 'toolu_018B', 'subtarefa_criar'),
        realOut(
          2,
          'toolu_018B',
          JSON.stringify({
            id: SUB,
            titulo: 'Criar src/calc.js e src/calc.test.js',
            papel: 'Dev',
            estado: 'na fila',
            resumo: null,
            origem: [],
          }),
        ),
        end(3),
      ],
      {
        subtasks: [
          ...data.subtasks,
          makeSubtask(SUB, 't1', {
            title: 'Criar src/calc.js e src/calc.test.js',
            state: 'submitted',
          }),
        ],
      },
    )
    const card = await screen.findByTestId('mcp-subtask')
    expect(card.querySelector('.lc-role')?.textContent).toBe('Dev')
    expect(card.querySelector('.lc-card-title')?.textContent).toBe(
      'Criar src/calc.js e src/calc.test.js',
    )
    expect(card.textContent).not.toContain('sem título')
    const badge = card.querySelector('.lc-card-state')!
    expect(badge.textContent?.trim()).toBe('na fila')
    expect(badge.querySelectorAll('.ic')).toHaveLength(1)
    expect(badge.classList.contains('st-submitted')).toBe(false)
  })

  it('subtarefa_criar sem resultado ainda mostra "Abrindo uma parte..."', async () => {
    await open([real(1, 'c1', 'subtarefa_criar')])
    const card = await screen.findByTestId('mcp-subtask')
    expect(card.textContent).toContain('Abrindo uma parte...')
    expect(card.textContent).not.toContain('sem título')
  })

  it('subtarefas_esperar vira linha curta com o resultado resumido, sem o nome técnico', async () => {
    await open([
      real(1, 'c1', 'subtarefas_esperar'),
      realOut(
        2,
        'c1',
        JSON.stringify({ prazo_acabou: false, subtarefas: [{ id: SUB, estado: 'pronto' }] }),
      ),
      end(3),
    ])
    const row = await screen.findByRole('button', { name: /Esperou os membros/ })
    expect(row.textContent).toContain('1 pronta')
    expect(screen.queryByText(/subtarefas_esperar/)).toBeNull()
    expect(row.getAttribute('aria-expanded')).toBe('false')
  })

  it.each([
    ['subtarefas_ver', 'Consultou as subtarefas'],
    ['tarefa_renomear', 'Renomeou a tarefa'],
    ['avisar', 'Avisou você'],
    ['pergunta_repassar', 'Perguntou a você'],
    ['tarefa_iniciar', 'Iniciou outra tarefa'],
  ])('%s vira a linha "%s"', async (name, label) => {
    await open([real(1, 'c1', name), end(2)])
    expect(await screen.findByRole('button', { name: new RegExp(label) })).toBeTruthy()
    expect(screen.queryByText(new RegExp(name))).toBeNull()
  })

  it('subtarefa_responder e subtarefa_cancelar citam o número da parte', async () => {
    const data = mockupData()
    const n = data.subtasks.filter((s) => s.taskId === 't1').length + 1
    await open(
      [
        real(1, 'c1', 'subtarefa_responder'),
        realOut(
          2,
          'c1',
          JSON.stringify({ id: SUB, titulo: 'x', papel: 'Dev', estado: 'trabalhando' }),
        ),
        real(3, 'c2', 'subtarefa_cancelar'),
        realOut(
          4,
          'c2',
          JSON.stringify({ id: SUB, titulo: 'x', papel: 'Dev', estado: 'cancelada' }),
        ),
        end(5),
      ],
      { subtasks: [...data.subtasks, makeSubtask(SUB, 't1', { title: 'x' })] },
    )
    expect(
      await screen.findByRole('button', { name: new RegExp(`Respondeu a parte ${n}`) }),
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: new RegExp(`Cancelou a parte ${n}`) })).toBeTruthy()
  })

  it('tarefa_concluir vira cartão "Concluiu a tarefa"', async () => {
    await open([real(1, 'c1', 'tarefa_concluir'), end(2)])
    expect((await screen.findByTestId('mcp-done')).textContent).toContain('Concluiu a tarefa')
  })

  it('ToolSearch com título "Tool: mcp__..." vira linha curta', async () => {
    await open([
      ev(1, {
        kind: 'tool_call',
        toolCallId: 'c1',
        title: 'Tool: mcp__eclipse__subtarefa_criar, mcp__eclipse__avisar',
        toolKind: 'other',
        status: 'completed',
        input: {},
      }),
      end(2),
    ])
    const row = await screen.findByRole('button', { name: /Carregou ferramentas/ })
    expect(row.textContent).not.toContain('mcp__')
  })

  it('turn_end com erro e com app_restarted viram linhas legíveis', async () => {
    await open([
      prompt(1, 'a'),
      ev(2, {
        kind: 'turn_end',
        stopReason: null,
        error: { code: 'app_restarted', message: 'x' },
      }),
      prompt(3, 'b'),
      ev(4, {
        kind: 'turn_end',
        stopReason: null,
        error: { code: 'process_exited', message: 'o processo caiu' },
      }),
    ])
    expect(await screen.findByText('O app reiniciou durante este turno.')).toBeTruthy()
    expect(screen.getByText(/o processo caiu/)).toBeTruthy()
  })

  it('mostra carregando, conversa vazia e erro com Tentar de novo', async () => {
    const { api } = await open([])
    expect(await screen.findByText('O Líder ainda não começou.')).toBeTruthy()
    cleanup()

    const bad = new FakeApi(mockupData())
    bad.overrides.set('leader.activity', () => ({
      ok: false,
      error: { code: 'internal', message: 'falhou' },
    }))
    const store = new AppStore(bad)
    await store.start()
    await store.openProject('p1')
    render(
      <StoreProvider store={store}>
        <LeaderChat task={store.getState().tasks[0]!} />
      </StoreProvider>,
    )
    expect(screen.getByText('Carregando a conversa...')).toBeTruthy()
    const retry = await screen.findByRole('button', { name: 'Tentar de novo' })
    bad.overrides.delete('leader.activity')
    fireEvent.click(retry)
    expect(await screen.findByText('O Líder ainda não começou.')).toBeTruthy()
    expect(api.callsTo('leader.activity').length).toBeGreaterThan(0)
  })
})

describe('LeaderChat: caixa de escrever', () => {
  it('Enter envia; Shift+Enter não envia', async () => {
    const { api } = await open([])
    await screen.findByText('O Líder ainda não começou.')
    fireEvent.change(box(), { target: { value: 'olá' } })
    fireEvent.keyDown(box(), { key: 'Enter', shiftKey: true })
    expect(api.callsTo('leader.send')).toHaveLength(0)
    fireEvent.keyDown(box(), { key: 'Enter' })
    await waitFor(() =>
      expect(api.callsTo('leader.send')).toEqual([{ taskId: 't1', text: 'olá', attachments: [] }]),
    )
    await waitFor(() => expect((box() as HTMLTextAreaElement).value).toBe(''))
  })

  it('anexo aparece, pode ser removido e vai no envio', async () => {
    const { api } = await open([])
    await screen.findByText('O Líder ainda não começou.')
    const input = screen.getByLabelText('Escolher arquivos', { selector: 'input' })
    const file = new File(['abc'], 'nota.txt', { type: 'text/plain' })
    fireEvent.change(input, { target: { files: [file] } })
    expect(screen.getByText('nota.txt')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remover nota.txt' }))
    expect(screen.queryByText('nota.txt')).toBeNull()
    fireEvent.change(input, { target: { files: [file] } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }))
    await waitFor(() => expect(api.callsTo('leader.send')).toHaveLength(1))
    expect(
      (api.callsTo('leader.send')[0] as { attachments: { name: string }[] }).attachments[0]?.name,
    ).toBe('nota.txt')
  })

  it('erro do envio aparece embaixo da caixa, sem alert', async () => {
    const { api } = await open([])
    await screen.findByText('O Líder ainda não começou.')
    api.overrides.set('leader.send', () => ({
      ok: false,
      error: { code: 'invalid_input', message: 'o anexo "g.bin" passa de 10 MB' },
    }))
    fireEvent.change(box(), { target: { value: 'x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }))
    expect((await screen.findByRole('alert')).textContent).toContain('passa de 10 MB')
    expect((box() as HTMLTextAreaElement).value).toBe('x')
  })

  it('Parar só aparece trabalhando e chama leader.cancel', async () => {
    const { api } = await open([prompt(1, 'faça'), end(2)])
    await screen.findByText('faça')
    expect(screen.queryByRole('button', { name: 'Parar' })).toBeNull()
    act(() => api.emitDomain({ type: 'leader_activity.appended', events: [prompt(3, 'de novo')] }))
    const stop = await screen.findByRole('button', { name: 'Parar' })
    // Parar fica dentro da caixa de escrever, ao lado de Enviar.
    expect(stop.closest('.lc-box')).toBeTruthy()
    fireEvent.click(stop)
    await waitFor(() => expect(api.callsTo('leader.cancel')).toEqual([{ taskId: 't1' }]))
    expect(screen.getByText(/Trabalhando há/)).toBeTruthy()
  })

  describe('fila vinda do main', () => {
    const item = (id: number, text: string) => ({ id, text, attachments: [], createdAt: id })
    const withQueue = async (events: LeaderActivityEvent[], list = [item(7, 'e também isto')]) => {
      let queue = list
      const probe = new FakeApi({ ...mockupData(), leaderActivity: events })
      probe.overrides.set('leader.queue', () => ({ ok: true, value: queue }))
      const store = new AppStore(probe)
      await store.start()
      await store.openProject('p1')
      const task = store.getState().tasks.find((t) => t.id === 't1')!
      render(
        <StoreProvider store={store}>
          <LeaderChat task={task} />
        </StoreProvider>,
      )
      await screen.findByText('Na fila')
      return { api: probe, setQueue: (next: typeof list) => (queue = next) }
    }

    it('mostra a fila do main com Editar e Excluir; Parar e enviar só com o Líder trabalhando', async () => {
      await withQueue([prompt(1, 'faça'), end(2)])
      expect(screen.getByRole('button', { name: 'Editar mensagem' })).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Excluir mensagem' })).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Parar e enviar' })).toBeNull()
      cleanup()
      const { api } = await withQueue([prompt(1, 'faça')])
      fireEvent.click(screen.getByRole('button', { name: 'Parar e enviar' }))
      await waitFor(() => expect(api.callsTo('leader.queueSendNow')).toEqual([{ taskId: 't1' }]))
    })

    it('Esc na caixa, com o Líder trabalhando e fila com item, para e envia a fila', async () => {
      const { api } = await withQueue([prompt(1, 'faça')])
      const hit = fireEvent.keyDown(box(), { key: 'Escape' })
      expect(hit).toBe(false) // preventDefault chamado
      await waitFor(() => expect(api.callsTo('leader.queueSendNow')).toEqual([{ taskId: 't1' }]))
      expect(api.callsTo('leader.cancel')).toEqual([])
    })

    it('Esc na caixa, trabalhando e com a fila vazia, só para o Líder', async () => {
      const { api } = await open([prompt(1, 'faça')])
      await screen.findByRole('button', { name: 'Parar' })
      expect(fireEvent.keyDown(box(), { key: 'Escape' })).toBe(false)
      await waitFor(() => expect(api.callsTo('leader.cancel')).toEqual([{ taskId: 't1' }]))
      expect(api.callsTo('leader.queueSendNow')).toEqual([])
    })

    it('Esc na caixa com o Líder parado não faz nada nem barra outros atalhos', async () => {
      const { api } = await open([prompt(1, 'faça'), end(2)])
      await screen.findByText('faça')
      expect(fireEvent.keyDown(box(), { key: 'Escape' })).toBe(true)
      expect(api.callsTo('leader.cancel')).toEqual([])
      expect(api.callsTo('leader.queueSendNow')).toEqual([])
    })

    it('Esc com o menu "/" aberto só fecha o menu, mesmo trabalhando', async () => {
      const probe = new FakeApi({ ...mockupData(), leaderActivity: [prompt(1, 'faça')] })
      probe.overrides.set('leader.commands', () => ({
        ok: true,
        value: [{ name: 'compact', description: 'Resume a conversa' }],
      }))
      probe.overrides.set('leader.queue', () => ({
        ok: true,
        value: [item(7, 'e também isto')],
      }))
      const store = new AppStore(probe)
      await store.start()
      await store.openProject('p1')
      render(
        <StoreProvider store={store}>
          <LeaderChat task={store.getState().tasks[0]!} />
        </StoreProvider>,
      )
      await screen.findByText('Na fila')
      await waitFor(() => expect(probe.callsTo('leader.commands').length).toBeGreaterThan(0))
      fireEvent.change(box(), { target: { value: '/' } })
      await screen.findAllByRole('option')
      fireEvent.keyDown(box(), { key: 'Escape' })
      expect(screen.queryByRole('listbox')).toBeNull()
      expect(probe.callsTo('leader.queueSendNow')).toEqual([])
      expect(probe.callsTo('leader.cancel')).toEqual([])
    })

    it('Enter salva a edição, Esc cancela e o evento recarrega a fila', async () => {
      const { api, setQueue } = await withQueue([prompt(1, 'faça')])
      fireEvent.click(screen.getByRole('button', { name: 'Editar mensagem' }))
      const area = screen.getByRole('textbox', { name: 'Editar mensagem na fila' })
      fireEvent.keyDown(area, { key: 'Escape' })
      expect(screen.queryByRole('textbox', { name: 'Editar mensagem na fila' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Editar mensagem' }))
      const again = screen.getByRole('textbox', { name: 'Editar mensagem na fila' })
      fireEvent.change(again, { target: { value: 'texto novo' } })
      fireEvent.keyDown(again, { key: 'Enter', shiftKey: true })
      expect(api.callsTo('leader.queueEdit')).toEqual([])
      fireEvent.keyDown(again, { key: 'Enter' })
      await waitFor(() =>
        expect(api.callsTo('leader.queueEdit')).toEqual([
          { taskId: 't1', id: 7, text: 'texto novo' },
        ]),
      )
      setQueue([])
      act(() => api.emit('leader.queue', { taskId: 't1' }))
      await waitFor(() => expect(document.querySelector('[data-kind="queued"]')).toBeNull())
    })

    it('conflito na edição aparece como erro do chat e o item sai na recarga', async () => {
      const { api, setQueue } = await withQueue([prompt(1, 'faça')])
      api.overrides.set('leader.queueEdit', () => ({
        ok: false,
        error: { code: 'conflict', message: 'A mensagem já foi enviada ao Líder.' },
      }))
      setQueue([])
      fireEvent.click(screen.getByRole('button', { name: 'Editar mensagem' }))
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Editar mensagem na fila' }), {
        key: 'Enter',
      })
      expect((await screen.findByRole('alert')).textContent).toContain('já foi enviada ao Líder')
      await waitFor(() => expect(document.querySelector('[data-kind="queued"]')).toBeNull())
    })

    it('item em edição que entra no lote do Líder some com aviso no erro do chat', async () => {
      const { api, setQueue } = await withQueue([prompt(1, 'faça')])
      fireEvent.click(screen.getByRole('button', { name: 'Editar mensagem' }))
      expect(screen.queryByRole('alert')).toBeNull()
      setQueue([])
      act(() => api.emit('leader.queue', { taskId: 't1' }))
      expect((await screen.findByRole('alert')).textContent).toContain(
        'A mensagem já foi enviada ao Líder.',
      )
      expect(document.querySelector('[data-kind="queued"]')).toBeNull()
      expect(document.activeElement).toBe(box())
    })

    it('sem edição aberta, o item sair da fila não gera aviso', async () => {
      const { api, setQueue } = await withQueue([prompt(1, 'faça')])
      setQueue([])
      act(() => api.emit('leader.queue', { taskId: 't1' }))
      await waitFor(() => expect(document.querySelector('[data-kind="queued"]')).toBeNull())
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it('Esc na edição devolve o foco ao botão Editar mensagem', async () => {
      await withQueue([prompt(1, 'faça')])
      fireEvent.click(screen.getByRole('button', { name: 'Editar mensagem' }))
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Editar mensagem na fila' }), {
        key: 'Escape',
      })
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Editar mensagem' }))
    })

    it('cancelar a exclusão devolve o foco ao botão Excluir mensagem', async () => {
      await withQueue([prompt(1, 'faça')])
      fireEvent.click(screen.getByRole('button', { name: 'Excluir mensagem' }))
      fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Excluir mensagem' }))
    })

    it('excluir de fato manda o foco para a caixa do chat', async () => {
      const { api, setQueue } = await withQueue([prompt(1, 'faça')])
      fireEvent.click(screen.getByRole('button', { name: 'Excluir mensagem' }))
      setQueue([])
      fireEvent.click(screen.getByRole('button', { name: 'Excluir' }))
      act(() => api.emit('leader.queue', { taskId: 't1' }))
      await waitFor(() => expect(document.querySelector('[data-kind="queued"]')).toBeNull())
      expect(document.activeElement).toBe(box())
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it('Excluir pede confirmação nomeando o alvo e só então chama o main', async () => {
      const { api } = await withQueue([prompt(1, 'faça')])
      fireEvent.click(screen.getByRole('button', { name: 'Excluir mensagem' }))
      expect(screen.getByText('Excluir esta mensagem da fila? Ela não vai ao Líder.')).toBeTruthy()
      expect(api.callsTo('leader.queueDelete')).toEqual([])
      fireEvent.click(screen.getByRole('button', { name: 'Excluir' }))
      await waitFor(() =>
        expect(api.callsTo('leader.queueDelete')).toEqual([{ taskId: 't1', id: 7 }]),
      )
    })
  })
})

describe('LeaderChat: contexto', () => {
  it('mostra o uso do contexto e atualiza pelo evento', async () => {
    const { api } = await open([])
    api.overrides.set('leader.context', () => ({ ok: true, value: { used: 45000, size: 200000 } }))
    cleanup()
    const store = new AppStore(api)
    await store.start()
    await store.openProject('p1')
    render(
      <StoreProvider store={store}>
        <LeaderChat task={store.getState().tasks[0]!} />
      </StoreProvider>,
    )
    const meter = await screen.findByRole('meter', { name: 'Uso do contexto' })
    expect(meter.getAttribute('aria-valuenow')).toBe('23')
    expect(meter.getAttribute('aria-valuemin')).toBe('0')
    expect(meter.getAttribute('aria-valuemax')).toBe('100')
    expect(meter.getAttribute('aria-valuetext')).toBe(
      'Contexto: 45\u00a0mil de 200\u00a0mil tokens (23%)',
    )
    expect(meter.getAttribute('data-level')).toBe('ok')
    expect(screen.queryByText('quase cheio')).toBeNull()
    act(() => api.emit('leader.context', { taskId: 't1', used: 190000, size: 200000 }))
    await waitFor(() => expect(meter.getAttribute('aria-valuenow')).toBe('95'))
    expect(meter.getAttribute('aria-valuetext')).toBe(
      'Contexto: 190\u00a0mil de 200\u00a0mil tokens (95%), quase cheio',
    )
    expect(meter.getAttribute('data-level')).toBe('warn')
    expect(screen.getByText('quase cheio')).toBeTruthy()
    fireEvent.focus(meter)
    expect(screen.getByRole('tooltip').textContent).toBe('190\u00a0mil de 200\u00a0mil tokens')
  })

  it('sem valor não mostra a linha', async () => {
    const { api } = await open([])
    await waitFor(() => expect(api.callsTo('leader.context').length).toBeGreaterThan(0))
    expect(screen.queryByRole('meter')).toBeNull()
  })
})

describe('LeaderChat: menu /', () => {
  it('lista os comandos, filtra, escolhe com seta e Enter, fecha com Esc', async () => {
    const { api } = await open([])
    api.overrides.set('leader.commands', () => ({
      ok: true,
      value: [
        { name: 'compact', description: 'Resume a conversa' },
        { name: 'model', description: 'Troca o modelo' },
      ],
    }))
    cleanup()
    const store = new AppStore(api)
    await store.start()
    await store.openProject('p1')
    render(
      <StoreProvider store={store}>
        <LeaderChat task={store.getState().tasks[0]!} />
      </StoreProvider>,
    )
    await screen.findByText('O Líder ainda não começou.')
    await waitFor(() => expect(api.callsTo('leader.commands').length).toBeGreaterThan(0))
    fireEvent.change(box(), { target: { value: '/' } })
    expect(await screen.findAllByRole('option')).toHaveLength(2)
    fireEvent.change(box(), { target: { value: '/mo' } })
    expect(screen.getAllByRole('option')).toHaveLength(1)
    fireEvent.change(box(), { target: { value: '/' } })
    fireEvent.keyDown(box(), { key: 'ArrowDown' })
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect((box() as HTMLTextAreaElement).value).toBe('/model ')
    expect(api.callsTo('leader.send')).toHaveLength(0)
    fireEvent.change(box(), { target: { value: '/' } })
    fireEvent.keyDown(box(), { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('sem comandos o menu não abre', async () => {
    const { api } = await open([])
    api.overrides.set('leader.commands', () => ({ ok: true, value: [] }))
    cleanup()
    const store = new AppStore(api)
    await store.start()
    await store.openProject('p1')
    render(
      <StoreProvider store={store}>
        <LeaderChat task={store.getState().tasks[0]!} />
      </StoreProvider>,
    )
    await screen.findByText('O Líder ainda não começou.')
    fireEvent.change(box(), { target: { value: '/' } })
    expect(screen.queryByRole('listbox')).toBeNull()
  })
})

describe('LeaderChat: foco', () => {
  it('com a aba Líder à vista, a caixa de escrever já fica com o foco', async () => {
    const api = new FakeApi({ ...mockupData(), leaderActivity: [] })
    const store = new AppStore(api)
    await store.start()
    await store.openProject('p1')
    const task = store.getState().tasks.find((t) => t.id === 't1')!
    const { rerender } = render(
      <StoreProvider store={store}>
        <LeaderChat task={task} visible={false} />
      </StoreProvider>,
    )
    expect(document.activeElement).not.toBe(box())
    rerender(
      <StoreProvider store={store}>
        <LeaderChat task={task} visible />
      </StoreProvider>,
    )
    expect(document.activeElement).toBe(box())
  })

  it('anuncia só o fim de cada turno, sem ler o texto ao vivo', async () => {
    const { api } = await open([prompt(1, 'faça'), end(2)])
    await screen.findByText('faça')
    const region = screen.getByTestId('leader-announce')
    expect(region.textContent).toBe('')
    act(() =>
      api.emitDomain({ type: 'leader_activity.appended', events: [text(3, 'pensando alto')] }),
    )
    expect(region.textContent).toBe('')
    act(() => api.emitDomain({ type: 'leader_activity.appended', events: [end(4)] }))
    expect(region.textContent?.trim()).toBe('O Líder terminou de responder.')
  })
})

describe('LeaderChat: colar imagem', () => {
  it('Ctrl+V com imagem vira anexo; colar texto não cria anexo', async () => {
    await open([])
    const shot = new File(['x'], 'image.png', { type: 'image/png' })
    fireEvent.paste(box(), { clipboardData: { files: [shot] } })
    expect(await screen.findByText(/^imagem-colada-\d{6}\.png$/)).toBeTruthy()
    fireEvent.paste(box(), { clipboardData: { files: [] } })
    expect(screen.getAllByText(/^imagem-colada-/)).toHaveLength(1)
  })
})
