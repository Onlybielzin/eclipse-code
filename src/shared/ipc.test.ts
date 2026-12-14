import { describe, expect, it } from 'vitest'
import { MAX_DESCRIPTION_CHARS } from './schemas'
import { parseIpcInvokeRequest } from './ipc'

describe('parseIpcInvokeRequest', () => {
  it('aceita comando valido', () => {
    const r = parseIpcInvokeRequest({
      channel: 'tasks.list',
      input: { projectId: 'p1', includeArchived: false },
    })
    expect(r.ok).toBe(true)
  })

  it('leader.queue.*: valida id, texto e chaves extras', () => {
    const ok = (channel: string, input: object) => parseIpcInvokeRequest({ channel, input }).ok
    expect(ok('leader.queue', { taskId: 't1' })).toBe(true)
    expect(ok('leader.queue', { taskId: 't1', x: 1 })).toBe(false)
    expect(ok('leader.queue.update', { taskId: 't1', id: 3, text: 'oi' })).toBe(true)
    expect(
      ok('leader.queue.update', {
        taskId: 't1',
        id: 3,
        text: 'x'.repeat(MAX_DESCRIPTION_CHARS + 1),
      }),
    ).toBe(false)
    expect(ok('leader.queue.update', { taskId: 't1', id: 3, text: 'oi', extra: true })).toBe(false)
    for (const channel of ['leader.queue.update', 'leader.queue.delete', 'leader.queue.sendNow']) {
      const base = channel === 'leader.queue.update' ? { text: 'oi' } : {}
      expect(ok(channel, { taskId: 't1', id: 0, ...base })).toBe(false)
      expect(ok(channel, { taskId: 't1', id: -1, ...base })).toBe(false)
      expect(ok(channel, { taskId: 't1', id: 1.5, ...base })).toBe(false)
      expect(ok(channel, { taskId: 't1', id: '1', ...base })).toBe(false)
      expect(ok(channel, { taskId: 't1', ...base })).toBe(false)
    }
    expect(ok('leader.queue.delete', { taskId: 't1', id: 1 })).toBe(true)
    expect(ok('leader.queue.sendNow', { taskId: 't1', id: 1 })).toBe(true)
  })

  it('roles.save: access é opcional, validado e devolvido ao main', () => {
    const base = {
      projectId: 'p1',
      name: 'Revisor',
      description: '',
      provider: 'claude',
      model: null,
      promptTemplate: 'x',
      isLead: false,
    }
    const parse = (extra: object) =>
      parseIpcInvokeRequest({ channel: 'roles.save', input: { ...base, ...extra } })
    const semCampo = parse({})
    // Ausente fica ausente: o TaskService decide (criação 'full', edição mantém o atual).
    expect(semCampo.ok && (semCampo.input as { access?: string }).access).toBeUndefined()
    const lido = parse({ access: 'read_only' })
    expect(lido.ok && (lido.input as { access: string }).access).toBe('read_only')
    expect(parse({ access: 'root' }).ok).toBe(false)
  })

  describe('status personalizados', () => {
    const ok = (channel: string, input: unknown) => parseIpcInvokeRequest({ channel, input }).ok
    it('taskStatuses.create: nome aparado de 1 a 40, cor #rrggbb, sem campo extra', () => {
      expect(ok('taskStatuses.create', { name: ' Bloqueada ', color: '#aabbcc' })).toBe(true)
      expect(ok('taskStatuses.create', { name: '   ', color: '#aabbcc' })).toBe(false)
      expect(ok('taskStatuses.create', { name: 'x'.repeat(41), color: '#aabbcc' })).toBe(false)
      expect(ok('taskStatuses.create', { name: 'Ok', color: 'red' })).toBe(false)
      expect(ok('taskStatuses.create', { name: 'Ok', color: '#abc' })).toBe(false)
      expect(ok('taskStatuses.create', { name: 'Ok', color: '#aabbcc', extra: 1 })).toBe(false)
    })
    it('taskStatuses.update: name e color aceitam null; campo extra e nome vazio não', () => {
      expect(ok('taskStatuses.update', { id: 'a_fazer', name: null, color: null })).toBe(true)
      expect(ok('taskStatuses.update', { id: 'a_fazer' })).toBe(true)
      expect(ok('taskStatuses.update', { id: 'a_fazer', name: '' })).toBe(false)
      expect(ok('taskStatuses.update', { id: 'a_fazer', color: '#12345g' })).toBe(false)
      expect(ok('taskStatuses.update', { id: 'a_fazer', taskCount: 3 })).toBe(false)
    })
    it('taskStatuses.create e update: behavior só active, standby ou done', () => {
      for (const behavior of ['active', 'standby', 'done']) {
        expect(ok('taskStatuses.create', { name: 'Ok', color: '#aabbcc', behavior })).toBe(true)
        expect(ok('taskStatuses.update', { id: 'x', behavior })).toBe(true)
      }
      expect(ok('taskStatuses.create', { name: 'Ok', color: '#aabbcc', behavior: 'parado' })).toBe(
        false,
      )
      expect(ok('taskStatuses.update', { id: 'x', behavior: null })).toBe(false)
      expect(ok('taskStatuses.update', { id: 'x', archives: true })).toBe(false)
    })
    it('taskStatuses.delete e list são estritos', () => {
      expect(ok('taskStatuses.delete', { id: 'x' })).toBe(true)
      expect(ok('taskStatuses.delete', { id: 'x', force: true })).toBe(false)
      expect(ok('taskStatuses.list', {})).toBe(true)
      expect(ok('taskStatuses.list', { x: 1 })).toBe(false)
    })
    it('tasks.setStatus: status OU customStatusId; "personalizado" direto e os dois juntos não', () => {
      expect(ok('tasks.setStatus', { taskId: 't', status: 'em_revisao' })).toBe(true)
      expect(ok('tasks.setStatus', { taskId: 't', customStatusId: 'c1' })).toBe(true)
      expect(ok('tasks.setStatus', { taskId: 't', status: 'personalizado' })).toBe(false)
      expect(ok('tasks.setStatus', { taskId: 't', status: 'a_fazer', customStatusId: 'c1' })).toBe(
        false,
      )
      expect(ok('tasks.setStatus', { taskId: 't' })).toBe(false)
    })
  })

  it('recusa canal desconhecido e prototipo', () => {
    for (const channel of ['nao.existe', '__proto__', 'toString']) {
      const r = parseIpcInvokeRequest({ channel, input: {} })
      expect(r.ok).toBe(false)
    }
  })

  it('recusa campo extra e tipo errado', () => {
    expect(parseIpcInvokeRequest({ channel: 'app.info', input: { x: 1 } }).ok).toBe(false)
    expect(
      parseIpcInvokeRequest({
        channel: 'terminal.resize',
        input: { sessionId: 's', cols: 0, rows: 10 },
      }).ok,
    ).toBe(false)
    expect(parseIpcInvokeRequest(null).ok).toBe(false)
  })

  it('settings.save aceita 1 a 100 ou null e recusa o resto', () => {
    const save = (input: unknown) => parseIpcInvokeRequest({ channel: 'settings.save', input }).ok
    const ok = { maxLiveAgents: 12, maxLiveMembersPerTask: null }
    expect(save(ok)).toBe(true)
    expect(save({ maxLiveAgents: 1, maxLiveMembersPerTask: 100 })).toBe(true)
    for (const bad of [0, 101, 1.5, '5', Infinity, -1]) {
      expect(save({ ...ok, maxLiveAgents: bad })).toBe(false)
      expect(save({ ...ok, maxLiveMembersPerTask: bad })).toBe(false)
    }
    expect(save({ ...ok, idleStandbyHours: 0 })).toBe(true)
    expect(save({ ...ok, idleStandbyHours: 720 })).toBe(true)
    for (const bad of [-1, 721, 1.5, '5', Infinity]) {
      expect(save({ ...ok, idleStandbyHours: bad })).toBe(false)
    }
    expect(save({ ...ok, releasedDoneHours: 0 })).toBe(true)
    for (const bad of [-1, 721, 1.5, '5']) {
      expect(save({ ...ok, releasedDoneHours: bad })).toBe(false)
    }
    expect(save({ ...ok, leaderMode: 'terminal' })).toBe(true)
    expect(save({ ...ok, leaderMode: 'janela' })).toBe(false)
    expect(save({ ...ok, extra: 1 })).toBe(false)
    expect(save({ maxLiveAgents: 3 })).toBe(false)
    const switchMode = (input: unknown) =>
      parseIpcInvokeRequest({ channel: 'leader.switchMode', input }).ok
    expect(switchMode({ taskId: 't1', mode: 'chat' })).toBe(true)
    expect(switchMode({ taskId: 't1', mode: 'terminal' })).toBe(true)
    expect(switchMode({ taskId: 't1', mode: 'outro' })).toBe(false)
    expect(switchMode({ taskId: 't1' })).toBe(false)
    expect(parseIpcInvokeRequest({ channel: 'settings.get', input: {} }).ok).toBe(true)
    expect(parseIpcInvokeRequest({ channel: 'settings.get', input: { x: 1 } }).ok).toBe(false)
  })

  it('tarefa de time aceita useWorktree false (roda na raiz)', () => {
    const r = parseIpcInvokeRequest({
      channel: 'tasks.create',
      input: { projectId: 'p', title: 'x', kind: 'team', useWorktree: false },
    })
    expect(r.ok).toBe(true)
  })

  it('tasks.create aceita descrição até 20_000 caracteres e recusa acima', () => {
    const create = (description: string) =>
      parseIpcInvokeRequest({
        channel: 'tasks.create',
        input: { projectId: 'p', title: 'x', description, kind: 'team', useWorktree: true },
      }).ok
    expect(create('a'.repeat(20_000))).toBe(true)
    expect(create('a'.repeat(20_001))).toBe(false)
  })

  it('projects.update exige nome e recusa campo extra; projects.add aceita initGit', () => {
    const update = (input: unknown) =>
      parseIpcInvokeRequest({ channel: 'projects.update', input }).ok
    expect(update({ projectId: 'p1', name: 'Novo' })).toBe(true)
    expect(update({ projectId: 'p1', name: '' })).toBe(false)
    expect(update({ projectId: 'p1', name: 'Novo', extra: 1 })).toBe(false)
    expect(update({ projectId: 'p1', name: 'N', textColor: '#5ab9fc', bgColor: '#5ab9fc29' })).toBe(
      true,
    )
    expect(update({ projectId: 'p1', name: 'N', textColor: null, bgColor: null })).toBe(true)
    expect(update({ projectId: 'p1', name: 'N', textColor: 'azul' })).toBe(false)
    expect(update({ projectId: 'p1', name: 'N', bgColor: '#5AB9FC' })).toBe(false)
    const add = (input: unknown) => parseIpcInvokeRequest({ channel: 'projects.add', input }).ok
    expect(add({ rootPath: '/abs/x', initGit: true })).toBe(true)
    expect(add({ rootPath: '/abs/x', initGit: 'sim' })).toBe(false)
  })

  it('projects.reorder exige lista de ids e recusa campo extra', () => {
    const reorder = (input: unknown) =>
      parseIpcInvokeRequest({ channel: 'projects.reorder', input }).ok
    expect(reorder({ projectIds: ['a', 'b'] })).toBe(true)
    expect(reorder({ projectIds: [''] })).toBe(false)
    expect(reorder({ projectIds: 'a' })).toBe(false)
    expect(reorder({ projectIds: [], extra: 1 })).toBe(false)
  })

  it('projeto exige caminho absoluto', () => {
    expect(
      parseIpcInvokeRequest({ channel: 'projects.add', input: { rootPath: 'rel/x' } }).ok,
    ).toBe(false)
    expect(
      parseIpcInvokeRequest({ channel: 'projects.add', input: { rootPath: '/abs/x' } }).ok,
    ).toBe(true)
    expect(
      parseIpcInvokeRequest({
        channel: 'projects.add',
        input: { rootPath: 'C:\\Users\\conta\\eclipse-code' },
      }).ok,
    ).toBe(true)
  })
})

describe('atalhos e terminais da tarefa', () => {
  const ok = (channel: string, input: unknown) => parseIpcInvokeRequest({ channel, input }).ok
  it('shortcuts.save valida nome, comando e projectId', () => {
    const base = { projectId: null, name: 'Testes', command: 'pnpm test' }
    expect(ok('shortcuts.save', base)).toBe(true)
    expect(ok('shortcuts.save', { ...base, projectId: 'p1', id: 's1' })).toBe(true)
    expect(ok('shortcuts.save', { ...base, name: '   ' })).toBe(false)
    expect(ok('shortcuts.save', { ...base, name: 'x'.repeat(61) })).toBe(false)
    expect(ok('shortcuts.save', { ...base, command: '  ' })).toBe(false)
    expect(ok('shortcuts.save', { ...base, command: 'x'.repeat(2001) })).toBe(false)
    expect(ok('shortcuts.save', { name: 'a', command: 'b' })).toBe(false)
    expect(ok('shortcuts.save', { ...base, extra: 1 })).toBe(false)
  })
  it('taskTerminals.open aceita só command, title e shortcutId opcionais', () => {
    expect(ok('taskTerminals.open', { taskId: 't' })).toBe(true)
    expect(
      ok('taskTerminals.open', { taskId: 't', command: 'ls', title: 'Lista', shortcutId: 's' }),
    ).toBe(true)
    expect(ok('taskTerminals.open', { taskId: 't', command: '   ' })).toBe(false)
    expect(ok('taskTerminals.open', { taskId: 't', cwd: '/' })).toBe(false)
    expect(ok('taskTerminals.close', { taskId: 't' })).toBe(false)
  })
})
