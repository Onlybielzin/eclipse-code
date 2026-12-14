import { useEffect, useState } from 'react'
import type { Task } from '@shared/domain'
import type { StackInfo } from '@shared/ipc'
import { useAppState, useStore } from '../store/context'
import { ConfirmBar } from './ConfirmBar'

type Outcome = { kind: 'done' | 'conflict' | 'error'; text: string; files?: string[] }

/**
 * Linha da tarefa empilhada no topo: em cima de qual branch ela esta e o botao que refaz os
 * commits em cima da branch padrao. Sem pilha (stackInfo null) e sem resultado a mostrar, nada.
 */
export function TaskStackLine({ task }: { task: Task }) {
  const store = useStore()
  // O main muda a base ao mover; busca de novo a cada mudanca da lista de tarefas.
  const tasks = useAppState((s) => s.tasks)
  const [info, setInfo] = useState<StackInfo | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [moving, setMoving] = useState(false)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  useEffect(() => {
    let alive = true
    store
      .call('tasks.stackInfo', { taskId: task.id })
      .then((value) => alive && setInfo(value))
      .catch(() => alive && setInfo(null))
    return () => {
      alive = false
    }
  }, [store, task.id, tasks])
  // O resultado e da tarefa aberta: ao trocar de tarefa ele some.
  useEffect(() => {
    setOutcome(null)
    setConfirming(false)
  }, [task.id])

  const move = async () => {
    setConfirming(false)
    setMoving(true)
    try {
      const result = await store.call('tasks.moveToDefaultBranch', { taskId: task.id })
      if (result.ok) {
        setInfo(null)
        setOutcome({
          kind: 'done',
          text: `Tarefa movida para ${result.target}. Nenhum push foi feito.`,
        })
      } else {
        setOutcome({
          kind: 'conflict',
          text: 'Conflito ao refazer os commits. Nada mudou na worktree. Resolva a ordem com o Líder.',
          files: result.conflicts,
        })
      }
    } catch (error) {
      setOutcome({ kind: 'error', text: error instanceof Error ? error.message : String(error) })
    } finally {
      setMoving(false)
    }
  }

  if (!info && !outcome) return null
  return (
    <div className="stack-line" data-testid="task-stack">
      {info && (
        <div className="stack-row">
          <span className="stack-msg">{info.message}</span>
          <button type="button" disabled={moving} onClick={() => setConfirming(true)}>
            {moving ? 'Movendo...' : `Mover para a ${info.defaultBranch}`}
          </button>
        </div>
      )}
      {info && confirming && (
        <ConfirmBar
          label="Mover tarefa"
          confirmLabel={`Mover para a ${info.defaultBranch}`}
          onConfirm={() => void move()}
          onCancel={() => setConfirming(false)}
        >
          Refaz os commits desta tarefa em cima de origin/{info.defaultBranch}. Não faz push.
        </ConfirmBar>
      )}
      {outcome && (
        <div
          className={`stack-outcome ${outcome.kind}`}
          role={outcome.kind === 'done' ? 'status' : 'alert'}
        >
          <span>{outcome.text}</span>
          {outcome.files && outcome.files.length > 0 && (
            <ul>
              {outcome.files.map((file) => (
                <li key={file}>{file}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
