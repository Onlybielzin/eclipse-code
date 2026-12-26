import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import {
  MAX_ACTIVITY_TEXT_CHARS,
  type ActivityPayload,
  type DomainEvent,
  type LeaderActivityEventDraft,
} from '@shared/domain'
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

  it('migração 21: tarefas ganham issue_ref e o store grava e lê', () => {
    const { store, service } = createHarness()
    const cols = (store.db.prepare('PRAGMA table_info(tasks)').all() as { name: string }[]).map(
      (c) => c.name,
    )
    expect(cols).toContain('issue_ref')
    expect(MIGRATIONS.at(-1)?.version).toBeGreaterThanOrEqual(21)
    const { task } = seedTeam(service)
    expect(store.getTask(task.id)?.issueRef).toBeNull()
    service.setTaskIssue(task.id, 'a/b#3')
    expect(store.getTask(task.id)?.issueRef).toBe('a/b#3')
    service.setTaskIssue(task.id, null)
    expect(store.getTask(task.id)?.issueRef).toBeNull()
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

  it('migração 17: sessões do Líder antigo seguem iguais e o índice do Líder vivo vale para os dois tipos', () => {
    const db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    for (const m of MIGRATIONS.filter((x) => x.version <= 16)) db.exec(m.sql)
    db.pragma('user_version = 16')
    db.exec(`INSERT INTO projects (id, name, root_path, created_at, updated_at, position)
      VALUES ('p', 'p', '/p', 1, 1, 0);
      INSERT INTO tasks (id, project_id, context_id, title, kind, status, created_at, updated_at)
      VALUES ('t1', 'p', 'c1', 't1', 'solo', 'open', 1, 1), ('t2', 'p', 'c2', 't2', 'solo', 'open', 1, 1);
      INSERT INTO sessions (id, task_id, kind, provider, cwd, status, started_at)
      VALUES ('s-old', 't1', 'leader-pty', 'claude', '/c', 'exited', 1),
             ('s-live', 't1', 'leader-pty', 'claude', '/c', 'running', 2),
             ('s-other', 't2', 'leader-pty', 'codex', '/c', 'running', 3);`)
    const before = db.prepare('SELECT * FROM sessions ORDER BY id').all()
    expect(migrate(db)).toBe(LATEST_SCHEMA_VERSION)
    expect(db.prepare('SELECT * FROM sessions ORDER BY id').all()).toEqual(before)
    const insert = (id: string, kind: string, status: string) =>
      db
        .prepare(
          `INSERT INTO sessions (id, task_id, kind, provider, cwd, status, started_at)
           VALUES (?, 't1', ?, 'claude', '/c', ?, 9)`,
        )
        .run(id, kind, status)
    expect(() => insert('x1', 'leader-acp', 'running')).toThrow(/UNIQUE/)
    expect(() => insert('x2', 'leader-pty', 'starting')).toThrow(/UNIQUE/)
    expect(() => insert('x3', 'outro', 'exited')).toThrow(/CHECK/)
    insert('x4', 'leader-acp', 'exited')
    db.prepare("UPDATE sessions SET status = 'exited' WHERE id = 's-live'").run()
    insert('x5', 'leader-acp', 'running')
    // Filhos continuam ligados: apagar a tarefa leva a sessao e a atividade do Líder.
    db.prepare(
      `INSERT INTO leader_activity (task_id, session_id, turn_id, at, payload_json)
       VALUES ('t1', 'x5', 'turn', 1, '{}')`,
    ).run()
    db.prepare("DELETE FROM tasks WHERE id = 't1'").run()
    expect(db.prepare('SELECT COUNT(*) AS n FROM leader_activity').get()).toEqual({ n: 0 })
  })

  it('migração 20: projetos do banco 19 sobem com cores null e a cor grava e lê', () => {
    const db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    for (const m of MIGRATIONS.filter((x) => x.version <= 19)) db.exec(m.sql)
    db.pragma('user_version = 19')
    db.exec(`INSERT INTO projects (id, name, root_path, created_at, updated_at, position)
             VALUES ('p', 'P', '/p', 1, 1, 0)`)
    expect(migrate(db)).toBe(LATEST_SCHEMA_VERSION)
    expect(db.prepare('SELECT text_color, bg_color FROM projects').all()).toEqual([
      { text_color: null, bg_color: null },
    ])
  })

  it('o store grava e lê a cor do projeto', () => {
    const { store } = createHarness()
    store.insertProject({
      id: 'q',
      name: 'Q',
      rootPath: '/q',
      textColor: '#5ab9fc',
      bgColor: null,
      worktreesPath: '/wt/q',
      createdAt: 1,
      updatedAt: 1,
    })
    store.updateProject({ ...store.getProject('q')!, bgColor: '#5ab9fc29' })
    expect(store.getProject('q')).toMatchObject({
      textColor: '#5ab9fc',
      bgColor: '#5ab9fc29',
      worktreesPath: '/wt/q',
    })
    store.updateProject({ ...store.getProject('q')!, worktreesPath: null })
    expect(store.getProject('q')!.worktreesPath).toBeNull()
  })

  it('migração 18: avisos do banco 17 seguem iguais e ganham attachments_json "[]"', () => {
    const db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    for (const m of MIGRATIONS.filter((x) => x.version <= 17)) db.exec(m.sql)
    db.pragma('user_version = 17')
    db.exec(`INSERT INTO projects (id, name, root_path, created_at, updated_at, position)
      VALUES ('p', 'p', '/p', 1, 1, 0);
      INSERT INTO tasks (id, project_id, context_id, title, kind, status, created_at, updated_at)
      VALUES ('t1', 'p', 'c1', 't1', 'team', 'open', 1, 1);
      INSERT INTO leader_notices (task_id, text, created_at, subtask_id, delivered_at)
      VALUES ('t1', 'um', 1, NULL, NULL), ('t1', 'dois', 2, 's1', 5);`)
    const before = db
      .prepare(
        'SELECT id, task_id, text, created_at, subtask_id, delivered_at FROM leader_notices ORDER BY id',
      )
      .all()
    expect(migrate(db)).toBe(LATEST_SCHEMA_VERSION)
    expect(
      db
        .prepare(
          'SELECT id, task_id, text, created_at, subtask_id, delivered_at FROM leader_notices ORDER BY id',
        )
        .all(),
    ).toEqual(before)
    expect(db.prepare('SELECT DISTINCT attachments_json AS a FROM leader_notices').all()).toEqual([
      { a: '[]' },
    ])
  })

  it('aviso do usuário guarda os anexos e a leitura devolve a mesma lista', () => {
    const { service } = createHarness()
    const fx = seedTeam(service)
    const task = service.createTask({
      projectId: fx.project.id,
      title: 't',
      kind: 'team',
      worktreePath: null,
      branch: null,
      baseBranch: null,
      leadRoleId: null,
      soloProvider: null,
    })
    const attachments = [{ path: '/a/b.png', name: 'b.png', mimeType: 'image/png' }]
    service.enqueueLeaderNotice(task.id, 'olhe', undefined, attachments)
    service.enqueueLeaderNotice(task.id, 'sem anexo')
    expect(service.listPendingLeaderNotices(task.id).map((n) => n.attachments)).toEqual([
      attachments,
      [],
    ])
  })

  it('migração 23: avisos do banco 22 seguem iguais e ganham from_user 0', () => {
    const db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    for (const m of MIGRATIONS.filter((x) => x.version <= 22)) db.exec(m.sql)
    db.pragma('user_version = 22')
    db.exec(`INSERT INTO projects (id, name, root_path, created_at, updated_at, position)
      VALUES ('p', 'p', '/p', 1, 1, 0);
      INSERT INTO tasks (id, project_id, context_id, title, kind, status, created_at, updated_at)
      VALUES ('t1', 'p', 'c1', 't1', 'team', 'open', 1, 1);
      INSERT INTO leader_notices (task_id, text, created_at, subtask_id, delivered_at)
      VALUES ('t1', 'um', 1, NULL, NULL), ('t1', 'dois', 2, 's1', 5);`)
    expect(migrate(db)).toBe(LATEST_SCHEMA_VERSION)
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(23)
    expect(
      db.prepare('SELECT text, delivered_at, from_user FROM leader_notices ORDER BY id').all(),
    ).toEqual([
      { text: 'um', delivered_at: null, from_user: 0 },
      { text: 'dois', delivered_at: 5, from_user: 0 },
    ])
  })

  describe('fila do chat do Líder', () => {
    const setupQueue = () => {
      const { service } = createHarness()
      const fx = seedTeam(service)
      const task = service.createTask({
        projectId: fx.project.id,
        title: 't',
        kind: 'team',
        worktreePath: null,
        branch: null,
        baseBranch: null,
        leadRoleId: null,
        soloProvider: null,
      })
      const other = service.createTask({
        projectId: fx.project.id,
        title: 'outra',
        kind: 'team',
        worktreePath: null,
        branch: null,
        baseBranch: null,
        leadRoleId: null,
        soloProvider: null,
      })
      return { service, task, other }
    }

    it('só a mensagem do usuário entra na lista, da mais antiga para a mais nova', () => {
      const { service, task } = setupQueue()
      const a = service.enqueueLeaderNotice(task.id, 'primeira', undefined, [], true)
      service.enqueueLeaderNotice(task.id, '[eclipse] aviso do app')
      const b = service.enqueueLeaderNotice(task.id, 'segunda', undefined, [], true)
      expect(a.fromUser).toBe(true)
      expect(service.listPendingUserNotices(task.id).map((n) => n.id)).toEqual([a.id, b.id])
      expect(service.listPendingLeaderNotices(task.id)).toHaveLength(3)
    })

    it('edita o texto de pendente e mantém os anexos', () => {
      const { service, task } = setupQueue()
      const files = [{ path: '/a/b.png', name: 'b.png', mimeType: 'image/png' }]
      const n = service.enqueueLeaderNotice(task.id, 'velho', undefined, files, true)
      service.editPendingUserNotice(task.id, n.id, '  novo  ')
      expect(service.listPendingUserNotices(task.id)[0]).toMatchObject({
        text: 'novo',
        attachments: files,
      })
    })

    it('texto vazio é recusado, salvo com anexo', () => {
      const { service, task } = setupQueue()
      const plain = service.enqueueLeaderNotice(task.id, 'a', undefined, [], true)
      expect(() => service.editPendingUserNotice(task.id, plain.id, '   ')).toThrow(/vazia/)
      const files = [{ path: '/a/b.png', name: 'b.png', mimeType: 'image/png' }]
      const withFile = service.enqueueLeaderNotice(task.id, 'b', undefined, files, true)
      service.editPendingUserNotice(task.id, withFile.id, '')
      expect(service.listPendingUserNotices(task.id).map((n) => n.text)).toEqual(['a', ''])
    })

    it('excluir marca -3: some da lista e nunca é entregue, mas a linha fica', () => {
      const { service, task } = setupQueue()
      const n = service.enqueueLeaderNotice(task.id, 'apague', undefined, [], true)
      service.deletePendingUserNotice(task.id, n.id)
      expect(service.listPendingUserNotices(task.id)).toEqual([])
      expect(service.listPendingLeaderNotices(task.id)).toEqual([])
      expect(service.listTasksWithPendingLeaderNotices()).toEqual([])
      const row = (service as unknown as { store: { db: Database.Database } }).store.db
        .prepare('SELECT delivered_at FROM leader_notices WHERE id = ?')
        .get(n.id)
      expect(row).toEqual({ delivered_at: -3 })
    })

    it('entregue, de outra tarefa, do app ou inexistente dá conflito e nada muda', () => {
      const { service, task, other } = setupQueue()
      const sent = service.enqueueLeaderNotice(task.id, 'enviada', undefined, [], true)
      service.markLeaderNoticeDelivered(sent.id)
      const app = service.enqueueLeaderNotice(task.id, '[eclipse] x')
      const mine = service.enqueueLeaderNotice(task.id, 'minha', undefined, [], true)
      const message = 'A mensagem já foi enviada ao Líder.'
      for (const [taskId, id] of [
        [task.id, sent.id],
        [task.id, app.id],
        [other.id, mine.id],
        [task.id, 9999],
      ] as const) {
        expect(() => service.editPendingUserNotice(taskId, id, 'x')).toThrow(message)
        expect(() => service.deletePendingUserNotice(taskId, id)).toThrow(message)
        try {
          service.deletePendingUserNotice(taskId, id)
        } catch (e) {
          expect(e).toMatchObject({ code: 'conflict' })
        }
      }
      expect(service.listPendingLeaderNotices(task.id).map((n) => n.text)).toEqual([
        '[eclipse] x',
        'minha',
      ])
    })
  })

  it('segundo Líder vivo na mesma tarefa é recusado, misturando leader-pty e leader-acp', () => {
    const { service } = createHarness()
    const fx = seedTeam(service)
    const open = (kind: 'leader-pty' | 'leader-acp') =>
      service.openSession({
        taskId: fx.task.id,
        subtaskId: null,
        roleId: fx.lead.id,
        kind,
        provider: 'claude',
        model: null,
        cwd: '/wt',
        providerSessionId: null,
      })
    const first = open('leader-acp')
    expect(() => open('leader-pty')).toThrow(expect.objectContaining({ code: 'conflict' }))
    expect(() => open('leader-acp')).toThrow(expect.objectContaining({ code: 'conflict' }))
    expect(service.getLiveLeaderSession(fx.task.id)?.id).toBe(first.id)
    service.endSession(first.id, { reason: 'closed', exitCode: 0 })
    const next = open('leader-pty')
    expect(service.getLatestLeaderSession(fx.task.id)?.id).toBe(next.id)
  })

  it('leader_activity: grava com id crescente, corta texto longo, pagina e emite o evento', () => {
    const { service } = createHarness()
    const fx = seedTeam(service)
    const session = service.openSession({
      taskId: fx.task.id,
      subtaskId: null,
      roleId: fx.lead.id,
      kind: 'leader-acp',
      provider: 'claude',
      model: null,
      cwd: '/wt',
      providerSessionId: null,
    })
    const events: DomainEvent[] = []
    service.subscribe((e) => events.push(e.event))
    const draft = (text: string): LeaderActivityEventDraft => ({
      taskId: fx.task.id,
      sessionId: session.id,
      turnId: 'turn-1',
      at: 5,
      payload: { kind: 'text', text },
    })
    expect(service.appendLeaderActivity([])).toEqual([])
    const saved = service.appendLeaderActivity([
      draft('a'),
      draft('b'),
      draft('x'.repeat(MAX_ACTIVITY_TEXT_CHARS + 50)),
    ])
    expect(saved.map((e) => e.id)).toEqual([1, 2, 3])
    expect(events).toEqual([{ type: 'leader_activity.appended', events: saved }])
    const clipped = saved[2]!.payload
    expect(clipped.kind === 'text' && clipped.text.length).toBe(MAX_ACTIVITY_TEXT_CHARS)

    const page1 = service.listLeaderActivity(fx.task.id, null, 2)
    expect(page1.events.map((e) => e.id)).toEqual([1, 2])
    expect(page1).toMatchObject({ lastId: 2, hasMore: true })
    const page2 = service.listLeaderActivity(fx.task.id, page1.lastId, 2)
    expect(page2.events.map((e) => e.id)).toEqual([3])
    expect(page2).toMatchObject({ lastId: 3, hasMore: false })
    expect(service.listLeaderActivity('outra', null, 10)).toEqual({
      events: [],
      lastId: null,
      hasMore: false,
    })
    // Sessão que não é de Líder ACP não grava atividade de Líder.
    const member = seedWorkingSubtask(service, fx).session
    expect(() => service.appendLeaderActivity([{ ...draft('z'), sessionId: member.id }])).toThrow(
      expect.objectContaining({ code: 'invalid_input' }),
    )
  })

  it('leader_activity: rewind grava sem cortar, e o import do replay só compara com os ativos', () => {
    const { service } = createHarness()
    const fx = seedTeam(service)
    const session = service.openSession({
      taskId: fx.task.id,
      subtaskId: null,
      roleId: fx.lead.id,
      kind: 'leader-acp',
      provider: 'claude',
      model: null,
      cwd: '/wt',
      providerSessionId: null,
    })
    const add = (payload: LeaderActivityEventDraft['payload'], turnId = 't') =>
      service.appendLeaderActivity([
        { taskId: fx.task.id, sessionId: session.id, turnId, at: 5, payload },
      ])[0]!
    const first = add({ kind: 'prompt', text: 'um' })
    add({ kind: 'text', text: 'resposta um' })
    add({ kind: 'turn_end', stopReason: 'end_turn', error: null })
    const second = add({ kind: 'prompt', text: 'dois' }, 't2')
    add({ kind: 'text', text: 'resposta dois' }, 't2')
    add({ kind: 'turn_end', stopReason: 'end_turn', error: null }, 't2')
    const rewind = add({ kind: 'rewind', toEventId: second.id, files: false })
    // Nada some do banco.
    expect(service.listLeaderActivity(fx.task.id, null, 50).events).toHaveLength(7)
    expect(first.id).toBeLessThan(rewind.id)

    // O replay do fork termina em "resposta um" e o terminal acrescentou o trecho "no terminal".
    const replay: ActivityPayload[] = [
      { kind: 'prompt', text: 'um' },
      { kind: 'text', text: 'resposta um' },
      { kind: 'prompt', text: 'no terminal' },
      { kind: 'text', text: 'feito no terminal' },
    ]
    const added = service.importLeaderReplay(session.id, replay)
    expect(added.map((e) => e.payload.kind)).toEqual(['prompt', 'text', 'turn_end'])
    // Com os cortados valendo, "resposta dois" ficaria sem par e nada entraria.
    expect(service.importLeaderReplay(session.id, replay)).toEqual([])
  })

  it('projeto novo entra no fim e reorderProjects muda listProjects', () => {
    const { store } = createHarness()
    const mk = (id: string, createdAt: number) => ({
      id,
      name: id,
      rootPath: `/${id}`,
      textColor: null,
      bgColor: null,
      worktreesPath: null,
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
