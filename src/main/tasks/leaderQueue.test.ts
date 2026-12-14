import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from './migrations'
import { migrate } from './sqliteTaskStore'
import { createHarness, seedTeam } from './testing'

describe('fila do chat do Líder (main)', () => {
  function setup() {
    const { service } = createHarness()
    const a = seedTeam(service, '/repo/a')
    const b = seedTeam(service, '/repo/b')
    return { service, a: a.task.id, b: b.task.id }
  }

  it('migração 21: banco 20 com avisos segue igual e from_user começa em 0', () => {
    const db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    for (const m of MIGRATIONS.filter((x) => x.version <= 20)) db.exec(m.sql)
    db.pragma('user_version = 20')
    db.exec(`INSERT INTO projects (id, name, root_path, created_at, updated_at, position)
      VALUES ('p', 'p', '/p', 1, 1, 0);
      INSERT INTO tasks (id, project_id, context_id, title, kind, status, created_at, updated_at)
      VALUES ('t1', 'p', 'c1', 't1', 'team', 'open', 1, 1);
      INSERT INTO leader_notices (task_id, text, created_at) VALUES ('t1', 'velho', 5);`)
    expect(migrate(db)).toBe(LATEST_SCHEMA_VERSION)
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(21)
    expect(db.prepare('SELECT text, from_user FROM leader_notices').all()).toEqual([
      { text: 'velho', from_user: 0 },
    ])
  })

  it('lista só mensagem do usuário pendente, em ordem, sem caminho de anexo', () => {
    const { service, a, b } = setup()
    service.enqueueLeaderNotice(a, 'aviso do app')
    const one = service.enqueueLeaderNotice(a, 'um', undefined, undefined, true)
    service.enqueueLeaderNotice(
      a,
      '',
      undefined,
      [{ path: '/x/y/nota.txt', name: 'nota.txt', mimeType: 'text/plain' }],
      true,
    )
    service.enqueueLeaderNotice(b, 'de outra', undefined, undefined, true)
    const sent = service.enqueueLeaderNotice(a, 'ja foi', undefined, undefined, true)
    service.markLeaderNoticeDelivered(sent.id)

    const queue = service.listQueuedLeaderMessages(a)
    expect(queue.map((m) => m.text)).toEqual(['um', ''])
    expect(queue[0]).toMatchObject({ id: one.id, attachments: [] })
    expect(queue[1]?.attachments).toEqual(['nota.txt'])
    expect(JSON.stringify(queue)).not.toContain('/x/y')
  })

  it('update troca o texto (aparado) e exige texto ou anexo', () => {
    const { service, a } = setup()
    const plain = service.enqueueLeaderNotice(a, 'um', undefined, undefined, true)
    const withFile = service.enqueueLeaderNotice(
      a,
      'dois',
      undefined,
      [{ path: '/p/n.txt', name: 'n.txt', mimeType: 'text/plain' }],
      true,
    )
    expect(service.updateQueuedLeaderMessage(a, plain.id, '  novo  ')).toMatchObject({
      id: plain.id,
      text: 'novo',
    })
    expect(service.listQueuedLeaderMessages(a)[0]?.text).toBe('novo')
    expect(() => service.updateQueuedLeaderMessage(a, plain.id, '   ')).toThrow('vazia')
    expect(service.updateQueuedLeaderMessage(a, withFile.id, '')).toMatchObject({
      text: '',
      attachments: ['n.txt'],
    })
  })

  it('update e delete de mensagem já entregue dão o erro de já enviada', () => {
    const { service, a } = setup()
    const n = service.enqueueLeaderNotice(a, 'x', undefined, undefined, true)
    service.markLeaderNoticeDelivered(n.id)
    for (const run of [
      () => service.updateQueuedLeaderMessage(a, n.id, 'y'),
      () => service.deleteQueuedLeaderMessage(a, n.id),
    ]) {
      expect(run).toThrow('A mensagem já foi enviada ao Líder.')
      try {
        run()
      } catch (error) {
        expect(error).toMatchObject({ code: 'conflict' })
      }
    }
  })

  it('outra tarefa, aviso do app e id inexistente dão not_found', () => {
    const { service, a, b } = setup()
    const mine = service.enqueueLeaderNotice(a, 'x', undefined, undefined, true)
    const app = service.enqueueLeaderNotice(a, 'aviso')
    for (const run of [
      () => service.updateQueuedLeaderMessage(b, mine.id, 'y'),
      () => service.deleteQueuedLeaderMessage(b, mine.id),
      () => service.deleteQueuedLeaderMessage(a, app.id),
      () => service.updateQueuedLeaderMessage(a, 9999, 'y'),
    ]) {
      expect(run).toThrow(expect.objectContaining({ code: 'not_found' }))
    }
    expect(service.listQueuedLeaderMessages(a)).toHaveLength(1)
  })

  it('delete marca -3, tira da fila e o aviso não volta como pendente', () => {
    const { service, a } = setup()
    const n = service.enqueueLeaderNotice(a, 'x', undefined, undefined, true)
    service.deleteQueuedLeaderMessage(a, n.id)
    expect(service.listQueuedLeaderMessages(a)).toEqual([])
    expect(service.listPendingLeaderNotices(a)).toEqual([])
    expect(() => service.deleteQueuedLeaderMessage(a, n.id)).toThrow(
      expect.objectContaining({ code: 'not_found' }),
    )
  })
})
