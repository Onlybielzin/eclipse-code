import { useMemo, useRef, useState } from 'react'
import {
  isTerminalTask,
  taskStatusKey,
  taskStatusName,
  PROVIDER_LABELS,
  type Subtask,
  type Task,
} from '@shared/domain'
import {
  formatTaskAge,
  groupOpenTasks,
  splitTasks,
  STATE_ICON_CLASS,
  subtaskProgress,
} from '../store/format'
import { cardClickAction } from '../store/cardClick'
import { useIsPhone } from '../remote'
import { useNow } from '../store/useNow'
import { clearTaskFilters, filterTasks, isDoneSubtask, orderSubtasks } from '../store/taskFilters'
import { useAppState, useStore } from '../store/context'
import { FollowStar } from './FollowStar'
import { NewTaskModal } from './NewTaskModal'
import { PlusIcon } from './icons'
import { Tip, useTooltip } from './tooltip'
import { plural } from './plural'
import { SidePanel, useSidePanelCollapsed } from './SidePanels'
import { SoloAgentButton } from './SoloAgentButton'
import { TaskStatusMenu } from './TaskStatusMenu'
import {
  TaskFilterButton,
  TaskFilterChips,
  TaskQuickFilters,
  TaskSearch,
  useTaskFilters,
} from './TaskFilters'

/**
 * Coluna esquerda: lista unica de tarefas abertas (mais recentes primeiro) e, no fim, o
 * bloco recolhido "Encerradas" (Concluída e Cancelada). A lista rola sozinha. E um bloco
 * como os outros: cabecalho que recolhe, menu Mover e altura que cresce com a coluna.
 */
export function TaskList() {
  const store = useStore()
  const tasks = useAppState((s) => s.tasks)
  const subtasks = useAppState((s) => s.subtasks)
  const expanded = useAppState((s) => s.expanded)
  const roles = useAppState((s) => s.roles)
  const selectedTaskId = useAppState((s) => s.selectedTaskId)
  const selectedSubtaskId = useAppState((s) => s.selectedSubtaskId)
  const projectId = useAppState((s) => s.projectId)
  const settingsOpen = useAppState((s) => s.settingsOpen)
  const teamOpen = useAppState((s) => s.teamOpen)
  const phone = useIsPhone()
  const statusDefs = useAppState((s) => s.statusDefs)
  const [panelCollapsed, togglePanel] = useSidePanelCollapsed('tasks')
  const [creating, setCreating] = useState(false)
  const addButton = useRef<HTMLButtonElement>(null)
  const addTip = useTooltip(
    projectId === null ? 'Selecione um projeto para criar uma tarefa' : 'Criar uma tarefa',
    { focusable: false, placement: 'bottom' },
  )
  const [archivedCollapsed, setArchivedCollapsed] = useState(true)
  const [filters, setFilters] = useTaskFilters(projectId)
  const [query, setQuery] = useState('')
  // Tarefas em que o usuario abriu as subtarefas encerradas pela linha "N encerradas".
  const [doneOpen, setDoneOpen] = useState<Record<string, boolean>>({})
  // Clique direito numa tarefa abre o menu de status no ponto do clique.
  const [statusMenuAt, setStatusMenuAt] = useState<{
    taskId: string
    x: number
    y: number
    nonce: number
  } | null>(null)
  // Busca nao e salva: troca de projeto comeca sem texto.
  const [queryProject, setQueryProject] = useState(projectId)
  if (queryProject !== projectId) {
    setQueryProject(projectId)
    setQuery('')
  }
  // Filtro so esconde linhas: nao mexe na selecao do store (F2).
  const visibleTasks = useMemo(
    () => filterTasks(tasks, filters, query, subtasks),
    [tasks, filters, query, subtasks],
  )
  const { open: openTasks, archived } = useMemo(
    () => splitTasks(visibleTasks, filters.sort, statusDefs),
    [visibleTasks, filters.sort, statusDefs],
  )
  const groups = useMemo(
    () => (filters.groupByStatus ? groupOpenTasks(openTasks, statusDefs) : []),
    [filters.groupByStatus, openTasks, statusDefs],
  )
  // Grupos que o usuario recolheu (so da sessao); troca de projeto zera.
  const [collapsed, setCollapsed] = useState<Partial<Record<string, boolean>>>({})
  const [collapsedProject, setCollapsedProject] = useState(projectId)
  if (collapsedProject !== projectId) {
    setCollapsedProject(projectId)
    setCollapsed({})
  }
  const clearFilters = () => {
    setFilters(clearTaskFilters(filters))
    setQuery('')
  }
  // Sem tarefa aberta visivel, o bloco abre sozinho (a lista nao parece vazia); o estado salvo fica.
  const openVisible = filters.groupByStatus
    ? groups.some((g) => collapsed[g.status] !== true)
    : openTasks.length > 0
  const archivedShown = !archivedCollapsed || (!openVisible && archived.length > 0)

  const leadMeta = (task: Task): string => {
    const role = task.leadRoleId ? roles[task.leadRoleId] : undefined
    if (isTerminalTask(task)) return 'terminal'
    if (task.kind === 'solo') {
      const agent = role?.model ?? (task.soloProvider ? PROVIDER_LABELS[task.soloProvider] : '')
      return agent ? `avulso · ${agent}` : 'avulso'
    }
    return role ? `Líder${role.model ? ` · ${role.model}` : ''}` : 'Líder'
  }

  const renderTask = (task: Task) => {
    const subs = subtasks[task.id] ?? []
    // Encerradas (pronta, bloqueada, cancelada) ficam recolhidas numa linha,
    // a menos que o filtro mande mostrar, o usuario abra ou uma esteja aberta.
    const done = subs.filter((x) => isDoneSubtask(x.state))
    const showAllDone = filters.showDoneSubtasks || doneOpen[task.id] === true
    const shown = showAllDone
      ? subs
      : subs.filter((x) => !isDoneSubtask(x.state) || x.id === selectedSubtaskId)
    const hiddenDone = subs.length - shown.length
    const open = expanded[task.id] === true
    const isSel = selectedTaskId === task.id && selectedSubtaskId === null
    const hasSubs = subs.length > 0
    // Em Configurações, Time ou no celular o clique volta para a tarefa em vez de alternar.
    const viewing = !settingsOpen && !teamOpen && !phone
    // Enter/Espaço = clique; seta direita abre e seta esquerda fecha (só com o foco no cartão).
    const click = () => {
      if (cardClickAction({ selected: isSel && viewing, hasSubs }) === 'toggle')
        store.toggleExpanded(task.id)
      else store.selectTask(task.id)
    }
    const setOpen = (want: boolean) => {
      if (hasSubs && open !== want) store.toggleExpanded(task.id)
    }
    return (
      <div
        key={task.id}
        className={`row task-card ${isSel ? 'sel' : ''}`}
        data-testid={`task-${task.id}`}
        role="treeitem"
        aria-label={`${task.title}, ${taskStatusName(statusDefs, task)}`}
        aria-selected={isSel}
        aria-expanded={hasSubs ? open : undefined}
        tabIndex={0}
        onClick={click}
        onContextMenu={(e) => {
          e.preventDefault()
          setStatusMenuAt({
            taskId: task.id,
            x: e.clientX,
            y: e.clientY,
            nonce: Date.now(),
          })
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            click()
          } else if (e.key === 'ArrowRight') setOpen(true)
          else if (e.key === 'ArrowLeft') setOpen(false)
        }}
      >
        <span className="task-card-top">
          <span className={`chev${open ? ' open' : ''}`} aria-hidden="true">
            {hasSubs ? '›' : ''}
          </span>
          <Tip className="t" text={task.title}>
            {task.name}
          </Tip>
          <FollowStar taskId={task.id} taskName={task.name} />
        </span>
        <span className="task-card-meta">
          <TaskStatusMenu
            status={taskStatusKey(task)}
            taskTitle={task.name}
            variant="pill"
            onChange={(status) => void store.setTaskStatus(task.id, status)}
            openAt={statusMenuAt?.taskId === task.id ? statusMenuAt : null}
          />
          <Tip className="m" text={leadMeta(task)}>
            <ShortAgo at={task.updatedAt} />
          </Tip>
        </span>
        <TaskProgress subs={subs} />
        {open && hasSubs && (
          // Clique nas subtarefas não abre nem fecha o cartão.
          <div
            className="task-card-subs"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            {!filters.showDoneSubtasks &&
              (doneOpen[task.id] ? done.length > 0 : hiddenDone > 0) && (
                <button
                  type="button"
                  className="row child done-toggle"
                  onClick={() => setDoneOpen((d) => ({ ...d, [task.id]: !d[task.id] }))}
                >
                  {!doneOpen[task.id] && (
                    <span className="done-ic" aria-hidden="true">
                      ✓
                    </span>
                  )}
                  <span className="t">
                    {doneOpen[task.id]
                      ? 'esconder encerradas'
                      : `${hiddenDone} encerrada${hiddenDone === 1 ? '' : 's'}`}
                  </span>
                </button>
              )}
            {orderSubtasks(shown).map((sub) => {
              const subSel = selectedSubtaskId === sub.id
              const role = roles[sub.roleId]
              return (
                <div
                  key={sub.id}
                  className={`row child ${subSel ? 'sel' : ''}`}
                  role="treeitem"
                  aria-selected={subSel}
                  tabIndex={0}
                  onClick={() => void store.selectSubtask(sub.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      void store.selectSubtask(sub.id)
                    }
                  }}
                >
                  <i className={`ic ${STATE_ICON_CLASS[sub.state]}`} />
                  <span className="t">
                    {role ? `${role.name} · ` : ''}
                    {sub.title}
                  </span>
                </div>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  return (
    <>
      <SidePanel
        id="tasks"
        title="Tarefas"
        count={tasks.length}
        countLabel={plural(tasks.length, 'tarefa', 'tarefas')}
        collapsed={panelCollapsed}
        onToggle={togglePanel}
        grow
        action={
          <span className="tasks-actions">
            <SoloAgentButton />
            <span className="add-agent-main-wrap" {...addTip.props}>
              <button
                type="button"
                ref={addButton}
                className="ui-btn hd-btn"
                aria-label="+ tarefa"
                disabled={projectId === null}
                onClick={() => setCreating(true)}
                aria-haspopup="dialog"
              >
                <PlusIcon size={12} />
                <span className="hd-label">tarefa</span>
              </button>
              {addTip.tip}
            </span>
          </span>
        }
      >
        {projectId !== null && (
          <TaskSearch value={query} onChange={setQuery}>
            <TaskFilterButton filters={filters} onChange={setFilters} />
          </TaskSearch>
        )}
        {projectId !== null && <TaskQuickFilters filters={filters} onChange={setFilters} />}
        <TaskFilterChips filters={filters} onChange={setFilters} />
        <div className="scroll" role="tree" aria-label="Lista de tarefas">
          {tasks.length === 0 && !creating && (
            <p className="empty">Nenhuma tarefa aberta. Use "+ tarefa" para criar a primeira.</p>
          )}
          {tasks.length > 0 && visibleTasks.length === 0 && (
            <div className="empty filter-empty" data-testid="filter-empty">
              <p>Nenhuma tarefa com esses filtros.</p>
              <button type="button" className="linkish" onClick={clearFilters}>
                Limpar filtros
              </button>
            </div>
          )}
          {filters.groupByStatus
            ? groups.map((group) => {
                const isCollapsed = collapsed[group.status] === true
                return (
                  <div key={group.status} role="group" aria-label={group.label}>
                    <button
                      type="button"
                      className="grp"
                      aria-expanded={!isCollapsed}
                      data-testid={`group-${group.status}`}
                      onClick={() => setCollapsed((c) => ({ ...c, [group.status]: !isCollapsed }))}
                    >
                      <span className="grp-chev" aria-hidden="true">
                        {isCollapsed ? '›' : '⌄'}
                      </span>
                      <span className="grp-label">{group.label}</span>
                      <span className="grp-count" aria-label={`${group.tasks.length} tarefas`}>
                        {group.tasks.length}
                      </span>
                    </button>
                    {!isCollapsed && group.tasks.map(renderTask)}
                  </div>
                )
              })
            : openTasks.map(renderTask)}
          {archived.length > 0 && (
            <div role="group" aria-label="Encerradas">
              <button
                type="button"
                className="grp"
                aria-expanded={archivedShown}
                data-testid="group-encerradas"
                onClick={() => setArchivedCollapsed((c) => !c)}
              >
                <span className="grp-chev" aria-hidden="true">
                  {archivedShown ? '⌄' : '›'}
                </span>
                <span className="grp-label">Encerradas</span>
                <span className="grp-count" aria-label={`${archived.length} tarefas`}>
                  {archived.length}
                </span>
              </button>
              {archivedShown && archived.map(renderTask)}
            </div>
          )}
        </div>
      </SidePanel>
      {creating && (
        <NewTaskModal
          onClose={() => {
            setCreating(false)
            addButton.current?.focus()
          }}
        />
      )}
    </>
  )
}

/** Tempo da linha: o relogio de 30 s redesenha so este trecho, nao a lista toda. */
function ShortAgo({ at }: { at: number }) {
  return <>{formatTaskAge(at, useNow())}</>
}

/** Acima disso a barra vira um preenchimento só: um segmento por subtarefa ficaria ilegível. */
const MAX_SEGMENTS = 12

/** Barra de subtarefas prontas sobre o total, com o número ao lado. */
function TaskProgress({ subs }: { subs: readonly Subtask[] }) {
  const { done, total, label } = subtaskProgress(subs)
  if (total === 0) {
    return <span className="task-card-prog none">Sem subtarefas</span>
  }
  return (
    <span className="task-card-prog">
      <span
        className={`ui-progress${total > MAX_SEGMENTS ? ' bulk' : ''}`}
        role="img"
        aria-label={`${done} de ${total} ${total === 1 ? 'subtarefa pronta' : 'subtarefas prontas'}`}
      >
        {total > MAX_SEGMENTS ? (
          <i className="ready" style={{ width: `${(done / total) * 100}%` }} />
        ) : (
          Array.from({ length: total }, (_, i) => <i key={i} className={i < done ? 'ready' : ''} />)
        )}
      </span>
      <span className="tnum">{label}</span>
    </span>
  )
}
