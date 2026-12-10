import { describe, expect, it } from 'vitest'
import type { RunningTask } from '@shared/running'
import { orderFollowed, stopReason, stopTransitions } from './running'

function item(taskId: string, extra: Partial<RunningTask> = {}): RunningTask {
  return {
    taskId,
    projectId: 'p1',
    projectName: 'ereemby',
    taskName: `Tarefa ${taskId}`,
    workflowStatus: 'em_andamento',
    statusName: 'Em andamento',
    leader: 'working',
    members: [],
    openQuestions: 0,
    updatedAt: 1,
    ...extra,
  }
}

const dev = (state: 'working' | 'submitted' | 'input_required') => ({
  subtaskId: 's1',
  role: 'Dev',
  title: 'x',
  state,
})

describe('stopReason', () => {
  it('rodando: Líder trabalhando ou membro ativo', () => {
    expect(stopReason(item('a'))).toBeNull()
    expect(stopReason(item('a', { leader: 'idle', members: [dev('working')] }))).toBeNull()
    expect(stopReason(item('a', { leader: 'idle', members: [dev('submitted')] }))).toBeNull()
  })

  it('pergunta aberta tem prioridade', () => {
    expect(stopReason(item('a', { openQuestions: 1 }))).toBe('Espera você: pergunta aberta')
  })

  it('em revisão', () => {
    expect(stopReason(item('a', { workflowStatus: 'em_revisao' }))).toBe('Foi para Em revisão')
  })

  it('Líder e membros parados', () => {
    expect(stopReason(item('a', { leader: 'none' }))).toBe('Líder e membros pararam')
    expect(stopReason(item('a', { leader: 'idle', members: [dev('input_required')] }))).toBe(
      'Líder e membros pararam',
    )
  })
})

describe('orderFollowed', () => {
  it('só seguidas, paradas primeiro, ordem de seguir dentro de cada grupo', () => {
    const list = [item('a'), item('b'), item('c', { leader: 'none' }), item('d'), item('e')]
    expect(orderFollowed(list, ['d', 'c', 'a', 'x']).map((t) => t.taskId)).toEqual(['c', 'd', 'a'])
  })
})

describe('stopTransitions', () => {
  const stopped = (id: string) => item(id, { leader: 'idle' })

  it('primeira carga não gera aviso', () => {
    expect(stopTransitions(null, [stopped('a')], ['a'])).toEqual([])
  })

  it('rodando para parada, só se acompanhada', () => {
    const prev = [item('a'), item('b')]
    const next = [stopped('a'), stopped('b')]
    expect(stopTransitions(prev, next, ['a']).map((t) => t.taskId)).toEqual(['a'])
  })

  it('já parada antes não repete', () => {
    expect(stopTransitions([stopped('a')], [stopped('a')], ['a'])).toEqual([])
  })

  it('tarefa nova já parada não avisa (não estava rodando antes)', () => {
    expect(stopTransitions([], [stopped('a')], ['a'])).toEqual([])
  })
})
