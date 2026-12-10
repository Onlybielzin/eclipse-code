import { useState } from 'react'
import type { Session, Task } from '@shared/domain'
import { useStore } from '../store/context'
import { isRemote, useIsPhone } from '../remote'
import { PtyTerminal } from './PtyTerminal'
import { TypeBar } from './TypeBar'

type Phase =
  | { kind: 'connecting' }
  | { kind: 'live' }
  | { kind: 'exited'; exitCode: number | null }
  | { kind: 'error'; message: string }

/**
 * Terminal do Lider (ou do avulso). Garante a sessao com leader.ensure, repinta o
 * scrollback do main (terminal.attach) e depois segue os eventos terminal.data.
 */
export function LeaderTerminal({
  task,
  session: first,
  visible = true,
}: {
  task: Task
  session?: Session
  visible?: boolean
}) {
  const store = useStore()
  const [phase, setPhase] = useState<Phase>({ kind: 'connecting' })
  const [attempt, setAttempt] = useState(0)
  const [sessionId, setSessionId] = useState<string | null>(null)
  const remote = isRemote()
  const phone = useIsPhone()
  const showTypeBar = remote || phone
  const retry = () => {
    setPhase({ kind: 'connecting' })
    setSessionId(null)
    setAttempt((n) => n + 1)
  }

  return (
    <div className="term-wrap" data-testid="leader-terminal">
      {phase.kind !== 'live' && (
        <div className="term-status" role="status">
          {phase.kind === 'connecting' && 'Abrindo o terminal...'}
          {phase.kind === 'exited' && (
            <>
              {task.kind === 'team' ? 'O Líder saiu' : 'O agente saiu'}
              {phase.exitCode !== null ? ` (código ${phase.exitCode})` : ''}.{' '}
              <button type="button" onClick={retry}>
                Reabrir
              </button>
            </>
          )}
          {phase.kind === 'error' && (
            <>
              Não deu para abrir o terminal: {phase.message}{' '}
              <button type="button" onClick={retry}>
                Tentar de novo
              </button>
            </>
          )}
        </div>
      )}
      <PtyTerminal
        key={`${task.id}:${attempt}`}
        open={async () => {
          // A primeira abertura usa a sessao que a tela ja pediu; Reabrir pede de novo.
          const session =
            (attempt === 0 && first) || (await store.call('leader.ensure', { taskId: task.id }))
          return store.call('terminal.attach', { sessionId: session.id })
        }}
        interactive={!remote}
        visible={visible}
        onOpened={(o) => {
          setSessionId(o.alive ? o.sessionId : null)
          setPhase(o.alive ? { kind: 'live' } : { kind: 'exited', exitCode: null })
        }}
        onExit={(exitCode) => {
          setSessionId(null)
          setPhase({ kind: 'exited', exitCode })
        }}
        onError={(message) => setPhase({ kind: 'error', message })}
      />
      {showTypeBar && <TypeBar sessionId={sessionId} />}
    </div>
  )
}
