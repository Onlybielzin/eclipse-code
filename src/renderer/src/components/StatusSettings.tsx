import { useEffect, useRef, useState } from 'react'
import {
  CUSTOM_STATUS_BEHAVIORS,
  TASK_STATUS_NAME_MAX,
  type CustomStatusBehavior,
  type TaskStatusDefinition,
} from '@shared/domain'
import { useAppState, useStore } from '../store/context'
import { TaskStatusIcon } from './TaskStatusMenu'

/** Cópia do registro sem a chave. */
function without(record: Record<string, string>, key: string): Record<string, string> {
  return Object.fromEntries(Object.entries(record).filter(([k]) => k !== key))
}

const NEW_KEY = '__novo'
const NAME_ERROR = `O nome precisa ter de 1 a ${TASK_STATUS_NAME_MAX} letras.`
const nameInvalid = (name: string) => name.trim().length < 1 || name.trim().length > TASK_STATUS_NAME_MAX
const DEFAULT_COLOR = '#8891a1'
const BEHAVIOR_LABELS: Record<CustomStatusBehavior, string> = {
  active: 'Continuam trabalhando',
  standby: 'Param (como Em espera)',
  done: 'Param e concluem a tarefa (como Concluída)',
}

/**
 * Seção "Status" das Configurações: nome e cor de todos os status e criação e remoção dos
 * personalizados. O main valida e responde; o erro dele aparece na linha do status.
 */
export function StatusSettings() {
  const store = useStore()
  const defs = useAppState((s) => s.statusDefs)
  /** Nome em edição por status (some quando o main aceita). */
  const [names, setNames] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [creating, setCreating] = useState<{
    name: string
    color: string
    behavior: CustomStatusBehavior
  } | null>(null)
  const [busy, setBusy] = useState(false)
  /** Trava síncrona: o estado `busy` só muda no próximo render, tarde para Enter seguido de blur. */
  const inFlight = useRef(false)

  const fail = (key: string, err: unknown) =>
    setErrors((e) => ({ ...e, [key]: err instanceof Error ? err.message : String(err) }))
  const clearError = (key: string) =>
    setErrors((e) => without(e, key))

  /** Salva uma mudança de uma linha; o erro do main fica na linha. */
  const save = async (
    def: TaskStatusDefinition,
    patch: { name?: string | null; color?: string | null; behavior?: CustomStatusBehavior },
  ) => {
    inFlight.current = true
    setBusy(true)
    clearError(def.id)
    try {
      await store.updateTaskStatus({ id: def.id, ...patch })
      setNames((n) => without(n, def.id))
    } catch (err) {
      fail(def.id, err)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const commitName = (def: TaskStatusDefinition) => {
    const draft = names[def.id]
    // Enter e depois blur: o segundo chamado cai aqui (busy) e nao grava de novo.
    if (inFlight.current) return
    if (draft !== undefined && draft.trim() !== def.name && nameInvalid(draft)) {
      setErrors((e) => ({ ...e, [def.id]: NAME_ERROR }))
      return
    }
    if (draft === undefined || draft.trim() === def.name) {
      setNames((n) => without(n, def.id))
      clearError(def.id)
      return
    }
    void save(def, { name: draft })
  }

  const remove = async (def: TaskStatusDefinition) => {
    setBusy(true)
    clearError(def.id)
    try {
      await store.deleteTaskStatus(def.id)
    } catch (err) {
      fail(def.id, err)
    } finally {
      setBusy(false)
    }
  }

  const create = async () => {
    if (!creating || inFlight.current) return
    if (nameInvalid(creating.name)) {
      setErrors((e) => ({ ...e, [NEW_KEY]: NAME_ERROR }))
      return
    }
    inFlight.current = true
    setBusy(true)
    clearError(NEW_KEY)
    try {
      await store.createTaskStatus(creating.name.trim(), creating.color, creating.behavior)
      setCreating(null)
    } catch (err) {
      fail(NEW_KEY, err)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return (
    <div className="settings-card status-settings">
      <ul className="status-list" aria-label="Status das tarefas">
        {defs.map((def) => {
          const label = def.defaultName ?? def.name
          const edited = def.builtin && (def.name !== def.defaultName || def.color !== null)
          return (
            <li key={def.id} className="status-line" data-testid={`status-line-${def.id}`}>
              <div className="status-line-main">
                <TaskStatusIcon status={def.id} color={def.color} />
                <input
                  className="field status-name"
                  type="text"
                  maxLength={TASK_STATUS_NAME_MAX}
                  aria-label={`Nome do status ${label}`}
                  aria-invalid={errors[def.id] !== undefined}
                  value={names[def.id] ?? def.name}
                  disabled={busy}
                  onChange={(e) => setNames((n) => ({ ...n, [def.id]: e.target.value }))}
                  onBlur={() => commitName(def)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitName(def)
                    if (e.key === 'Escape') {
                      setNames((n) => without(n, def.id))
                      clearError(def.id)
                    }
                  }}
                />
                <ColorField
                  label={`Cor do status ${label}`}
                  value={def.color ?? DEFAULT_COLOR}
                  isDefault={def.color === null}
                  disabled={busy}
                  onCommit={(color) => void save(def, { color })}
                />
                {!def.builtin && def.behavior && (
                  <BehaviorField
                    name={def.name}
                    value={def.behavior}
                    disabled={busy}
                    onChange={(behavior) => void save(def, { behavior })}
                  />
                )}
                {edited && (
                  <button
                    type="button"
                    className="ghost"
                    disabled={busy}
                    aria-label={`Restaurar padrão de ${label}`}
                    onClick={() => void save(def, { name: null, color: null })}
                  >
                    Restaurar padrão
                  </button>
                )}
                {!def.builtin && (
                  <button
                    type="button"
                    className="ghost danger"
                    disabled={busy}
                    aria-label={`Apagar o status ${def.name}`}
                    onClick={() => void remove(def)}
                  >
                    Apagar
                  </button>
                )}
              </div>
              {errors[def.id] && (
                <p className="modal-note bad status-error" role="alert">
                  {errors[def.id]}
                </p>
              )}
            </li>
          )
        })}
      </ul>
      {creating ? (
        <form
          className="status-line status-new"
          onSubmit={(e) => {
            e.preventDefault()
            void create()
          }}
        >
          <div className="status-line-main">
            <TaskStatusIcon status="novo" color={creating.color} />
            <input
              className="field status-name"
              type="text"
              maxLength={TASK_STATUS_NAME_MAX}
              placeholder="Nome do novo status"
              aria-label="Nome do novo status"
              aria-invalid={errors[NEW_KEY] !== undefined}
              autoFocus
              value={creating.name}
              onChange={(e) => setCreating({ ...creating, name: e.target.value })}
            />
            <ColorField
              label="Cor do novo status"
              value={creating.color}
              isDefault={false}
              disabled={busy}
              onCommit={(color) => setCreating((c) => (c ? { ...c, color } : c))}
            />
            <BehaviorField
              name="novo status"
              value={creating.behavior}
              disabled={busy}
              onChange={(behavior) => setCreating((c) => (c ? { ...c, behavior } : c))}
            />
            <button type="submit" className="primary" disabled={busy}>
              Criar status
            </button>
            <button
              type="button"
              className="ghost"
              disabled={busy}
              onClick={() => {
                setCreating(null)
                clearError(NEW_KEY)
              }}
            >
              Cancelar
            </button>
          </div>
          {errors[NEW_KEY] && (
            <p className="modal-note bad status-error" role="alert">
              {errors[NEW_KEY]}
            </p>
          )}
        </form>
      ) : (
        <div className="settings-foot">
          <span className="msg">
            Troque o nome e a cor na hora. Os status novos ficam antes de "Em espera".
          </span>
          <button
            type="button"
            className="primary"
            onClick={() => setCreating({ name: '', color: DEFAULT_COLOR, behavior: 'active' })}
          >
            Novo status
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * Seletor de cor nativo. Só avisa quando o usuário fecha o seletor (evento "change" do
 * navegador), para não gravar a cada movimento do mouse.
 */
function ColorField({
  label,
  value,
  isDefault,
  disabled,
  onCommit,
}: {
  label: string
  value: string
  isDefault: boolean
  disabled: boolean
  onCommit: (color: string) => void
}) {
  const ref = useRef<HTMLInputElement>(null)
  const commit = useRef(onCommit)
  commit.current = onCommit
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onChange = () => commit.current(el.value)
    el.addEventListener('change', onChange)
    return () => el.removeEventListener('change', onChange)
  }, [value])
  return (
    <input
      ref={ref}
      className={`status-color ${isDefault ? 'is-default' : ''}`}
      type="color"
      aria-label={label}
      title={isDefault ? 'Cor padrão do ícone. Escolha para trocar.' : label}
      // Sem onChange do React: o evento nativo acima grava ao fechar. defaultValue segue o main.
      key={value} // remonta quando o main troca a cor; o efeito acima religa o evento
      defaultValue={value}
      disabled={disabled}
    />
  )
}

/** O que acontece com o Líder e os membros quando a tarefa entra no status. */
function BehaviorField({
  name,
  value,
  disabled,
  onChange,
}: {
  name: string
  value: CustomStatusBehavior
  disabled: boolean
  onChange: (behavior: CustomStatusBehavior) => void
}) {
  return (
    <label className="status-behavior">
      <span>Agentes</span>
      <select
        className="field"
        aria-label={`Agentes do status ${name}`}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as CustomStatusBehavior)}
      >
        {CUSTOM_STATUS_BEHAVIORS.map((b) => (
          <option key={b} value={b}>
            {BEHAVIOR_LABELS[b]}
          </option>
        ))}
      </select>
    </label>
  )
}
