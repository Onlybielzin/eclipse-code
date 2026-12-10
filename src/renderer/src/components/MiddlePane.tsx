import { useEffect, useState } from 'react'
import {
  isTerminalTask,
  taskStatusKey,
  type Session,
  type Task,
  type UserQuestion,
} from '@shared/domain'
import type { MidTab } from '../store/appStore'
import { useAppState, useStore } from '../store/context'
import { isLeaderWorking } from '../store/leaderChat'
import { isRemote } from '../remote'
import { BrainView } from '../brain/BrainView'
import { WallView } from '../wall/WallView'
import { ActivityView } from './ActivityView'
import { DeliveryView, QuestionBox } from './DeliveryView'
import { LeaderChat } from './LeaderChat'
import { LeaderTerminal } from './LeaderTerminal'
import { OverviewView } from './OverviewView'
import { FollowStar } from './FollowStar'
import { ReviewTab } from './ReviewTab'
import { ShellTab, StartTab } from './TaskProcessTab'
import { TaskStatusMenu } from './TaskStatusMenu'
import { TaskWaiting } from './TaskWaiting'

const LEADER_TABS: { id: MidTab; label: string }[] = [
  { id: 'overview', label: 'Visão' },
  { id: 'leader', label: 'Líder' },
  { id: 'start', label: 'Iniciar' },
  { id: 'terminal', label: 'Terminal' },
  { id: 'review', label: 'Revisão' },
]
// Visão só existe para tarefa com time (a capa do fluxo do Líder).
const SOLO_TABS = LEADER_TABS.filter((t) => t.id !== 'overview')
const TERMINAL_TABS: { id: MidTab; label: string }[] = [
  { id: 'terminal', label: 'Terminal' },
  { id: 'start', label: 'Iniciar' },
]
const SUBTASK_TABS: { id: MidTab; label: string }[] = [
  { id: 'delivery', label: 'Entrega' },
  { id: 'activity', label: 'Atividade' },
  ...LEADER_TABS,
]

/** Escolhe a tela do Lider pelo tipo da sessao: 'leader-acp' vira chat, o resto segue no terminal. */
function LeaderPane({ task, question }: { task: Task; question: UserQuestion | null }) {
  const store = useStore()
  const [session, setSession] = useState<Session | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [switching, setSwitching] = useState(false)
  const [switchError, setSwitchError] = useState<string | null>(null)
  const claudeLead = useAppState((s) =>
    task.leadRoleId ? s.roles[task.leadRoleId]?.provider === 'claude' : false,
  )
  const chatWorking = useAppState((s) => isLeaderWorking(s.leaderActivity[task.id] ?? []))
  useEffect(() => {
    let live = true
    setFailed(false)
    store
      .call('leader.ensure', { taskId: task.id })
      .then((s) => live && setSession(s))
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [store, task.id, attempt])
  if (!session) {
    return (
      <div className="empty" role="status">
        {failed ? (
          <>
            Não deu para abrir o Líder.{' '}
            <button type="button" onClick={() => setAttempt((n) => n + 1)}>
              Tentar de novo
            </button>
          </>
        ) : (
          'Abrindo o Líder...'
        )}
      </div>
    )
  }
  const chat = session.kind === 'leader-acp'
  const canSwitch = task.kind === 'team' && claudeLead && !isRemote()
  // So o chat sabe se o Lider trabalha; no terminal o main recusa e a mensagem aparece aqui.
  const blocked = chat && chatWorking
  const switchMode = async () => {
    setSwitching(true)
    setSwitchError(null)
    const result = await store.switchLeaderMode(task.id, chat ? 'terminal' : 'chat')
    if ('session' in result) setSession(result.session)
    else setSwitchError(result.error)
    setSwitching(false)
  }
  const bar = canSwitch && (
    <div className="leader-bar">
      <button
        type="button"
        className="ghost"
        disabled={switching || blocked}
        onClick={() => void switchMode()}
      >
        {switching ? 'Trocando...' : chat ? 'Abrir no terminal' : 'Voltar para o chat'}
      </button>
      {blocked && !switching && (
        <span className="leader-bar-note">Espere o Líder terminar o turno ou aperte Parar.</span>
      )}
      {switchError && (
        <span className="leader-bar-note bad" role="alert">
          {switchError}
        </span>
      )}
    </div>
  )
  if (chat)
    return (
      <>
        {bar}
        <LeaderChat task={task} />
      </>
    )
  return (
    <>
      {bar}
      {question && (
        <div className="leader-question" data-testid="leader-question">
          <QuestionBox key={question.id} question={question} />
        </div>
      )}
      <LeaderTerminal task={task} session={session} />
    </>
  )
}

/** Meio: terminal do Lider, ou a subtarefa aberta com abas Entrega, Atividade e Lider. */
export function MiddlePane() {
  const store = useStore()
  const taskId = useAppState((s) => s.selectedTaskId)
  const subtaskId = useAppState((s) => s.selectedSubtaskId)
  const storeTab = useAppState((s) => s.midTab)
  const brainOpen = useAppState((s) => s.brainOpen)
  const wallOpen = useAppState((s) => s.wallOpen)
  // Cerebro e Parede ocupam o meio inteiro; o terminal do Lider segue montado, escondido.
  const full = brainOpen || wallOpen
  const fullTitle = wallOpen ? 'Parede' : 'Cérebro'
  const task = useAppState((s) => s.tasks.find((t) => t.id === taskId) ?? null)
  const subtask = useAppState((s) =>
    taskId && subtaskId ? (s.subtasks[taskId]?.find((x) => x.id === subtaskId) ?? null) : null,
  )
  const detail = useAppState((s) => (subtaskId ? s.details[subtaskId] : undefined))
  const subtaskRole = useAppState((s) => (subtask ? s.roles[subtask.roleId] : undefined))
  const activity = useAppState((s) => (subtaskId ? s.activity[subtaskId] : undefined))
  // Pergunta que o Lider repassou (sem subtarefa): aparece em cima do terminal dele.
  const leaderQuestion = useAppState(
    (s) =>
      s.questions.find((q) => q.taskId === taskId && q.subtaskId === null && q.status === 'open') ??
      null,
  )

  // Em espera nao abre o Lider so por estar selecionada: o usuario clica em Retomar.
  const [resumedId, setResumedId] = useState<string | null>(null)
  const statusDefs = useAppState((s) => s.statusDefs)
  // Em espera, ou personalizado cujo status para os agentes: a tela oferece Retomar.
  const standby =
    task?.workflowStatus === 'em_espera' ||
    (task !== null && statusDefs.find((d) => d.id === task.customStatusId)?.behavior === 'standby')
  if (resumedId && !standby) setResumedId(null)
  const closeBrain = (
    <button
      type="button"
      className="ghost sp"
      onClick={() => (wallOpen ? store.setWallOpen(false) : store.setBrainOpen(false))}
    >
      Fechar
    </button>
  )

  if (!task) {
    return (
      <section className="col col-mid" aria-label="Centro">
        <div className="colhead">
          {full ? fullTitle : 'Líder'}
          {full && closeBrain}
        </div>
        {full ? (
          <div className="mid">{wallOpen ? <WallView /> : <BrainView full />}</div>
        ) : (
          <div className="empty">Escolha uma tarefa na lista ou crie uma nova.</div>
        )}
      </section>
    )
  }

  // Terminal não tem Líder: qualquer aba que não seja Iniciar mostra o shell.
  const terminalOnly = !subtask && isTerminalTask(task)
  // Visão não existe em avulsa: a aba guardada de outra tarefa cai no Líder.
  const tab =
    terminalOnly && storeTab !== 'start'
      ? 'terminal'
      : storeTab === 'overview' && task.kind !== 'team'
        ? 'leader'
        : storeTab
  const overviewTab = tab === 'overview'
  const procTab = tab === 'start' || tab === 'terminal'
  const reviewTab = tab === 'review' && !terminalOnly
  const showLeader = subtask ? tab === 'leader' : !procTab && !reviewTab && !overviewTab
  const tabs = subtask
    ? SUBTASK_TABS
    : terminalOnly
      ? TERMINAL_TABS
      : task.kind === 'team'
        ? LEADER_TABS
        : SOLO_TABS
  const midTitle = overviewTab
    ? 'Visão'
    : reviewTab
      ? 'Revisão'
      : procTab
        ? tab === 'start'
          ? 'Iniciar'
          : 'Terminal'
        : null
  const leaderTitle = task.kind === 'team' ? 'Líder · terminal' : 'Terminal'

  return (
    <section className="col col-mid" aria-label="Centro">
      <div className="colhead">
        <span className="mid-title">
          {!full && !subtask && (
            <span className="mid-prompt" aria-hidden="true">
              ›_
            </span>
          )}
          {full ? fullTitle : (midTitle ?? (subtask ? subtask.title : leaderTitle))}
        </span>
        {full && closeBrain}
        {!full && !subtask && (
          <span className="mid-status" data-testid="mid-status">
            <TaskStatusMenu
              variant="pill"
              status={taskStatusKey(task)}
              taskTitle={task.name}
              onChange={(status) => void store.setTaskStatus(task.id, status)}
            />
            <FollowStar taskId={task.id} taskName={task.name} />
          </span>
        )}
        {!full && !subtask && <span className="mid-task">{task.name}</span>}
        {!full && (
          <span className="sp tabs" role="tablist" aria-label="Visão do meio">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                aria-pressed={tab === t.id}
                onClick={() => store.setMidTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </span>
        )}
      </div>
      <div className="mid">
        {/* O terminal fica montado enquanto a tarefa nao muda, para nao perder o xterm ao trocar de aba. */}
        {brainOpen && (
          <div className="mid-layer" data-testid="brain-middle">
            <BrainView full />
          </div>
        )}
        {wallOpen && <WallView />}
        {!terminalOnly && (
          <div className="mid-layer" hidden={full || !showLeader}>
            {task.status === 'archived' ? (
              <div className="empty" data-testid="task-launched">
                Tarefa {task.workflowStatus === 'cancelado' ? 'cancelada' : 'concluída'} e
                arquivada. Os agentes foram fechados. Para reabrir, troque o status no ícone da
                tarefa.
              </div>
            ) : task.workflowStatus === 'esperando_outra' ? (
              <TaskWaiting task={task} />
            ) : standby && resumedId !== task.id ? (
              <div className="empty" data-testid="task-standby">
                <p>Tarefa em espera. Os agentes estão fechados.</p>
                <button type="button" onClick={() => setResumedId(task.id)}>
                  Retomar
                </button>
              </div>
            ) : (
              <LeaderPane key={task.id} task={task} question={leaderQuestion} />
            )}
          </div>
        )}
        {!full && procTab && (
          <div className="mid-layer">
            {task.status === 'archived' ? (
              <div className="empty">Tarefa arquivada: os processos foram parados.</div>
            ) : tab === 'start' ? (
              <StartTab key={task.id} task={task} />
            ) : (
              <ShellTab key={task.id} task={task} />
            )}
          </div>
        )}
        {!full && overviewTab && (
          <div className="mid-layer">
            <OverviewView key={task.id} task={task} />
          </div>
        )}
        {!full && reviewTab && (
          <div className="mid-layer">
            <ReviewTab key={task.id} task={task} />
          </div>
        )}
        {!full && subtask && tab === 'delivery' && (
          <DeliveryView subtask={subtask} detail={detail} />
        )}
        {!full && subtask && tab === 'activity' && (
          <ActivityView
            events={activity}
            working={subtask.state === 'working'}
            subtask={subtask}
            role={subtaskRole}
            worktreePath={task?.worktreePath}
          />
        )}
      </div>
    </section>
  )
}
