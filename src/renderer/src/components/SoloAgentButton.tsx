import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { PROVIDER_LABELS, PROVIDERS, type Provider } from '@shared/domain'
import { readPref, savePref } from '../brain/prefs'
import { useAppState, useStore } from '../store/context'
import { AgentIcon, ChevronDownIcon } from './icons'
import { useTooltip } from './tooltip'

export const SOLO_PROVIDER_KEY = 'eclipse.soloProvider'

const isProvider = (v: unknown): v is Provider => PROVIDERS.some((p) => p === v)

/** "+ agente": abre um agente avulso na hora, sem modal. A seta abre com outro agente e o guarda como padrão. */
export function SoloAgentButton() {
  const store = useStore()
  const projectId = useAppState((s) => s.projectId)
  const [provider, setProvider] = useState<Provider>(() =>
    readPref(SOLO_PROVIDER_KEY, isProvider, 'claude'),
  )
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  // Botão desabilitado não recebe hover: a dica fica no invólucro e, sem projeto, diz o motivo.
  const startTip = useTooltip(
    projectId === null
      ? 'Selecione um projeto para abrir um agente'
      : `Abre o ${PROVIDER_LABELS[provider]} na pasta do projeto, sem perguntas`,
    { focusable: false, placement: 'bottom' },
  )
  const [pos, setPos] = useState<CSSProperties>({})
  const arrowRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (menuRef.current?.contains(target) || arrowRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        arrowRef.current?.focus()
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    menuRef.current?.querySelector<HTMLButtonElement>('.cur')?.focus()
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const start = async (provider: Provider) => {
    if (busy) return
    setBusy(true)
    try {
      await store.createTask({
        title: PROVIDER_LABELS[provider],
        kind: 'solo',
        useWorktree: false,
        soloProvider: provider,
      })
    } finally {
      setBusy(false)
    }
  }

  const toggle = () => {
    // Menu em position: fixed para nao ser cortado pelo scroll da coluna.
    const rect = arrowRef.current?.getBoundingClientRect()
    if (rect) setPos({ top: rect.bottom + 4, left: Math.max(4, rect.right - 150) })
    setOpen((v) => !v)
  }

  /** Abre o agente na hora com o provedor escolhido e o guarda como padrão do botão. */
  const pick = (p: Provider) => {
    setProvider(p)
    savePref(SOLO_PROVIDER_KEY, p)
    setOpen(false)
    arrowRef.current?.focus()
    void start(p)
  }

  return (
    <span className="add-agent">
      <span className="add-agent-main-wrap" {...startTip.props}>
        <button
          type="button"
          className="ui-btn hd-btn add-agent-main"
          aria-label="+ agente"
          disabled={projectId === null || busy}
          onClick={() => void start(provider)}
        >
          <AgentIcon size={14} />
          <span className="hd-label">agente</span>
        </button>
        {startTip.tip}
      </span>
      <button
        type="button"
        ref={arrowRef}
        className="ui-btn hd-btn add-agent-arrow"
        disabled={projectId === null}
        aria-label="Abrir com outro agente"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
      >
        <ChevronDownIcon size={12} />
      </button>
      {open && (
        <div
          ref={menuRef}
          className="status-menu"
          role="menu"
          aria-label="Agente a abrir"
          style={{ ...pos, minWidth: 150 }}
        >
          {PROVIDERS.map((p) => (
            <button
              key={p}
              type="button"
              role="menuitem"
              className={`status-opt ${p === provider ? 'cur' : ''}`}
              onClick={() => pick(p)}
            >
              Abrir com {PROVIDER_LABELS[p]}
            </button>
          ))}
        </div>
      )}
    </span>
  )
}
