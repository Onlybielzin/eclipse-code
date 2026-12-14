import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

/** Linha da grade: rótulo e ajuda à esquerda, controle à direita; "Alterado: era X" quando suja. */
export function Row({
  label,
  labelId,
  hint,
  control,
  changed = false,
  was,
}: {
  label: string
  labelId?: string
  hint?: ReactNode
  control: ReactNode
  changed?: boolean
  was?: string
}) {
  return (
    <div className={`settings-row${changed ? ' changed' : ''}`}>
      <div>
        <div className="lab" id={labelId}>
          {label}
          {changed && (
            <span className="chg">{was === undefined ? 'Alterado' : `Alterado: era ${was}`}</span>
          )}
        </div>
        {hint && <div className="exp">{hint}</div>}
      </div>
      <div className="ctl">{control}</div>
    </div>
  )
}

/** Interruptor próprio (role=switch): vale na hora, sem Salvar. */
export function Switch({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string
  checked: boolean
  disabled?: boolean
  onChange: (next: boolean) => void
}) {
  return (
    <span className="settings-switch">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        className={`sw${checked ? ' on' : ''}`}
        onClick={() => onChange(!checked)}
      >
        <i aria-hidden="true" />
      </button>
      <span aria-hidden="true">{checked ? 'Ligado' : 'Desligado'}</span>
    </span>
  )
}

/** Segmentado próprio (radiogroup): setas movem a escolha. */
export function Segmented<T extends string>({
  labelledBy,
  options,
  value,
  disabled,
  onChange,
}: {
  labelledBy: string
  options: { id: T; label: string }[]
  value: T
  disabled?: boolean
  onChange: (next: T) => void
}) {
  const onKey = (e: KeyboardEvent) => {
    const step =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? -1
          : 0
    if (step === 0) return
    e.preventDefault()
    const i = options.findIndex((o) => o.id === value)
    const next = options[(i + step + options.length) % options.length]!
    onChange(next.id)
    const group = e.currentTarget as HTMLElement
    group.querySelectorAll<HTMLElement>('[role=radio]')[options.indexOf(next)]?.focus()
  }
  return (
    <div className="settings-seg" role="radiogroup" aria-labelledby={labelledBy} onKeyDown={onKey}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          tabIndex={value === o.id ? 0 : -1}
          disabled={disabled}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Lista de escolha própria (botão + listbox) no lugar do select nativo. */
export function Dropdown<T extends string>({
  label,
  options,
  value,
  disabled,
  onChange,
}: {
  label: string
  options: { id: T; label: string; hint?: string; color?: string }[]
  value: T
  disabled?: boolean
  onChange: (next: T) => void
}) {
  const listId = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const current = options.find((o) => o.id === value)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])
  const show = () => {
    setActive(
      Math.max(
        0,
        options.findIndex((o) => o.id === value),
      ),
    )
    setOpen(true)
  }
  const pick = (id: T) => {
    onChange(id)
    setOpen(false)
    button.current?.focus()
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Tab' && open) {
      setOpen(false) // o foco segue o Tab normal; a lista não fica aberta para trás
    } else if (e.key === 'Escape' && open) {
      e.stopPropagation()
      setOpen(false)
      button.current?.focus()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) return show()
      const d = e.key === 'ArrowDown' ? 1 : -1
      setActive((a) => (a + d + options.length) % options.length)
    } else if ((e.key === 'Home' || e.key === 'End') && open) {
      e.preventDefault()
      setActive(e.key === 'Home' ? 0 : options.length - 1)
    } else if ((e.key === 'Enter' || e.key === ' ') && open) {
      e.preventDefault()
      pick(options[active]!.id)
    }
  }
  return (
    <div className="settings-dd" ref={root} onKeyDown={onKey}>
      <button
        ref={button}
        type="button"
        className="field dd-btn"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())}
      >
        <span className="dd-val">
          {current?.color && (
            <i className="dd-dot" style={{ background: current.color }} aria-hidden="true" />
          )}
          <span>{current?.label ?? ''}</span>
        </span>
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
          <path
            d="M3.5 6L8 10.5L12.5 6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {open && (
        <ul id={listId} className="dd-list" role="listbox" aria-label={label}>
          {options.map((o, i) => (
            <li
              key={o.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={o.id === value}
              className={i === active ? 'active' : undefined}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(o.id)}
            >
              <span className="dd-val">
                {o.color && (
                  <i className="dd-dot" style={{ background: o.color }} aria-hidden="true" />
                )}
                <span>{o.label}</span>
              </span>
              {o.hint && <small>{o.hint}</small>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Pé da seção: só existe quando há mudança. Descartar volta ao salvo; Salvar grava. */
export function SectionFoot({
  name,
  message,
  saving,
  onDiscard,
  onSave,
  saveLabel = 'Salvar',
  saveDisabled = false,
}: {
  name: string
  message: string
  saving: boolean
  onDiscard: () => void
  onSave: () => void
  saveLabel?: string
  saveDisabled?: boolean
}) {
  return (
    <div className="settings-sfoot" role="group" aria-label={`Salvar seção ${name}`}>
      <span className="msg" aria-live="polite">
        {message}
      </span>
      <button type="button" className="ghost" disabled={saving} onClick={onDiscard}>
        Descartar
      </button>
      <button type="button" className="primary" disabled={saving || saveDisabled} onClick={onSave}>
        {saving ? 'Salvando...' : saveLabel}
      </button>
    </div>
  )
}
