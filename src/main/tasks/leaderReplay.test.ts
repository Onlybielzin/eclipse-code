import { describe, expect, it } from 'vitest'
import type { ActivityPayload } from '@shared/domain'
import { newReplaySuffix } from './leaderReplay'

const prompt = (text: string): ActivityPayload => ({ kind: 'prompt', text })
const text = (t: string): ActivityPayload => ({ kind: 'text', text: t })
const call = (id: string, status: 'pending' | 'in_progress' = 'pending'): ActivityPayload => ({
  kind: 'tool_call',
  toolCallId: id,
  title: 'Bash',
  toolKind: 'execute',
  status,
  input: null,
})
const result = (id: string): ActivityPayload => ({
  kind: 'tool_result',
  toolCallId: id,
  status: 'completed',
  output: 'ok',
})
const end: ActivityPayload = { kind: 'turn_end', stopReason: 'end_turn', error: null }

const base = [prompt('oi'), call('t1'), result('t1'), text('feito')]

describe('newReplaySuffix', () => {
  it('devolve só o que o replay tem depois do que o banco já tem', () => {
    const replay = [...base, prompt('no terminal'), call('t2'), result('t2'), text('pronto')]
    expect(newReplaySuffix([...base, end], replay)).toEqual(replay.slice(4))
  })

  it('banco igual ao replay: nada a importar (segundo load não duplica)', () => {
    expect(newReplaySuffix(base, base)).toEqual([])
  })

  it('banco vazio: importa tudo', () => {
    expect(newReplaySuffix([], base)).toEqual(base)
  })

  it('texto do chat em pedaços e ferramenta com vários status casam com o replay', () => {
    const live = [
      prompt('oi'),
      call('t1'),
      call('t1', 'in_progress'),
      result('t1'),
      text('fei'),
      text('to'),
    ]
    const replay = [...base, prompt('mais')]
    expect(newReplaySuffix(live, replay)).toEqual([prompt('mais')])
  })

  it('replay menor que o banco (conversa compactada): não importa nada', () => {
    expect(newReplaySuffix(base, [prompt('resumo'), text('compactado')])).toEqual([])
    expect(newReplaySuffix(base, base.slice(0, 2))).toEqual([])
  })
})
