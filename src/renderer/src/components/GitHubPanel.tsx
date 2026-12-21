import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import type { GitHubPrState, TaskGitInfo } from '@shared/ipc'
import { useAppState, useStore } from '../store/context'
import {
  AlertIcon,
  ArrowLeftIcon,
  CheckIcon,
  DotIcon,
  IssueBlockedIcon,
  IssueClosedIcon,
  IssueOpenedIcon,
  IssueSkippedIcon,
  MergeIcon,
  PullRequestIcon,
  RingIcon,
  XIcon,
} from './icons'
import { PR_CHECKS, PR_REVIEW, PR_STATE, branchChips, type GhIcon, type Tone } from './githubLabels'
import { SidePanel } from './SidePanels'
import { Tip } from './tooltip'

const COLLAPSED_KEY = 'eclipse.githubPanel.collapsed'
const REFRESH_MS = 60_000

function readCollapsed(): boolean {
  try {
    return globalThis.localStorage?.getItem(COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

const ICONS: Record<GhIcon, (p: { size?: number }) => ReactElement> = {
  pr: PullRequestIcon,
  merge: MergeIcon,
  check: CheckIcon,
  x: XIcon,
  dot: DotIcon,
  ring: RingIcon,
}

/** Linha da caixa de merge: ícone (decorativo) e texto; o texto sempre diz o estado. */
function StatusRow({ icon, label, tone }: { icon: GhIcon; label: string; tone: Tone }) {
  const Icon = ICONS[icon]
  return (
    <div className={`gh-row gh-${tone}`}>
      <Icon />
      <span>{label}</span>
    </div>
  )
}

function PrState({ state }: { state: GitHubPrState }) {
  const { label, tone, icon } = PR_STATE[state]
  const Icon = ICONS[icon]
  return (
    <span className={`gh-state gh-state-${tone}`}>
      <Icon />
      {label}
    </span>
  )
}

const ISSUE_STATE = {
  open: { Icon: IssueOpenedIcon, tone: 'open', label: 'Aberta' },
  blocked: { Icon: IssueBlockedIcon, tone: 'blocked', label: 'Bloqueada' },
  closed: { Icon: IssueClosedIcon, tone: 'closed', label: 'Fechada' },
  not_planned: { Icon: IssueSkippedIcon, tone: 'not-planned', label: 'Não planejada' },
  unknown: { Icon: IssueOpenedIcon, tone: 'unknown', label: null },
} as const

/** Linha da issue ligada à tarefa: o conjunto é um link; o estado também vai em texto para leitor de tela. */
function IssueLine({ issue }: { issue: NonNullable<TaskGitInfo['issue']> }) {
  const { Icon, tone, label } = ISSUE_STATE[issue.state]
  return (
    <Tip text={issue.title ? `${issue.ref} ${issue.title}` : issue.ref} className="gh-issue-tip">
      <a href={issue.url} target="_blank" rel="noreferrer" className={`gh-issue gh-issue-${tone}`}>
        <Icon />
        {label && <span className={issue.state === 'blocked' ? 'gh-issue-flag' : 'sr-only'}>{label}</span>}
        <span className="gh-issue-ref" translate="no">
          {issue.ref}
        </span>
        {issue.title && <span className="gh-issue-title">{issue.title}</span>}
        {issue.projectStatus && <span className="gh-chip gh-issue-status">{issue.projectStatus}</span>}
      </a>
    </Tip>
  )
}

/** Bloco "GitHub": branch da tarefa aberta e o que o GitHub sabe dela. */
export function GitHubPanel() {
  const store = useStore()
  const taskId = useAppState((s) => s.selectedTaskId)
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const [info, setInfo] = useState<TaskGitInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const current = useRef<string | null>(null)

  const load = useCallback(
    async (id: string, refresh: boolean) => {
      setLoading(true)
      try {
        const value = await store.call('tasks.gitInfo', { taskId: id, refresh })
        if (current.current !== id) return
        setInfo(value)
        setError(null)
      } catch {
        if (current.current !== id) return
        setError('Não foi possível ler o git da tarefa.')
      } finally {
        if (current.current === id) setLoading(false)
      }
    },
    [store],
  )

  useEffect(() => {
    current.current = taskId
    setInfo(null)
    setError(null)
    setLoading(false)
    if (!taskId || collapsed) return
    void load(taskId, false)
    // Recarga só com o bloco aberto e a janela visível.
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load(taskId, false)
    }, REFRESH_MS)
    return () => clearInterval(timer)
  }, [taskId, collapsed, load])

  const toggle = () => {
    const next = !collapsed
    setCollapsed(next)
    try {
      globalThis.localStorage?.setItem(COLLAPSED_KEY, next ? '1' : '0')
    } catch {
      // armazenamento indisponivel: so perde a lembranca de recolhido/expandido
    }
  }

  const pr = info?.pr ?? null
  return (
    <SidePanel
      id="github"
      title="GitHub"
      collapsed={collapsed}
      onToggle={toggle}
      action={
        <button
          type="button"
          className="gh-refresh"
          aria-label="Atualizar GitHub"
          disabled={!taskId || loading}
          onClick={() => taskId && void load(taskId, true)}
        >
          {loading ? 'Atualizando' : 'Atualizar'}
        </button>
      }
    >
      {!taskId ? (
        <p className="side-empty">Abra uma tarefa para ver a branch.</p>
      ) : error ? (
        <p className="side-empty" role="alert">
          {error}
        </p>
      ) : !info ? (
        <p className="side-empty" role="status">
          Carregando…
        </p>
      ) : (
        <div className="gh-body" aria-busy={loading}>
          <div className="gh-branches">
            {info.branch && info.baseBranch && (
              <>
                <Tip text={info.baseBranch} className="gh-ref gh-ref-base" focusable>
                  {info.baseBranch}
                </Tip>
                <ArrowLeftIcon />
              </>
            )}
            {info.branch ? (
              <Tip text={info.branch} className="gh-ref" focusable>
                {info.branch}
              </Tip>
            ) : (
              <span className="gh-ref">HEAD solto</span>
            )}
            {!info.ownWorktree && <span className="gh-note">raiz do projeto</span>}
          </div>
          {info.baseBranch && (
            <div className="gh-compare">
              <span>
                <b>{info.ahead}</b> à frente
              </span>
              <span aria-hidden="true">·</span>
              <span>
                <b>{info.behind}</b> atrás
              </span>
              {branchChips(info).map((c) => (
                <span key={c.label} className={`gh-chip gh-chip-${c.tone}`}>
                  {c.label}
                </span>
              ))}
            </div>
          )}
          {!info.baseBranch && branchChips(info).length > 0 && (
            <div className="gh-compare">
              {branchChips(info).map((c) => (
                <span key={c.label} className={`gh-chip gh-chip-${c.tone}`}>
                  {c.label}
                </span>
              ))}
            </div>
          )}
          {info.issue && <IssueLine issue={info.issue} />}
          {!info.github.available ? (
            <p className="gh-unavail" role="status">
              <AlertIcon />
              <span>GitHub indisponível: {info.github.reason}</span>
            </p>
          ) : pr ? (
            <div className="gh-pr">
              <PrState state={pr.state} />
              <a href={pr.url} target="_blank" rel="noreferrer" className="gh-title">
                {pr.title} <span className="gh-num">#{pr.number}</span>
              </a>
              <div className="gh-rows">
                <StatusRow {...PR_CHECKS[pr.checks]} />
                <StatusRow {...PR_REVIEW[pr.review]} />
              </div>
            </div>
          ) : (
            <p className="gh-empty">
              <PullRequestIcon />
              <span>Nenhuma PR para esta branch</span>
            </p>
          )}
        </div>
      )}
    </SidePanel>
  )
}
