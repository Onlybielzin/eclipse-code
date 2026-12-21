import {
  DELIVERY_STATE_LABELS,
  DomainError,
  isFinalSubtaskState,
  taskStatusName,
  SUBTASK_STATE_LABELS,
  type Artifact,
  type JsonObject,
  type Subtask,
  type SubtaskId,
  type SubtaskState,
  type Task,
  type TaskId,
} from '@shared/domain'
import {
  deliveryFromEntregar,
  MCP_TOOL_ROLES,
  MCP_WAIT_DEFAULT_SECONDS,
  mcpToolInputSchemas,
  type McpCaller,
  type McpCliTaskInput,
  type McpToolInput,
  type McpToolName,
  type McpToolResult,
} from '@shared/mcp'
import { issueRefSchema } from '@shared/schemas'
import type { McpToolHandler, MoveToDefaultResult, TaskService } from '@shared/ports'

/**
 * Operacoes com efeito fora do banco (abrir, retomar ou parar o membro). Quem
 * implementa e o TeamCoordinator (tasks/); o handler so valida, autoriza e chama.
 */
export interface McpTeamActions {
  createSubtask(
    caller: McpCaller,
    input: { roleId: string; title: string; instructions: string; referenceTaskIds: SubtaskId[] },
  ): Promise<Subtask>
  answerSubtask(caller: McpCaller, subtaskId: SubtaskId, text: string): Promise<Subtask>
  cancelSubtask(caller: McpCaller, subtaskId: SubtaskId, reason: string | null): Promise<Subtask>
  /** Cria tarefa (worktree, registro e Lider) num projeto. */
  createTask(input: {
    projectId: string
    title: string
    description?: string | undefined
    kind: 'team'
    useWorktree: boolean
    waitForTaskId?: TaskId | undefined
    baseBranch?: string | undefined
  }): Promise<Task>
  /** Branch padrao e branches locais do projeto (git). */
  projectBranches(projectId: string): Promise<{ defaultBranch: string | null; branches: string[] }>
  /** Passa a branch da tarefa para cima da branch padrao (tarefa empilhada). */
  moveTaskToDefaultBranch(taskId: TaskId): Promise<MoveToDefaultResult>
}

export interface McpToolHandlerDeps {
  tasks: TaskService
  actions: McpTeamActions
  /** Avisos ao Lider: subtarefa parada que o Lider viu nao precisa de aviso. */
  notices?: { markSubtasksSeen(taskId: TaskId, subtaskIds: readonly SubtaskId[]): void }
  /** Aviso rapido ao usuario (toast e notificacao do sistema). */
  alerts?: { publish(taskId: TaskId, text: string): void }
}

export interface DisposableMcpToolHandler extends McpToolHandler {
  startTaskFromCli(input: McpCliTaskInput): Promise<McpToolResult>
  /** Solta quem esta em subtarefas_esperar (fecha com o resultado atual). */
  dispose(): void
}

const MAX_LISTED_BRANCHES = 200

/** Escolhe o projeto por id; depois por nome sem caixa. Nome repetido e recusado com os ids. */
export function findProject<P extends { id: string; name: string }>(
  projects: readonly P[],
  wanted: string,
): P {
  const lower = wanted.toLowerCase()
  const byName = projects.filter((p) => p.name.trim().toLowerCase() === lower)
  const byId = projects.find((p) => p.id === wanted)
  if (!byId && byName.length > 1) {
    throw new DomainError(
      'invalid_input',
      `o nome "${wanted}" é ambíguo. Use um destes ids: ${byName.map((p) => p.id).join(', ')}`,
    )
  }
  const project = byId ?? byName[0]
  if (!project) {
    throw new DomainError(
      'not_found',
      `projeto "${wanted}" nao existe. Projetos: ${projects.map((p) => p.name).join(', ')}`,
    )
  }
  return project
}

/** A subtarefa parou: o Lider tem algo a fazer com ela. */
export function isStoppedState(state: SubtaskState): boolean {
  return state !== 'submitted' && state !== 'working'
}

function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

/**
 * Implementa as ferramentas MCP no main. Valida com mcpToolInputSchemas, confere
 * MCP_TOOL_ROLES contra o papel do token e garante que toda subtarefa citada e
 * da tarefa do chamador. Nao grava direto: le e escreve pelo TaskService ou pelas
 * McpTeamActions.
 */
export function createMcpToolHandler(deps: McpToolHandlerDeps): DisposableMcpToolHandler {
  const { tasks, actions } = deps
  // Parada e vista pelo Lider: descarta o aviso pendente dela.
  const markSeen = (taskId: TaskId, subtasks: readonly Subtask[]): void => {
    const ids = subtasks.filter((s) => isStoppedState(s.state)).map((s) => s.id)
    if (ids.length > 0) deps.notices?.markSubtasksSeen(taskId, ids)
  }
  const waiters = new Set<() => void>()

  /** base_branch e o nome de uma branch ou o id de outra tarefa (usa a branch dela). */
  const resolveBaseBranch = (value: string): string => {
    let other: Task
    try {
      other = tasks.getTask(value)
    } catch {
      return value
    }
    if (!other.branch) {
      throw new DomainError(
        'invalid_input',
        `A tarefa "${other.name}" não tem branch: ela roda sem worktree. Passe o nome de uma branch.`,
      )
    }
    return other.branch
  }

  /** Usada pelo tarefa_iniciar (Lider) e pelo comando de linha (token de CLI). */
  const startTeamTask = async (
    projeto: string,
    title: string,
    description: string | undefined,
    useWorktree: boolean,
    afterTaskId?: TaskId,
    baseInput?: string,
  ): Promise<McpToolResult> => {
    const project = findProject(tasks.listProjects(), projeto)
    let after: Task | null = null
    if (afterTaskId !== undefined) {
      try {
        after = tasks.getTask(afterTaskId)
      } catch {
        throw new DomainError('not_found', `A tarefa indicada em depois_de não existe: ${afterTaskId}.`)
      }
    }
    const baseBranch = baseInput === undefined ? undefined : resolveBaseBranch(baseInput)
    const task = await actions.createTask({
      projectId: project.id,
      title,
      description,
      kind: 'team',
      useWorktree,
      waitForTaskId: afterTaskId,
      ...(baseBranch ? { baseBranch } : {}),
    })
    const waiting = task.workflowStatus === 'esperando_outra'
    return {
      text: waiting
        ? `Tarefa criada no projeto ${project.name}: "${task.name}". Ela começa quando "${after?.name ?? ''}" for lançada.`
        : `Tarefa criada no projeto ${project.name}: "${task.name}". O Líder dela já está abrindo.`,
      data: {
        tarefa_id: task.id,
        projeto_id: project.id,
        projeto: project.name,
        nome: task.name,
        branch: task.branch,
        depois_de: afterTaskId ?? null,
        base_branch: task.baseBranch,
        aguardando: waiting,
      },
    }
  }

  const ownSubtask = (caller: McpCaller, id: SubtaskId): Subtask => {
    const subtask = tasks.getSubtask(id)
    if (subtask.taskId !== caller.taskId) {
      throw new DomainError('not_found', `subtarefa ${id} nao existe nesta tarefa`)
    }
    return subtask
  }

  const roleName = (roleId: string): string => {
    try {
      return tasks.getRole(roleId).name
    } catch {
      return roleId
    }
  }

  const lastArtifact = (id: SubtaskId): Artifact | null => {
    const artifacts = tasks.getSubtaskDetail(id).artifacts
    return artifacts.length > 0 ? (artifacts[artifacts.length - 1] ?? null) : null
  }

  const subtaskSummary = (subtask: Subtask): JsonObject => ({
    id: subtask.id,
    titulo: subtask.title,
    papel: roleName(subtask.roleId),
    estado: SUBTASK_STATE_LABELS[subtask.state],
    resumo: subtask.statusMessage,
    origem: subtask.referenceTaskIds,
  })

  const deliveryData = (subtask: Subtask): JsonObject => {
    const artifact = lastArtifact(subtask.id)
    const base = subtaskSummary(subtask)
    if (!artifact) return { ...base, entrega: null }
    const d = artifact.delivery
    return {
      ...base,
      entrega: {
        estado: DELIVERY_STATE_LABELS[d.state],
        formato: artifact.format === 'structured' ? 'estruturada' : 'sem formato',
        resumo: d.summary,
        arquivos: d.files.map((f) => ({
          caminho: f.path,
          mudanca: f.change,
          nota: f.note ?? null,
        })),
        testes: d.tests.map((t) => ({ comando: t.command, resultado: t.result, passou: t.passed })),
        perguntas: d.questions.map((q) => ({
          id: q.id,
          pergunta: q.prompt,
          opcoes: q.options.map((o) => o.label),
        })),
      },
    }
  }

  const deliveryLine = (subtask: Subtask): string => {
    const artifact = lastArtifact(subtask.id)
    const summary = artifact?.delivery.summary ?? subtask.statusMessage ?? '(sem resumo)'
    const files = artifact ? artifact.delivery.files.length : 0
    const tests = artifact ? artifact.delivery.tests.length : 0
    return `- ${subtask.id} [${SUBTASK_STATE_LABELS[subtask.state]}] ${subtask.title} (${roleName(subtask.roleId)}): ${oneLine(summary, 400)}${artifact ? ` | arquivos: ${files}, testes: ${tests}` : ''}`
  }

  const run = {
    async subtarefa_criar(caller: McpCaller, input: McpToolInput<'subtarefa_criar'>) {
      const task = tasks.getTask(caller.taskId)
      const role = tasks.findRoleByName(task.projectId, input.papel)
      if (!role) {
        const names = tasks
          .listRoles(task.projectId)
          .filter((r) => !r.isLead)
          .map((r) => r.name)
        throw new DomainError(
          'not_found',
          `papel "${input.papel}" nao existe. Papeis do projeto: ${names.join(', ') || '(nenhum)'}`,
        )
      }
      if (role.isLead) throw new DomainError('invalid_input', 'o papel de Lider nao vira membro')
      const origem = input.origem ?? []
      for (const id of origem) ownSubtask(caller, id)
      const subtask = await actions.createSubtask(caller, {
        roleId: role.id,
        title: input.titulo,
        instructions: input.instrucoes,
        referenceTaskIds: origem,
      })
      return {
        text: `Subtarefa ${subtask.id} criada para ${role.name} (${SUBTASK_STATE_LABELS[subtask.state]}). O app avisa neste terminal quando o turno do membro acabar; para esperar, use subtarefas_esperar.`,
        data: subtaskSummary(subtask),
      }
    },

    async entregar(caller: McpCaller, input: McpToolInput<'entregar'>) {
      if (caller.subtaskId === null) {
        throw new DomainError('forbidden', 'so um membro com subtarefa entrega')
      }
      const artifact = tasks.recordDelivery(caller.sessionId, deliveryFromEntregar(input))
      return {
        text: `Entrega gravada (${DELIVERY_STATE_LABELS[artifact.delivery.state]}). Encerre o turno agora; o Lider recebe o aviso.`,
        data: { entrega_id: artifact.id, subtarefa_id: artifact.subtaskId },
      }
    },

    async subtarefa_responder(caller: McpCaller, input: McpToolInput<'subtarefa_responder'>) {
      const current = ownSubtask(caller, input.subtarefa_id)
      if (current.state !== 'input_required') {
        throw new DomainError(
          'invalid_transition',
          `subtarefa ${current.id} esta ${SUBTASK_STATE_LABELS[current.state]}; so se responde uma em dúvida`,
        )
      }
      const subtask = await actions.answerSubtask(caller, current.id, input.texto)
      return {
        text: `Resposta enviada a ${subtask.id}. O membro continua na mesma conversa (se ele tinha parado, o app reabre).`,
        data: subtaskSummary(subtask),
      }
    },

    async subtarefa_cancelar(caller: McpCaller, input: McpToolInput<'subtarefa_cancelar'>) {
      const current = ownSubtask(caller, input.subtarefa_id)
      if (isFinalSubtaskState(current.state)) {
        throw new DomainError(
          'final_state',
          `subtarefa ${current.id} ja esta ${SUBTASK_STATE_LABELS[current.state]} e nao muda`,
        )
      }
      const subtask = await actions.cancelSubtask(caller, current.id, input.motivo ?? null)
      return { text: `Subtarefa ${subtask.id} cancelada.`, data: subtaskSummary(subtask) }
    },

    async subtarefas_ver(caller: McpCaller, input: McpToolInput<'subtarefas_ver'>) {
      if (input.subtarefa_id) {
        const subtask = ownSubtask(caller, input.subtarefa_id)
        const detail = tasks.getSubtaskDetail(subtask.id)
        markSeen(caller.taskId, [subtask])
        const data: JsonObject = {
          ...deliveryData(subtask),
          instrucoes: subtask.instructions,
          entregas: detail.artifacts.length,
          turnos: detail.turns.length,
        }
        return { text: `${deliveryLine(subtask)}\n\n${JSON.stringify(data, null, 2)}`, data }
      }
      const list = tasks.listSubtasks(caller.taskId)
      if (list.length === 0)
        return { text: 'Nenhuma subtarefa nesta tarefa.', data: { subtarefas: [] } }
      return {
        text: list.map(deliveryLine).join('\n'),
        data: { subtarefas: list.map(subtaskSummary) },
      }
    },

    subtarefas_esperar(caller: McpCaller, input: McpToolInput<'subtarefas_esperar'>) {
      const ids =
        input.subtarefa_ids ??
        tasks
          .listSubtasks(caller.taskId)
          .filter((s) => !isStoppedState(s.state))
          .map((s) => s.id)
      const unique = [...new Set(ids)]
      for (const id of unique) ownSubtask(caller, id)
      const mode = input.modo ?? 'todas'
      const timeoutMs = (input.timeout_segundos ?? MCP_WAIT_DEFAULT_SECONDS) * 1000

      const build = (timedOut: boolean): McpToolResult => {
        const current = unique.map((id) => tasks.getSubtask(id))
        const waiting = current.filter((s) => !isStoppedState(s.state))
        const head = timedOut
          ? `Prazo acabou; ${waiting.length} de ${current.length} ainda em andamento.`
          : `${current.length - waiting.length} de ${current.length} pararam.`
        return {
          text: [head, ...current.map(deliveryLine)].join('\n'),
          data: { prazo_acabou: timedOut, subtarefas: current.map(deliveryData) },
        }
      }
      if (unique.length === 0) {
        return Promise.resolve({
          text: 'Nenhuma subtarefa em andamento para esperar.',
          data: { prazo_acabou: false, subtarefas: [] },
        })
      }

      return new Promise<McpToolResult>((resolve) => {
        const watched = new Set(unique)
        let done = false
        let timer: ReturnType<typeof setTimeout> | null = null
        // Assina antes de ler o estado para nao perder evento entre a leitura e a assinatura.
        const unsubscribe = tasks.subscribe((envelope) => {
          if (
            envelope.event.type === 'subtask.upserted' &&
            watched.has(envelope.event.subtask.id)
          ) {
            check()
          }
        })
        const finish = (timedOut: boolean) => {
          if (done) return
          done = true
          unsubscribe()
          if (timer) clearTimeout(timer)
          waiters.delete(release)
          let result: McpToolResult
          try {
            result = build(timedOut)
          } catch (error) {
            result = {
              text: `Erro ao montar o resultado: ${error instanceof Error ? error.message : String(error)}`,
              isError: true,
            }
          }
          // So marca quando o resultado foi montado: o Lider recebe o que a entrega mostra.
          if (!result.isError) {
            try {
              markSeen(
                caller.taskId,
                unique.map((id) => tasks.getSubtask(id)),
              )
            } catch {
              // o aviso fica; o Lider so o recebe de novo
            }
          }
          resolve(result)
        }
        const release = () => finish(true)
        function check() {
          const states = unique.map((id) => tasks.getSubtask(id).state)
          const stopped = states.filter(isStoppedState).length
          if (mode === 'qualquer' ? stopped > 0 : stopped === states.length) finish(false)
        }
        waiters.add(release)
        timer = setTimeout(() => finish(true), timeoutMs)
        check()
      })
    },

    async pergunta_repassar(caller: McpCaller, input: McpToolInput<'pergunta_repassar'>) {
      if (input.subtarefa_id) ownSubtask(caller, input.subtarefa_id)
      const question = tasks.createQuestion({
        taskId: caller.taskId,
        subtaskId: input.subtarefa_id ?? null,
        items: input.itens,
      })
      return {
        text: `Pergunta ${question.id} repassada ao usuário em "Precisa de você". O app avisa quando ele responder.`,
        data: { pergunta_id: question.id },
      }
    },

    async tarefa_concluir(caller: McpCaller, input: McpToolInput<'tarefa_concluir'>) {
      if (caller.role !== 'leader' || caller.subtaskId !== null) {
        throw new DomainError('forbidden', 'so o Lider conclui a tarefa')
      }
      const task = tasks.concludeTask(caller.taskId)
      deps.alerts?.publish(task.id, `${task.name} foi para Em revisão.`)
      return {
        text: `Tarefa marcada como "${taskStatusName(tasks.listTaskStatuses(), task)}". O usuário revisa e decide quando lançar.`,
        data: { tarefa_id: task.id, status: task.workflowStatus, resumo: input.resumo },
      }
    },

    async avisar(caller: McpCaller, input: McpToolInput<'avisar'>) {
      deps.alerts?.publish(caller.taskId, input.texto)
      return { text: 'Aviso enviado.' }
    },

    async tarefa_renomear(caller: McpCaller, input: McpToolInput<'tarefa_renomear'>) {
      if (caller.role !== 'leader' || caller.subtaskId !== null) {
        throw new DomainError('forbidden', 'so o Lider renomeia a tarefa')
      }
      const task = tasks.renameTask(caller.taskId, input.nome)
      return {
        text: `Tarefa renomeada para "${task.name}".`,
        data: { tarefa_id: task.id, nome: task.name },
      }
    },

    async tarefa_vincular_issue(caller: McpCaller, input: McpToolInput<'tarefa_vincular_issue'>) {
      if (caller.role !== 'leader' || caller.subtaskId !== null) {
        throw new DomainError('forbidden', 'so o Lider liga a tarefa a uma issue')
      }
      let ref: string | null = null
      if (input.issue !== null) {
        const parsed = issueRefSchema.safeParse(input.issue)
        if (!parsed.success) {
          throw new DomainError('invalid_input', parsed.error.issues[0]?.message ?? 'issue inválida', {
            param: 'issue',
          })
        }
        ref = parsed.data
      }
      const task = tasks.setTaskIssue(caller.taskId, ref)
      return {
        text: ref ? `Tarefa ligada à issue ${ref}.` : 'Issue desligada da tarefa.',
        data: { tarefa_id: task.id, issue: task.issueRef },
      }
    },

    async tarefa_iniciar(caller: McpCaller, input: McpToolInput<'tarefa_iniciar'>) {
      if (caller.role !== 'leader' || caller.subtaskId !== null) {
        throw new DomainError('forbidden', 'so o Lider inicia tarefa em outro projeto')
      }
      return startTeamTask(
        input.projeto,
        input.pedido,
        input.descricao,
        input.worktree ?? true,
        input.depois_de,
        input.base_branch,
      )
    },

    async projeto_branches(caller: McpCaller, input: McpToolInput<'projeto_branches'>) {
      if (caller.role !== 'leader' || caller.subtaskId !== null) {
        throw new DomainError('forbidden', 'so o Lider lista as branches do projeto')
      }
      const project = findProject(tasks.listProjects(), input.projeto)
      const { defaultBranch, branches } = await actions.projectBranches(project.id)
      const shown = branches.slice(0, MAX_LISTED_BRANCHES)
      const cut = branches.length - shown.length
      const open = tasks
        .listTasks(project.id, { includeArchived: false })
        .filter((t) => t.status === 'open' && t.branch)
        .map((t) => ({ tarefa_id: t.id, nome: t.name, branch: t.branch as string }))
      const lines = [
        `Projeto ${project.name}. Branch padrão: ${defaultBranch ?? 'não encontrada'}.`,
        `Branches locais (${shown.length}${cut > 0 ? ` de ${branches.length}` : ''}): ${shown.join(', ') || 'nenhuma'}.`,
        ...(cut > 0 ? [`A lista foi cortada: faltam ${cut} branches.`] : []),
        open.length > 0
          ? `Tarefas abertas com branch (passe o id em base_branch): ${open.map((t) => `${t.tarefa_id} "${t.nome}" (${t.branch})`).join('; ')}.`
          : 'Nenhuma tarefa aberta com branch.',
      ]
      return {
        text: lines.join('\n'),
        data: {
          projeto_id: project.id,
          projeto: project.name,
          branch_padrao: defaultBranch,
          branches: shown,
          branches_cortadas: cut > 0,
          tarefas: open,
        },
      }
    },

    async tarefa_mover_para_main(caller: McpCaller): Promise<McpToolResult> {
      if (caller.role !== 'leader' || caller.subtaskId !== null) {
        throw new DomainError('forbidden', 'so o Lider move a branch da tarefa')
      }
      const result = await actions.moveTaskToDefaultBranch(caller.taskId)
      if (!result.ok) {
        return {
          text: `Conflito ao mover a branch. O app desfez o rebase e a worktree ficou como estava. Arquivos em conflito: ${result.conflicts.join(', ')}. Avise o usuário; não resolva sozinho.`,
          data: { ok: false, conflitos: result.conflicts },
          isError: true,
        }
      }
      return {
        text: `A branch foi movida para cima de ${result.target}. Nada foi enviado: quando o usuário mandar, rode git push --force-with-lease e gh pr edit --base ${result.target.replace(/^origin\//, '')}.`,
        data: { ok: true, destino: result.target },
      }
    },
  } satisfies {
    [N in McpToolName]: (caller: McpCaller, input: McpToolInput<N>) => Promise<McpToolResult>
  }

  return {
    async callTool(caller, name, args) {
      if (!MCP_TOOL_ROLES[name].includes(caller.role)) {
        throw new DomainError(
          'forbidden',
          `${name} nao e permitida para ${caller.role === 'leader' ? 'o Lider' : 'um membro'}`,
        )
      }
      const parsed = mcpToolInputSchemas[name].safeParse(args ?? {})
      if (!parsed.success) {
        throw new DomainError(
          'invalid_input',
          parsed.error.issues
            .map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`)
            .join('; '),
        )
      }
      const fn = run[name] as (caller: McpCaller, input: unknown) => Promise<McpToolResult>
      return fn(caller, parsed.data)
    },
    startTaskFromCli: (input) =>
      startTeamTask(
        input.projeto,
        input.titulo,
        input.descricao,
        input.worktree,
        input.depois_de,
        input.base_branch,
      ),
    dispose() {
      for (const release of [...waiters]) release()
    },
  }
}
