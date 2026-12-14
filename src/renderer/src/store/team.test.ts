import { describe, expect, it } from 'vitest'
import type { Role, Subtask, Task } from '@shared/domain'
import { makeRole, makeSubtask, makeTask } from '../test/fakeApi'
import {
  agentInitial,
  buildActiveNow,
  draftFromRole,
  emptyDraft,
  isDirty,
  toSaveInput,
  validateDraft,
} from './team'

const NOW = 1_700_000_000_000 + 10 * 60_000
const roles = (...r: Role[]) => Object.fromEntries(r.map((x) => [x.id, x]))

describe('buildActiveNow', () => {
  const dev = makeRole('dev', 'Dev')
  const rev = makeRole('rev', 'Revisor')
  const task: Task = makeTask('t1', 'Fila de mensagens')
  const subs: Subtask[] = [
    makeSubtask('s1', 't1', { roleId: 'dev', state: 'completed', createdAt: 1 }),
    makeSubtask('s2', 't1', { roleId: 'dev', state: 'working', createdAt: NOW - 4 * 60_000 }),
    makeSubtask('s3', 't1', {
      roleId: 'rev',
      state: 'input_required',
      createdAt: NOW - 2 * 60_000,
      updatedAt: NOW - 60_000,
    }),
    makeSubtask('s4', 't1', { roleId: 'rev', state: 'submitted', createdAt: NOW }),
  ]

  it('inclui só trabalhando e esperando o Líder, com parte, tempo e estado', () => {
    const out = buildActiveNow([task], { t1: subs }, roles(dev, rev), NOW)
    expect(out.items.map((i) => i.subtaskId)).toEqual(['s2', 's3'])
    expect(out.items[0]).toMatchObject({
      roleName: 'Dev',
      taskTitle: 'Fila de mensagens',
      partLabel: 'Parte 2 de 4',
      since: '4 min',
      state: 'working',
      stateLabel: 'Trabalhando',
    })
    expect(out.items[1]).toMatchObject({
      state: 'waiting_leader',
      stateLabel: 'Esperando o Líder',
      since: '1 min',
      partLabel: 'Parte 3 de 4',
    })
    expect([...out.busyRoleIds]).toEqual(['dev'])
  })

  it('ignora tarefa que não está aberta e papel desconhecido vira Papel removido', () => {
    const closed = makeTask('t2', 'Velha', { status: 'archived' as Task['status'] })
    const out = buildActiveNow(
      [closed, task],
      {
        t2: [makeSubtask('x', 't2', { state: 'working' })],
        t1: [makeSubtask('y', 't1', { roleId: 'zz' })],
      },
      {},
      NOW,
    )
    expect(out.items.map((i) => i.subtaskId)).toEqual(['y'])
    expect(out.items[0]?.roleName).toBe('Papel removido')
  })

  it('sem ninguém ativo devolve lista vazia', () => {
    expect(buildActiveNow([task], { t1: [] }, {}, NOW).items).toEqual([])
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
