import { useState } from 'react'
import { useStore } from '../store/context'

/**
 * Campo "Pasta das worktrees" dos modais de projeto: mostra o caminho escolhido ou
 * "Padrão do app". A pasta vem do explorador do sistema, nunca digitada.
 */
export function WorktreesFolderField({
  value,
  onChange,
  disabled,
  note,
}: {
  value: string | null
  onChange: (path: string | null) => void
  disabled?: boolean
  note?: string
}) {
  const store = useStore()
  const [picking, setPicking] = useState(false)
  const pick = async () => {
    setPicking(true)
    try {
      const path = await store.pickWorktreesFolder()
      if (path) onChange(path)
    } finally {
      setPicking(false)
    }
  }
  return (
    <div className="modal-field">
      <span>Pasta das worktrees</span>
      <code className="wt-folder-path">{value ?? 'Padrão do app'}</code>
      <div className="wt-folder-actions">
        <button
          type="button"
          className="ghost"
          aria-label="Escolher pasta das worktrees"
          disabled={disabled || picking}
          onClick={() => void pick()}
        >
          {picking ? 'Abrindo o explorador...' : 'Escolher pasta'}
        </button>
        {value !== null && (
          <button
            type="button"
            className="ghost"
            disabled={disabled}
            onClick={() => onChange(null)}
          >
            Usar o padrão
          </button>
        )}
      </div>
      {note && <small>{note}</small>}
    </div>
  )
}
