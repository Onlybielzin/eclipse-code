import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import type { DomainEvent } from '@shared/domain'
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from './migrations'
import { migrate } from './sqliteTaskStore'
import { createHarness } from './testing'

describe('atalhos', () => {
  it('migração 19: banco 18 com dados segue igual e ganha a tabela shortcuts', () => {
    const db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    for (const m of MIGRATIONS.filter((x) => x.version <= 18)) db.exec(m.sql)
    db.pragma('user_version = 18')
    db.exec(`INSERT INTO projects (id, name, root_path, created_at, updated_at, position)
      VALUES ('p', 'p', '/p', 1, 1, 0);
      INSERT INTO tasks (id, project_id, context_id, title, kind, status, created_at, updated_at, start_command)
      VALUES ('t1', 'p', 'c1', 't1', 'team', 'open', 1, 1, 'pnpm dev');`)
    const read = () => ({
      projects: db
        .prepare(
          'SELECT id, name, root_path, created_at, updated_at, position FROM projects ORDER BY id',
        )
        .all(),
      // Colunas da v18: migracao nova que so soma coluna nula (ex.: issue_ref) nao e perda de dado.
      tasks: db
        .prepare(
          'SELECT id, project_id, context_id, title, kind, status, created_at, updated_at, start_command FROM tasks ORDER BY id',
        )
        .all(),
    })
    const before = read()
    expect(migrate(db)).toBe(LATEST_SCHEMA_VERSION)
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(19)
    expect(read()).toEqual(before)
    expect(db.prepare('SELECT COUNT(*) AS n FROM shortcuts').get()).toEqual({ n: 0 })
  })

  it('global aparece em todo projeto e o do projeto só nele, na ordem de criação', () => {
    const { service } = createHarness()
    const a = service.addProject({ rootPath: '/repo/a' })
    const b = service.addProject({ rootPath: '/repo/b' })
    const onlyA = service.saveShortcut({ projectId: a.id, name: 'Testes', command: 'pnpm test' })
    const global = service.saveShortcut({ projectId: null, name: 'Status', command: 'git status' })
    const onlyB = service.saveShortcut({ projectId: b.id, name: 'Build', command: 'pnpm build' })
    expect(service.listShortcuts(a.id).map((s) => s.id)).toEqual([onlyA.id, global.id])
    expect(service.listShortcuts(b.id).map((s) => s.id)).toEqual([global.id, onlyB.id])
    expect(global.projectId).toBeNull()
  })

  it('edita mantendo a posição e troca o escopo; apaga; emite eventos', () => {
    const { service } = createHarness()
    const a = service.addProject({ rootPath: '/repo/a' })
    const b = service.addProject({ rootPath: '/repo/b' })
    const events: DomainEvent[] = []
    service.subscribe((e) => events.push(e.event))
    const s1 = service.saveShortcut({ projectId: a.id, name: 'Um', command: 'echo 1' })
    const s2 = service.saveShortcut({ projectId: a.id, name: 'Dois', command: 'echo 2' })
    const edited = service.saveShortcut({
      shortcutId: s1.id,
      projectId: null,
      name: '  Um editado ',
      command: 'echo 11',
    })
    expect(edited).toMatchObject({ id: s1.id, name: 'Um editado', position: s1.position })
    expect(service.listShortcuts(b.id).map((s) => s.id)).toEqual([s1.id])
    service.deleteShortcut(s2.id)
    expect(service.listShortcuts(a.id).map((s) => s.id)).toEqual([s1.id])
    expect(events.map((e) => e.type)).toEqual([
      'shortcut.upserted',
      'shortcut.upserted',
      'shortcut.upserted',
      'shortcut.removed',
    ])
    expect(() => service.deleteShortcut('nao-existe')).toThrow(/não encontrad|nao encontrad/i)
  })

  it('valida nome (1-60), comando (1-2000), espaços e projeto', () => {
    const { service } = createHarness()
    const a = service.addProject({ rootPath: '/repo/a' })
    const bad = (name: string, command: string) =>
      expect(() => service.saveShortcut({ projectId: a.id, name, command })).toThrow()
    bad('   ', 'ls')
    bad('x'.repeat(61), 'ls')
    bad('ok', '   ')
    bad('ok', 'x'.repeat(2001))
    expect(() =>
      service.saveShortcut({ projectId: 'fantasma', name: 'ok', command: 'ls' }),
    ).toThrow()
    expect(() =>
      service.saveShortcut({ shortcutId: 'fantasma', projectId: a.id, name: 'ok', command: 'ls' }),
    ).toThrow()
    expect(
      service.saveShortcut({ projectId: a.id, name: 'x'.repeat(60), command: 'x'.repeat(2000) }),
    ).toBeTruthy()
  })

  it('apagar o projeto apaga os atalhos dele e mantém os globais', () => {
    const { service, store } = createHarness()
    const a = service.addProject({ rootPath: '/repo/a' })
    const b = service.addProject({ rootPath: '/repo/b' })
    service.saveShortcut({ projectId: a.id, name: 'A', command: 'ls' })
    const global = service.saveShortcut({ projectId: null, name: 'G', command: 'ls' })
    service.removeProject(a.id)
    expect(store.db.prepare('SELECT id FROM shortcuts').all()).toEqual([{ id: global.id }])
    expect(service.listShortcuts(b.id).map((s) => s.id)).toEqual([global.id])
  })
})
