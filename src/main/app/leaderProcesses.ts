/**
 * Processos que o Lider ACP deixou rodando em segundo plano (Bash com run_in_background).
 *
 * So memoria: somem com a sessao do agente, entao nada vai ao SQLite. O main e o dono da lista;
 * a tela recebe a lista inteira no evento 'leader.processes' e le a saida por 'leader.processes'.
 * Mostra so os de shell (taskType 'shell'): workflow e monitor ja aparecem como ferramentas no
 * chat, e so o Bash tem comando e saida para mostrar.
 */
import { closeSync, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { DomainError } from '@shared/domain'
import type { BackgroundProcess } from '@shared/ipc'
import type { AsyncTaskUpdate } from '../acp'

const TAIL_BYTES = 16_384
const TAIL_LINES = 20
const LINE_CHARS = 400
const MAX_PER_TASK = 20
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007|[\u0000-\u0008\u000b-\u001f\u007f]/g

export interface LeaderProcessesDeps {
  now: () => number
  /** Tarefa dona da sessao do Lider. */
  taskOf: (sessionId: string) => string
  emit: (taskId: string, processes: BackgroundProcess[]) => void
  /** Pede ao agente para parar; false = o agente nao parou. */
  stop: (taskId: string, processId: string) => Promise<boolean>
}

interface Entry extends Omit<BackgroundProcess, 'output'> {
  outputFilePath: string | null
  /** Saida fixada quando o processo acaba. */
  finalOutput: string[] | null
}

/** Fim do arquivo que o agente informou: absoluto, arquivo comum (sem link), ate TAIL_BYTES. */
export function readOutputTail(path: string | null): string[] {
  if (!path || !isAbsolute(path)) return []
  let fd: number | null = null
  try {
    // lstat: um link simbolico poderia apontar para fora do que o agente escreve.
    if (!lstatSync(path).isFile()) return []
    fd = openSync(path, 'r')
    const size = fstatSync(fd).size
    const length = Math.min(size, TAIL_BYTES)
    const buffer = Buffer.alloc(length)
    readSync(fd, buffer, 0, length, size - length)
    const lines = buffer
      .toString('utf8')
      .replace(ANSI, '')
      .split(/\r?\n/)
    while (lines.length > 0 && lines.at(-1)!.trim() === '') lines.pop()
    return lines.slice(-TAIL_LINES).map((l) => l.slice(-LINE_CHARS))
  } catch {
    return []
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

export class LeaderProcesses {
  private readonly byTask = new Map<string, Map<string, Entry>>()

  constructor(private readonly deps: LeaderProcessesDeps) {}

  apply(sessionId: string, update: AsyncTaskUpdate): void {
    const taskId = this.deps.taskOf(sessionId)
    const entries = this.byTask.get(taskId) ?? new Map<string, Entry>()
    const known = entries.get(update.id)
    if (update.kind === 'spawned') {
      if (update.taskType !== 'shell' || known) return
      entries.set(update.id, {
        id: update.id,
        command: update.name,
        state: 'running',
        summary: null,
        startedAt: this.deps.now(),
        endedAt: null,
        outputFilePath: update.outputFilePath,
        finalOutput: null,
      })
      if (entries.size > MAX_PER_TASK) {
        const old = [...entries.values()].find((e) => e.endedAt !== null)
        if (old) entries.delete(old.id)
      }
      this.byTask.set(taskId, entries)
    } else if (known) {
      if (update.outputFilePath) known.outputFilePath = update.outputFilePath
      // Estado final nunca muda.
      if (update.kind === 'state' && known.endedAt === null) {
        known.state = update.state
        known.summary = update.summary
        if (update.state === 'completed' || update.state === 'failed' || update.state === 'stopped') {
          known.endedAt = this.deps.now()
          known.finalOutput = readOutputTail(known.outputFilePath)
        }
      }
    } else {
      return
    }
    this.deps.emit(taskId, this.list(taskId))
  }

  list(taskId: string): BackgroundProcess[] {
    return [...(this.byTask.get(taskId)?.values() ?? [])].map(
      ({ outputFilePath, finalOutput, ...process }) => ({
        ...process,
        output: finalOutput ?? readOutputTail(outputFilePath),
      }),
    )
  }

  async stop(taskId: string, processId: string): Promise<void> {
    const entry = this.byTask.get(taskId)?.get(processId)
    if (!entry) throw new DomainError('not_found', 'Esse processo não existe mais.')
    if (entry.endedAt !== null) throw new DomainError('conflict', 'Esse processo já terminou.')
    if (!(await this.deps.stop(taskId, processId))) {
      throw new DomainError('conflict', 'O agente não parou o processo. Ele pode já ter terminado.')
    }
  }

  /** A sessao do agente acabou: os processos dela foram junto. */
  clearSession(sessionId: string): void {
    let taskId: string
    try {
      taskId = this.deps.taskOf(sessionId)
    } catch {
      return
    }
    if (this.byTask.delete(taskId)) this.deps.emit(taskId, [])
  }
}
