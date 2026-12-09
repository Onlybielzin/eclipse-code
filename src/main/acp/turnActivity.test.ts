import { describe, expect, it } from 'vitest'
import type { SessionUpdate } from '@agentclientprotocol/sdk'
import {
  MAX_ACTIVITY_DIFFS,
  MAX_ACTIVITY_TEXT_CHARS,
  type ActivityPayload,
} from '@shared/domain'
import type { MemberActivityDraft } from '@shared/ports'
import { TurnActivity } from './turnActivity'

function setup() {
  const events: MemberActivityDraft[] = []
  const activity = new TurnActivity(
    { sessionId: 's1', subtaskId: 'st1', turnId: 't1' },
    { now: () => 1 },
    (draft) => events.push(draft),
    1_000,
  )
  const payloads = (): ActivityPayload[] => events.map((e) => e.payload)
  return { activity, payloads }
}

const diff = (path: string, oldText: string | null, newText: string) =>
  ({ type: 'diff', path, oldText, newText }) as const

describe('TurnActivity: diffs', () => {
  it('Edit com diff no tool_call chega em diffs e o resultado repete o diff sem a linha [diff]', () => {
    const { activity, payloads } = setup()
    activity.update({
      sessionUpdate: 'tool_call',
      toolCallId: 'c1',
      title: 'Edit a.ts',
      kind: 'edit',
      status: 'pending',
      content: [diff('/w/a.ts', 'a', 'b')],
    } as SessionUpdate)
    activity.update({
      sessionUpdate: 'tool_call_update',
      toolCallId: 'c1',
      status: 'completed',
      content: [{ type: 'content', content: { type: 'text', text: 'ok' } }],
    } as SessionUpdate)
    const [call, result] = payloads()
    expect(call).toMatchObject({
      kind: 'tool_call',
      diffs: [{ path: '/w/a.ts', oldText: 'a', newText: 'b' }],
    })
    expect(result).toMatchObject({
      kind: 'tool_result',
      output: 'ok',
      diffs: [{ path: '/w/a.ts' }],
    })
  })

  it('Write com diff so no update final chega no tool_result, sem "[diff]" no output', () => {
    const { activity, payloads } = setup()
    activity.update({
      sessionUpdate: 'tool_call',
      toolCallId: 'c1',
      title: 'Write b.ts',
      kind: 'edit',
      status: 'pending',
    } as SessionUpdate)
    activity.update({
      sessionUpdate: 'tool_call_update',
      toolCallId: 'c1',
      status: 'completed',
      content: [diff('/w/b.ts', 'velho', 'novo')],
    } as SessionUpdate)
    const [call, result] = payloads()
    expect(call).not.toHaveProperty('diffs')
    expect(result).toEqual({
      kind: 'tool_result',
      toolCallId: 'c1',
      status: 'completed',
      output: null,
      diffs: [{ path: '/w/b.ts', oldText: 'velho', newText: 'novo' }],
    })
  })

  it('update que so traz diff novo emite tool_call; o resultado usa o diff mais novo', () => {
    const { activity, payloads } = setup()
    activity.update({
      sessionUpdate: 'tool_call',
      toolCallId: 'c1',
      title: 'Edit',
      status: 'in_progress',
    } as SessionUpdate)
    activity.update({
      sessionUpdate: 'tool_call_update',
      toolCallId: 'c1',
      content: [diff('/w/a.ts', null, '1')],
    } as SessionUpdate)
    activity.update({
      sessionUpdate: 'tool_call_update',
      toolCallId: 'c1',
      status: 'completed',
    } as SessionUpdate)
    const list = payloads()
    expect(list).toHaveLength(3)
    expect(list[1]).toMatchObject({ kind: 'tool_call', diffs: [{ oldText: null, newText: '1' }] })
    expect(list[2]).toMatchObject({ kind: 'tool_result', diffs: [{ newText: '1' }] })
  })

  it('corta texto longo e limita a MAX_ACTIVITY_DIFFS', () => {
    const { activity, payloads } = setup()
    const big = 'x'.repeat(MAX_ACTIVITY_TEXT_CHARS + 50)
    activity.update({
      sessionUpdate: 'tool_call',
      toolCallId: 'c1',
      title: 'Edit',
      status: 'pending',
      content: Array.from({ length: MAX_ACTIVITY_DIFFS + 5 }, (_, i) => diff(`/w/${i}`, big, big)),
    } as SessionUpdate)
    const call = payloads()[0] as Extract<ActivityPayload, { kind: 'tool_call' }>
    expect(call.diffs).toHaveLength(MAX_ACTIVITY_DIFFS)
    expect(call.diffs?.[0]?.newText).toHaveLength(MAX_ACTIVITY_TEXT_CHARS)
    expect(call.diffs?.[0]?.oldText).toHaveLength(MAX_ACTIVITY_TEXT_CHARS)
  })
})
