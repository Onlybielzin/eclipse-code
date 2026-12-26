import { describe, expect, it } from 'vitest'
import {
  activeLeaderEvents,
  canTransitionSubtask,
  DomainError,
  FINAL_SUBTASK_STATES,
  isFinalSubtaskState,
  isTerminalTask,
  SUBTASK_STATE_LABELS,
  SUBTASK_STATES,
  toDomainErrorPayload,
} from './domain'

describe('estados da subtarefa', () => {
  it('estado final nunca muda', () => {
    for (const from of FINAL_SUBTASK_STATES) {
      for (const to of SUBTASK_STATES) expect(canTransitionSubtask(from, to)).toBe(false)
    }
  })

  it('segue na fila -> trabalhando -> duvida <-> trabalhando -> final', () => {
    expect(canTransitionSubtask('submitted', 'working')).toBe(true)
    expect(canTransitionSubtask('working', 'input_required')).toBe(true)
    expect(canTransitionSubtask('input_required', 'working')).toBe(true)
    expect(canTransitionSubtask('working', 'completed')).toBe(true)
    expect(canTransitionSubtask('submitted', 'completed')).toBe(false)
    expect(canTransitionSubtask('input_required', 'completed')).toBe(false)
    expect(canTransitionSubtask('working', 'working')).toBe(false)
  })

  it('tem rotulo em portugues para todo estado', () => {
    expect(SUBTASK_STATE_LABELS).toEqual({
      submitted: 'na fila',
      working: 'trabalhando',
      input_required: 'dúvida',
      completed: 'pronto',
      failed: 'bloqueado',
      canceled: 'cancelada',
    })
    expect(SUBTASK_STATES.filter(isFinalSubtaskState)).toEqual([...FINAL_SUBTASK_STATES])
  })
})

describe('DomainError', () => {
  it('vira payload serializavel', () => {
    expect(toDomainErrorPayload(new DomainError('final_state', 'x'))).toEqual({
      code: 'final_state',
      message: 'x',
    })
    expect(toDomainErrorPayload(new Error('boom'))).toEqual({ code: 'internal', message: 'boom' })
  })
})

describe('isTerminalTask', () => {
  it('só solo sem papel e sem provedor é Terminal', () => {
    const base = { kind: 'solo', leadRoleId: null, soloProvider: null } as const
    expect(isTerminalTask(base)).toBe(true)
    expect(isTerminalTask({ ...base, soloProvider: 'claude' })).toBe(false)
    expect(isTerminalTask({ ...base, leadRoleId: 'r1' })).toBe(false)
    expect(isTerminalTask({ ...base, kind: 'team' })).toBe(false)
  })
})

describe('activeLeaderEvents', () => {
  const ev = (id: number, payload: { kind: string; toEventId?: number; files?: boolean }) => ({
    id,
    payload,
  })
  const ids = (list: readonly { id: number }[]) => list.map((e) => e.id)

  it('sem rewind devolve tudo', () => {
    const list = [ev(1, { kind: 'prompt' }), ev(2, { kind: 'text' })]
    expect(ids(activeLeaderEvents(list))).toEqual([1, 2])
  })

  it('rewind corta os de id >= toEventId e mantém o próprio rewind', () => {
    const list = [
      ev(1, { kind: 'prompt' }),
      ev(2, { kind: 'turn_end' }),
      ev(3, { kind: 'prompt' }),
      ev(4, { kind: 'text' }),
      ev(5, { kind: 'rewind', toEventId: 3, files: false }),
      ev(6, { kind: 'prompt' }),
    ]
    expect(ids(activeLeaderEvents(list))).toEqual([1, 2, 5, 6])
  })

  it('rewinds seguidos, inclusive para antes de um rewind anterior', () => {
    const list = [
      ev(1, { kind: 'prompt' }),
      ev(2, { kind: 'turn_end' }),
      ev(3, { kind: 'prompt' }),
      ev(4, { kind: 'turn_end' }),
      ev(5, { kind: 'rewind', toEventId: 3, files: true }),
      ev(6, { kind: 'prompt' }),
      ev(7, { kind: 'turn_end' }),
      ev(8, { kind: 'rewind', toEventId: 6, files: false }),
      ev(9, { kind: 'prompt' }),
      ev(10, { kind: 'rewind', toEventId: 1, files: false }),
      ev(11, { kind: 'prompt' }),
    ]
    // Depois do 8: 1,2,5,8. Depois do 10 (toEventId 1): só ele e o que veio depois.
    expect(ids(activeLeaderEvents(list.slice(0, 8)))).toEqual([1, 2, 5, 8])
    expect(ids(activeLeaderEvents(list))).toEqual([10, 11])
  })
})
