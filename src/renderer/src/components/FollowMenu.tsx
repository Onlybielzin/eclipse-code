import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { Task } from '@shared/domain'
import { taskStatusKey } from '@shared/domain'
import { useAppState, useStore } from '../store/context'
import { filterFollowable } from '../store/followMenu'
import { statusDefOf } from '../store/statusDefs'
import { PinIcon } from './FollowStar'
import { TaskStatusIcon } from './TaskStatusMenu'

type Load =
  { state: 'loading' } | { state: 'error'; message: string } | { state: 'ok'; tasks: Task[] }

/**
 * Botao "+" do bloco Seguindo: menu com os projetos e, ao lado, as tarefas do projeto em foco
 * (so nos status escolhidos em Configuracoes). Clicar numa tarefa segue ou deixa de seguir.
 */
export function FollowMenu() {
  const store = useStore()
  const projects = useAppState((s) => s.projects)
  const defs = useAppState((s) => s.statusDefs)
  const watched = useAppState((s) => s.watched)
  const selected = useAppState((s) => s.followStatuses)
  const [open, setOpen] = useState(false)
  const [sub, setSub] = useState<string | null>(null)
  const [pos, setPos] = useState<CSSProperties>({})
  /** Cache por projeto enquanto o menu esta aberto. */
  const [cache, setCache] = useState<Record<string, Load>>({})
  const btnRef = useRef<HTMLButtonElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const requested = useRef(new Set<string>())

  const close = (refocus: boolean) => {
    setOpen(false)
    setSub(null)
    setCache({})
    requested.current.clear()
    if (refocus) btnRef.current?.focus()
  }

  const openProject = (projectId: string, focusFirst = false) => {
    setSub(projectId)
    if (!requested.current.has(projectId)) {
      requested.current.add(projectId)
      setCache((c) => ({ ...c, [projectId]: { state: 'loading' } }))
      store
        .call('tasks.list', { projectId, includeArchived: false })
        .then((tasks) => setCache((c) => ({ ...c, [projectId]: { state: 'ok', tasks } })))
        .catch((e: unknown) =>
          setCache((c) => ({
            ...c,
            [projectId]: { state: 'error', message: e instanceof Error ? e.message : String(e) },
          })),
        )
    }
    if (focusFirst) {
      requestAnimationFrame(() =>
        wrapRef.current?.querySelector<HTMLElement>('.follow-sub [role^="menuitem"]')?.focus(),
      )
    }
  }

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (wrapRef.current?.contains(t) || btnRef.current?.contains(t)) return
      close(false)
    }
    document.addEventListener('mousedown', onDown)
    wrapRef.current?.querySelector<HTMLElement>('.follow-proj [role="menuitem"]')?.focus()
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      close(true)
      return
    }
    if (e.key === 'Tab') {
      close(true)
      return
    }
    const active = document.activeElement as HTMLElement | null
    const inSub =
      active?.closest('.follow-sub') !== null && active?.closest('.follow-sub') !== undefined
    const scope = wrapRef.current?.querySelector(inSub ? '.follow-sub' : '.follow-proj')
    const items = [...(scope?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])]
    const idx = items.findIndex((el) => el === active)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = e.key === 'ArrowDown' ? idx + 1 : idx - 1
      items[(next + items.length) % items.length]?.focus()
    } else if (e.key === 'ArrowRight' && !inSub && active?.dataset.projectId) {
      e.preventDefault()
      openProject(active.dataset.projectId, true)
    } else if (e.key === 'ArrowLeft' && inSub) {
      e.preventDefault()
      wrapRef.current?.querySelector<HTMLElement>(`[data-project-id="${sub}"]`)?.focus()
    }
  }

  const load = sub ? cache[sub] : undefined
  const visible = load?.state === 'ok' ? filterFollowable(load.tasks, selected) : []

  return (
    <span className="follow-menu">
      <button
        ref={btnRef}
        type="button"
        className="follow-add"
        aria-label="Seguir uma tarefa de qualquer projeto"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (open) return close(false)
          // fixed: a coluna rola e corta; na metade de baixo da tela abre para cima
          const r = btnRef.current?.getBoundingClientRect()
          if (r) {
            setPos(
              r.top > window.innerHeight / 2
                ? { bottom: window.innerHeight - r.top + 4, left: r.left, alignItems: 'flex-end' }
                : { top: r.bottom + 4, left: r.left },
            )
          }
          setOpen(true)
        }}
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <div ref={wrapRef} className="follow-pop" style={pos} onKeyDown={onKeyDown}>
          <div className="follow-proj" role="menu" aria-label="Projetos">
            {projects.length === 0 && <p className="side-empty">Nenhum projeto.</p>}
            {projects.map((p) => (
              <button
                key={p.id}
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={sub === p.id}
                data-project-id={p.id}
                className={`follow-item${sub === p.id ? ' cur' : ''}`}
                onMouseEnter={() => openProject(p.id)}
                onFocus={() => openProject(p.id)}
                onClick={() => openProject(p.id, true)}
              >
                <span className="follow-name">{p.name}</span>
                <span aria-hidden="true">›</span>
              </button>
            ))}
          </div>
          {sub && (
            <div className="follow-sub" role="menu" aria-label="Tarefas do projeto">
              {(!load || load.state === 'loading') && <p className="side-empty">Carregando...</p>}
              {load?.state === 'error' && (
                <p className="side-empty" role="alert">
                  Não deu para carregar as tarefas: {load.message}
                </p>
              )}
              {load?.state === 'ok' && visible.length === 0 && (
                <p className="side-empty">Nenhuma tarefa nesses status.</p>
              )}
              {visible.map((t) => {
                const on = watched.includes(t.id)
                const def = statusDefOf(defs, taskStatusKey(t))
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={on}
                    aria-label={`${on ? 'Deixar de seguir' : 'Seguir tarefa'}: ${t.title}`}
                    className={`follow-item${on ? ' on' : ''}`}
                    onClick={() => store.toggleWatch(t.id)}
                  >
                    <TaskStatusIcon status={def.id} color={def.color} />
                    <span className="follow-name">{t.title}</span>
                    <span className="follow-status">{def.name}</span>
                    <PinIcon filled={on} />
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}
    </span>
  )
}
