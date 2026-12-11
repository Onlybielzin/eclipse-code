// Processos em segundo plano do Lider (async tasks do claude-agent-acp) contra o agente falso.
// Nenhum modelo real. O SDK recusa session/update fora da uniao oficial; o runtime tira estes
// avisos do fluxo antes da validacao (ver AcpMemberRuntime.interceptAsyncTasks).
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ClientSideConnection, ndJsonStream, type SessionNotification } from '@agentclientprotocol/sdk'
import { AcpMemberRuntime } from '../../src/main/acp'
import type { AsyncTaskUpdate } from '../../src/main/acp'
import type { MemberActivityDraft, MemberSessionStart } from '../../src/shared/ports'

const FAKE_AGENT = resolve(__dirname, '../fixtures/fake-acp-agent.mjs')

let workdir: string
let runtime: AcpMemberRuntime | null = null

beforeEach(() => {
  workdir = mkdtempSync(join(tmpdir(), 'eclipse-async-'))
  mkdirSync(join(workdir, 'worktree'))
})
afterEach(async () => {
  await runtime?.dispose()
  runtime = null
  rmSync(workdir, { recursive: true, force: true })
})

function make(enabled: boolean, env: Record<string, string> = {}) {
  const updates: { sessionId: string; update: AsyncTaskUpdate }[] = []
  const activity: MemberActivityDraft[] = []
  runtime = new AcpMemberRuntime(
    {
      clock: { now: () => Date.now() },
      timeouts: { turnTimeoutMs: 20_000, silenceTimeoutMs: 10_000 },
      deliveries: { forTurn: () => [] },
    },
    {
      resolveCommand: () => ({
        command: process.execPath,
        args: [FAKE_AGENT],
        env: { ELECTRON_RUN_AS_NODE: '1' },
      }),
      startTimeoutMs: 10_000,
      cancelGraceMs: 300,
      killGraceMs: 500,
      textFlushMs: 20,
      ...(enabled
        ? { asyncTasks: { onUpdate: (sessionId, update) => updates.push({ sessionId, update }) } }
        : {}),
    },
  )
  runtime.onActivity((d) => activity.push(d))
  const request: MemberSessionStart = {
    sessionId: 'sess-1',
    taskId: 'task-1',
    subtaskId: null,
    provider: 'claude',
    model: null,
    cwd: join(workdir, 'worktree'),
    systemPrompt: '',
    access: 'full',
    mcpServer: { name: 'eclipse', command: process.execPath, args: ['/fake/mcp.js'], env: {} },
    env: {
      FAKE_ACP_MODE: 'normal',
      FAKE_ACP_ASYNC: '1',
      FAKE_ACP_RECORD: join(workdir, 'record.jsonl'),
      FAKE_ACP_ASYNC_OUT: join(workdir, 'out.log'),
      ...env,
    },
    resumeProviderSessionId: null,
  }
  return { runtime, updates, activity, request }
}

const recorded = () =>
  readFileSync(join(workdir, 'record.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as { method: string; params: Record<string, unknown> })

describe('AcpMemberRuntime: processos em segundo plano', () => {
  it('registro: o SDK não entrega session/update async_task_* ao cliente (fora da união), por isso o runtime intercepta', async () => {
    const enc = new TextEncoder()
    const incoming = new TransformStream<Uint8Array, Uint8Array>()
    const writer = incoming.writable.getWriter()
    const seen: string[] = []
    new ClientSideConnection(
      () => ({
        sessionUpdate: async (p: SessionNotification) => void seen.push(p.update.sessionUpdate),
        requestPermission: async () => ({ outcome: { outcome: 'cancelled' } }),
      }),
      ndJsonStream(new WritableStream<Uint8Array>(), incoming.readable),
    )
    const send = (update: object) =>
      writer.write(
        enc.encode(`${JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's', update } })}\n`),
      )
    await send({ sessionUpdate: 'async_task_spawned', asyncTaskId: 'bg-1' })
    await send({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'oi' } })
    await new Promise((r) => setTimeout(r, 100))
    // O SDK descarta o aviso sem avisar o cliente; a conexão segue viva para os outros updates.
    expect(seen).toEqual(['agent_message_chunk'])
  })

  it('anuncia a capacidade asyncTasks no initialize e entrega spawned e progress sem quebrar o turno', async () => {
    const h = make(true)
    await h.runtime.startSession(h.request)
    const init = recorded().find((c) => c.method === 'initialize')!
    expect(init.params.clientCapabilities).toMatchObject({
      _meta: { jetbrains: { air: { version: 1, capabilities: ['asyncTasks'] } } },
    })
    const result = await h.runtime.prompt('sess-1', { turnId: 't1', text: 'suba o dev server' })
    expect(result.outcome).toEqual({ kind: 'stopped', stopReason: 'end_turn' })
    // Os outros updates do turno seguem normais.
    expect(h.activity.some((a) => a.payload.kind === 'text')).toBe(true)
    expect(h.updates.map((u) => u.update.kind)).toEqual(['spawned', 'progress'])
    expect(h.updates[0]).toEqual({
      sessionId: 'sess-1',
      update: {
        kind: 'spawned',
        id: 'bg-1',
        name: 'pnpm dev',
        taskType: 'shell',
        description: 'pnpm dev',
        outputFilePath: join(workdir, 'out.log'),
      },
    })
  })

  it('state_update vira estado e resumo', async () => {
    const h = make(true)
    await h.runtime.startSession(h.request)
    await h.runtime.prompt('sess-1', { turnId: 't1', text: 'falha' })
    expect(h.updates.at(-1)?.update).toMatchObject({
      kind: 'state',
      id: 'bg-1',
      state: 'failed',
      summary: 'saiu com código 1',
    })
  })

  it('sem a opção, não anuncia a capacidade e o agente não manda nada', async () => {
    const h = make(false)
    await h.runtime.startSession(h.request)
    const init = recorded().find((c) => c.method === 'initialize')!
    expect(JSON.stringify(init.params.clientCapabilities)).not.toContain('asyncTasks')
    await h.runtime.prompt('sess-1', { turnId: 't1', text: 'suba o dev server' })
    expect(h.updates).toEqual([])
  })

  it('Parar chama _session/async_task/stop com a sessão do agente e o id do processo', async () => {
    const h = make(true)
    const handle = await h.runtime.startSession(h.request)
    await h.runtime.prompt('sess-1', { turnId: 't1', text: 'suba o dev server' })
    await expect(h.runtime.stopAsyncTask('sess-1', 'bg-1')).resolves.toBe(true)
    const stop = recorded().find((c) => c.method === 'async-stop')!
    expect(stop.params).toEqual({ sessionId: handle.providerSessionId, asyncTaskId: 'bg-1' })
    await new Promise((r) => setTimeout(r, 100))
    expect(h.updates.at(-1)?.update).toMatchObject({ kind: 'state', state: 'stopped' })
  })

  it('Parar devolve false quando o agente recusa e rejeita sessão desconhecida', async () => {
    const h = make(true, { FAKE_ACP_ASYNC_STOP_REFUSES: '1' })
    await h.runtime.startSession(h.request)
    await expect(h.runtime.stopAsyncTask('sess-1', 'bg-1')).resolves.toBe(false)
    await expect(h.runtime.stopAsyncTask('nao-existe', 'bg-1')).rejects.toThrow(/não existe/)
  })
})
