import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import {
  PROVIDER_LABELS,
  PROVIDERS,
  type Provider,
  type Role,
  type RoleAccess,
} from '@shared/domain'
import { sortTeamRoles } from '../store/format'
import {
  agentInitial,
  buildActiveNow,
  draftFromRole,
  emptyDraft,
  isDirty,
  pendingForRole,
  removeRoleBody,
  toSaveInput,
  validateDraft,
  type ActiveItem,
  type RoleFields,
} from '../store/team'
import { useAppState, useStore } from '../store/context'
import { useNow } from '../store/useNow'
import { isRemote } from '../remote'
import { Confirm } from './Confirm'
import { PlusIcon } from './icons'
import { plural } from './plural'
import './team.css'

const ACCESS_LABELS: Record<RoleAccess, string> = {
  full: 'Total',
  no_commit: 'Sem commit',
  read_only: 'Só leitura',
}
const ACCESS_HINTS: Record<RoleAccess, string> = {
  full: 'Lê e grava arquivos no projeto.',
  no_commit: 'Grava arquivos, mas não faz commit.',
  read_only: 'Só leitura não grava arquivos no projeto.',
}
const ACCESS_OPTIONS = ['full', 'no_commit', 'read_only'] as const
const LEAD_REASON = 'O Líder cria subtarefas e grava no projeto. Por isso só aceita acesso Total.'
const LEAD_KEEP_REASON = 'Todo projeto precisa de um Líder. Este papel não pode ser removido.'
const READONLY_NOTE = 'No celular o Time é só para consulta. Para editar, use o app do computador.'

type Target = { kind: 'role'; id: string } | { kind: 'new' }

/** Controle segmentado próprio: radiogroup com seta para os lados e opção desabilitada com motivo. */
function Segmented<T extends string>({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string
  value: T
  options: readonly { value: T; label: string; disabled?: boolean }[]
  disabled: boolean
  onChange: (v: T) => void
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const labelId = `${label.replace(/\s/g, '-')}-lbl`
  const move = (from: number, step: number) => {
    for (let i = 1; i <= options.length; i++) {
      const next = (from + step * i + options.length * i) % options.length
      const opt = options[next]!
      if (!opt.disabled) {
        onChange(opt.value)
        refs.current[next]?.focus()
        return
      }
    }
  }
  const onKey = (e: KeyboardEvent, idx: number) => {
    if (disabled) return
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') move(idx, 1)
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') move(idx, -1)
    else return
    e.preventDefault()
  }
  return (
    <>
      <span className="tm-lab" id={labelId}>
        {label}
      </span>
      <div className="tm-seg" role="radiogroup" aria-labelledby={labelId}>
        {options.map((o, i) => {
          const checked = o.value === value
          const off = disabled || o.disabled === true
          return (
            <button
              key={o.value}
              ref={(el) => {
                refs.current[i] = el
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-disabled={off || undefined}
              tabIndex={checked ? 0 : -1}
              onClick={() => !off && onChange(o.value)}
              onKeyDown={(e) => onKey(e, i)}
            >
              {o.label}
            </button>
          )
        })}
      </div>
    </>
  )
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="tm-f">
      <label className="tm-lab" htmlFor={id}>
        {label}
      </label>
      {children}
    </div>
  )
}

const since = (a: ActiveItem) => (a.since === 'agora' ? 'agora' : `há ${a.since}`)

/** Página "Time": agentes ativos agora, lista do time e ficha do agente. Ocupa o meio e a direita. */
export function TeamPage() {
  const store = useStore()
  const readOnly = isRemote()
  const projectId = useAppState((s) => s.projectId)
  const projects = useAppState((s) => s.projects)
  const rolesMap = useAppState((s) => s.roles)
  const tasks = useAppState((s) => s.tasks)
  const subtasks = useAppState((s) => s.subtasks)
  const now = useNow()
  const projectName = projects.find((p) => p.id === projectId)?.name ?? ''
  const roles = useMemo(() => sortTeamRoles(Object.values(rolesMap)), [rolesMap])
  const active = useMemo(
    () => buildActiveNow(tasks, subtasks, rolesMap, now),
    [tasks, subtasks, rolesMap, now],
  )

  const [selected, setSelected] = useState<string | 'new' | null>(null)
  const role: Role | null = selected && selected !== 'new' ? (rolesMap[selected] ?? null) : null
  const [draft, setDraft] = useState<RoleFields>(emptyDraft)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [pending, setPending] = useState<Target | null>(null)

  const base = role ? draftFromRole(role) : emptyDraft()
  const dirty = !readOnly && selected !== null && isDirty(draft, base)

  /** Projeto em que a ficha foi aberta: o saveRole recusa se o projeto mudou. */
  const openedIn = useRef(projectId)
  const show = (id: string | 'new' | null) => {
    openedIn.current = projectId
    setSelected(id)
    setDraft(id && id !== 'new' && rolesMap[id] ? draftFromRole(rolesMap[id]) : emptyDraft())
    setError(null)
    setRemoving(false)
    setPending(null)
  }

  // Trocou de projeto: a ficha (inclusive o rascunho de Novo agente) não vale mais.
  const lastProject = useRef(projectId)
  useEffect(() => {
    if (lastProject.current === projectId) return
    lastProject.current = projectId
    show(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId])

  // Avisa o app da alteração não salva; ao fechar a página, o foco volta ao botão do topo.
  useEffect(() => {
    store.setUnsaved(dirty)
  }, [store, dirty])
  useEffect(
    () => () => {
      store.setUnsaved(false)
      if (!document.activeElement || document.activeElement === document.body) {
        document.getElementById('top-time')?.focus()
      }
    },
    [store],
  )

  // Primeiro papel (o Líder) abre sozinho; se o aberto some, volta ao primeiro.
  useEffect(() => {
    if (selected === 'new') return
    if (selected === null || !rolesMap[selected]) show(roles[0]?.id ?? null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, roles])

  const go = (t: Target) => {
    if (dirty) setPending(t)
    else apply(t)
  }
  const apply = (t: Target) => show(t.kind === 'new' ? 'new' : t.id)

  const modalOpen = removing || pending !== null
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || modalOpen) return
      store.setTeamOpen(false) // com alteração não salva, o app pergunta antes
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [store, modalOpen])

  const set = <K extends keyof RoleFields>(k: K, v: RoleFields[K]) =>
    setDraft((d) => ({ ...d, [k]: v }))
  const isLead = draft.isLead

  const save = async () => {
    const problem = validateDraft(draft)
    if (problem) return setError(problem)
    setSaving(true)
    setError(null)
    try {
      const saved = await store.saveRole(toSaveInput(draft, role), openedIn.current)
      setSelected(saved.id)
      setDraft(draftFromRole(saved))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!role) return
    setRemoving(false)
    try {
      await store.deleteRole(role.id)
      show(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const title = selected === 'new' ? 'Novo agente' : (role?.name ?? '')
  const noChange = 'Sem alterações para salvar.'

  return (
    <main className="team-page" aria-labelledby="team-title" data-testid="team-page">
      <div className="tm-head">
        <h1 id="team-title">
          Time do projeto <span>{projectName}</span>
        </h1>
        {!readOnly && (
          <button type="button" className="primary tm-new" onClick={() => go({ kind: 'new' })}>
            <PlusIcon />
            Novo agente
          </button>
        )}
      </div>

      <section className="tm-live" aria-labelledby="team-live">
        <h2 id="team-live">
          Ativos agora
          {active.items.length > 0 && (
            <span> · {plural(active.items.length, 'agente', 'agentes')} neste projeto</span>
          )}
        </h2>
        {active.items.length === 0 ? (
          <p className="tm-empty">Ninguém trabalhando agora.</p>
        ) : (
          <ul className="tm-live-row">
            {active.items.map((a) => (
              <li key={a.subtaskId}>
                <button
                  type="button"
                  className="tm-acard"
                  data-testid={`active-${a.subtaskId}`}
                  onClick={() => void store.selectSubtask(a.subtaskId)}
                >
                  <span className="tm-r1">
                    <b>{a.roleName}</b>
                    <span className="tm-when">{since(a)}</span>
                  </span>
                  <span className="tm-task">{a.subtaskTitle}</span>
                  <span className="tm-task-sub">{a.taskTitle}</span>
                  <span className="tm-r3">
                    <span className={`tm-st ${a.state}`}>
                      <i
                        className={`ic ${a.state === 'working' ? 'st-working' : 'st-waiting'}`}
                        aria-hidden="true"
                      />
                      {a.stateLabel}
                    </span>
                    <span>{a.partLabel}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="tm-work">
        <nav className="tm-alist" aria-label="Agentes do projeto">
          <h2>
            Agentes <span>{roles.length}</span>
          </h2>
          {roles.length === 0 && <p className="tm-empty">Nenhum agente neste projeto.</p>}
          {roles.map((r) => (
            <button
              key={r.id}
              type="button"
              className="tm-arow"
              aria-current={selected === r.id ? 'true' : undefined}
              data-testid={`team-agent-${r.id}`}
              onClick={() => r.id !== selected && go({ kind: 'role', id: r.id })}
            >
              <span className="tm-av" aria-hidden="true">
                {agentInitial(r.name)}
              </span>
              <span className="tm-n">
                <span className="tm-name">{r.name}</span>
                {r.isLead && (
                  <span className="ui-badge tm-tag" data-tone="violet">
                    Líder
                  </span>
                )}
                {active.busyRoleIds.has(r.id) && (
                  <>
                    <i className="ic st-working tm-busy" aria-hidden="true" />
                    <span className="sr-only">Trabalhando</span>
                  </>
                )}
              </span>
              <span className="tm-d">
                {PROVIDER_LABELS[r.provider]}
                {r.model ? ` · ${r.model}` : ''} · Acesso {ACCESS_LABELS[r.access].toLowerCase()}
              </span>
            </button>
          ))}
        </nav>

        <section
          className="tm-ficha"
          aria-labelledby={selected === null ? undefined : 'team-ficha'}
          data-testid="team-ficha"
        >
          {selected === null ? (
            <p className="tm-empty">Selecione um agente para ver a ficha.</p>
          ) : (
            <>
              <div className="tm-ficha-head">
                <h2 id="team-ficha">{title}</h2>
                {dirty && (
                  <span className="tm-dirty" role="status" data-testid="team-dirty">
                    Alterações não salvas
                  </span>
                )}
              </div>
              {readOnly && <p className="tm-hint">{READONLY_NOTE}</p>}
              <div className="tm-g2">
                <Field id="tm-name" label="Nome">
                  <input
                    id="tm-name"
                    className="tm-field"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={200}
                    readOnly={readOnly || saving}
                    value={draft.name}
                    onChange={(e) => set('name', e.target.value)}
                  />
                </Field>
                <Field id="tm-model" label="Modelo">
                  <input
                    id="tm-model"
                    className="tm-field mono"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={120}
                    readOnly={readOnly || saving}
                    placeholder="Padrão do agente…"
                    value={draft.model ?? ''}
                    onChange={(e) => set('model', e.target.value)}
                  />
                </Field>
              </div>
              <Field id="tm-desc" label="Descrição">
                <input
                  id="tm-desc"
                  className="tm-field"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={2000}
                  readOnly={readOnly || saving}
                  value={draft.description}
                  onChange={(e) => set('description', e.target.value)}
                />
              </Field>
              <div className="tm-g2">
                <div className="tm-f">
                  <Segmented<Provider>
                    label="Agente"
                    value={draft.provider}
                    disabled={readOnly || saving}
                    options={PROVIDERS.map((p) => ({ value: p, label: PROVIDER_LABELS[p] }))}
                    onChange={(v) => set('provider', v)}
                  />
                </div>
                <div className="tm-f">
                  <Segmented<RoleAccess>
                    label="Acesso"
                    value={draft.access}
                    disabled={readOnly || saving}
                    options={ACCESS_OPTIONS.map((a) => ({
                      value: a,
                      label: ACCESS_LABELS[a],
                      disabled: isLead && a !== 'full',
                    }))}
                    onChange={(v) => set('access', v)}
                  />
                  <span className="tm-hint">
                    {isLead ? LEAD_REASON : ACCESS_HINTS[draft.access]}
                  </span>
                </div>
              </div>
              <div className="tm-grow">
                <label className="tm-lab" htmlFor="tm-prompt">
                  Prompt
                </label>
                <textarea
                  id="tm-prompt"
                  className="tm-field"
                  spellCheck={false}
                  readOnly={readOnly || saving}
                  value={draft.promptTemplate}
                  onChange={(e) => set('promptTemplate', e.target.value)}
                />
              </div>

              {error && (
                <p className="tm-error" role="alert" data-testid="team-error">
                  {error}
                </p>
              )}
              {removing && role && (
                <Confirm
                  title={`Remover ${role.name}?`}
                  body={removeRoleBody(pendingForRole(subtasks, role.id))}
                  confirmLabel={`Remover ${role.name}`}
                  cancelLabel="Cancelar"
                  danger
                  onConfirm={() => void remove()}
                  onCancel={() => setRemoving(false)}
                />
              )}
              {pending && (
                <Confirm
                  title="Alterações não salvas"
                  body={`As alterações em ${title || 'este agente'} serão perdidas se você sair agora.`}
                  confirmLabel="Descartar"
                  cancelLabel="Continuar editando"
                  onConfirm={() => apply(pending)}
                  onCancel={() => setPending(null)}
                />
              )}

              {!readOnly && (
                <div className="tm-foot">
                  {role && (
                    <>
                      <button
                        type="button"
                        className="danger"
                        aria-disabled={role.isLead || undefined}
                        aria-describedby={role.isLead ? 'tm-keep' : undefined}
                        onClick={() => !role.isLead && setRemoving(true)}
                      >
                        Remover agente
                      </button>
                      {role.isLead && (
                        <span className="tm-reason" id="tm-keep">
                          {LEAD_KEEP_REASON}
                        </span>
                      )}
                    </>
                  )}
                  <span className="tm-sep" />
                  {!dirty && <span className="tm-reason">{noChange}</span>}
                  <button
                    type="button"
                    className="ui-btn"
                    disabled={!dirty || saving}
                    onClick={() => show(selected)}
                  >
                    Descartar
                  </button>
                  <button
                    type="button"
                    className="primary"
                    disabled={!dirty || saving}
                    onClick={() => void save()}
                  >
                    Salvar
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </main>
  )
}
