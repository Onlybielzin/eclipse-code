import { describe, expect, it } from 'vitest'
import { PR_CHECKS, PR_REVIEW, PR_STATE, branchChips } from './githubLabels'

describe('branchChips', () => {
  it('sem commit, não enviados (plural)', () => {
    expect(branchChips({ dirty: true, pushed: true, unpushed: 2 })).toEqual([
      { label: 'Sem commit', tone: 'warn' },
      { label: '2 não enviados', tone: 'muted' },
    ])
  })
  it('singular', () => {
    expect(branchChips({ dirty: false, pushed: true, unpushed: 1 })).toEqual([
      { label: '1 não enviado', tone: 'muted' },
    ])
  })
  it('branch não enviada, sem outros chips de envio', () => {
    expect(branchChips({ dirty: false, pushed: false, unpushed: 3 })).toEqual([
      { label: 'Não enviada', tone: 'muted' },
    ])
  })
  it('tudo em dia: nenhum chip', () => {
    expect(branchChips({ dirty: false, pushed: true, unpushed: 0 })).toEqual([])
  })
})

describe('rótulos da PR', () => {
  it('estado', () => {
    expect(Object.values(PR_STATE).map((s) => s.label)).toEqual([
      'Aberta',
      'Rascunho',
      'Mesclada',
      'Fechada',
    ])
    expect(PR_STATE.merged.icon).toBe('merge')
    expect(PR_STATE.closed.tone).toBe('bad')
  })
  it('checks: texto e ícone', () => {
    expect(PR_CHECKS.passing).toMatchObject({
      label: 'Checks passaram',
      icon: 'check',
      tone: 'good',
    })
    expect(PR_CHECKS.failing).toMatchObject({ label: 'Checks falharam', icon: 'x', tone: 'bad' })
    expect(PR_CHECKS.pending).toMatchObject({ label: 'Checks rodando', icon: 'ring', tone: 'warn' })
    expect(PR_CHECKS.none).toMatchObject({ label: 'Sem checks', icon: 'dot', tone: 'faint' })
  })
  it('revisão: texto e ícone', () => {
    expect(PR_REVIEW.approved).toMatchObject({ label: 'Aprovada', icon: 'check' })
    expect(PR_REVIEW.changes_requested).toMatchObject({ label: 'Mudanças pedidas', icon: 'x' })
    expect(PR_REVIEW.review_required).toMatchObject({
      label: 'Revisão pendente',
      icon: 'dot',
      tone: 'warn',
    })
    expect(PR_REVIEW.none).toMatchObject({ label: 'Sem revisão', tone: 'faint' })
  })
})
