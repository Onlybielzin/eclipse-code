// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ActivityEvent, ActivityPayload } from '@shared/domain'
import { makeActivity, makeRole, makeSubtask } from '../test/fakeApi'
import { ActivityView, buildBlocks } from './ActivityView'
import type * as ActivityDiffModule from './activityDiff'
import { diffText } from './activityDiff'

vi.mock('./activityDiff', async () => {
  const m = await vi.importActual<typeof ActivityDiffModule>('./activityDiff')
  return { ...m, diffText: vi.fn(m.diffText) }
})

afterEach(cleanup)

const sub = makeSubtask('m1', 't1', { state: 'working', title: 'Tela de conectar' })
const WT = '/wt/task'

function seq(payloads: ActivityPayload[]): ActivityEvent[] {
  return payloads.map((p, i) => makeActivity(sub, i + 1, p))
}

function call(
  id: string,
  title: string,
  extra: Partial<Extract<ActivityPayload, { kind: 'tool_call' }>> = {},
): ActivityPayload {
  return {
    kind: 'tool_call',
    toolCallId: id,
    title,
    toolKind: 'other',
    status: 'completed',
    input: null,
    ...extra,
  }
}

describe('Atividade com cara de terminal', () => {
  const events = [
    makeActivity(sub, 1, { kind: 'text', text: 'Vou rodar os testes.' }),
    makeActivity(sub, 2, {
      kind: 'tool_call',
      toolCallId: 'c1',
      title: 'Terminal',
      toolKind: 'execute',
      status: 'pending',
      input: {},
    }),
    makeActivity(sub, 3, {
      kind: 'tool_call',
      toolCallId: 'c1',
      title: 'pnpm test',
      toolKind: 'execute',
      status: 'in_progress',
      input: { command: 'pnpm test' },
    }),
    makeActivity(sub, 4, {
      kind: 'tool_result',
      toolCallId: 'c1',
      status: 'completed',
      output: '```\n' + Array.from({ length: 20 }, (_, i) => `linha ${i + 1}`).join('\n') + '\n```',
    }),
  ]

  it('junta pedaços de texto seguidos num bloco só (o main grava em pedaços por tempo)', () => {
    const parts = [
      makeActivity(sub, 1, { kind: 'text', text: 'Não precisa instalar n' }),
      makeActivity(sub, 2, { kind: 'text', text: 'em configurar mais nada.' }),
      makeActivity(sub, 3, { kind: 'thought', text: 'pensando' }),
      makeActivity(sub, 4, { kind: 'text', text: 'Depois.' }),
    ]
    const blocks = buildBlocks(parts)
    expect(blocks).toHaveLength(3)
    const first = blocks[0]
    expect(first?.type === 'event' && first.ev.payload).toEqual({
      kind: 'text',
      text: 'Não precisa instalar nem configurar mais nada.',
    })
    // O evento original da store não muda.
    expect(parts[0]!.payload).toEqual({ kind: 'text', text: 'Não precisa instalar n' })
  })

  it('junta chamada, atualização e resultado da mesma ferramenta num bloco', () => {
    const blocks = buildBlocks(events)
    expect(blocks).toHaveLength(2)
    const tool = blocks[1]
    expect(tool?.type).toBe('tool')
    if (tool?.type !== 'tool') return
    expect(tool.title).toBe('pnpm test')
    expect(tool.status).toBe('completed')
    expect(tool.output?.startsWith('linha 1')).toBe(true)
  })

  it('mostra o comando com selo, as últimas 12 linhas e indica que está trabalhando', () => {
    render(<ActivityView events={events} working />)
    expect(screen.getAllByText('pnpm test').length).toBeGreaterThan(0)
    expect(screen.getByText('mais 8 linhas')).toBeTruthy()
    expect(screen.getByText(/linha 20/)).toBeTruthy()
    expect(screen.queryByText(/linha 1\n/)).toBeNull()
    expect(screen.getAllByText('passou').length).toBeGreaterThan(0)
    expect(screen.getByRole('status').textContent).toContain('trabalhando')
  })
})

describe('Atividade em dois painéis', () => {
  it('mostra o diff de edição com + e −, e o cabeçalho do membro', () => {
    const events = seq([
      { kind: 'prompt', text: 'faça' },
      call('e1', 'Edit', {
        toolKind: 'edit',
        diffs: [
          { path: `${WT}/src/a.ts`, oldText: 'um\ndois\ntres', newText: 'um\nDOIS\nextra\ntres' },
        ],
      }),
    ])
    render(
      <ActivityView
        events={events}
        subtask={sub}
        role={makeRole('dev', 'Dev', { model: 'sonnet' })}
        worktreePath={WT}
      />,
    )
    expect(screen.getByText(/Dev · Tela de conectar/)).toBeTruthy()
    expect(screen.getByText('sonnet')).toBeTruthy()
    expect(screen.getByText('1 arquivo')).toBeTruthy()
    const tree = screen.getByRole('region', { name: 'Arquivos mexidos' })
    expect(within(tree).getByText('src/')).toBeTruthy()
    expect(within(tree).getByText('E')).toBeTruthy()
    expect(within(tree).getByText('+2')).toBeTruthy()
    expect(within(tree).getByText('−1')).toBeTruthy()
  })

  it('arquivo novo aparece como Criou e etiqueta N', () => {
    const events = seq([
      call('n1', 'Write', {
        toolKind: 'edit',
        diffs: [{ path: `${WT}/novo.ts`, oldText: null, newText: 'a\nb' }],
      }),
    ])
    render(<ActivityView events={events} worktreePath={WT} />)
    expect(screen.getByText('Criou')).toBeTruthy()
    const tree = screen.getByRole('region', { name: 'Arquivos mexidos' })
    expect(within(tree).getByText('N')).toBeTruthy()
    expect(within(tree).getByText('novo.ts')).toBeTruthy()
  })

  it('atividade antiga sem diffs não quebra e cai numa linha só', () => {
    const events = seq([
      call('o1', 'Edit src/velho.ts', { toolKind: 'edit', input: { file_path: 'src/velho.ts' } }),
    ])
    render(<ActivityView events={events} worktreePath={WT} />)
    expect(screen.getByText('Edit src/velho.ts')).toBeTruthy()
    expect(screen.getByText('Nenhum arquivo mexido ainda.')).toBeTruthy()
  })

  it('clicar no arquivo da direita mostra o diff dele', () => {
    const events = seq([
      call('e1', 'Edit', {
        toolKind: 'edit',
        diffs: [{ path: `${WT}/src/a.ts`, oldText: 'velha', newText: 'nova' }],
      }),
    ])
    render(<ActivityView events={events} worktreePath={WT} />)
    const tree = screen.getByRole('region', { name: 'Arquivos mexidos' })
    fireEvent.click(within(tree).getByRole('button', { name: /a\.ts/ }))
    expect(screen.getByText('velha')).toBeTruthy()
    expect(screen.getByText('nova')).toBeTruthy()
  })

  it('sem escolha mostra o último arquivo editado; a escolha do usuário fica', () => {
    const events = seq([
      call('e1', 'Edit', {
        toolKind: 'edit',
        diffs: [{ path: `${WT}/a.ts`, oldText: 'a1', newText: 'a2' }],
      }),
      call('e2', 'Edit', {
        toolKind: 'edit',
        diffs: [{ path: `${WT}/b.ts`, oldText: 'b1', newText: 'b2' }],
      }),
    ])
    const { rerender } = render(<ActivityView events={events} worktreePath={WT} />)
    expect(screen.getByText('b2')).toBeTruthy()
    expect(screen.queryByText('a2')).toBeNull()
    const tree = screen.getByRole('region', { name: 'Arquivos mexidos' })
    fireEvent.click(within(tree).getByRole('button', { name: /a\.ts/ }))
    expect(screen.getByText('a2')).toBeTruthy()
    rerender(<ActivityView events={[...events]} worktreePath={WT} />)
    expect(screen.getByText('a2')).toBeTruthy()
  })

  it('o relógio de 1 s não recalcula o diff das edições', () => {
    vi.useFakeTimers()
    try {
      const events = seq([
        { kind: 'prompt', text: 'faça' },
        call('e1', 'Edit', {
          toolKind: 'edit',
          diffs: [{ path: `${WT}/a.ts`, oldText: 'x', newText: 'y' }],
        }),
        call('e2', 'Edit', {
          toolKind: 'edit',
          diffs: [{ path: `${WT}/b.ts`, oldText: 'x', newText: 'z' }],
        }),
      ])
      render(<ActivityView events={events} subtask={sub} working worktreePath={WT} />)
      const before = vi.mocked(diffText).mock.calls.length
      act(() => {
        vi.advanceTimersByTime(5000)
      })
      expect(vi.mocked(diffText).mock.calls.length).toBe(before)
    } finally {
      vi.useRealTimers()
    }
  })

  it('mostra quanto tempo o comando levou', () => {
    const events = [
      makeActivity(
        sub,
        1,
        call('c1', 'pnpm test', {
          toolKind: 'execute',
          status: 'in_progress',
          input: { command: 'pnpm test' },
        }),
      ),
      makeActivity(sub, 39, {
        kind: 'tool_result',
        toolCallId: 'c1',
        status: 'completed',
        output: 'ok',
      }),
    ]
    render(<ActivityView events={events} worktreePath={WT} />)
    expect(screen.getByText('38 s')).toBeTruthy()
  })

  it('clicar em "Editou X" na linha do tempo seleciona o arquivo', () => {
    const events = seq([
      call('e1', 'Edit', {
        toolKind: 'edit',
        diffs: [{ path: `${WT}/b.ts`, oldText: 'x', newText: 'y' }],
      }),
    ])
    render(<ActivityView events={events} worktreePath={WT} />)
    fireEvent.click(screen.getByRole('button', { name: 'b.ts' }))
    expect(screen.getByText('y')).toBeTruthy()
  })

  it('limpa o nome MCP e transforma JSON em etiquetas curtas', () => {
    const events = seq([
      call('m1', 'mcp__chrome-devtools__take_screenshot', {
        input: {
          pageId: '123e4567-e89b-12d3-a456-426614174000',
          fullPage: true,
          a: 1,
          b: 2,
          c: 3,
        },
      }),
    ])
    render(<ActivityView events={events} />)
    expect(screen.getByText('chrome-devtools · take_screenshot')).toBeTruthy()
    expect(screen.getByText('123e4567')).toBeTruthy()
    expect(screen.getByText('fullPage')).toBeTruthy()
    expect(screen.queryByText('c')).toBeNull()
    expect(document.body.textContent).not.toContain('{"')
  })

  it('agrupa leituras e buscas seguidas, fechado, e abre com clique', () => {
    const events = seq([
      call('r1', 'Read', { toolKind: 'read', input: { file_path: '/wt/task/src/um.ts' } }),
      call('r2', 'Read', { toolKind: 'read', input: { file_path: '/wt/task/src/dois.ts' } }),
      call('s1', 'Grep', { toolKind: 'search', input: { pattern: 'qrcode' } }),
    ])
    render(<ActivityView events={events} />)
    const btn = screen.getByRole('button', { name: /Leu 2 arquivos e buscou 1 vez/ })
    expect(btn.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('um.ts')).toBeNull()
    fireEvent.click(btn)
    expect(screen.getByText('um.ts')).toBeTruthy()
    expect(screen.getByText('dois.ts')).toBeTruthy()
  })

  it('comando que falhou mostra o selo falhou', () => {
    const events = seq([
      call('x1', 'pnpm test', {
        toolKind: 'execute',
        status: 'in_progress',
        input: { command: 'pnpm test' },
      }),
      { kind: 'tool_result', toolCallId: 'x1', status: 'failed', output: 'boom' },
    ])
    render(<ActivityView events={events} />)
    expect(screen.getAllByText('falhou').length).toBeGreaterThan(0)
  })

  it('entrega vira cartão Entregou', () => {
    const events = seq([
      call('d1', 'mcp__eclipse__entregar', { input: { estado: 'pronto', resumo: 'Tela pronta' } }),
    ])
    render(<ActivityView events={events} />)
    expect(screen.getByText('Entregou')).toBeTruthy()
    expect(screen.getByText('Tela pronta')).toBeTruthy()
  })
})
