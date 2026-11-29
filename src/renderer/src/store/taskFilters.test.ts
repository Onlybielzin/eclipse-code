import { describe, expect, it } from 'vitest'
import { TASK_WORKFLOW_STATUSES, type TaskStatusDefinition } from '@shared/domain'
import { splitTasks } from './format'
import { DEFAULT_STATUS_DEFS } from './statusDefs'
import { makeSubtask, makeTask } from '../test/fakeApi'
import {
  activePreset,
  activeTaskFilterCount,
  applyPreset,
  clearTaskFilters,
  EMPTY_TASK_FILTERS,
  filterTasks,
  normalizeTaskFilters,
  orderSubtasks,
  parseTaskFilters,
  resolveTaskFilters,
  removeTaskFilter,
  taskFilterChips,
  type TaskFilters,
} from './taskFilters'

const tasks = [
  makeTask('a', 'Relatório por oferta', { workflowStatus: 'a_fazer' }),
  makeTask('b', 'checkout novo', { workflowStatus: 'em_revisao', kind: 'solo' }),
  makeTask('c', 'pergunta solta', { workflowStatus: 'pergunta', kind: 'solo' }),
  makeTask('d', 'antigo', { workflowStatus: 'lancado' }),
]
const subtasks = {
  a: [makeSubtask('s1', 'a', { state: 'working' })],
  b: [makeSubtask('s2', 'b', { state: 'completed' })],
  c: [makeSubtask('s3', 'c', { state: 'submitted' })],
}
const ids = (f: TaskFilters, q = '') => filterTasks(tasks, f, q, subtasks).map((t) => t.id)

describe('filterTasks', () => {
  it('sem filtro mostra tudo', () => {
    expect(ids(EMPTY_TASK_FILTERS)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('status, tipo e rodando se somam (E)', () => {
    expect(ids({ ...EMPTY_TASK_FILTERS, statuses: ['a_fazer', 'pergunta'] })).toEqual(['a', 'c'])
    expect(ids({ ...EMPTY_TASK_FILTERS, kinds: ['solo'] })).toEqual(['b', 'c'])
    // working e submitted contam; completed não.
    expect(ids({ ...EMPTY_TASK_FILTERS, runningOnly: true, showDoneSubtasks: false })).toEqual([
      'a',
      'c',
    ])
    expect(
      ids({
        statuses: ['pergunta', 'a_fazer'],
        kinds: ['solo'],
        runningOnly: true,
        showDoneSubtasks: false,
        sort: 'updated',
        groupByStatus: false,
      }),
    ).toEqual(['c'])
  })

  it('busca ignora maiúsculas e acentos', () => {
    expect(ids(EMPTY_TASK_FILTERS, 'RELATORIO')).toEqual(['a'])
    expect(ids(EMPTY_TASK_FILTERS, '  check ')).toEqual(['b'])
    expect(ids(EMPTY_TASK_FILTERS, 'nada')).toEqual([])
  })

  it('busca casa o nome ou o pedido original', () => {
    const one = [makeTask('n', 'pedido longo do vings', { name: 'Nome curto' })]
    const find = (q: string) => filterTasks(one, EMPTY_TASK_FILTERS, q, {}).length
    expect(find('pedido')).toBe(1)
    expect(find('curto')).toBe(1)
    expect(find('nada')).toBe(0)
  })
})

describe('presets e normalização', () => {
  it('"Abertas" esconde Concluída e Cancelada; "Todas" limpa os status', () => {
    const open = applyPreset({ ...EMPTY_TASK_FILTERS, kinds: ['team'] }, 'open')
    expect(open.statuses).not.toContain('lancado')
    expect(open.statuses).not.toContain('cancelado')
    expect(open.statuses).toHaveLength(8)
    expect(open.statuses).toContain('em_espera')
    expect(open.kinds).toEqual(['team'])
    expect(activePreset(open)).toBe('open')
    expect(applyPreset(open, 'all').statuses).toEqual([])
    expect(activePreset(EMPTY_TASK_FILTERS)).toBe('all')
    expect(applyPreset(EMPTY_TASK_FILTERS, 'needs_me').statuses).toEqual(['pergunta', 'em_revisao'])
  })

  it('marcar todos equivale a nenhum e a ordem é a da tela', () => {
    expect(
      normalizeTaskFilters({
        statuses: [...TASK_WORKFLOW_STATUSES].reverse(),
        kinds: ['solo', 'team'],
        runningOnly: false,
        showDoneSubtasks: false,
        sort: 'updated',
        groupByStatus: false,
      }),
    ).toEqual(EMPTY_TASK_FILTERS)
    expect(
      normalizeTaskFilters({ ...EMPTY_TASK_FILTERS, statuses: ['lancado', 'a_fazer'] }).statuses,
    ).toEqual(['a_fazer', 'lancado'])
  })
})

describe('status personalizado que conclui a tarefa', () => {
  const done: TaskStatusDefinition = {
    id: '22222222-2222-4222-8222-222222222222',
    builtin: false,
    name: 'Entregue',
    defaultName: null,
    color: null,
    taskCount: 1,
    selectable: true,
    behavior: 'done',
    archives: true,
  }
  const defs = [...DEFAULT_STATUS_DEFS, done]

  it('o atalho "Abertas" esconde o status done e a lista o põe nas encerradas', () => {
    const open = applyPreset(EMPTY_TASK_FILTERS, 'open', defs)
    expect(open.statuses).not.toContain(done.id)
    expect(open.statuses).toContain('a_fazer')
    const task = makeTask('f', 'entregue', { workflowStatus: 'personalizado', customStatusId: done.id })
    expect(filterTasks([task], open, '', {})).toEqual([])
    expect(splitTasks([task], 'updated', defs)).toEqual({ open: [], archived: [task] })
  })
})

describe('atalho "Abertas" e status novo', () => {
  it('filtro "Abertas" salvo mostra a tarefa de um status criado depois', () => {
    const custom: TaskStatusDefinition = {
      id: '11111111-1111-4111-8111-111111111111',
      builtin: false,
      name: 'Bloqueada',
      defaultName: null,
      color: null,
      taskCount: 1,
      selectable: true,
      behavior: 'active',
      archives: false,
    }
    const defs = [...DEFAULT_STATUS_DEFS, custom]
    const saved = parseTaskFilters(
      JSON.stringify({ ...applyPreset(EMPTY_TASK_FILTERS, 'open'), openOnly: true }),
    )
    const blocked = makeTask('e', 'travada', {
      workflowStatus: 'personalizado',
      customStatusId: custom.id,
    })
    expect(filterTasks([blocked], saved, '', {})).toEqual([])
    const resolved = resolveTaskFilters(saved, defs)
    expect(filterTasks([blocked], resolved, '', {})).toEqual([blocked])
    expect(activePreset(resolved, defs)).toBe('open')
    // Filtro manual (sem a intencao) nao ganha status novo.
    const manual = parseTaskFilters(JSON.stringify({ statuses: ['a_fazer'] }))
    expect(resolveTaskFilters(manual, defs).statuses).toEqual(['a_fazer'])
  })
})

describe('chips', () => {
  it('um chip por categoria com rótulo curto', () => {
    const f: TaskFilters = {
      statuses: applyPreset(EMPTY_TASK_FILTERS, 'open').statuses,
      kinds: ['solo'],
      runningOnly: true,
      showDoneSubtasks: false,
      sort: 'updated',
      groupByStatus: false,
    }
    expect(taskFilterChips(f)).toEqual([
      { key: 'status', label: 'Sem Concluída, Cancelada' },
      { key: 'kind', label: 'Avulso' },
      { key: 'running', label: 'Agente rodando' },
    ])
    expect(activeTaskFilterCount(f)).toBe(3)
    expect(taskFilterChips(applyPreset(EMPTY_TASK_FILTERS, 'needs_me'))[0]?.label).toBe(
      'Precisam de mim',
    )
    expect(taskFilterChips({ ...EMPTY_TASK_FILTERS, statuses: ['a_fazer'] })[0]?.label).toBe(
      'A fazer',
    )
  })

  it('remover um chip limpa só aquela categoria', () => {
    const f: TaskFilters = {
      statuses: ['a_fazer'],
      kinds: ['team'],
      runningOnly: true,
      showDoneSubtasks: false,
      sort: 'updated',
      groupByStatus: false,
    }
    expect(removeTaskFilter(f, 'kind')).toEqual({ ...f, kinds: [] })
    expect(removeTaskFilter(f, 'status')).toEqual({ ...f, statuses: [] })
    expect(removeTaskFilter(f, 'running')).toEqual({
      ...f,
      runningOnly: false,
      showDoneSubtasks: false,
      sort: 'updated',
      groupByStatus: false,
    })
  })
})

describe('ordenação e agrupamento', () => {
  it('não viram chip nem contam no badge', () => {
    const f: TaskFilters = { ...EMPTY_TASK_FILTERS, sort: 'name', groupByStatus: true }
    expect(taskFilterChips(f)).toEqual([])
    expect(activeTaskFilterCount(f)).toBe(0)
  })

  it('Limpar filtros mantém ordem e agrupamento', () => {
    const f: TaskFilters = {
      ...EMPTY_TASK_FILTERS,
      statuses: ['a_fazer'],
      sort: 'status',
      groupByStatus: true,
    }
    expect(clearTaskFilters(f)).toEqual({
      ...EMPTY_TASK_FILTERS,
      sort: 'status',
      groupByStatus: true,
    })
  })

  it('valor salvo antigo, ausente ou inválido vira o padrão', () => {
    expect(parseTaskFilters(JSON.stringify({ statuses: ['a_fazer'] }))).toEqual({
      ...EMPTY_TASK_FILTERS,
      statuses: ['a_fazer'],
    })
    expect(parseTaskFilters(JSON.stringify({ sort: 'xx', groupByStatus: 'sim' }))).toEqual(
      EMPTY_TASK_FILTERS,
    )
    expect(parseTaskFilters(JSON.stringify({ sort: 'created', groupByStatus: true }))).toEqual({
      ...EMPTY_TASK_FILTERS,
      sort: 'created',
      groupByStatus: true,
    })
  })
})

describe('parseTaskFilters', () => {
  it('aceita o salvo e descarta lixo', () => {
    expect(
      parseTaskFilters(
        JSON.stringify({
          statuses: ['em_revisao', 'xx', 3, 'personalizado', '0b2f6c1e-1c52-4f3a-9d0e-6a1b7c8d9e0f'],
          kinds: ['solo'],
          runningOnly: true,
          showDoneSubtasks: false,
          sort: 'updated',
          groupByStatus: false,
        }),
      ),
    ).toEqual({
      // 'personalizado' puro não é filtro; o id (uuid) de um personalizado fica.
      statuses: ['em_revisao', '0b2f6c1e-1c52-4f3a-9d0e-6a1b7c8d9e0f'],
      kinds: ['solo'],
      runningOnly: true,
      showDoneSubtasks: false,
      sort: 'updated',
      groupByStatus: false,
    })
    expect(parseTaskFilters('{quebrado')).toEqual(EMPTY_TASK_FILTERS)
    expect(parseTaskFilters('null')).toEqual(EMPTY_TASK_FILTERS)
    expect(parseTaskFilters(null)).toEqual(EMPTY_TASK_FILTERS)
  })
})

describe('orderSubtasks', () => {
  it('em andamento primeiro por criação desc; encerradas por finalização desc (cai para updatedAt)', () => {
    const mk = (
      id: string,
      state: 'working' | 'completed' | 'failed' | 'input_required',
      o: object,
    ) => makeSubtask(id, 'a', { state, ...o })
    const out = orderSubtasks([
      mk('d-old', 'completed', { finishedAt: 100, updatedAt: 900 }),
      mk('w-old', 'working', { createdAt: 10 }),
      mk('d-null', 'failed', { finishedAt: null, updatedAt: 500 }),
      mk('w-new', 'input_required', { createdAt: 50 }),
      mk('d-new', 'completed', { finishedAt: 700, updatedAt: 700 }),
    ])
    expect(out.map((s) => s.id)).toEqual(['w-new', 'w-old', 'd-new', 'd-null', 'd-old'])
  })
})
