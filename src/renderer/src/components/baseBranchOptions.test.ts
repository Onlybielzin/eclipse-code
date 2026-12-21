import { describe, expect, it } from 'vitest'
import { makeTask } from '../test/fakeApi'
import { buildBaseOptions } from './baseBranchOptions'

const base = {
  defaultBranch: 'main',
  branches: ['main', 'develop', 'feat/api'],
  projectId: 'p1',
  query: '',
}

describe('buildBaseOptions', () => {
  it('ordem: padrão, tarefas abertas, branches sem repetir', () => {
    const tasks = [
      makeTask('a', 'Api', { branch: 'feat/api' }),
      makeTask('b', 'Sem branch', { branch: null }),
      makeTask('c', 'Arquivada', { branch: 'feat/old', status: 'archived' }),
      makeTask('d', 'Outro projeto', { branch: 'feat/z', projectId: 'p2' }),
      makeTask('e', 'Na padrão', { branch: 'main' }),
    ]
    const out = buildBaseOptions({ ...base, tasks })
    expect(out.map((o) => `${o.group}:${o.label}`)).toEqual([
      'Padrão:Branch padrão (main)',
      'Tarefas abertas:Api',
      'Branches:develop',
    ])
    expect(out[0]?.value).toBeNull()
    expect(out[1]?.value).toBe('feat/api')
  })

  it('filtra pelo texto e oferece o texto livre quando não está na lista', () => {
    const tasks = [makeTask('a', 'Api', { branch: 'feat/api' })]
    expect(buildBaseOptions({ ...base, tasks, query: 'dev' }).map((o) => o.label)).toEqual([
      'develop',
      'Usar "dev"',
    ])
    expect(buildBaseOptions({ ...base, tasks, query: 'develop' }).map((o) => o.label)).toEqual([
      'develop',
    ])
  })

  it('sem branch padrão conhecida o rótulo não inventa nome', () => {
    expect(buildBaseOptions({ ...base, defaultBranch: null, tasks: [] })[0]?.label).toBe(
      'Branch padrão',
    )
  })
})
