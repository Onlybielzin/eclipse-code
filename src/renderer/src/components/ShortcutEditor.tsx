import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import type { Shortcut } from '@shared/domain'
import { useStore } from '../store/context'

const FOCUSABLE = 'button:not(:disabled), input, textarea, [tabindex]:not([tabindex="-1"])'

/** Valida como o main (nome 1-60, comando 1-2000) para mostrar a mensagem no campo certo. */
function validate(name: string, command: string) {
  const n = name.trim()
  const c = command.trim()
  return {
    name: n.length === 0 ? 'Informe um nome.' : n.length > 60 ? 'Use até 60 caracteres.' : null,
    command:
      c.length === 0 ? 'Informe o comando.' : c.length > 2000 ? 'Use até 2000 caracteres.' : null,
  }
}

/** Modal "Novo atalho" / "Editar atalho": foco preso, Esc fecha, erro do main aparece aqui. */
export function ShortcutEditor({
  shortcut,
  projectId,
  onClose,
}: {
  shortcut: Shortcut | null
  projectId: string
  onClose: () => void
}) {
  const store = useStore()
  const [name, setName] = useState(shortcut?.name ?? '')
  const [command, setCommand] = useState(shortcut?.command ?? '')
  const [global, setGlobal] = useState(shortcut ? shortcut.projectId === null : false)
  const [errors, setErrors] = useState<{ name: string | null; command: string | null } | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const dialog = useRef<HTMLFormElement>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const title = shortcut ? 'Editar atalho' : 'Novo atalho'

  const commandInput = useRef<HTMLTextAreaElement>(null)
  // Ao fechar, o foco volta para quem abriu o modal.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    nameInput.current?.focus()
    return () => {
      if (opener?.isConnected) opener.focus()
    }
  }, [])

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onClose()
      return
    }
    if (e.key !== 'Tab') return
    const items = [...(dialog.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])]
    const first = items[0]
    const last = items.at(-1)
    if (!first || !last) return
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const found = validate(name, command)
    setErrors(found)
    setFailure(null)
    if (found.name || found.command) {
      ;(found.name ? nameInput : commandInput).current?.focus()
      return
    }
    setBusy(true)
    const error = await store.saveShortcut({
      ...(shortcut ? { id: shortcut.id } : {}),
      projectId: global ? null : projectId,
      name: name.trim(),
      command: command.trim(),
    })
    setBusy(false)
    if (error) setFailure(error)
    else onClose()
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        // Com texto digitado, fechar só por Cancelar ou Esc (não perde o que foi escrito).
        if (e.target === e.currentTarget && !name.trim() && !command.trim()) onClose()
      }}
    >
      <form
        ref={dialog}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sc-title"
        noValidate
        onKeyDown={onKeyDown}
        onSubmit={(e) => void submit(e)}
      >
        <header className="modal-head">
          <h2 id="sc-title">{title}</h2>
        </header>

        <div className="modal-field">
          <label htmlFor="sc-name">Nome</label>
          <input
            ref={nameInput}
            id="sc-name"
            className="field"
            value={name}
            aria-invalid={errors?.name ? true : undefined}
            aria-describedby={errors?.name ? 'sc-name-err' : undefined}
            onChange={(e) => setName(e.target.value)}
          />
          {errors?.name && (
            <small className="sc-err" id="sc-name-err">
              {errors.name}
            </small>
          )}
        </div>

        <div className="modal-field">
          <label htmlFor="sc-command">Comando</label>
          <textarea
            ref={commandInput}
            id="sc-command"
            className="field sc-cmd-field"
            rows={3}
            value={command}
            aria-invalid={errors?.command ? true : undefined}
            aria-describedby={errors?.command ? 'sc-command-err' : undefined}
            onChange={(e) => setCommand(e.target.value)}
          />
          {errors?.command && (
            <small className="sc-err" id="sc-command-err">
              {errors.command}
            </small>
          )}
        </div>

        <div className="modal-field">
          <span id="sc-scope-label">Onde vale</span>
          <div className="sc-seg" role="group" aria-labelledby="sc-scope-label">
            <button type="button" aria-pressed={!global} onClick={() => setGlobal(false)}>
              Este projeto
            </button>
            <button type="button" aria-pressed={global} onClick={() => setGlobal(true)}>
              Todos os projetos
            </button>
          </div>
          <small>O comando roda na pasta da tarefa aberta e a saída aparece na aba Terminal.</small>
        </div>

        {failure && (
          <p className="modal-note bad" role="alert">
            {failure}
          </p>
        )}

        <footer className="modal-actions">
          <button type="button" className="ghost" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="primary" disabled={busy}>
            Salvar atalho
          </button>
        </footer>
      </form>
    </div>
  )
}
