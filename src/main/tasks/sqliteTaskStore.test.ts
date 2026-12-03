import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from './migrations'
import { EVENT_RETENTION, migrate, roleNameKey } from './sqliteTaskStore'
import { createHarness, sampleDelivery, seedTeam, seedWorkingSubtask } from './testing'

describe('SqliteTaskStore', () => {
  it('migra até a última versão e rodar de novo não muda nada', () => {
    const { store } = createHarness()
    expect(store.db.pragma('user_version', { simple: true })).toBe(LATEST_SCHEMA_VERSION)
    expect(migrate(store.db)).toBe(LATEST_SCHEMA_VERSION)
    expect(store.db.pragma('foreign_keys', { simple: true })).toBe(1)
  })

  it('migração 7: tarefas ganham start_command e start_dir nulos', () => {
    const { store } = createHarness()
    const cols = (store.db.prepare('PRAGMA table_info(tasks)').all() as { name: string }[]).map(
      (c) => c.name,
    )
    expect(cols).toEqual(expect.arrayContaining(['start_command', 'start_dir']))
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(7)
  })

  it('migração 8: Revisor vira read_only, Dev no_commit, o resto full (Líder nunca muda)', () => {
    const db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    for (const m of MIGRATIONS.filter((x) => x.version <= 7)) db.exec(m.sql)
    db.pragma('user_version = 7')
    const role = (id: string, name: string, key: string, lead: number, project = 'p') =>
      `('${id}', '${project}', '${name}', '${key}', '', 'claude', NULL, '', ${lead}, 1, 1, NULL)`
    db.exec(`
      INSERT INTO projects VALUES ('p', 'p', '/p', 1, 1), ('q', 'q', '/q', 1, 1);
      INSERT INTO roles (id, project_id, name, name_key, description, provider, model,
        prompt_template, is_lead, created_at, updated_at, deleted_at) VALUES
        ${role('rev', 'Revisor', 'revisor', 0)}, ${role('dev', 'Dev', 'dev', 0)},
        ${role('outro', 'Frontend', 'frontend', 0)}, ${role('lid', 'Dev', 'dev', 1, 'q')};
    `)
    expect(migrate(db)).toBe(LATEST_SCHEMA_VERSION)
    const access = Object.fromEntries(
      (db.prepare('SELECT id, access FROM roles').all() as { id: string; access: string }[]).map(
        (r) => [r.id, r.access],
      ),
    )
    expect(access).toEqual({ rev: 'read_only', dev: 'no_commit', outro: 'full', lid: 'full' })
  })

  it('migração 16: projetos antigos mantêm a ordem de criação; novo vai ao fim; reorder grava', () => {
    const db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    for (const m of MIGRATIONS.filter((x) => x.version <= 15)) db.exec(m.sql)
    db.pragma('user_version = 15')
    db.exec(`INSERT INTO projects VALUES ('c', 'c', '/c', 3, 3), ('a', 'a', '/a', 1, 1),
      ('b', 'b', '/b', 2, 2);`)
    expect(migrate(db)).toBe(LATEST_SCHEMA_VERSION)
    expect(db.prepare('SELECT id FROM projects ORDER BY position').all()).toEqual([
      { id: 'a' },
      { id: 'b' },
      { id: 'c' },
    ])
  })

  it('projeto novo entra no fim e reorderProjects muda listProjects', () => {
    const { store } = createHarness()
    const mk = (id: string, createdAt: number) => ({
      id,
      name: id,
      rootPath: `/${id}`,
      createdAt,
      updatedAt: createdAt,
    })
    store.insertProject(mk('a', 5))
    store.insertProject(mk('b', 1))
    store.insertProject(mk('c', 3))
    expect(store.listProjects().map((p) => p.id)).toEqual(['a', 'b', 'c'])
    store.reorderProjects(['c', 'a', 'b'])
    expect(store.listProjects().map((p) => p.id)).toEqual(['c', 'a', 'b'])
    store.insertProject(mk('d', 0))
    expect(store.listProjects().map((p) => p.id)).toEqual(['c', 'a', 'b', 'd'])
  })

  it('migração 9: tarefa criada antes da v9 fica com name = title', () => {
    const db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    for (const m of MIGRATIONS.filter((x) => x.version <= 8)) db.exec(m.sql)
    db.pragma('user_version = 8')
    db.exec(`
      INSERT INTO projects VALUES ('p', 'p', '/p', 1, 1);
      INSERT INTO tasks (id, project_id, context_id, title, kind, status, workflow_status,
        created_at, updated_at) VALUES ('t', 'p', 'c', 'Pedido antigo', 'solo', 'open', 'a_fazer', 1, 1);
    `)
    expect(migrate(db)).toBe(LATEST_SCHEMA_VERSION)
    expect(db.prepare("SELECT name FROM tasks WHERE id = 't'").get()).toEqual({
      name: 'Pedido antigo',
    })
  })

  it('entrega e atividade gravadas não mudam', () => {
    const { service, store } = createHarness()
    const fx = seedTeam(service)
    const { subtask, session } = seedWorkingSubtask(service, fx)
    service.startTurn({ sessionId: session.id, subtaskId: subtask.id, author: 'leader', parts: [] })
    const artifact = service.recordDelivery(session.id, sampleDelivery('completed'))
    expect(() =>
      store.db.prepare("UPDATE artifacts SET format = 'unformatted' WHERE id = ?").run(artifact.id),
    ).toThrow(/não muda|nao muda/)
    expect(() => store.db.prepare('UPDATE activity SET at = 0').run()).toThrow(/nao muda/)
  })

  it('poda eventos antigos sem reaproveitar revisão', () => {
    const { store } = createHarness()
    let last = 0
    store.transaction(() => {
      for (let i = 0; i < EVENT_RETENTION + 600; i++) {
        last = store.appendEvent({ type: 'project.removed', projectId: `p${i}` }, i).revision
      }
    })
    const count = (store.db.prepare('SELECT COUNT(*) AS n FROM events').get() as { n: number }).n
    expect(count).toBeLessThanOrEqual(EVENT_RETENTION + 500)
    expect(store.latestRevision()).toBe(last)
  })

  it('chave de nome ignora acento, caixa e espaços', () => {
    expect(roleNameKey('  Revisor  de   Segurança ')).toBe('revisor de seguranca')
  })
})
