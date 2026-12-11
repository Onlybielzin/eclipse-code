import { useEffect, useState } from 'react'
import type { BackgroundProcess, BackgroundProcessState } from '@shared/ipc'
import { useAppState, useStore } from '../store/context'
import { ConfirmBar } from './ConfirmBar'
import { plural } from './plural'
import { SidePanel, useSidePanelCollapsed } from './SidePanels'

const EMPTY: BackgroundProcess[] = []
/** Processo que acabou fica no bloco por este tempo, para dar para ler como terminou. */
const LINGER_MS = 60_000
/** Enquanto algum roda, a saída é relida neste intervalo (o agente não avisa de cada linha). */
const REFRESH_MS = 3_000

const LABEL: Record<BackgroundProcessState, string> = {
  running: 'rodando',
  paused: 'pausado',
  completed: 'concluído',
  failed: 'falhou',
  stopped: 'parado',
}
const alive = (p: BackgroundProcess) => p.state === 'running' || p.state === 'paused'

/** Bloco "Segundo plano": processos que o Líder da tarefa aberta deixou rodando. */
export function BackgroundPanel() {
  const store = useStore()
  const taskId = useAppState((s) => s.selectedTaskId)
  const all =
    useAppState((s) => (s.selectedTaskId ? s.leaderProcesses[s.selectedTaskId] : undefined)) ??
    EMPTY
  const [collapsed, toggle] = useSidePanelCollapsed('processes')
  const [stopping, setStopping] = useState<BackgroundProcess | null>(null)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (taskId) void store.loadLeaderProcesses(taskId)
  }, [store, taskId])

  const processes = all.filter((p) => alive(p) || now - (p.endedAt ?? 0) < LINGER_MS)
  const liveCount = processes.filter(alive).length
  const anyAlive = liveCount > 0
  const anyEnded = processes.some((p) => !alive(p))

  useEffect(() => {
    if (!taskId || !anyAlive) return
    const id = setInterval(() => void store.loadLeaderProcesses(taskId), REFRESH_MS)
    return () => clearInterval(id)
  }, [store, taskId, anyAlive])
  useEffect(() => {
    // Sem isto, um processo que acabou ficaria no bloco até o próximo evento.
    if (!anyEnded) return
    const id = setInterval(() => setNow(Date.now()), 5_000)
    return () => clearInterval(id)
  }, [anyEnded])
  useEffect(() => setNow(Date.now()), [all])

  // A confirmação vale para um processo que ainda está vivo; se ele acabou, ela some.
  const confirming = stopping && processes.find((p) => p.id === stopping.id && alive(p))

  return (
    <SidePanel
      id="processes"
      title="Segundo plano"
      count={liveCount}
      countLabel={plural(liveCount, 'processo vivo', 'processos vivos')}
      collapsed={collapsed}
      onToggle={toggle}
    >
      {confirming && taskId && (
        <ConfirmBar
          label="Parar processo"
          confirmLabel="Parar processo"
          onConfirm={() => {
            void store.stopLeaderProcess(taskId, confirming.id)
            setStopping(null)
          }}
          onCancel={() => setStopping(null)}
        >
          Parar <code>{confirming.command}</code>? O agente encerra o comando.
        </ConfirmBar>
      )}
      {processes.length === 0 && <p className="empty">Nenhum processo em segundo plano.</p>}
      <ul className="bg-list">
        {processes.map((p) => (
          <li key={p.id} className="bg-item" data-state={p.state}>
            <div className="bg-row">
              <code className="bg-cmd">{p.command}</code>
              <span className="bg-state">{LABEL[p.state]}</span>
              {alive(p) && (
                <button
                  type="button"
                  className="bg-stop"
                  aria-label={`Parar ${p.command}`}
                  onClick={() => setStopping(p)}
                >
                  Parar
                </button>
              )}
            </div>
            {p.summary && <p className="bg-sum">{p.summary}</p>}
            {p.output.length > 0 && (
              <pre className="bg-out" tabIndex={0} aria-label={`Saída de ${p.command}`}>
                {p.output.join('\n')}
              </pre>
            )}
          </li>
        ))}
      </ul>
    </SidePanel>
  )
}
