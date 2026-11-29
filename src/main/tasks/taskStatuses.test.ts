// Status personalizados e nome/cor dos embutidos: definicoes, W4 (customStatusId), apagar bloqueado
// e a migracao 14. SQLite em memoria, nenhum processo.
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { DomainError, type DomainEventEnvelope } from '@shared/domain'
import { nextTaskWorkflowStatus } from '@shared/taskWorkflow'
import { MIGRATIONS } from './migrations'
import { migrate } from './sqliteTaskStore'
import { createHarness, seedTeam } from './testing'

function fail(fn: () => unknown): DomainError {
  try {
    fn()
  } catch (error) {
    if (error instanceof DomainError) return error
    throw error
  }
  throw new Error('esperava DomainError')
}

describe('regra pura com status personalizado', () => {
  it('work_started não tira da tarefa; pergunta e conclusão tiram', () => {
    expect(nextTaskWorkflowStatus('personalizado', 'work_started')).toBeNull()
    expect(nextTaskWorkflowStatus('personalizado', 'questions_cleared')).toBeNull()
    expect(nextTaskWorkflowStatus('personalizado', 'question_opened')).toBe('pergunta')
    expect(nextTaskWorkflowStatus('personalizado', 'leader_concluded')).toBe('em_revisao')
  })
})

describe('definições de status', () => {
  it('lista os embutidos na ordem, sem personalizado, e põe os novos antes de em_espera', () => {
    const { service } = createHarness()
    const first = service.createTaskStatus({ name: 'Bloqueada', color: '#ff0000' })
    const second = service.createTaskStatus({ name: 'Testando', color: '#00ff00' })
    const list = service.listTaskStatuses()
    expect(list.map((d) => d.id)).toEqual([
      'a_fazer', 'esperando_outra', 'em_andamento', 'pergunta', 'em_revisao', 'pronto_lancar',
      'subiu', first.id, second.id, 'em_espera', 'lancado', 'cancelado',
    ])
    expect(list.find((d) => d.id === 'esperando_outra')?.selectable).toBe(false)
    expect(list.find((d) => d.id === 'a_fazer')).toMatchObject({
      builtin: true, name: 'A fazer', defaultName: 'A fazer', color: null, taskCount: 0, selectable: true,
    })
    expect(first).toMatchObject({ builtin: false, defaultName: null, color: '#ff0000', taskCount: 0 })
  })

  it('cria, edita e restaura o padrão de um embutido; emite o evento só depois do commit', () => {
    const { service } = createHarness()
    const events: DomainEventEnvelope[] = []
    service.subscribe((e) => events.push(e))
    const renamed = service.updateTaskStatus({ id: 'a_fazer', name: '  Backlog ', color: '#112233' })
    expect(renamed).toMatchObject({ name: 'Backlog', color: '#112233', defaultName: 'A fazer' })
    expect(events.map((e) => e.event.type)).toEqual(['task_statuses.changed'])
    const reset = service.updateTaskStatus({ id: 'a_fazer', name: null, color: null })
    expect(reset).toMatchObject({ name: 'A fazer', color: null })
    // Escolher o nome padrão de novo não deixa override gravado.
    service.updateTaskStatus({ id: 'a_fazer', name: 'A fazer' })
    expect(service.listTaskStatuses().find((d) => d.id === 'a_fazer')?.name).toBe('A fazer')
  })

  it('edita nome e cor de personalizado, mas não aceita voltar ao padrão', () => {
    const { service } = createHarness()
    const created = service.createTaskStatus({ name: 'Bloqueada', color: '#ff0000' })
    expect(service.updateTaskStatus({ id: created.id, name: 'Travada', color: '#0000FF' })).toMatchObject({
      name: 'Travada', color: '#0000ff',
    })
    expect(fail(() => service.updateTaskStatus({ id: created.id, name: null })).code).toBe('invalid_input')
    expect(fail(() => service.updateTaskStatus({ id: created.id, color: null })).code).toBe('invalid_input')
    expect(fail(() => service.updateTaskStatus({ id: 'nao-existe', name: 'x' })).code).toBe('not_found')
  })

  it('recusa nome repetido sem diferenciar maiúsculas, vazio e comprido; cor ruim', () => {
    const { service } = createHarness()
    service.createTaskStatus({ name: 'Bloqueada', color: '#ff0000' })
    expect(fail(() => service.createTaskStatus({ name: 'bloqueada', color: '#ff0000' })).code).toBe('conflict')
    expect(fail(() => service.createTaskStatus({ name: 'EM ANDAMENTO', color: '#ff0000' })).code).toBe('conflict')
    expect(fail(() => service.updateTaskStatus({ id: 'a_fazer', name: 'Bloqueada' })).code).toBe('conflict')
    expect(fail(() => service.createTaskStatus({ name: '   ', color: '#ff0000' })).code).toBe('invalid_input')
    expect(fail(() => service.createTaskStatus({ name: 'x'.repeat(41), color: '#ff0000' })).code).toBe('invalid_input')
    expect(fail(() => service.createTaskStatus({ name: 'Ok', color: 'vermelho' })).code).toBe('invalid_input')
    // Renomear para o mesmo nome (outra caixa) do próprio status é permitido.
    expect(service.updateTaskStatus({ id: 'a_fazer', name: 'A FAZER' }).name).toBe('A FAZER')
  })

  it('apagar: livre funciona, embutido recusa, com tarefa bloqueia com a contagem', () => {
    const { service } = createHarness()
    const fx = seedTeam(service)
    const custom = service.createTaskStatus({ name: 'Bloqueada', color: '#ff0000' })
    service.setTaskCustomStatus(fx.task.id, custom.id, 'user')
    expect(service.listTaskStatuses().find((d) => d.id === custom.id)?.taskCount).toBe(1)
    expect(service.listTaskStatuses().find((d) => d.id === 'a_fazer')?.taskCount).toBe(0)
    const blocked = fail(() => service.deleteTaskStatus(custom.id))
    expect(blocked.code).toBe('status_in_use')
    expect(blocked.details).toEqual({ task_count: 1 })
    expect(blocked.message).toBe('Não dá para apagar: 1 tarefa está neste status.')
    expect(fail(() => service.deleteTaskStatus('a_fazer')).code).toBe('invalid_input')
    expect(fail(() => service.deleteTaskStatus('nao-existe')).code).toBe('not_found')
    service.setTaskWorkflowStatus(fx.task.id, 'a_fazer', 'user')
    service.deleteTaskStatus(custom.id)
    expect(service.listTaskStatuses().some((d) => d.id === custom.id)).toBe(false)
  })
})

describe('tarefa em status personalizado (W4)', () => {
  function setup() {
    const { service } = createHarness()
    const fx = seedTeam(service)
    const custom = service.createTaskStatus({ name: 'Bloqueada', color: '#ff0000' })
    return { service, fx, custom }
  }

  it('o usuário escolhe pelo id; work_started mantém; pergunta zera o id', () => {
    const { service, fx, custom } = setup()
    const task = service.setTaskCustomStatus(fx.task.id, custom.id, 'user')
    expect(task).toMatchObject({ workflowStatus: 'personalizado', customStatusId: custom.id, status: 'open' })
    expect(service.markTaskWorkStarted(fx.task.id)).toMatchObject({
      workflowStatus: 'personalizado', customStatusId: custom.id,
    })
    service.setTaskWorkflowStatus(fx.task.id, 'em_andamento', 'user')
    expect(service.getTask(fx.task.id).customStatusId).toBeNull()
  })

  it('conclusão do Líder sai do personalizado para em_revisao e zera o id', () => {
    const { service, fx, custom } = setup()
    service.setTaskCustomStatus(fx.task.id, custom.id, 'user')
    expect(service.concludeTask(fx.task.id)).toMatchObject({
      workflowStatus: 'em_revisao', customStatusId: null,
    })
  })

  it('arquivar e reabrir mantêm a invariante; sair de lancado para personalizado reabre', () => {
    const { service, fx, custom } = setup()
    service.setTaskCustomStatus(fx.task.id, custom.id, 'user')
    expect(service.markTaskArchived(fx.task.id)).toMatchObject({ workflowStatus: 'lancado', customStatusId: null })
    expect(service.setTaskCustomStatus(fx.task.id, custom.id, 'user')).toMatchObject({
      status: 'open', archivedAt: null, workflowStatus: 'personalizado', customStatusId: custom.id,
    })
  })

  it('agente não escreve personalizado; "personalizado" direto é recusado; status inexistente', () => {
    const { service, fx, custom } = setup()
    expect(fail(() => service.setTaskCustomStatus(fx.task.id, custom.id, 'agent')).code).toBe('forbidden')
    expect(fail(() => service.setTaskWorkflowStatus(fx.task.id, 'personalizado', 'agent')).code).toBe('forbidden')
    expect(fail(() => service.setTaskWorkflowStatus(fx.task.id, 'personalizado', 'user')).code).toBe('invalid_input')
    expect(fail(() => service.setTaskCustomStatus(fx.task.id, 'nao-existe', 'user')).code).toBe('not_found')
    expect(service.getTask(fx.task.id)).toMatchObject({ workflowStatus: 'a_fazer', customStatusId: null })
  })
})

describe('migração 14', () => {
  it('banco na versão 13 com tarefas segue igual e ganha as tabelas novas', () => {
    const db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    for (const m of MIGRATIONS.filter((x) => x.version <= 13)) db.exec(m.sql)
    db.pragma('user_version = 13')
    db.exec(`
      INSERT INTO projects VALUES ('p', 'p', '/p', 1, 1);
      INSERT INTO tasks (id, project_id, context_id, title, name, kind, status, workflow_status, wait_for_task_id,
        created_at, updated_at) VALUES
        ('t1', 'p', 'c1', 'um', 'um', 'solo', 'open', 'em_revisao', NULL, 1, 1),
        ('t2', 'p', 'c2', 'dois', 'dois', 'solo', 'open', 'esperando_outra', 't1', 2, 2);
    `)
    expect(migrate(db)).toBe(MIGRATIONS.at(-1)?.version)
    expect(db.prepare('SELECT id, workflow_status, custom_status_id, wait_for_task_id FROM tasks ORDER BY id').all()).toEqual([
      { id: 't1', workflow_status: 'em_revisao', custom_status_id: null, wait_for_task_id: null },
      { id: 't2', workflow_status: 'esperando_outra', custom_status_id: null, wait_for_task_id: 't1' },
    ])
    db.exec("INSERT INTO custom_task_statuses VALUES ('c', 'Bloqueada', '#ff0000', 1)")
    db.exec("UPDATE tasks SET workflow_status = 'personalizado', custom_status_id = 'c' WHERE id = 't1'")
    expect(() => db.exec("UPDATE tasks SET workflow_status = 'invalido' WHERE id = 't1'")).toThrow()
    expect(() => db.exec("INSERT INTO task_status_overrides VALUES ('personalizado', 'x', NULL)")).toThrow()
    db.exec("INSERT INTO task_status_overrides VALUES ('a_fazer', 'Backlog', '#112233')")
    // Sem cascade: o banco recusa apagar status em uso.
    expect(() => db.exec("DELETE FROM custom_task_statuses WHERE id = 'c'")).toThrow()
  })
})
