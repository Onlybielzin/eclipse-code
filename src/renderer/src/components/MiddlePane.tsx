import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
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
import { TaskTerminalsTab } from './TaskTerminalsTab'
import { TaskStatusMenu } from './TaskStatusMenu'
import { TaskStackLine } from './TaskStackLine'
import { TaskWaiting } from './TaskWaiting'
import { useTooltip } from './tooltip'

const LEADER_TABS: { id: MidTab; label: string }[] = [
  { id: 'overview', label: 'Visão' },
  { id: 'leader', label: 'Líder' },
  { id: 'terminal', label: 'Terminal' },
  { id: 'review', label: 'Revisão' },
]
// Visão só existe para tarefa com time (a capa do fluxo do Líder).
const SOLO_TABS = LEADER_TABS.filter((t) => t.id !== 'overview')
const TERMINAL_TABS: { id: MidTab; label: string }[] = [{ id: 'terminal', label: 'Terminal' }]
const SUBTASK_TABS: { id: MidTab; label: string }[] = [
  { id: 'delivery', label: 'Entrega' },
  { id: 'activity', label: 'Atividade' },
  ...LEADER_TABS,
]

const ICONS: Record<MidTab, ReactNode> = {
  overview: <path d="M2 3h12M2 8h12M2 13h8" />,
  leader: <path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" />,
  terminal: <path d="M2 3h12v10H2zM4.5 6.5l2 1.5-2 1.5M8 10h3" />,
  review: (
    <path d="M4 2.5v11M4 5a2 2 0 1 0 0-.01M12 13.5a2 2 0 1 0 0-.01M12 11.5V8a2.5 2.5 0 0 0-2.5-2.5H7" />
  ),
  delivery: <path d="M2.5 5.5l5.5-3 5.5 3v5l-5.5 3-5.5-3zM2.5 5.5L8 8.5l5.5-3M8 8.5v5" />,
  activity: <path d="M1.5 8h3l2-5 3 10 2-5h3" />,
}

function TabIcon({ id }: { id: MidTab }) {
  return (
    <svg
      className="tab-ico"
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICONS[id]}
    </svg>
  )
}

/** Escolhe a tela do Lider pelo tipo da sessao: 'leader-acp' vira chat, o resto segue no terminal. */
function LeaderPane({
  task,
  question,
  slot,
}: {
  task: Task
  question: UserQuestion | null
  /** Lugar no topo do meio onde a troca chat/terminal aparece (so com a aba Líder aberta). */
  slot: HTMLElement | null
}) {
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
  // Só o chat sabe se o Líder trabalha; no terminal o main recusa e a mensagem aparece na barra.
  const blocked = session?.kind === 'leader-acp' && chatWorking
  const blockedTip = useTooltip(
    blocked && !switching ? 'Espere o Líder terminar o turno ou aperte Parar.' : null,
  )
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
  const switchMode = async () => {
    setSwitching(true)
    setSwitchError(null)
    const result = await store.switchLeaderMode(task.id, chat ? 'terminal' : 'chat')
    if ('session' in result) setSession(result.session)
    else setSwitchError(result.error)
    setSwitching(false)
  }
  const bar =
    canSwitch &&
    slot &&
    createPortal(
      <div className="leader-bar">
        {/* Botão desabilitado não recebe hover nem foco: a dica fica no span em volta. */}
        <span className="leader-bar-switch" {...blockedTip.props}>
          <button
            type="button"
            className="ui-btn mode-switch"
            disabled={switching || blocked}
            onClick={() => void switchMode()}
          >
            <TabIcon id={chat ? 'terminal' : 'leader'} />
            <span className="mode-switch-label">
              {switching ? 'Trocando...' : chat ? 'Abrir no terminal' : 'Voltar para o chat'}
            </span>
          </button>
          {blockedTip.tip}
        </span>
        {switchError && (
          <span className="leader-bar-note bad" role="alert">
            {switchError}
          </span>
        )}
      </div>,
      slot,
    )
  if (chat)
    return (
      <>
        {bar}
        <LeaderChat task={task} visible={slot !== null} />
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
      <LeaderTerminal task={task} session={session} visible={slot !== null} />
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
  const [slot, setSlot] = useState<HTMLElement | null>(null)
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

  // Terminal não tem Líder: qualquer aba mostra o shell.
  const terminalOnly = !subtask && isTerminalTask(task)
  // Visão não existe em avulsa: a aba guardada de outra tarefa cai no Líder.
  const tab = terminalOnly
    ? 'terminal'
    : storeTab === 'overview' && task.kind !== 'team'
      ? 'leader'
      : storeTab
  const overviewTab = tab === 'overview'
  const procTab = tab === 'terminal'
  const reviewTab = tab === 'review' && !terminalOnly
  const showLeader = subtask ? tab === 'leader' : !procTab && !reviewTab && !overviewTab
  const tabs = subtask
    ? SUBTASK_TABS
    : terminalOnly
      ? TERMINAL_TABS
      : task.kind === 'team'
        ? LEADER_TABS
        : SOLO_TABS

  return (
    <section className="col col-mid" aria-label="Centro">
      <div className="colhead mid-head">
        <div className="mid-row">
          {full ? (
            <>
              <span className="mid-title">{fullTitle}</span>
              {closeBrain}
            </>
          ) : (
            <>
              <span className="mid-task">{subtask ? subtask.title : task.name}</span>
              {!subtask && (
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
              <span className="sp mid-action" ref={setSlot} />
            </>
          )}
        </div>
        {!full && !subtask && <TaskStackLine task={task} />}
        {!full && (
          <div className="mid-tabs" role="tablist" aria-label="Visão do meio">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => store.setMidTab(t.id)}
              >
                <TabIcon id={t.id} />
                <span className="tab-label">{t.label}</span>
              </button>
            ))}
          </div>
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
              <LeaderPane
                key={task.id}
                task={task}
                question={leaderQuestion}
                slot={showLeader && !full ? slot : null}
              />
            )}
          </div>
        )}
        {!full && procTab && (
          <div className="mid-layer">
            {task.status === 'archived' ? (
              <div className="empty">Tarefa arquivada: os processos foram parados.</div>
            ) : (
              <TaskTerminalsTab key={task.id} task={task} />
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
