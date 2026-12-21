import { describe, expect, it } from 'vitest'
import type { Subtask, Task } from '@shared/domain'
import { makeRole, makeSubtask, makeTask } from '../test/fakeApi'
import {
  agentInitial,
  busyRoleIds,
  draftFromRole,
  emptyDraft,
  isDirty,
  toSaveInput,
  validateDraft,
} from './team'

const NOW = 1_700_000_000_000 + 10 * 60_000

describe('busyRoleIds', () => {
  const task: Task = makeTask('t1', 'Fila de mensagens')
  const subs: Subtask[] = [
    makeSubtask('s1', 't1', { roleId: 'dev', state: 'completed', createdAt: 1 }),
    makeSubtask('s2', 't1', { roleId: 'dev', state: 'working', createdAt: NOW }),
    makeSubtask('s3', 't1', { roleId: 'rev', state: 'input_required', createdAt: NOW }),
  ]

  it('conta só quem está trabalhando; esperar o Líder não conta', () => {
    expect([...busyRoleIds([task], { t1: subs })]).toEqual(['dev'])
  })

  it('ignora tarefa que não está aberta e sem subtarefas devolve vazio', () => {
    const closed = makeTask('t2', 'Velha', { status: 'archived' as Task['status'] })
    expect(busyRoleIds([closed], { t2: [makeSubtask('x', 't2', { state: 'working' })] }).size).toBe(
      0,
    )
    expect(busyRoleIds([task], { t1: [] }).size).toBe(0)
  })
})

describe('rascunho da ficha', () => {
  const role = makeRole('r', 'Revisor', {
    model: 'gpt-5.4',
    provider: 'codex',
    access: 'read_only',
    description: 'd',
    promptTemplate: 'p',
  })

  it('só fica sujo quando algo muda; espaços nas pontas não contam', () => {
    const base = draftFromRole(role)
    expect(isDirty(base, base)).toBe(false)
    expect(isDirty({ ...base, name: 'Revisor ' }, base)).toBe(false)
    expect(isDirty({ ...base, access: 'full' }, base)).toBe(true)
    expect(isDirty({ ...emptyDraft(), name: 'a' }, emptyDraft())).toBe(true)
  })

  it('monta a entrada do roles.save: modelo vazio vira null e o Líder fica com acesso total', () => {
    const d = { ...draftFromRole(role), name: ' Novo ', model: '  ' }
    expect(toSaveInput(d, role)).toEqual({
      roleId: 'r',
      name: 'Novo',
      description: 'd',
      provider: 'codex',
      model: null,
      promptTemplate: 'p',
      isLead: false,
      access: 'read_only',
    })
    const lead = makeRole('l', 'Líder', { isLead: true })
    expect(toSaveInput({ ...draftFromRole(lead), access: 'read_only' }, lead).access).toBe('full')
    expect(toSaveInput(emptyDraft(), null).roleId).toBeUndefined()
    expect(toSaveInput(emptyDraft(), null).isLead).toBe(false)
  })

  it('valida o nome', () => {
    expect(validateDraft({ ...emptyDraft(), name: '  ' })).toBe('Informe o nome do agente.')
    expect(validateDraft({ ...emptyDraft(), name: 'Dev' })).toBeNull()
  })
})

describe('agentInitial', () => {
  it('usa o primeiro caractere em maiúscula', () => {
    expect(agentInitial('  líder')).toBe('L')
  })
  it('não quebra um emoji ao meio', () => {
    expect(agentInitial('🧪 Testes')).toBe('🧪')
  })
  it('nome vazio vira "?"', () => {
    expect(agentInitial('   ')).toBe('?')
  })
})
