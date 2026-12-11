import { useEffect, useState } from 'react'
import type { BackgroundProcess, BackgroundProcessState } from '@shared/ipc'
import { useAppState, useStore } from '../store/context'
import { ConfirmBar } from './ConfirmBar'
import { ChevronDownIcon, ChevronRightIcon } from './icons'

const EMPTY: BackgroundProcess[] = []
/** Processo que acabou fica na faixa por este tempo, para dar para ler como terminou. */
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

/** Faixa "Rodando em segundo plano" acima da caixa de mensagem do Líder. Some sem processo. */
export function BackgroundProcesses({ taskId }: { taskId: string }) {
  const store = useStore()
  const all = useAppState((s) => s.leaderProcesses[taskId]) ?? EMPTY
  const [open, setOpen] = useState(true)
  const [stopping, setStopping] = useState<BackgroundProcess | null>(null)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    void store.loadLeaderProcesses(taskId)
  }, [store, taskId])

  const processes = all.filter((p) => alive(p) || now - (p.endedAt ?? 0) < LINGER_MS)
  const anyAlive = processes.some(alive)
  const anyEnded = processes.some((p) => !alive(p))

  useEffect(() => {
    if (!anyAlive) return
    const id = setInterval(() => void store.loadLeaderProcesses(taskId), REFRESH_MS)
    return () => clearInterval(id)
  }, [store, taskId, anyAlive])
  useEffect(() => {
    // Sem isto, um processo que acabou ficaria na faixa até o próximo evento.
    if (!anyEnded) return
    const id = setInterval(() => setNow(Date.now()), 5_000)
    return () => clearInterval(id)
  }, [anyEnded])
  useEffect(() => setNow(Date.now()), [all])

  if (processes.length === 0) return null
  // A confirmação vale para um processo que ainda está vivo; se ele acabou, ela some.
  const confirming = stopping && processes.find((p) => p.id === stopping.id && alive(p))

  return (
    <section className="lc-bg" aria-label="Processos em segundo plano">
      <button
        type="button"
        className="lc-bg-head"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
        <span>Rodando em segundo plano</span>
        <span className="lc-bg-count">{processes.length}</span>
      </button>
      {confirming && (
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
      <ul className="lc-bg-list">
        {processes.map((p) => (
          <li key={p.id} className="lc-bg-item" data-state={p.state}>
            <div className="lc-bg-row">
              <code className="lc-bg-cmd">{p.command}</code>
              <span className="lc-bg-state">{LABEL[p.state]}</span>
              {p.summary && <span className="lc-bg-sum">{p.summary}</span>}
              {alive(p) && (
                <button
                  type="button"
                  className="lc-bg-stop"
                  aria-label={`Parar ${p.command}`}
                  onClick={() => setStopping(p)}
                >
                  Parar
                </button>
              )}
            </div>
            {open && p.output.length > 0 && (
              <pre className="lc-bg-out" tabIndex={0} aria-label={`Saída de ${p.command}`}>
                {p.output.join('\n')}
              </pre>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
