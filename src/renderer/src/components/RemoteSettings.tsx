import { useEffect, useState } from 'react'
import { ConfirmBar } from './ConfirmBar'
import { dirtyMessage } from './settingsLogic'
import { Row, SectionFoot, Switch } from './settingsParts'
import type { EclipseApi } from '@shared/ipc'
import { REMOTE_MAX_PORT, REMOTE_MIN_PORT, type RemoteStatus } from '@shared/remote'

/** Seção "Celular" de Configurações: liga o servidor remoto do main e mostra o pareamento. */
export function RemoteSettings({
  api,
  onDirty,
}: {
  api: EclipseApi
  onDirty?: (dirty: boolean) => void
}) {
  const [status, setStatus] = useState<RemoteStatus | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [port, setPort] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [ntfyEnabled, setNtfyEnabled] = useState(false)
  const [ntfyServer, setNtfyServer] = useState('')
  const [ntfyToken, setNtfyToken] = useState('')
  const [publicUrl, setPublicUrl] = useState('')
  const [topicCopied, setTopicCopied] = useState(false)
  const [testNote, setTestNote] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<'rotate' | 'token' | null>(null)

  const apply = (next: RemoteStatus) => {
    setStatus(next)
    setEnabled(next.enabled)
    setPort(String(next.port))
    setNtfyEnabled(next.ntfyEnabled)
    setNtfyServer(next.ntfyServer)
    setNtfyToken('')
    setPublicUrl(next.publicUrl ?? '')
  }

  useEffect(() => {
    let alive = true
    void api.invoke('remote.get', {}).then((r) => {
      if (!alive) return
      if (r.ok) apply(r.value)
      else setError(r.error.message)
    })
    return () => {
      alive = false
    }
  }, [api])

  const portNumber = Number(port)
  const portOk =
    Number.isInteger(portNumber) && portNumber >= REMOTE_MIN_PORT && portNumber <= REMOTE_MAX_PORT
  // Interruptores valem na hora; só porta, servidor, token e endereço passam pelo Salvar.
  const changed = {
    port: status !== null && portNumber !== status.port,
    server: status !== null && ntfyServer.trim() !== status.ntfyServer,
    token: ntfyToken !== '',
    url: status !== null && (publicUrl.trim() || null) !== status.publicUrl,
  }
  const count = Object.values(changed).filter(Boolean).length
  const dirty = count > 0
  useEffect(() => onDirty?.(dirty), [dirty, onDirty])

  async function testNotify() {
    setBusy(true)
    setError(null)
    setTestNote(null)
    const r = await api.invoke('remote.testNotify', {})
    setBusy(false)
    if (r.ok) setTestNote('Aviso de teste enviado. Confira o celular.')
    else setError(r.error.message)
  }

  /** `keepDraft` mantém o texto ainda não salvo quando um interruptor grava na hora. */
  async function run(call: () => ReturnType<EclipseApi['invoke']>, keepDraft = false) {
    setBusy(true)
    setError(null)
    const r = await call()
    setBusy(false)
    if (!r.ok) setError(r.error.message)
    else if (keepDraft) {
      const next = r.value as RemoteStatus
      setStatus(next)
      setEnabled(next.enabled)
      setNtfyEnabled(next.ntfyEnabled)
    } else apply(r.value as RemoteStatus)
  }

  const discard = () => {
    if (!status) return
    apply(status)
    setError(null)
  }
  const save = () =>
    status &&
    void run(() =>
      api.invoke('remote.save', {
        enabled: status.enabled,
        port: portNumber,
        ntfyEnabled: status.ntfyEnabled,
        ntfyServer: ntfyServer.trim(),
        ...(ntfyToken !== '' && { ntfyToken }),
        publicUrl: publicUrl.trim() || null,
      }),
    )

  const pair = status ? `https://<nome-do-pc>.<tailnet>.ts.net${status.pairUrlPath}` : ''
  const state = !status
    ? 'Carregando...'
    : status.error
      ? status.error
      : status.running
        ? `Ligado em 127.0.0.1:${status.port}`
        : 'Desligado'
  const off = !status || busy

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        if (dirty && portOk && !busy) save()
      }}
    >
      <div className="settings-card">
        <Row
          label="Ligar acesso pelo celular"
          hint="O servidor escuta só em 127.0.0.1 e exige o token."
          control={
            <Switch
              label="Ligar acesso pelo celular"
              checked={enabled}
              disabled={off}
              onChange={(next) =>
                status &&
                void run(
                  () => api.invoke('remote.save', { enabled: next, port: status.port }),
                  true,
                )
              }
            />
          }
        />
        <Row
          label="Porta"
          hint={
            <span role="status" aria-live="polite">
              {state}
            </span>
          }
          changed={changed.port}
          was={status ? String(status.port) : undefined}
          control={
            <input
              className="field num"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              aria-label="Porta"
              aria-invalid={status !== null && !portOk}
              value={port}
              disabled={off}
              onChange={(e) => setPort(e.target.value)}
            />
          }
        />
        {status && (
          <Row
            label="Pareamento"
            hint={
              <>
                <ol>
                  <li>
                    No PC, rode uma vez: <code>tailscale serve --bg {status.port}</code>
                  </li>
                  <li>
                    No celular, abra <code>{pair}</code>
                  </li>
                  <li>No Chrome do celular, use Adicionar à tela inicial.</li>
                </ol>
                <p>
                  Quem tiver este link controla os agentes e o terminal deste PC. Se perder o
                  celular, use Trocar token.
                </p>
              </>
            }
            control={
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(status.pairUrlPath)
                    .then(() => setCopied(true))
                }}
              >
                {copied ? 'Copiado' : 'Copiar caminho'}
              </button>
            }
          />
        )}
        <Row
          label="Aviso no celular"
          hint="Manda um aviso pelo ntfy quando uma tarefa pede você ou termina. O texto das perguntas e dos avisos vai para o servidor ntfy."
          control={
            <Switch
              label="Ligar aviso no celular"
              checked={ntfyEnabled}
              disabled={off}
              onChange={(next) =>
                status &&
                void run(
                  () =>
                    api.invoke('remote.save', {
                      enabled: status.enabled,
                      port: status.port,
                      ntfyEnabled: next,
                    }),
                  true,
                )
              }
            />
          }
        />
        <Row
          label="Servidor ntfy"
          changed={changed.server}
          was={status?.ntfyServer}
          control={
            <input
              className="field"
              type="url"
              aria-label="Servidor ntfy"
              value={ntfyServer}
              disabled={off}
              onChange={(e) => setNtfyServer(e.target.value)}
            />
          }
        />
        {status && (
          <Row
            label="Tópico"
            hint={
              <>
                <code>{status.ntfyTopic}</code>
                <br />
                No app ntfy do celular, assine este tópico no servidor acima.
              </>
            }
            control={
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(status.ntfyTopic)
                    .then(() => setTopicCopied(true))
                }}
              >
                {topicCopied ? 'Copiado' : 'Copiar'}
              </button>
            }
          />
        )}
        <Row
          label="Token do ntfy (opcional)"
          hint={
            status?.ntfyTokenSet
              ? 'Há um token salvo. Deixe vazio para mantê-lo.'
              : 'Só para servidor que exige login.'
          }
          changed={changed.token}
          control={
            <>
              <input
                className="field"
                type="password"
                autoComplete="off"
                aria-label="Token do ntfy"
                value={ntfyToken}
                disabled={off}
                onChange={(e) => setNtfyToken(e.target.value)}
              />
              {status?.ntfyTokenSet && (
                <button
                  type="button"
                  className="ghost danger"
                  disabled={busy}
                  onClick={() => setConfirm('token')}
                >
                  Remover token
                </button>
              )}
            </>
          }
        />
        <Row
          label="Endereço público"
          hint="O aviso abre este endereço ao ser tocado."
          changed={changed.url}
          was={status ? (status.publicUrl ?? 'vazio') : undefined}
          control={
            <input
              className="field"
              type="url"
              aria-label="Endereço público"
              placeholder="https://seu-pc.sua-tailnet.ts.net"
              value={publicUrl}
              disabled={off}
              onChange={(e) => setPublicUrl(e.target.value)}
            />
          }
        />
        <Row
          label="Token de acesso"
          hint="Gera outro token. O link de pareamento atual deixa de valer."
          control={
            <button
              type="button"
              className="ghost danger"
              disabled={off}
              onClick={() => setConfirm('rotate')}
            >
              Trocar token
            </button>
          }
        />
        <Row
          label="Aviso de teste"
          hint={
            dirty ? (
              'Salve as alterações desta seção antes de testar.'
            ) : testNote ? (
              <span role="status">{testNote}</span>
            ) : (
              'Envia um aviso para o celular com a configuração salva.'
            )
          }
          control={
            <button
              type="button"
              className="ghost"
              disabled={off || dirty}
              onClick={() => void testNotify()}
            >
              Mandar aviso de teste
            </button>
          }
        />
      </div>
      {confirm === 'rotate' && (
        <ConfirmBar
          label="Trocar o token de acesso"
          confirmLabel="Trocar agora"
          onConfirm={() => {
            setConfirm(null)
            void run(() => api.invoke('remote.rotateToken', {}), true)
          }}
          onCancel={() => setConfirm(null)}
        >
          Trocar o token faz o link de pareamento atual parar de valer. O celular pareado precisa
          abrir o link novo.
        </ConfirmBar>
      )}
      {confirm === 'token' && status && (
        <ConfirmBar
          label="Remover o token do ntfy"
          confirmLabel="Remover agora"
          onConfirm={() => {
            setConfirm(null)
            void run(
              () =>
                api.invoke('remote.save', {
                  enabled: status.enabled,
                  port: status.port,
                  removeNtfyToken: true,
                }),
              true,
            )
          }}
          onCancel={() => setConfirm(null)}
        >
          Remover o token salvo do ntfy apaga o token deste computador. Servidor que exige login
          deixa de receber os avisos.
        </ConfirmBar>
      )}
      {error && (
        <p className="modal-note bad" role="alert">
          {error}
        </p>
      )}
      {dirty && (
        <SectionFoot
          name="Celular"
          message={!portOk ? 'Informe uma porta válida para salvar.' : dirtyMessage(count)}
          saving={busy}
          saveDisabled={!portOk}
          onDiscard={discard}
          onSave={save}
        />
      )}
    </form>
  )
}
