import { appendFileSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BackgroundProcess } from '@shared/ipc'
import type { AsyncTaskUpdate } from '../acp'
import { LeaderProcesses } from './leaderProcesses'

let dir: string
let now: number
let stopped: { taskId: string; id: string }[]
let stopResult: boolean
let emitted: { taskId: string; processes: BackgroundProcess[] }[]
let store: LeaderProcesses

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'eclipse-procs-'))
  now = 1_000
  stopped = []
  stopResult = true
  emitted = []
  store = new LeaderProcesses({
    now: () => now,
    taskOf: (sessionId) => (sessionId === 's1' ? 't1' : 't2'),
    emit: (taskId, processes) => emitted.push({ taskId, processes }),
    stop: async (taskId, id) => {
      stopped.push({ taskId, id })
      return stopResult
    },
  })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const spawned = (over: Partial<Extract<AsyncTaskUpdate, { kind: 'spawned' }>> = {}): AsyncTaskUpdate => ({
  kind: 'spawned',
  id: 'bg-1',
  name: 'pnpm dev',
  taskType: 'shell',
  description: 'pnpm dev',
  outputFilePath: null,
  ...over,
})

describe('LeaderProcesses', () => {
  it('spawned vira processo rodando e state_update fecha com o fim e o resumo', () => {
    store.apply('s1', spawned())
    expect(store.list('t1')).toEqual([
      { id: 'bg-1', command: 'pnpm dev', state: 'running', summary: null, output: [], startedAt: 1_000, endedAt: null },
    ])
    now = 5_000
    store.apply('s1', { kind: 'state', id: 'bg-1', state: 'failed', summary: 'saiu com código 1', outputFilePath: null })
    expect(store.list('t1')[0]).toMatchObject({ state: 'failed', summary: 'saiu com código 1', endedAt: 5_000 })
    expect(emitted.at(-1)?.taskId).toBe('t1')
    expect(store.list('t2')).toEqual([])
  })

  it('estado final não muda mais', () => {
    store.apply('s1', spawned())
    store.apply('s1', { kind: 'state', id: 'bg-1', state: 'completed', summary: null, outputFilePath: null })
    store.apply('s1', { kind: 'state', id: 'bg-1', state: 'running', summary: null, outputFilePath: null })
    expect(store.list('t1')[0]!.state).toBe('completed')
  })

  it('mostra só processo de shell; state_update de id desconhecido é ignorado', () => {
    store.apply('s1', spawned({ id: 'wf', taskType: 'workflow' }))
    store.apply('s1', { kind: 'state', id: 'wf', state: 'completed', summary: null, outputFilePath: null })
    store.apply('s1', { kind: 'progress', id: 'nada', outputFilePath: null })
    expect(store.list('t1')).toEqual([])
    expect(emitted).toEqual([])
  })

  it('lê as últimas 20 linhas da saída, sem cor ANSI, e relê a cada consulta', () => {
    const file = join(dir, 'out.log')
    writeFileSync(file, Array.from({ length: 50 }, (_, i) => `linha ${i + 1}`).join('\n') + '\n')
    store.apply('s1', spawned({ outputFilePath: file }))
    let out = store.list('t1')[0]!.output
    expect(out).toHaveLength(20)
    expect(out[0]).toBe('linha 31')
    expect(out.at(-1)).toBe('linha 50')
    appendFileSync(file, '\u001b[32mpronto\u001b[0m\n')
    out = store.list('t1')[0]!.output
    expect(out.at(-1)).toBe('pronto')
  })

  it('lê só o fim de arquivo grande e corta linha enorme', () => {
    const file = join(dir, 'big.log')
    writeFileSync(file, 'x'.repeat(5_000_000) + '\nfim\n')
    store.apply('s1', spawned({ outputFilePath: file }))
    const out = store.list('t1')[0]!.output
    expect(out.at(-1)).toBe('fim')
    expect(out.every((l) => l.length <= 400)).toBe(true)
  })

  it('não segue link simbólico, caminho relativo nem arquivo que não existe', () => {
    const real = join(dir, 'segredo.txt')
    writeFileSync(real, 'segredo\n')
    const link = join(dir, 'link.log')
    symlinkSync(real, link)
    for (const outputFilePath of [link, 'relativo.log', join(dir, 'nao-existe.log'), dir]) {
      store.apply('s1', spawned({ id: outputFilePath, outputFilePath }))
    }
    expect(store.list('t1').flatMap((p) => p.output)).toEqual([])
  })

  it('guarda a saída final no estado final (não relê depois)', () => {
    const file = join(dir, 'out.log')
    writeFileSync(file, 'um\n')
    store.apply('s1', spawned({ outputFilePath: file }))
    store.apply('s1', { kind: 'state', id: 'bg-1', state: 'stopped', summary: null, outputFilePath: null })
    rmSync(file)
    expect(store.list('t1')[0]!.output).toEqual(['um'])
  })

  it('Parar chama o agente com o id; erro em português se o processo não existe, já saiu ou o agente recusa', async () => {
    store.apply('s1', spawned())
    await store.stop('t1', 'bg-1')
    expect(stopped).toEqual([{ taskId: 't1', id: 'bg-1' }])
    await expect(store.stop('t1', 'zzz')).rejects.toThrow(/não existe/)
    stopResult = false
    await expect(store.stop('t1', 'bg-1')).rejects.toThrow(/não parou/)
    store.apply('s1', { kind: 'state', id: 'bg-1', state: 'completed', summary: null, outputFilePath: null })
    await expect(store.stop('t1', 'bg-1')).rejects.toThrow(/já terminou/)
  })

  it('clearSession esvazia a lista da tarefa e avisa a tela', () => {
    store.apply('s1', spawned())
    store.clearSession('s1')
    expect(store.list('t1')).toEqual([])
    expect(emitted.at(-1)).toEqual({ taskId: 't1', processes: [] })
  })
})
