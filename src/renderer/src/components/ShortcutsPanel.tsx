import { useId, useState } from 'react'
import type { Shortcut } from '@shared/domain'
import type { TaskTerminal } from '@shared/ipc'
import { useAppState, useStore } from '../store/context'
import { SidePanel } from './SidePanels'
import { ShortcutEditor } from './ShortcutEditor'

const COLLAPSED_KEY = 'eclipse.shortcutsPanel.collapsed'
const NONE: Shortcut[] = []
const NO_TERMINALS: TaskTerminal[] = []

function readCollapsed(): boolean {
  try {
    return globalThis.localStorage?.getItem(COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

type Confirm =
  | { kind: 'stop'; shortcut: Shortcut; terminal: TaskTerminal }
  | { kind: 'delete'; shortcut: Shortcut }

/** Bloco "Atalhos" da coluna direita: comandos salvos que abrem um terminal na tarefa aberta. */
export function ShortcutsPanel() {
  const store = useStore()
  const projectId = useAppState((s) => s.projectId)
  const taskId = useAppState((s) => s.selectedTaskId)
  const list = useAppState((s) => (s.projectId ? s.shortcuts[s.projectId] : undefined)) ?? NONE
  const terminals =
    useAppState((s) => (s.selectedTaskId ? s.terminals[s.selectedTaskId] : undefined)) ??
    NO_TERMINALS
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const [editing, setEditing] = useState<Shortcut | 'new' | null>(null)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const reasonId = useId()

  const toggle = () => {
    const next = !collapsed
    setCollapsed(next)
    try {
      globalThis.localStorage?.setItem(COLLAPSED_KEY, next ? '1' : '0')
    } catch {
      // armazenamento indisponivel: so perde a lembranca de recolhido/expandido
    }
  }

  const click = (sc: Shortcut) => {
    if (!taskId) return
    const live = terminals.find((t) => t.shortcutId === sc.id && t.status === 'running')
    if (live) setConfirm({ kind: 'stop', shortcut: sc, terminal: live })
    else void store.openTerminal(taskId, { command: sc.command, title: sc.name, shortcutId: sc.id })
  }

  const accept = () => {
    if (!confirm) return
    if (confirm.kind === 'stop' && taskId) void store.closeTerminal(taskId, confirm.terminal.id)
    if (confirm.kind === 'delete') void store.deleteShortcut(confirm.shortcut.id)
    setConfirm(null)
  }

  return (
    <>
      <SidePanel
        id="shortcuts"
        title="Atalhos"
        count={list.length}
        countLabel={`${list.length} atalhos`}
        collapsed={collapsed}
        onToggle={toggle}
        action={
          <button
            type="button"
            className="follow-add"
            aria-label="Novo atalho"
            disabled={!projectId}
            onClick={() => setEditing('new')}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M8 3v10M3 8h10"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        }
      >
        {confirm && (
          <div
            className="term-confirm"
            role="alertdialog"
            aria-label={confirm.kind === 'stop' ? 'Parar atalho' : 'Apagar atalho'}
          >
            <span>
              {confirm.kind === 'stop'
                ? `O atalho ${confirm.shortcut.name} ainda roda. Parar encerra o processo.`
                : `Apagar o atalho ${confirm.shortcut.name}? Os terminais já abertos continuam.`}
            </span>
            <button type="button" className="primary" onClick={accept}>
              {confirm.kind === 'stop' ? 'Parar terminal' : 'Apagar'}
            </button>
            <button type="button" className="ghost" onClick={() => setConfirm(null)}>
              Cancelar
            </button>
          </div>
        )}
        {list.length === 0 ? (
          <p className="side-empty">Nenhum atalho. Use o + para salvar um comando.</p>
        ) : (
          <>
            {!taskId && (
              <p className="side-empty" id={reasonId}>
                Abra uma tarefa para rodar.
              </p>
            )}
            <ul className="sc-list" aria-label="Atalhos do projeto">
              {list.map((sc) => {
                const running = terminals.some(
                  (t) => t.shortcutId === sc.id && t.status === 'running',
                )
                return (
                  <li key={sc.id} className="sc-row" data-testid={`shortcut-${sc.id}`}>
                    <button
                      type="button"
                      className={`sc-main${running ? ' run' : ''}`}
                      aria-label={`${running ? 'Parar' : 'Rodar'} ${sc.name}`}
                      aria-describedby={taskId ? undefined : reasonId}
                      disabled={!taskId}
                      onClick={() => click(sc)}
                    >
                      <span className="sc-play" aria-hidden="true">
                        <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor">
                          {running ? (
                            <rect x="2" y="2" width="8" height="8" rx="1" />
                          ) : (
                            <path d="M3 1.5v9l7.5-4.5z" />
                          )}
                        </svg>
                      </span>
                      <span className="sc-text">
                        <span className="sc-name">
                          {sc.name}
                          {running && <span className="sc-live">rodando</span>}
                          {sc.projectId === null && (
                            <span className="sc-scope">todos os projetos</span>
                          )}
                        </span>
                        <span className="sc-cmd">{sc.command}</span>
                      </span>
                    </button>
                    <span className="sc-acts">
                      <button
                        type="button"
                        aria-label={`Editar atalho ${sc.name}`}
                        onClick={() => setEditing(sc)}
                      >
                        Editar
                      </button>
                      <button
                        type="button"
                        aria-label={`Apagar atalho ${sc.name}`}
                        onClick={() => setConfirm({ kind: 'delete', shortcut: sc })}
                      >
                        Apagar
                      </button>
                    </span>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </SidePanel>
      {editing && projectId && (
        <ShortcutEditor
          shortcut={editing === 'new' ? null : editing}
          projectId={projectId}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  )
}
