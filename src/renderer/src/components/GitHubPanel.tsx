import { useCallback, useEffect, useRef, useState } from 'react'
import type { TaskGitInfo } from '@shared/ipc'
import { useAppState, useStore } from '../store/context'
import { PR_CHECKS, PR_REVIEW, PR_STATE, changesLine, pushLine, type Tone } from './githubLabels'
import { SidePanel } from './SidePanels'

const COLLAPSED_KEY = 'eclipse.githubPanel.collapsed'
const REFRESH_MS = 60_000

function readCollapsed(): boolean {
  try {
    return globalThis.localStorage?.getItem(COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

/** Estado com texto (e a cor só reforça): o ponto é decorativo. */
function Badge({ label, tone, kind }: { label: string; tone: Tone; kind: string }) {
  return (
    <span className={`gh-badge gh-${tone}`} data-kind={kind}>
      {label}
    </span>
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
          <p className="gh-task">{info.taskName}</p>
          <p className="gh-branch">
            {info.branch ?? 'HEAD solto (sem branch)'}
            {!info.ownWorktree && <span className="gh-note"> · raiz do projeto</span>}
          </p>
          {info.baseBranch && <p className="gh-line">Sai de {info.baseBranch}</p>}
          <p className="gh-line">{changesLine(info)}</p>
          <p className="gh-line">
            <span className="gh-key">Branch no GitHub</span> {pushLine(info)}
          </p>
          {!info.github.available ? (
            <p className="gh-line gh-warn" role="status">
              GitHub indisponível: {info.github.reason}
            </p>
          ) : pr ? (
            <div className="gh-pr">
              <a href={pr.url} target="_blank" rel="noreferrer" className="gh-pr-link">
                #{pr.number} {pr.title}
              </a>
              <div className="gh-badges">
                <Badge kind="state" {...PR_STATE[pr.state]} />
                <Badge kind="checks" {...PR_CHECKS[pr.checks]} />
                <Badge kind="review" {...PR_REVIEW[pr.review]} />
              </div>
            </div>
          ) : (
            <p className="gh-line">Sem PR</p>
          )}
        </div>
      )}
    </SidePanel>
  )
}
