import { useEffect, useId, useMemo, useState, type KeyboardEvent } from 'react'
import type { Task } from '@shared/domain'
import { buildBaseOptions, defaultLabel } from './baseBranchOptions'

export interface BranchesState {
  status: 'loading' | 'ready' | 'error'
  defaultBranch: string | null
  branches: string[]
}

/** Combobox "Branch de origem": padrão, tarefas abertas e branches locais; aceita texto livre. */
export function BaseBranchField({
  value,
  onChange,
  branches,
  tasks,
  projectId,
}: {
  /** Branch escolhida; null = branch padrão do projeto. */
  value: string | null
  onChange: (branch: string | null) => void
  branches: BranchesState
  tasks: Task[]
  projectId: string | null
}) {
  const listId = useId()
  const [open, setOpen] = useState(false)
  // null = o campo mostra a escolha atual; texto = o usuário está digitando um filtro.
  const [query, setQuery] = useState<string | null>(null)
  const [active, setActive] = useState(0)

  const options = useMemo(
    () =>
      buildBaseOptions({
        defaultBranch: branches.defaultBranch,
        branches: branches.branches,
        tasks,
        projectId,
        query: query ?? '',
      }),
    [branches, tasks, projectId, query],
  )
  useEffect(() => setActive(0), [query])

  const shown = query ?? value ?? defaultLabel(branches.defaultBranch)
  const optionId = (i: number) => `${listId}-${i}`
  const last = Math.max(options.length - 1, 0)

  const pick = (i: number) => {
    const o = options[i]
    if (!o) return
    onChange(o.value)
    setQuery(null)
    setOpen(false)
  }
  const close = () => {
    setOpen(false)
    setQuery(null)
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) return setOpen(true)
      const d = e.key === 'ArrowDown' ? 1 : -1
      setActive((a) => (a + d + options.length) % options.length)
    } else if (e.key === 'Escape' && open) {
      e.stopPropagation() // fecha só a lista, não o modal
      close()
    } else if (e.key === 'Enter') {
      // Enter com a lista aberta escolhe; o formulário só envia com a lista fechada.
      if (open) {
        e.preventDefault()
        pick(Math.min(active, last))
      }
    }
  }

  return (
    <div className="modal-field nt-combo">
      <label htmlFor={`${listId}-input`}>Branch de origem</label>
      <div
        className="nt-combo-box"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) close()
        }}
      >
        <input
          id={`${listId}-input`}
          className="field"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && options.length > 0 ? optionId(active) : undefined}
          aria-describedby={`${listId}-status`}
          autoComplete="off"
          spellCheck={false}
          value={shown}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            setQuery(e.target.value)
            // Texto digitado já vale como escolha: criar sem Enter não pode ignorá-lo.
            onChange(e.target.value.trim() || null)
            setOpen(true)
          }}
          onClick={() => setOpen(true)}
          onKeyDown={onKey}
        />
        {open && (
          <ul id={listId} className="nt-combo-list" role="listbox" aria-label="Branch de origem">
            {options.map((o, i) => (
              <li key={o.key} role="presentation">
                {o.group !== options[i - 1]?.group && o.group !== 'Padrão' && (
                  <span className="nt-combo-group" aria-hidden="true">
                    {o.group}
                  </span>
                )}
                <div
                  id={optionId(i)}
                  role="option"
                  aria-selected={o.value === value}
                  className={`nt-combo-opt${i === active ? ' active' : ''}`}
                  // Mantém o foco no campo; sem isso o blur fecha a lista antes do clique.
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(i)}
                >
                  <span className="nt-combo-name">{o.label}</span>
                  {o.hint && <small>{o.hint}</small>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <small id={`${listId}-status`} className="nt-combo-status" aria-live="polite">
        {branches.status === 'loading' && 'Carregando branches...'}
        {branches.status === 'error' &&
          'Não foi possível carregar as branches. Digite o nome da branch.'}
      </small>
    </div>
  )
}
