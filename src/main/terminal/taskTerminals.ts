/**
 * Terminais da worktree da tarefa: ate MAX_TASK_TERMINALS por tarefa, cada um com id proprio.
 * Sem comando abre `$SHELL -l`; com comando, `$SHELL -lc <comando>` na pasta da tarefa.
 * Usam o PtyHost mas NAO criam Session: o limite de agentes conta sessoes, nao pty.
 *
 * Nao persistem: depois do reinicio a lista esta vazia.
 */
import { randomUUID } from 'node:crypto'
import { DomainError, type Task, type TaskId, type Project } from '@shared/domain'
import type { PtyExit, PtyHost, Unsubscribe } from '@shared/ports'
import { expandShortcutVariables, gitCurrentBranch } from './shortcutVariables'
import { MAX_TASK_TERMINALS, type TaskTerminal, type TaskTerminalAttach } from '@shared/ipc'

export interface TaskTerminalsDeps {
  ptyHost: PtyHost
  tasks: { getTask(id: TaskId): Task; getProject(id: string): Project }
  shell?: () => string
  size?: { cols: number; rows: number }
  platform?: NodeJS.Platform
  /** Branch atual da raiz do projeto (teste troca; padrao: git). */
  currentBranch?: (root: string) => Promise<string>
  now?: () => number
  newId?: () => string
}

export interface OpenTaskTerminalInput {
  command?: string | undefined
  title?: string | undefined
  shortcutId?: string | undefined
}

const TITLE_FROM_COMMAND_CHARS = 40

function notFound(terminalId: string): DomainError {
  return new DomainError('not_found', `terminal não encontrado: ${terminalId}`, { terminalId })
}

export class TaskTerminals {
  private readonly byTask = new Map<TaskId, TaskTerminal[]>()
  /** Aberturas em andamento por tarefa: contam no limite antes do spawn terminar. */
  private readonly opening = new Map<TaskId, number>()
  private readonly off: Unsubscribe
  private readonly exitListeners = new Set<(ptyId: string, exit: PtyExit) => void>()
  private readonly changeListeners = new Set<(taskId: TaskId, list: TaskTerminal[]) => void>()

  constructor(private readonly deps: TaskTerminalsDeps) {
    this.off = deps.ptyHost.onExit((ptyId, exit) => {
      for (const [taskId, list] of this.byTask) {
        const i = list.findIndex((t) => t.ptyId === ptyId)
        if (i < 0) continue
        list[i] = { ...list[i]!, status: 'exited', exitCode: exit.exitCode }
        for (const l of this.exitListeners) l(ptyId, exit)
        this.emitChange(taskId)
      }
    })
  }

  dispose(): void {
    this.off()
  }

  /** O ptyId e de um terminal de tarefa? Usado para rotear eventos e digitacao. */
  owns(ptyId: string): boolean {
    for (const list of this.byTask.values()) if (list.some((t) => t.ptyId === ptyId)) return true
    return false
  }

  onExit(listener: (ptyId: string, exit: PtyExit) => void): Unsubscribe {
    this.exitListeners.add(listener)
    return () => this.exitListeners.delete(listener)
  }

  /** A lista de terminais de uma tarefa mudou (abriu, fechou, saiu). */
  onChange(listener: (taskId: TaskId, list: TaskTerminal[]) => void): Unsubscribe {
    this.changeListeners.add(listener)
    return () => this.changeListeners.delete(listener)
  }

  private emitChange(taskId: TaskId): void {
    const list = this.list(taskId)
    for (const l of this.changeListeners) l(taskId, list)
  }

  list(taskId: TaskId): TaskTerminal[] {
    return [...(this.byTask.get(taskId) ?? [])]
  }

  private baseDir(task: Task): string {
    return task.worktreePath ?? this.deps.tasks.getProject(task.projectId).rootPath
  }

  private expand(task: Task, command: string, win: boolean): Promise<string> {
    const project = this.deps.tasks.getProject(task.projectId)
    return expandShortcutVariables(command, {
      values: {
        worktree_path: this.baseDir(task),
        project_path: project.rootPath,
        project_name: project.name,
        task_id: task.id,
        task_name: task.name,
        branch: task.branch,
        base_branch: task.baseBranch,
      },
      currentBranch: () => (this.deps.currentBranch ?? gitCurrentBranch)(project.rootPath),
      win,
    })
  }

  private find(taskId: TaskId, terminalId: string): TaskTerminal {
    const found = this.byTask.get(taskId)?.find((t) => t.id === terminalId)
    if (!found) throw notFound(terminalId)
    return found
  }

  private assertNotArchived(taskId: TaskId): Task {
    const task = this.deps.tasks.getTask(taskId)
    if (task.status === 'archived') {
      throw new DomainError('invalid_transition', 'a tarefa está arquivada')
    }
    return task
  }

  attach(taskId: TaskId, terminalId: string): TaskTerminalAttach {
    const task = this.deps.tasks.getTask(taskId)
    const terminal = this.find(taskId, terminalId)
    const size = this.deps.ptyHost.size(terminal.ptyId) ?? this.deps.size ?? { cols: 120, rows: 32 }
    return {
      terminal,
      cols: size.cols,
      rows: size.rows,
      scrollback: this.deps.ptyHost.scrollback(terminal.ptyId),
      cwd: this.baseDir(task),
    }
  }

  async open(taskId: TaskId, input: OpenTaskTerminalInput): Promise<TaskTerminal> {
    const task = this.assertNotArchived(taskId)
    const command = input.command?.trim() || null
    const win = (this.deps.platform ?? process.platform) === 'win32'
    // `command` (cru) fica no terminal e no titulo; so o que vai ao shell tem as variaveis trocadas.
    const run = command ? await this.expand(task, command, win) : null
    // O await acima vem antes da contagem: o limite e o `opening` seguem sincronos.
    const pending = this.opening.get(taskId) ?? 0
    if (this.list(taskId).length + pending >= MAX_TASK_TERMINALS) {
      throw new DomainError(
        'conflict',
        `Limite de ${MAX_TASK_TERMINALS} terminais por tarefa. Feche um para abrir outro.`,
        { limit: MAX_TASK_TERMINALS },
      )
    }
    // Windows: string = linha pronta; o node-pty trocaria `"` por `\"` e o cmd nao entende.
    // Com `/s`, o cmd tira a primeira e a ultima aspas e roda o resto como esta.
    const args: string[] | string = run
      ? win
        ? `/d /s /c "${run}"`
        : ['-lc', run]
      : win
        ? []
        : ['-l']
    const size = this.deps.size ?? { cols: 120, rows: 32 }
    const shell =
      this.deps.shell?.() ??
      (win ? (process.env['COMSPEC'] ?? 'cmd.exe') : process.env['SHELL'] || '/bin/bash')
    const id = (this.deps.newId ?? randomUUID)()
    this.opening.set(taskId, pending + 1)
    let ptyId: string
    try {
      ;({ ptyId } = await this.deps.ptyHost.spawn({
        command: shell,
        args,
        cwd: this.baseDir(task),
        env: process.env as Record<string, string>,
        cols: size.cols,
        rows: size.rows,
        label: `terminal ${taskId}`,
      }))
    } finally {
      const left = (this.opening.get(taskId) ?? 1) - 1
      if (left > 0) this.opening.set(taskId, left)
      else this.opening.delete(taskId)
    }
    // Arquivar durante o spawn: nao deixa o processo orfao.
    if (this.deps.tasks.getTask(taskId).status === 'archived') {
      this.deps.ptyHost.kill(ptyId, 'SIGTERM')
      throw new DomainError('invalid_transition', 'a tarefa está arquivada')
    }
    const terminal: TaskTerminal = {
      id,
      taskId,
      title:
        input.title?.trim() || (command ? command.slice(0, TITLE_FROM_COMMAND_CHARS) : 'Shell'),
      command,
      shortcutId: input.shortcutId ?? null,
      status: 'running',
      exitCode: null,
      ptyId,
      createdAt: (this.deps.now ?? Date.now)(),
    }
    this.byTask.set(taskId, [...(this.byTask.get(taskId) ?? []), terminal])
    this.emitChange(taskId)
    return terminal
  }

  write(ptyId: string, data: string): void {
    this.deps.ptyHost.write(ptyId, data)
  }

  resize(ptyId: string, cols: number, rows: number): void {
    this.deps.ptyHost.resize(ptyId, cols, rows)
  }

  /** Mata o processo (SIGTERM ao grupo; o PtyHost escala para SIGKILL) e tira da lista. */
  close(taskId: TaskId, terminalId: string): void {
    const terminal = this.find(taskId, terminalId)
    this.byTask.set(
      taskId,
      (this.byTask.get(taskId) ?? []).filter((t) => t.id !== terminalId),
    )
    if (this.deps.ptyHost.isAlive(terminal.ptyId)) this.deps.ptyHost.kill(terminal.ptyId, 'SIGTERM')
    this.emitChange(taskId)
  }

  /** Para todos os processos da tarefa (arquivar); eles ficam na lista como encerrados. */
  stopTask(taskId: TaskId): void {
    for (const t of this.byTask.get(taskId) ?? []) {
      if (this.deps.ptyHost.isAlive(t.ptyId)) this.deps.ptyHost.kill(t.ptyId, 'SIGTERM')
    }
  }
}
