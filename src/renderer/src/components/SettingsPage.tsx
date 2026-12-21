import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { BrainStatus } from '@shared/brain'
import { MOTIONS, STYLES } from '../brain/looks'
import { SHAPES } from '../brain/shapes'
import { useAppState, useStore } from '../store/context'
import { AgentsSettings } from './AgentsSettings'
import { ConfirmBar } from './ConfirmBar'
import { FollowStatusSettings } from './FollowStatusSettings'
import { RemoteSettings } from './RemoteSettings'
import { Row, SectionFoot, Dropdown, Switch } from './settingsParts'
import { dirtyMessage } from './settingsLogic'
import { StatusSettings } from './StatusSettings'
import './settings.css'

type SectionId =
  'agentes' | 'status' | 'seguir' | 'second-brain' | 'celular' | 'atualizacao' | 'cerebro'

const SECTIONS: { id: SectionId; label: string; title: string; blurb: string }[] = [
  {
    id: 'agentes',
    label: 'Limites e Líder',
    title: 'Limites e Líder',
    blurb:
      'Limites de agentes vivos e o modo do Líder. Baixar um limite não derruba ninguém: só impede abrir o próximo.',
  },
  {
    id: 'status',
    label: 'Status',
    title: 'Status',
    blurb:
      'Troque o nome e a cor de qualquer status e crie status novos. Só você escolhe um status novo; os agentes nunca mexem nele.',
  },
  {
    id: 'seguir',
    label: 'Menu Seguir',
    title: 'Status no menu Seguir',
    blurb:
      'Escolha quais status aparecem no botão + do bloco Seguindo. Vale só neste aparelho, como as tarefas seguidas.',
  },
  {
    id: 'second-brain',
    label: 'Second Brain',
    title: 'Second Brain',
    blurb:
      'Chave de acesso do Second Brain. Fica cifrada neste computador e nunca aparece inteira na tela.',
  },
  {
    id: 'celular',
    label: 'Celular',
    title: 'Celular',
    blurb:
      'Use o Eclipse Code pelo celular como página web, pela Tailscale. O app fica só neste PC; o celular mostra a tela.',
  },
  {
    id: 'atualizacao',
    label: 'Atualização',
    title: 'Atualização',
    blurb: 'O app procura versão nova ao abrir e a cada 4 horas. Aqui você procura agora.',
  },
  {
    id: 'cerebro',
    label: 'Cérebro',
    title: 'Cérebro',
    blurb:
      'Aparência das bolinhas de memória. Cada mudança vale na hora, no cérebro pequeno do app e na tela grande.',
  },
]

/** Página "Configurações": menu de seções à esquerda, uma seção por vez à direita. */
export function SettingsPage({ alone = false }: { alone?: boolean }) {
  const store = useStore()
  const [section, setSection] = useState<SectionId>('agentes')
  /** A seção aberta tem texto ou número alterado e ainda não salvo. */
  const [dirty, setDirty] = useState(false)
  /** Seção pedida enquanto havia mudança: espera a resposta da pergunta. */
  const [pending, setPending] = useState<SectionId | null>(null)
  const onDirty = useCallback((value: boolean) => setDirty(value), [])
  const current = SECTIONS.find((s) => s.id === section)!
  const target = SECTIONS.find((s) => s.id === pending)

  // Avisa o app da alteração não salva; ao fechar a página, o foco volta à engrenagem do topo.
  useEffect(() => {
    store.setUnsaved(dirty)
  }, [store, dirty])
  useEffect(
    () => () => {
      store.setUnsaved(false)
      if (!document.activeElement || document.activeElement === document.body) {
        document.getElementById('top-settings')?.focus()
      }
    },
    [store],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') store.setSettingsOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [store])

  const open = (id: SectionId) => {
    if (id === section) return
    if (dirty) return setPending(id)
    setSection(id)
  }
  const discardAndOpen = () => {
    if (!pending) return
    // A seção sai da tela e leva as alterações junto: é isso que "descartar" faz.
    setDirty(false)
    setSection(pending)
    setPending(null)
  }

  return (
    <main className={`settings-page ${alone ? 'alone' : ''}`} aria-labelledby="settings-title">
      <div className="settings-head">
        <button
          type="button"
          className="settings-back"
          onClick={() => store.setSettingsOpen(false)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <path
              d="M10 3.5L5.5 8L10 12.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          Voltar ao Líder
        </button>
        <h1 id="settings-title">Configurações</h1>
      </div>
      <div className="settings-body">
        <nav className="settings-index" aria-label="Seções">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-current={s.id === section ? 'page' : undefined}
              onClick={() => open(s.id)}
            >
              {s.label}
              {s.id === section && dirty && <span className="dirty-dot">Alterado</span>}
            </button>
          ))}
        </nav>
        <div className="settings-scroll">
          <section className="settings-sec" key={section} aria-labelledby="settings-sec-title">
            <header>
              <h2 id="settings-sec-title">{current.title}</h2>
              <p>{current.blurb}</p>
            </header>
            {target && (
              <ConfirmBar
                label="Alterações não salvas"
                confirmLabel="Descartar e trocar"
                onConfirm={discardAndOpen}
                onCancel={() => setPending(null)}
              >
                {`A seção ${current.label} tem alterações não salvas. Trocar para ${target.label} descarta essas alterações.`}
              </ConfirmBar>
            )}
            {section === 'agentes' && <AgentsSettings onDirty={onDirty} />}
            {section === 'status' && <StatusSettings />}
            {section === 'seguir' && <FollowStatusSettings />}
            {section === 'second-brain' && <BrainKeySettings onDirty={onDirty} />}
            {section === 'celular' && <RemoteSettings api={store.api} onDirty={onDirty} />}
            {section === 'atualizacao' && <UpdateSettings />}
            {section === 'cerebro' && <BrainLookSettings />}
          </section>
        </div>
      </div>
    </main>
  )
}

/** Chave do Second Brain: o campo passa pelo Salvar; remover pede confirmação própria. */
function BrainKeySettings({ onDirty }: { onDirty: (dirty: boolean) => void }) {
  const store = useStore()
  const [brain, setBrain] = useState<BrainStatus | null>(null)
  const [brainKey, setBrainKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [removing, setRemoving] = useState(false)
  const dirty = brainKey.trim() !== ''
  useEffect(() => onDirty(dirty), [dirty, onDirty])

  useEffect(() => {
    let alive = true
    store
      .loadBrainStatus()
      .then((status) => alive && setBrain(status))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      alive = false
    }
  }, [store])

  const change = async (key: string | null) => {
    if (key !== null && !key.trim().startsWith('sbk_')) {
      setError('A chave do Second Brain começa com "sbk_".')
      return
    }
    setBusy(true)
    setError(null)
    try {
      setBrain(await store.saveBrainKey(key === null ? null : key.trim()))
      setBrainKey('')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
      setRemoving(false)
    }
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        if (dirty && !busy) void change(brainKey)
      }}
    >
      <div className="settings-card">
        <Row
          label="Chave de acesso"
          hint={
            <>
              Começa com <code>sbk_</code>. Cole uma chave nova para trocar a atual.
            </>
          }
          changed={dirty}
          control={
            <div className="settings-stack">
              <input
                className="field mono"
                type="password"
                autoComplete="off"
                maxLength={200}
                placeholder="sbk_..."
                aria-label="Chave de acesso"
                value={brainKey}
                disabled={busy}
                onChange={(e) => setBrainKey(e.target.value)}
              />
              <small className="settings-keystate">
                {brain?.hasKey
                  ? `Chave salva (…${brain.keyLast4 ?? ''})`
                  : 'Nenhuma chave salva. Ela fica cifrada neste computador.'}
              </small>
              <button
                type="button"
                className="ghost danger"
                disabled={busy || !brain?.hasKey}
                onClick={() => setRemoving(true)}
              >
                Remover chave
              </button>
            </div>
          }
        />
      </div>
      {removing && (
        <ConfirmBar
          label="Remover a chave do Second Brain"
          confirmLabel="Remover agora"
          onConfirm={() => void change(null)}
          onCancel={() => setRemoving(false)}
        >
          {`Remover a chave salva (…${brain?.keyLast4 ?? ''}) apaga a chave deste computador. O app deixa de ler o Second Brain até você salvar outra.`}
        </ConfirmBar>
      )}
      {error && (
        <p className="modal-note bad" role="alert">
          {error}
        </p>
      )}
      {dirty && (
        <SectionFoot
          name="Second Brain"
          message={dirtyMessage(1)}
          saving={busy}
          saveLabel="Salvar chave"
          onDiscard={() => {
            setBrainKey('')
            setError(null)
          }}
          onSave={() => void change(brainKey)}
        />
      )}
    </form>
  )
}

/** Atualização: verificar vale na hora; reiniciar pede confirmação própria. */
function UpdateSettings() {
  const store = useStore()
  const update = useAppState((s) => s.update)
  const [checking, setChecking] = useState(false)
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null)
  const [confirming, setConfirming] = useState(false)

  const check = async () => {
    setChecking(true)
    setMsg(null)
    try {
      const { current, available } = await store.checkUpdate()
      setMsg({
        bad: false,
        text:
          available === null
            ? `Você já está na versão mais recente (${current}).`
            : `Versão ${available} encontrada. Baixando; o aviso aparece no topo quando terminar.`,
      })
    } catch (err) {
      setMsg({ bad: true, text: err instanceof Error ? err.message : String(err) })
    } finally {
      setChecking(false)
    }
  }

  return (
    <>
      <div className="settings-card">
        <Row
          label="Procurar versão nova"
          hint={
            msg ? (
              <span
                className={msg.bad ? 'modal-note bad' : undefined}
                role={msg.bad ? 'alert' : 'status'}
                aria-live="polite"
              >
                {msg.text}
              </span>
            ) : (
              'O resultado aparece aqui.'
            )
          }
          control={
            <>
              {update.status === 'ready' && (
                <button type="button" className="ghost" onClick={() => setConfirming(true)}>
                  Reiniciar e atualizar
                </button>
              )}
              <button
                type="button"
                className="primary"
                disabled={checking}
                onClick={() => void check()}
              >
                {checking ? 'Verificando...' : 'Verificar atualização'}
              </button>
            </>
          }
        />
      </div>
      {confirming && (
        <ConfirmBar
          label="Reiniciar e atualizar"
          confirmLabel="Fechar e instalar"
          onConfirm={() => void store.installUpdate()}
          onCancel={() => setConfirming(false)}
        >
          {`Fechar o app instala a versão ${update.version} e para os agentes em andamento. Abra o app de novo depois.`}
        </ConfirmBar>
      )}
    </>
  )
}

/** Cérebro: interruptor e listas valem na hora. */
function BrainLookSettings(): ReactNode {
  const store = useStore()
  const look = useAppState((s) => s.brainLook)
  return (
    <div className="settings-card">
      <Row
        label="Forma"
        hint="O desenho que as bolinhas formam."
        control={
          <Dropdown
            label="Forma"
            options={SHAPES}
            value={look.shape}
            onChange={(shape) => store.setBrainLook({ shape })}
          />
        }
      />
      <Row
        label="Movimento"
        hint="Como as bolinhas se mexem."
        control={
          <Dropdown
            label="Movimento"
            options={MOTIONS}
            value={look.motion}
            onChange={(motion) => store.setBrainLook({ motion })}
          />
        }
      />
      <Row
        label="Cor"
        hint="O que a cor de cada bolinha mostra."
        control={
          <Dropdown
            label="Cor"
            options={STYLES}
            value={look.style}
            onChange={(style) => store.setBrainLook({ style })}
          />
        }
      />
      <Row
        label="Cintilar"
        hint="Cada bolinha pisca de leve, em tempos diferentes."
        control={
          <Switch
            label="Cintilar"
            checked={look.twinkle}
            onChange={(twinkle) => store.setBrainLook({ twinkle })}
          />
        }
      />
    </div>
  )
}
