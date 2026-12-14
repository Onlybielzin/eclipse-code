import { useId, useState, type KeyboardEvent } from 'react'
import type { QueuedLeaderMessage } from '@shared/ports'
import { useStore } from '../store/context'
import { ConfirmBar } from './ConfirmBar'

const SNIPPET = 40

/** Trecho curto que nomeia a mensagem nos rótulos e na confirmação. */
function snippet(m: QueuedLeaderMessage): string {
  const base = m.text.trim() || m.attachments.join(', ')
  return base.length > SNIPPET ? `${base.slice(0, SNIPPET)}...` : base
}

function QueuedItem({
  taskId,
  message,
  working,
  onError,
}: {
  taskId: string
  message: QueuedLeaderMessage
  working: boolean
  onError: (message: string | null) => void
}) {
  const store = useStore()
  const hintId = useId()
  const [editing, setEditing] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const name = snippet(message)

  const run = async (action: () => Promise<string | null>) => {
    setBusy(true)
    onError(null)
    const failure = await action()
    setBusy(false)
    onError(failure)
  }
  const save = async () => {
    if (editing === null || busy) return
    if (!editing.trim() && message.attachments.length === 0) return
    await run(() => store.updateQueuedLeaderMessage(taskId, message.id, editing))
    // Em erro a fila recarrega e a edição fecha: a mensagem mudou ou já saiu.
    setEditing(null)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setEditing(null)
    } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void save()
    }
  }
  const empty = editing !== null && !editing.trim() && message.attachments.length === 0

  return (
    <li data-kind="queued" aria-busy={busy}>
      <div className="lc-queue-main">
        <span className="lc-queue-tag">Na fila</span>
        {editing === null ? (
          <span className="lc-queue-text">{message.text}</span>
        ) : (
          <textarea
            className="lc-queue-edit"
            rows={2}
            autoFocus
            value={editing}
            aria-label={`Editar mensagem: ${name}`}
            onChange={(e) => setEditing(e.target.value)}
            onKeyDown={onKeyDown}
          />
        )}
        {message.attachments.map((n) => (
          <span key={n} className="lc-chip">
            {n}
          </span>
        ))}
      </div>
      {confirming ? (
        <ConfirmBar
          label="Apagar mensagem da fila"
          confirmLabel="Apagar"
          onConfirm={() => {
            setConfirming(false)
            void run(() => store.deleteQueuedLeaderMessage(taskId, message.id))
          }}
          onCancel={() => setConfirming(false)}
        >
          {`Apagar a mensagem "${name}"? O Líder não vai recebê-la.`}
        </ConfirmBar>
      ) : editing !== null ? (
        <div className="lc-queue-actions">
          {empty && <span className="lc-queue-note">Escreva um texto para salvar.</span>}
          <button type="button" disabled={busy || empty} onClick={() => void save()}>
            Salvar
          </button>
          <button type="button" disabled={busy} onClick={() => setEditing(null)}>
            Cancelar
          </button>
        </div>
      ) : (
        <div className="lc-queue-actions">
          <button
            type="button"
            disabled={busy}
            aria-label={`Editar mensagem: ${name}`}
            onClick={() => setEditing(message.text)}
          >
            Editar
          </button>
          <button
            type="button"
            disabled={busy}
            aria-label={`Apagar mensagem: ${name}`}
            onClick={() => setConfirming(true)}
          >
            Apagar
          </button>
          {working && (
            <>
              <button
                type="button"
                disabled={busy}
                aria-label={`Enviar agora a mensagem: ${name}`}
                aria-describedby={hintId}
                onClick={() => void run(() => store.sendQueuedLeaderMessageNow(taskId, message.id))}
              >
                Enviar agora
              </button>
              <span id={hintId} className="sr-only">
                Interrompe o turno atual do Líder.
              </span>
            </>
          )}
        </div>
      )}
    </li>
  )
}

/** Fila de mensagens do usuário que o Líder ainda não recebeu, com Editar, Apagar e Enviar agora. */
export function QueuedMessages({
  taskId,
  queue,
  working,
  onError,
}: {
  taskId: string
  queue: readonly QueuedLeaderMessage[]
  working: boolean
  onError: (message: string | null) => void
}) {
  if (queue.length === 0) return null
  return (
    <ul className="lc-queue" aria-label="Mensagens na fila">
      {queue.map((m) => (
        <QueuedItem key={m.id} taskId={taskId} message={m} working={working} onError={onError} />
      ))}
    </ul>
  )
}
