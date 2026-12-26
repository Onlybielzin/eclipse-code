/**
 * Handlers dos comandos IPC da tela. A entrada ja chega validada pelo createIpcRouter
 * (schemas de @shared/ipc). Leitura vai ao TaskService; o que abre ou fecha agente vai
 * ao TeamCoordinator.
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { DomainError } from '@shared/domain'
import { LEADER_MAX_ATTACHMENT_BYTES, type IpcCommandHandlers } from '@shared/ipc'
import {
  readChanges,
  readDiff,
  readFile,
  readTree,
  type ReviewContext,
} from '../review/reviewService'
import { createGitInfoReader } from '../worktree/gitInfo'
import { buildRunningTasks, buildWallSnapshot, coalesced } from '../wall'
import type { AppServices } from './services'

export interface IpcHandlerOptions {
  /** Home do usuario devolvida em projects.summary. Padrao: os.homedir(). */
  homeDir?: string
  /** Pasta dos anexos do chat com o Lider: <dir>/<taskId>/<uuid>-<nome>. Fora da worktree. */
  attachmentsDir?: string
}

export function createIpcHandlers(
  services: Pick<AppServices, 'tasks' | 'coordinator' | 'brain' | 'taskTerminals' | 'worktrees'>,
  options: IpcHandlerOptions = {},
): Omit<
  IpcCommandHandlers,
  | 'app.info'
  | 'app.whatsNew'
  | 'app.whatsNewSeen'
  | 'projects.pickFolder'
  | 'projects.pickWorktreesFolder'
  | 'update.state'
  | 'update.install'
  | 'update.check'
  | 'remote.get'
  | 'remote.save'
  | 'remote.rotateToken'
  | 'remote.testNotify'
> {
  const { tasks, coordinator, brain, taskTerminals, worktrees } = services
  const homeDir = options.homeDir ?? homedir()
  const attachmentsDir = options.attachmentsDir ?? join(tmpdir(), 'eclipse-code-attachments')
  // Pasta da revisao: a worktree da tarefa, ou a raiz do projeto (mistura o trabalho de outras tarefas).
  const reviewContext = (taskId: string): ReviewContext => {
    const task = tasks.getTask(taskId)
    return {
      cwd: task.worktreePath ?? tasks.getProject(task.projectId).rootPath,
      baseBranch: task.worktreePath ? task.baseBranch : null,
    }
  }
  const gitInfo = createGitInfoReader()
  const wallSnapshot = coalesced(() => buildWallSnapshot(tasks))
  return {
    'projects.list': async () => tasks.listProjects(),
    'projects.add': async ({ initGit, ...input }) => {
      if (initGit) {
        if (tasks.getProjectByRoot(input.rootPath)) {
          throw new DomainError('conflict', `projeto já existe nesta pasta: ${input.rootPath}`)
        }
        await worktrees.initRepository(input.rootPath)
      }
      return tasks.addProject(input)
    },
    'projects.update': async (input) => tasks.updateProject(input.projectId, input),
    'projects.reorder': async (input) => tasks.reorderProjects(input.projectIds),
    'projects.remove': async (input) => {
      const taskIds = tasks.listTasks(input.projectId, { includeArchived: true }).map((t) => t.id)
      tasks.removeProject(input.projectId)
      // Tarefas so saem do banco junto com o projeto: os anexos do chat vao com elas.
      await Promise.all(
        taskIds.map((id) => rm(join(attachmentsDir, id), { recursive: true, force: true })),
      )
    },
    'projects.summary': async () => ({ homeDir, projects: tasks.summarizeProjects() }),
    'projects.branches': async (input) => coordinator.projectBranches(input.projectId),

    'settings.get': async () => tasks.getAgentLimitSettings(),
    'settings.save': async (input) => tasks.saveAgentLimitSettings(input),

    'brain.setKey': async (input) => brain.setKey(input.key),
    'brain.status': async () => brain.status(),
    'brain.graph': () => brain.graph(),
    'brain.memory': (input) => brain.memory(input.id),
    'brain.subscribe': async (_input, context) => {
      if (context) brain.subscribe(context.senderId)
    },
    'brain.unsubscribe': async (_input, context) => {
      if (context) brain.unsubscribe(context.senderId)
    },

    'wall.snapshot': wallSnapshot,
    'tasks.running': async (input) =>
      buildRunningTasks(tasks, (id) => coordinator.leaderActivity(id), input.watchedIds),

    'review.changes': async (input) => {
      const ctx = reviewContext(input.taskId)
      const changes = await readChanges(ctx)
      return { ...changes, hasWorktree: tasks.getTask(input.taskId).worktreePath !== null }
    },
    'review.diff': (input) => readDiff(reviewContext(input.taskId), input.path),
    'review.tree': (input) => readTree(reviewContext(input.taskId)),
    'review.file': (input) => readFile(reviewContext(input.taskId), input.path),

    'roles.list': async (input) => tasks.listRoles(input.projectId),
    'roles.save': async (input) => tasks.saveRole(input),
    'roles.delete': async (input) => {
      // Só pela tela: o serviço ainda apaga o Líder por dentro (importador, testes).
      if (tasks.getRole(input.roleId).isLead)
        throw new DomainError('invalid_input', 'o Líder não pode ser removido')
      tasks.deleteRole(input.roleId)
    },

    'tasks.list': async (input) =>
      tasks.listTasks(input.projectId, { includeArchived: input.includeArchived }),
    'tasks.create': (input) => coordinator.createTask(input),
    'tasks.archive': (input) =>
      coordinator.archiveTask(input.taskId, { removeWorktree: input.removeWorktree }),
    'tasks.setStatus': (input) =>
      'customStatusId' in input
        ? coordinator.setTaskCustomStatus(input.taskId, input.customStatusId)
        : coordinator.setTaskStatus(input.taskId, input.status),
    'taskStatuses.list': async () => tasks.listTaskStatuses(),
    'taskStatuses.create': async (input) => tasks.createTaskStatus(input),
    'taskStatuses.update': async (input) => tasks.updateTaskStatus(input),
    'taskStatuses.delete': async (input) => tasks.deleteTaskStatus(input.id),
    'tasks.waitInfo': async (input) => coordinator.getTaskWaitInfo(input.taskId),
    'tasks.stackInfo': (input) => coordinator.getTaskStackInfo(input.taskId),
    'tasks.gitInfo': async (input) => {
      const task = tasks.getTask(input.taskId)
      const own = task.worktreePath !== null
      return gitInfo.read(
        {
          taskId: task.id,
          taskName: task.name,
          cwd: task.worktreePath ?? tasks.getProject(task.projectId).rootPath,
          baseBranch: own ? task.baseBranch : null,
          ownWorktree: own,
          issueRef: task.issueRef,
        },
        { refresh: input.refresh },
      )
    },
    'tasks.moveToDefaultBranch': (input) => coordinator.moveTaskToDefaultBranch(input.taskId),

    'subtasks.list': async (input) => tasks.listSubtasks(input.taskId),
    'subtasks.detail': async (input) => tasks.getSubtaskDetail(input.subtaskId),
    'activity.list': async (input) =>
      tasks.listActivity(input.subtaskId, input.afterSeq ?? null, input.limit),
    'sessions.list': async (input) => tasks.listSessions(input.taskId),

    'leader.ensure': (input) => coordinator.ensureLeader(input.taskId),
    'leader.send': async (input) => {
      const buffers = input.attachments.map((a) => ({
        ...a,
        bytes: Buffer.from(a.dataBase64, 'base64'),
      }))
      for (const a of buffers) {
        if (a.bytes.length > LEADER_MAX_ATTACHMENT_BYTES) {
          throw new DomainError('invalid_input', `o anexo "${a.name}" passa de 10 MB`)
        }
      }
      tasks.getTask(input.taskId)
      const folder = join(attachmentsDir, input.taskId)
      if (buffers.length > 0) mkdirSync(folder, { recursive: true })
      const saved = buffers.map((a) => {
        const path = join(folder, `${randomUUID()}-${a.name}`)
        writeFileSync(path, a.bytes)
        return { path, name: a.name, mimeType: a.mimeType }
      })
      coordinator.sendToLeader(input.taskId, input.text, saved)
    },
    'leader.switchMode': (input) => coordinator.switchLeaderMode(input.taskId, input.mode),
    'leader.rewindInfo': async (input) => ({
      files: await coordinator.leaderRewindInfo(input.taskId, input.eventId),
    }),
    'leader.rewind': async (input) => ({
      text: await coordinator.rewindLeader(input.taskId, input.eventId, input.files),
    }),
    'leader.cancel': (input) => coordinator.cancelLeader(input.taskId),
    'leader.activity': async (input) =>
      tasks.listLeaderActivity(input.taskId, input.afterId ?? null, input.limit),
    'leader.commands': async (input) =>
      coordinator.getLeaderCommands(input.taskId).map((c) => ({
        name: c.name,
        description: c.description,
      })),
    'leader.context': async (input) => coordinator.getLeaderContext(input.taskId),
    'leader.queue': async (input) => coordinator.listLeaderQueue(input.taskId),
    'leader.queueEdit': async (input) =>
      coordinator.editQueuedMessage(input.taskId, input.id, input.text),
    'leader.queueDelete': async (input) => coordinator.deleteQueuedMessage(input.taskId, input.id),
    'leader.queueSendNow': (input) => coordinator.sendQueuedNow(input.taskId),
    'terminal.attach': async (input) => coordinator.attachTerminal(input.sessionId),
    // Terminais da aba Terminal usam o ptyId como sessionId.
    'terminal.write': async (input) =>
      taskTerminals.owns(input.sessionId)
        ? taskTerminals.write(input.sessionId, input.data)
        : coordinator.writeTerminal(input.sessionId, input.data),
    'terminal.resize': async (input) =>
      taskTerminals.owns(input.sessionId)
        ? taskTerminals.resize(input.sessionId, input.cols, input.rows)
        : coordinator.resizeTerminal(input.sessionId, input.cols, input.rows),

    'taskTerminals.list': async (input) => taskTerminals.list(input.taskId),
    'taskTerminals.open': (input) =>
      taskTerminals.open(input.taskId, {
        command: input.command,
        title: input.title,
        shortcutId: input.shortcutId,
      }),
    'taskTerminals.close': async (input) => taskTerminals.close(input.taskId, input.terminalId),
    'taskTerminals.attach': async (input) => taskTerminals.attach(input.taskId, input.terminalId),

    'shortcuts.list': async (input) => tasks.listShortcuts(input.projectId),
    'shortcuts.save': async (input) =>
      tasks.saveShortcut({
        shortcutId: input.id,
        projectId: input.projectId,
        name: input.name,
        command: input.command,
      }),
    'shortcuts.delete': async (input) => tasks.deleteShortcut(input.id),

    'questions.list': async (input) => tasks.listOpenQuestions(input.projectId),
    'questions.answer': (input) => coordinator.answerUserQuestion(input.questionId, input.answers),
    'questions.dismiss': (input) => coordinator.dismissUserQuestion(input.questionId),
  }
}
