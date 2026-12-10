import { describe, expect, it } from 'vitest'
import type { Project, Role, Subtask, Task, UserQuestion } from '@shared/domain'
import type { LeaderActivityState } from '@shared/running'
import { buildRunningTasks } from './runningService'
import type { WallSource } from './wallService'

const project = (id: string, name: string) => ({ id, name, rootPath: `/r/${id}` }) as Project
const role = { id: 'dev', name: 'Dev' } as Role
const task = (id: string, p: string, extra: Partial<Task> = {}) =>
  ({
    id,
    projectId: p,
    name: `n-${id}`,
    kind: 'team',
    status: 'open',
    workflowStatus: 'em_andamento',
    updatedAt: 5,
    ...extra,
  }) as Task
const sub = (id: string, taskId: string, state: Subtask['state']) =>
  ({ id, taskId, roleId: 'dev', title: id, state }) as Subtask

function source(tasks: Task[], subs: Subtask[] = [], questions: UserQuestion[] = []): WallSource {
  return {
    listProjects: () => [project('p1', 'alfa'), project('p2', 'beta')],
    listRoles: () => [role],
    listTasks: (pid, o) =>
      tasks.filter((t) => t.projectId === pid && (o.includeArchived || t.status === 'open')),
    listSubtasks: (tid) => subs.filter((s) => s.taskId === tid),
    listOpenQuestions: (pid) =>
      questions.filter((q) => tasks.find((t) => t.id === q.taskId)?.projectId === pid),
    listTaskStatuses: () => [],
    getAgentLimitSettings: () => ({
      maxLiveAgents: null,
      maxLiveMembersPerTask: null,
      idleStandbyHours: 0,
      releasedDoneHours: 24,
      leaderMode: 'chat',
    }),
  }
}
const none = () => 'none' as LeaderActivityState
const ids = (r: { taskId: string }[]) => r.map((t) => t.taskId)

describe('buildRunningTasks', () => {
  it('inclui só tarefa ativa, de qualquer projeto, e ignora a arquivada', () => {
    const tasks = [
      task('a', 'p1'),
      task('b', 'p2'),
      task('idle', 'p1'),
      task('done', 'p1'),
      task('old', 'p1', { status: 'archived' }),
    ]
    const subs = [
      sub('s1', 'a', 'working'),
      sub('s2', 'b', 'submitted'),
      sub('s3', 'done', 'completed'),
      sub('s4', 'old', 'working'),
      sub('s5', 'a', 'failed'),
    ]
    const r = buildRunningTasks(source(tasks, subs), none)
    expect(ids(r).sort()).toEqual(['a', 'b'])
    const a = r.find((t) => t.taskId === 'a')!
    expect(a).toMatchObject({
      projectName: 'alfa',
      taskName: 'n-a',
      leader: 'none',
      openQuestions: 0,
    })
    expect(a.members).toEqual([{ subtaskId: 's1', role: 'Dev', title: 's1', state: 'working' }])
  })

  it('Líder trabalhando ativa a tarefa (pty ou ACP: vem do mesmo método); idle e none não', () => {
    const tasks = [task('w', 'p1'), task('i', 'p1'), task('n', 'p2')]
    const act: Record<string, LeaderActivityState> = { w: 'working', i: 'idle', n: 'none' }
    expect(ids(buildRunningTasks(source(tasks), (id) => act[id]!))).toEqual(['w'])
  })

  it('subtarefa input_required ativa a tarefa', () => {
    expect(
      ids(buildRunningTasks(source([task('a', 'p1')], [sub('s', 'a', 'input_required')]), none)),
    ).toEqual(['a'])
  })

  it('pergunta aberta ativa a tarefa e conta no item', () => {
    const q = [{ id: 'q', taskId: 'a', status: 'open' }] as UserQuestion[]
    const r = buildRunningTasks(source([task('a', 'p1')], [], q), (): LeaderActivityState => 'idle')
    expect(r).toMatchObject([{ taskId: 'a', openQuestions: 1, leader: 'idle' }])
  })

  it('watched_ids traz a tarefa parada, mas não a arquivada nem a desconhecida', () => {
    const tasks = [task('p', 'p1'), task('old', 'p1', { status: 'archived' })]
    expect(ids(buildRunningTasks(source(tasks), none, ['p', 'old', 'zzz']))).toEqual(['p'])
  })

  it('ordem: pergunta, agente trabalhando, acompanhada; updated_at mais novo primeiro em cada grupo', () => {
    const tasks = [
      task('w-old', 'p1', { updatedAt: 1 }),
      task('w-new', 'p2', { updatedAt: 9 }),
      task('q', 'p1', { updatedAt: 0 }),
      task('watch', 'p1', { updatedAt: 99 }),
    ]
    const subs = [sub('s1', 'w-old', 'working'), sub('s2', 'w-new', 'working')]
    const q = [{ id: 'q1', taskId: 'q', status: 'open' }] as UserQuestion[]
    expect(ids(buildRunningTasks(source(tasks, subs, q), none, ['watch']))).toEqual([
      'q',
      'w-new',
      'w-old',
      'watch',
    ])
  })
})
