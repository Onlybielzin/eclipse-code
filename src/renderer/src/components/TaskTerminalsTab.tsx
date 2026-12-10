import { useEffect, useState } from 'react'
import type { Task } from '@shared/domain'
import type { TaskTerminal } from '@shared/ipc'
import { useAppState, useStore } from '../store/context'
import { ConfirmBar } from './ConfirmBar'
import { CloseIcon, PlusIcon } from './icons'
import { PtyTerminal, type PtyOpened } from './PtyTerminal'
import { nextTabId } from './tabNav'

const NONE: TaskTerminal[] = []

const dotClass = (t: TaskTerminal) =>
  t.status === 'running' ? 'run' : t.exitCode === 0 ? 'done' : 'fail'

const dotLabel = (t: TaskTerminal) =>
  t.status === 'running'
    ? 'rodando'
    : t.exitCode === null
      ? 'saiu'
      : `saiu com código ${t.exitCode}`

/** Um xterm ligado a um terminal da tarefa; fica montado (escondido) ao trocar de aba interna. */
function TerminalView({ terminal, visible }: { terminal: TaskTerminal; visible: boolean }) {
  const store = useStore()
  const [error, setError] = useState<string | null>(null)
  const open = async (): Promise<PtyOpened> => {
    const a = await store.call('taskTerminals.attach', {
      taskId: terminal.taskId,
      terminalId: terminal.id,
    })
    return {
      sessionId: a.terminal.ptyId,
      alive: a.terminal.status === 'running',
      cols: a.cols,
      rows: a.rows,
      scrollback: a.scrollback,
    }
  }
  return (
    <>
      {error && (
        <div className="term-status" role="alert">
          {error}
        </div>
      )}
      <PtyTerminal
        open={open}
        interactive={terminal.status === 'running'}
        visible={visible}
        onError={setError}
      />
    </>
  )
}

/** Aba Terminal: faixa de terminais da tarefa e o xterm de cada um. */
export function TaskTerminalsTab({ task }: { task: Task }) {
  const store = useStore()
  const terminals = useAppState((s) => s.terminals[task.id] ?? NONE)
  const selectedId = useAppState((s) => s.selectedTerminal[task.id] ?? null)
  const [closing, setClosing] = useState<TaskTerminal | null>(null)

  useEffect(() => {
    void store.ensureTerminals(task.id)
  }, [store, task.id])

  const close = (t: TaskTerminal) => {
    if (t.status === 'running') setClosing(t)
    else void store.closeTerminal(task.id, t.id)
  }
  const rerun = async (t: TaskTerminal) => {
    const next = await store.openTerminal(task.id, {
      ...(t.command ? { command: t.command } : {}),
      title: t.title,
      ...(t.shortcutId ? { shortcutId: t.shortcutId } : {}),
    })
    if (next) await store.closeTerminal(task.id, t.id)
  }

  return (
    <div className="term-wrap" data-testid="shell-terminal">
      <div className="term-strip">
        <div
          role="tablist"
          aria-label="Terminais da tarefa"
          className="term-tabs"
          onKeyDown={(e) => {
            const next = nextTabId(
              terminals.map((t) => t.id),
              selectedId,
              e.key,
            )
            if (!next) return
            e.preventDefault()
            store.selectTerminal(task.id, next)
            requestAnimationFrame(() => document.getElementById(`term-tab-${next}`)?.focus())
          }}
        >
          {terminals.map((t) => (
            <span key={t.id} className="term-tab" data-active={t.id === selectedId}>
              <button
                type="button"
                role="tab"
                id={`term-tab-${t.id}`}
                aria-controls={`term-panel-${t.id}`}
                aria-selected={t.id === selectedId}
                tabIndex={t.id === (selectedId ?? terminals[0]?.id) ? 0 : -1}
                onClick={() => store.selectTerminal(task.id, t.id)}
              >
                <span className={`term-dot ${dotClass(t)}`} aria-hidden="true" />
                {t.title}
                <span className="sr-only"> ({dotLabel(t)})</span>
              </button>
              <button
                type="button"
                className="term-x"
                aria-label={`Fechar terminal ${t.title}`}
                onClick={() => close(t)}
              >
                <CloseIcon size={12} />
              </button>
            </span>
          ))}
        </div>
        <button
          type="button"
          className="term-plus"
          aria-label="Novo terminal"
          onClick={() => void store.openTerminal(task.id)}
        >
          <PlusIcon />
        </button>
      </div>
      {closing && (
        <ConfirmBar
          label="Fechar terminal"
          confirmLabel="Fechar terminal"
          onConfirm={() => {
            void store.closeTerminal(task.id, closing.id)
            setClosing(null)
          }}
          onCancel={() => setClosing(null)}
        >
          O terminal {closing.title} ainda roda <code>{closing.command ?? 'um shell'}</code>. Fechar
          encerra o processo.
        </ConfirmBar>
      )}
      {terminals.length === 0 && (
        <div className="empty" role="status">
          Nenhum terminal aberto. Use o + para abrir um shell.
        </div>
      )}
      {terminals.map((t) => (
        <div
          key={t.id}
          id={`term-panel-${t.id}`}
          role="tabpanel"
          aria-labelledby={`term-tab-${t.id}`}
          className="term-pane"
          hidden={t.id !== selectedId}
        >
          {t.status === 'exited' && (
            <div className="term-status" role="status">
              <span>
                {t.exitCode === null
                  ? 'O comando terminou.'
                  : `O comando terminou com código ${t.exitCode}.`}
              </span>
              <button type="button" onClick={() => void rerun(t)}>
                Rodar de novo
              </button>
            </div>
          )}
          <TerminalView terminal={t} visible={t.id === selectedId} />
        </div>
      ))}
    </div>
  )
}
