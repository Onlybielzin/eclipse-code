import { describe, expect, it } from 'vitest'
import { issueRefSchema, issueUrl } from './schemas'

describe('issueRefSchema', () => {
  it.each([
    ['ereemby/tasks#72', 'ereemby/tasks#72'],
    ['  ereemby/tasks#72 ', 'ereemby/tasks#72'],
    ['https://github.com/ereemby/tasks/issues/72', 'ereemby/tasks#72'],
    ['https://github.com/o.w-n_er/re.po-x_y/issues/1/', 'o.w-n_er/re.po-x_y#1'],
    ['https://github.com/a/b/issues/5#issuecomment-9', 'a/b#5'],
    ['https://github.com/a/b/issues/5?x=1', 'a/b#5'],
  ])('aceita %s', (input, ref) => {
    expect(issueRefSchema.parse(input)).toBe(ref)
  })

  it.each([
    '',
    'ereemby/tasks',
    'ereemby/tasks#0',
    'ereemby/tasks#-1',
    'ereemby/tasks#1.5',
    'ereemby/tasks#abc',
    '/tasks#72',
    'a b/tasks#72',
    'ereemby/ta$ks#72',
    'a/b/c#72',
    '#72',
    'https://github.com/a/b/pull/72',
    'https://github.com/a/b/issues/x',
    'https://gitlab.com/a/b/issues/72',
    'http://github.com/a/b/issues/72',
  ])('rejeita %j', (input) => {
    expect(issueRefSchema.safeParse(input).success).toBe(false)
  })

  it('monta a url a partir do ref', () => {
    expect(issueUrl('ereemby/tasks#72')).toBe('https://github.com/ereemby/tasks/issues/72')
  })
})
