// Reinicio do app: grava num arquivo SQLite, fecha, reabre e roda recoverAfterRestart.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RESTART_PAUSE_MESSAGE } from '@shared/subtaskRules'
import { LATEST_SCHEMA_VERSION } from './migrations'
import {
  createHarness,
  sampleDelivery,
  seedTeam,
  seedWorkingSubtask,
  type Harness,
} from './testing'

let dir: string
let dbPath: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'eclipse-next-tasks-'))
  dbPath = join(dir, 'eclipse-code.sqlite')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function reboot(before: Harness, prefix: string): Harness {
  before.store.close()
  return createHarness(dbPath, prefix)
}

describe('recuperação no boot', () => {
  it('dados sobrevivem ao reinício e a migração não roda de novo', () => {
    const h1 = createHarness(dbPath, 'a')
    const fx = seedTeam(h1.service)
    const revision = h1.store.latestRevision()
    const h2 = reboot(h1, 'b')
    expect(h2.store.db.pragma('user_version', { simple: true })).toBe(LATEST_SCHEMA_VERSION)
    expect(h2.service.getTask(fx.task.id)).toEqual(fx.task)
    expect(h2.service.listRoles(fx.project.id)).toHaveLength(2)
    // Revisão continua crescendo depois do reinício.
    h2.service.addProject({ rootPath: '/repo/outro' })
    expect(h2.store.latestRevision()).toBeGreaterThan(revision)
    h2.store.close()
  })

  it('a parada pelo reinício não conta como atividade da tarefa', () => {
    const h1 = createHarness(dbPath, 'a')
    const fx = seedTeam(h1.service)
    const working = seedWorkingSubtask(h1.service, fx, 'no meio do turno')
    // Turno aberto: a recuperação passa por applyFinishTurn, não só por pauseAfterRestart.
    h1.service.startTurn({
      sessionId: working.session.id,
      subtaskId: working.subtask.id,
      author: 'leader',
      parts: [{ kind: 'text', text: 'vai' }],
    })
    const before = h1.service.getTask(fx.task.id)
    const h2 = reboot(h1, 'b')
    h2.service.recoverAfterRestart()
    expect(h2.service.getSubtask(working.subtask.id).state).toBe('input_required')
    expect(h2.service.getTask(fx.task.id).updatedAt).toBe(before.updatedAt)
  })

  it('membro que não volta: sessão encerrada, subtarefa parada esperando o Líder, turno fechado', () => {
    const h1 = createHarness(dbPath, 'a')
    const fx = seedTeam(h1.service)
    const midTurn = seedWorkingSubtask(h1.service, fx, 'no meio do turno')
    const turn = h1.service.startTurn({
      sessionId: midTurn.session.id,
      subtaskId: midTurn.subtask.id,
      author: 'leader',
      parts: [{ kind: 'text', text: 'vai' }],
    })
    h1.service.appendActivity([
      {
        sessionId: midTurn.session.id,
        subtaskId: midTurn.subtask.id,
        turnId: turn.id,
        at: 5,
        payload: { kind: 'text', text: 'trabalhando... STATUS: PRONTO' },
      },
    ])
    const waiting = seedWorkingSubtask(h1.service, fx, 'em dúvida')
    h1.service.transitionSubtask(waiting.subtask.id, 'input_required')
    const queued = h1.service.createSubtask({
      taskId: fx.task.id,
      roleId: fx.dev.id,
      title: 'na fila',
      instructions: 'x',
      referenceTaskIds: [],
    })
    const done = seedWorkingSubtask(h1.service, fx, 'já pronta')
    h1.service.transitionSubtask(done.subtask.id, 'completed')
    h1.service.endSession(done.session.id, { reason: 'closed', exitCode: 0 })

    const h2 = reboot(h1, 'b')
    const report = h2.service.recoverAfterRestart()

    const pausedIds = report.pausedSubtasks.map((s) => s.id).sort()
    expect(pausedIds).toEqual([midTurn.subtask.id, waiting.subtask.id, queued.id].sort())
    // Nada vira cancelada nem bloqueada: tudo para em dúvida, esperando o Líder.
    for (const id of pausedIds) {
      expect(h2.service.getSubtask(id)).toMatchObject({
        state: 'input_required',
        failureCode: null,
        statusMessage: RESTART_PAUSE_MESSAGE,
        finishedAt: null,
      })
    }
    expect(RESTART_PAUSE_MESSAGE).toBe('parada: o app reiniciou')
    expect(h2.service.getSubtask(done.subtask.id).state).toBe('completed')
    expect(h2.service.listOpenSessions()).toEqual([])
    expect(h2.service.getSession(midTurn.session.id)).toMatchObject({
      status: 'exited',
      endReason: 'lost_on_restart',
      activeTurnId: null,
      // O id do provedor fica: responder reabre o membro com session/load.
      providerSessionId: 'acp-1',
    })
    const closedTurn = h2.store.getTurn(turn.id)
    expect(closedTurn?.endedAt).not.toBeNull()
    expect(closedTurn?.error?.code).toBe('app_restarted')
    expect(closedTurn?.finalText).toBe('trabalhando... STATUS: PRONTO')

    // Rodar de novo não muda o estado: o relatório só repete as subtarefas ainda paradas.
    const second = h2.service.recoverAfterRestart()
    expect(second.lostSessions).toEqual([])
    expect(second.deliveredSubtasks).toEqual([])
    expect(second.leadersToResume).toEqual([])
    expect(second.pausedSubtasks.map((s) => s.id).sort()).toEqual(
      h2.service
        .listSubtasks(fx.task.id)
        .filter((s) => s.state === 'input_required')
        .map((s) => s.id)
        .sort(),
    )
    h2.store.close()
  })

  it('reinício deixa um aviso durável por subtarefa parada, com ou sem turno aberto', () => {
    const h1 = createHarness(dbPath, 'a')
    const fx = seedTeam(h1.service)
    const midTurn = seedWorkingSubtask(h1.service, fx, 'no meio do turno')
    h1.service.startTurn({
      sessionId: midTurn.session.id,
      subtaskId: midTurn.subtask.id,
      author: 'leader',
      parts: [],
    })
    const waiting = seedWorkingSubtask(h1.service, fx, 'em dúvida')
    h1.service.transitionSubtask(waiting.subtask.id, 'input_required')
    const queued = h1.service.createSubtask({
      taskId: fx.task.id,
      roleId: fx.dev.id,
      title: 'na fila',
      instructions: 'x',
      referenceTaskIds: [],
    })

    const h2 = reboot(h1, 'b')
    h2.service.recoverAfterRestart({
      composeLostNotice: (subtask) =>
        `[eclipse] ${subtask.id} parou: ${subtask.state} ${subtask.statusMessage}`,
    })
    const expected = [midTurn.subtask.id, waiting.subtask.id, queued.id].map(
      (id) => `[eclipse] ${id} parou: input_required ${RESTART_PAUSE_MESSAGE}`,
    )
    const notices = h2.service.listPendingLeaderNotices(fx.task.id).map((n) => n.text)
    expect(notices.sort()).toEqual([...expected].sort())

    // Gravado no SQLite: sobrevive a outro reinício até ser entregue. O segundo reinício, sem
    // decisão do Líder, avisa de novo (o Líder novo não viu o primeiro). O aviso antigo
    // pendente fica: a fila nunca descarta (pode ser uma dúvida do membro).
    const h3 = reboot(h2, 'c')
    const again = h3.service.recoverAfterRestart({ composeLostNotice: () => 'repetido' })
    expect(again.pausedSubtasks.map((s) => s.id).sort()).toEqual(
      [midTurn.subtask.id, waiting.subtask.id, queued.id].sort(),
    )
    const pending = h3.service.listPendingLeaderNotices(fx.task.id)
    expect(pending).toHaveLength(6)
    expect(pending.filter((n) => n.text === 'repetido')).toHaveLength(3)
    expect(h3.service.listTasksWithPendingLeaderNotices()).toEqual([fx.task.id])
    h3.service.markLeaderNoticeDelivered(pending[0]!.id)
    expect(h3.service.listPendingLeaderNotices(fx.task.id)).toHaveLength(5)
    // O aviso guarda a subtarefa; descartar por subtarefa tira so os avisos dela (e sobrevive ao reinício).
    const ids = [midTurn.subtask.id, waiting.subtask.id, queued.id]
    expect(pending.map((n) => n.subtaskId).sort()).toEqual([...ids, ...ids].sort())
    const target = pending[1]!.subtaskId!
    h3.service.discardPendingLeaderNoticesForSubtasks(fx.task.id, [target])
    const left = h3.service.listPendingLeaderNotices(fx.task.id)
    expect(left.some((n) => n.subtaskId === target)).toBe(false)
    expect(left.map((n) => n.id)).toEqual(
      pending
        .slice(1)
        .filter((n) => n.subtaskId !== target)
        .map((n) => n.id),
    )
    h3.store.close()
  })

  it('entrega pronta ou bloqueada gravada antes da queda vale; dúvida gravada fica parada', () => {
    const h1 = createHarness(dbPath, 'a')
    const fx = seedTeam(h1.service)
    const ok = seedWorkingSubtask(h1.service, fx, 'entregou')
    h1.service.startTurn({
      sessionId: ok.session.id,
      subtaskId: ok.subtask.id,
      author: 'leader',
      parts: [],
    })
    h1.service.recordDelivery(ok.session.id, sampleDelivery('completed', 'tudo certo'))
    const ask = seedWorkingSubtask(h1.service, fx, 'perguntou')
    h1.service.startTurn({
      sessionId: ask.session.id,
      subtaskId: ask.subtask.id,
      author: 'leader',
      parts: [],
    })
    h1.service.recordDelivery(ask.session.id, sampleDelivery('input_required', 'qual tabela?'))
    const stuck = seedWorkingSubtask(h1.service, fx, 'travou')
    h1.service.startTurn({
      sessionId: stuck.session.id,
      subtaskId: stuck.subtask.id,
      author: 'leader',
      parts: [],
    })
    h1.service.recordDelivery(stuck.session.id, sampleDelivery('failed', 'sem acesso ao banco'))

    const h2 = reboot(h1, 'b')
    const report = h2.service.recoverAfterRestart({ composeLostNotice: (s) => `parou ${s.id}` })
    expect(report.deliveredSubtasks.map((s) => s.id).sort()).toEqual(
      [ok.subtask.id, stuck.subtask.id].sort(),
    )
    expect(h2.service.getSubtask(ok.subtask.id)).toMatchObject({
      state: 'completed',
      failureCode: null,
    })
    expect(h2.service.getSubtask(stuck.subtask.id)).toMatchObject({
      state: 'failed',
      failureCode: 'member_blocked',
    })
    expect(report.pausedSubtasks.map((s) => s.id)).toEqual([ask.subtask.id])
    expect(h2.service.getSubtask(ask.subtask.id)).toMatchObject({
      state: 'input_required',
      statusMessage: RESTART_PAUSE_MESSAGE,
    })
    // Só a parada gera aviso de reinício; as entregues avisam pelo fim de turno (relay).
    expect(h2.service.listPendingLeaderNotices(fx.task.id).map((n) => n.text)).toEqual([
      `parou ${ask.subtask.id}`,
    ])
    h2.store.close()
  })

  it('sessão que voltou (sobrevivente) fica intacta', () => {
    const h1 = createHarness(dbPath, 'a')
    const fx = seedTeam(h1.service)
    const back = seedWorkingSubtask(h1.service, fx, 'voltou')
    h1.service.transitionSubtask(back.subtask.id, 'input_required')
    const h2 = reboot(h1, 'b')
    const report = h2.service.recoverAfterRestart({
      survivingSessionIds: new Set([back.session.id]),
    })
    expect(report.lostSessions).toEqual([])
    expect(report.pausedSubtasks).toEqual([])
    expect(h2.service.getSubtask(back.subtask.id).state).toBe('input_required')
    expect(h2.service.getSession(back.session.id).status).toBe('starting')
    h2.store.close()
  })

  it('Líder perdido volta em leadersToResume com o id do provedor, e abre sessão nova', () => {
    const h1 = createHarness(dbPath, 'a')
    const fx = seedTeam(h1.service)
    const leader = h1.service.openSession({
      taskId: fx.task.id,
      subtaskId: null,
      roleId: fx.lead.id,
      kind: 'leader-pty',
      provider: 'claude',
      model: 'opus',
      cwd: '/wt/corrigir-login',
      providerSessionId: null,
    })
    h1.service.updateSession(leader.id, { status: 'running', providerSessionId: 'claude-abc' })
    // Tarefa sem providerSessionId conhecido não entra na lista.
    const other = h1.service.createTask({
      projectId: fx.project.id,
      title: 'Sem id',
      kind: 'solo',
      worktreePath: null,
      branch: null,
      baseBranch: null,
      leadRoleId: null,
      soloProvider: 'codex',
    })
    h1.service.openSession({
      taskId: other.id,
      subtaskId: null,
      roleId: null,
      kind: 'leader-pty',
      provider: 'codex',
      model: null,
      cwd: '/repo/projeto',
      providerSessionId: null,
    })

    // Tarefa em espera não reabre o Líder no reinício.
    const waiting = h1.service.createTask({
      projectId: fx.project.id,
      title: 'Em espera',
      kind: 'solo',
      worktreePath: null,
      branch: null,
      baseBranch: null,
      leadRoleId: null,
      soloProvider: 'codex',
    })
    const waitingLeader = h1.service.openSession({
      taskId: waiting.id,
      subtaskId: null,
      roleId: null,
      kind: 'leader-pty',
      provider: 'codex',
      model: null,
      cwd: '/repo/projeto',
      providerSessionId: null,
    })
    h1.service.updateSession(waitingLeader.id, { status: 'running', providerSessionId: 'codex-w' })
    h1.service.setTaskWorkflowStatus(waiting.id, 'em_espera', 'user')

    // Personalizado com behavior standby também não reabre; o active reabre como antes.
    const standbyStatus = h1.service.createTaskStatus({ name: 'Pausada', color: '#00ff00', behavior: 'standby' })
    const paused = h1.service.createTask({
      projectId: fx.project.id,
      title: 'Standby personalizado',
      kind: 'solo',
      worktreePath: null,
      branch: null,
      baseBranch: null,
      leadRoleId: null,
      soloProvider: 'codex',
    })
    const pausedLeader = h1.service.openSession({
      taskId: paused.id,
      subtaskId: null,
      roleId: null,
      kind: 'leader-pty',
      provider: 'codex',
      model: null,
      cwd: '/repo/projeto',
      providerSessionId: null,
    })
    h1.service.updateSession(pausedLeader.id, { status: 'running', providerSessionId: 'codex-p' })
    h1.service.setTaskCustomStatus(paused.id, standbyStatus.id, 'user')

    const h2 = reboot(h1, 'b')
    const report = h2.service.recoverAfterRestart()
    expect(report.leadersToResume.map((s) => [s.taskId, s.providerSessionId])).toEqual([
      [fx.task.id, 'claude-abc'],
    ])
    expect(report.pausedSubtasks).toEqual([])
    expect(h2.service.getLiveLeaderSession(fx.task.id)).toBeNull()
    const resumed = h2.service.openSession({
      taskId: fx.task.id,
      subtaskId: null,
      roleId: fx.lead.id,
      kind: 'leader-pty',
      provider: 'claude',
      model: 'opus',
      cwd: '/wt/corrigir-login',
      providerSessionId: 'claude-abc',
    })
    expect(h2.service.getLiveLeaderSession(fx.task.id)?.id).toBe(resumed.id)
    h2.store.close()
  })

  it('Líder ACP perdido no meio do turno ganha turn_end app_restarted e volta para retomar', () => {
    const h1 = createHarness(dbPath, 'a')
    const fx = seedTeam(h1.service)
    const open = (taskId: string) =>
      h1.service.openSession({
        taskId,
        subtaskId: null,
        roleId: fx.lead.id,
        kind: 'leader-acp',
        provider: 'claude',
        model: null,
        cwd: '/wt/corrigir-login',
        providerSessionId: null,
      })
    const leader = open(fx.task.id)
    h1.service.updateSession(leader.id, { status: 'running', providerSessionId: 'claude-acp' })
    const at = 1
    h1.service.appendLeaderActivity([
      { taskId: fx.task.id, sessionId: leader.id, turnId: 'turn-1', at, payload: { kind: 'prompt', text: 'oi' } },
      { taskId: fx.task.id, sessionId: leader.id, turnId: 'turn-1', at, payload: { kind: 'text', text: 'vou' } },
    ])
    // Outra tarefa cujo último evento já é turn_end: nada a fechar.
    const done = h1.service.createTask({
      projectId: fx.project.id,
      title: 'Terminou',
      kind: 'team',
      worktreePath: null,
      branch: null,
      baseBranch: null,
      leadRoleId: fx.lead.id,
      soloProvider: null,
    })
    const doneLeader = open(done.id)
    h1.service.updateSession(doneLeader.id, { status: 'running', providerSessionId: 'claude-ok' })
    h1.service.appendLeaderActivity([
      { taskId: done.id, sessionId: doneLeader.id, turnId: 't', at, payload: { kind: 'turn_end', stopReason: 'end_turn', error: null } },
    ])

    const h2 = reboot(h1, 'b')
    const report = h2.service.recoverAfterRestart()
    // So o Líder que caiu no meio do turno; o que já tinha turn_end fica de fora.
    expect(report.interruptedLeaderTaskIds).toEqual([fx.task.id])
    expect(report.leadersToResume.map((s) => [s.taskId, s.providerSessionId, s.kind])).toEqual([
      [fx.task.id, 'claude-acp', 'leader-acp'],
      [done.id, 'claude-ok', 'leader-acp'],
    ])
    const events = h2.service.listLeaderActivity(fx.task.id, null, 10).events
    expect(events.map((e) => e.payload.kind)).toEqual(['prompt', 'text', 'turn_end'])
    expect(events.at(-1)).toMatchObject({
      turnId: 'turn-1',
      payload: { kind: 'turn_end', stopReason: null, error: { code: 'app_restarted' } },
    })
    expect(h2.service.listLeaderActivity(done.id, null, 10).events).toHaveLength(1)
    expect(h2.service.getLiveLeaderSession(fx.task.id)).toBeNull()
    h2.store.close()
  })

  it('Líder ACP cujo último evento é rewind não conta como turno interrompido', () => {
    const h1 = createHarness(dbPath, 'a')
    const fx = seedTeam(h1.service)
    const leader = h1.service.openSession({
      taskId: fx.task.id,
      subtaskId: null,
      roleId: fx.lead.id,
      kind: 'leader-acp',
      provider: 'claude',
      model: null,
      cwd: '/wt/corrigir-login',
      providerSessionId: null,
    })
    h1.service.updateSession(leader.id, { status: 'running', providerSessionId: 'claude-rw' })
    h1.service.appendLeaderActivity([
      { taskId: fx.task.id, sessionId: leader.id, turnId: 'r', at: 1, payload: { kind: 'rewind', toEventId: 1, files: false } },
    ])
    const h2 = reboot(h1, 'b')
    const report = h2.service.recoverAfterRestart()
    expect(report.interruptedLeaderTaskIds).toEqual([])
    expect(h2.service.listLeaderActivity(fx.task.id, null, 10).events).toHaveLength(1)
    h2.store.close()
  })
})
