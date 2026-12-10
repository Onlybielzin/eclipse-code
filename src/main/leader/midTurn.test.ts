import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { TAIL_BYTES, wasTranscriptMidTurn } from './midTurn'

const roots: string[] = []
function writeLines(lines: unknown[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'eclipse-midturn-'))
  roots.push(dir)
  const file = join(dir, 't.jsonl')
  writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  return file
}
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const assistant = (content: unknown[], stop_reason: string | null = null) => ({
  type: 'assistant',
  message: { content, stop_reason },
})

describe('wasTranscriptMidTurn', () => {
  it('Claude: último assistant com tool_use = interrompido', async () => {
    const file = writeLines([
      { type: 'user', message: { content: 'oi' } },
      assistant([{ type: 'tool_use', name: 'Bash' }], 'tool_use'),
      { type: 'system', subtype: 'x' },
    ])
    expect(await wasTranscriptMidTurn('claude', file)).toBe(true)
  })

  it('Claude: último assistant com texto final = não interrompido', async () => {
    const file = writeLines([
      { type: 'user', message: { content: 'oi' } },
      assistant([{ type: 'text', text: 'pronto' }], 'end_turn'),
    ])
    expect(await wasTranscriptMidTurn('claude', file)).toBe(false)
  })

  it('Claude: interrupção do usuário = não interrompido (ele parou de propósito)', async () => {
    const tool = assistant([{ type: 'tool_use', name: 'Bash' }], 'tool_use')
    const stop = (text: string) => ({
      type: 'user',
      message: { content: [{ type: 'text', text }] },
    })
    for (const text of ['[Request interrupted by user]', '[Request interrupted by user for tool use]'])
      expect(await wasTranscriptMidTurn('claude', writeLines([tool, stop(text)]))).toBe(false)
  })

  it('Claude: comando local e meta no fim não contam como turno', async () => {
    const done = assistant([{ type: 'text', text: 'pronto' }], 'end_turn')
    const local = {
      type: 'user',
      message: { content: '<local-command-stdout>Set model</local-command-stdout>' },
    }
    const command = { type: 'user', message: { content: '<command-name>/model</command-name>' } }
    const meta = { type: 'user', isMeta: true, message: { content: 'Caveat: ...' } }
    expect(await wasTranscriptMidTurn('claude', writeLines([done, meta, command, local]))).toBe(
      false,
    )
  })

  it('arquivo ausente ou sem sinal = não interrompido', async () => {
    expect(await wasTranscriptMidTurn('claude', '/nao/existe.jsonl')).toBe(false)
    expect(await wasTranscriptMidTurn('claude', null)).toBe(false)
    expect(await wasTranscriptMidTurn('claude', writeLines([{ type: 'system' }]))).toBe(false)
  })

  it('Codex: task_started sem task_complete = interrompido; com task_complete = não', async () => {
    const started = { type: 'event_msg', payload: { type: 'task_started' } }
    const complete = { type: 'event_msg', payload: { type: 'task_complete' } }
    expect(await wasTranscriptMidTurn('codex', writeLines([started]))).toBe(true)
    expect(await wasTranscriptMidTurn('codex', writeLines([started, complete]))).toBe(false)
  })

  it('lê só a cauda: linha cortada no início é ignorada', async () => {
    const big = { type: 'user', message: { content: 'x'.repeat(TAIL_BYTES * 2) } }
    const file = writeLines([big, assistant([{ type: 'tool_use' }], 'tool_use')])
    expect(await wasTranscriptMidTurn('claude', file)).toBe(true)
  })
})
