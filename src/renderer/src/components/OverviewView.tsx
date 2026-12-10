import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { taskStatusName, type Task } from '@shared/domain'
import { useAppState, useStore } from '../store/context'
import { QuestionBox } from './DeliveryView'
import { buildOverview, capFiles, collapseEvents, type OverviewEvent } from './overviewTimeline'
import './overview.css'

const CHANGE_TEXT = {
  added: 'novo',
  modified: 'alterado',
  deleted: 'removido',
  renamed: 'renomeado',
}

function clock(at: number): string {
  return new Date(at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

/** Entrega ainda sem detalhe: carregando ou com erro (com nova tentativa). */
function DeliveryPending({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  return (
    <article className="ov-card" data-testid="overview-delivery-pending">
      <header>
        <strong>Entrega</strong>
      </header>
      {failed ? (
        <div className="body" role="alert">
          Não deu para carregar a entrega.{' '}
          <button type="button" className="ov-fold" onClick={onRetry}>
            Tentar de novo
          </button>
        </div>
      ) : (
        <div className="body" role="status">
          Carregando a entrega...
        </div>
      )}
    </article>
  )
}

function EventCard({
  ev,
  pending,
}: {
  ev: OverviewEvent
  pending: { failed: boolean; retry: () => void } | null
}) {
  const store = useStore()
  if (pending) return <DeliveryPending failed={pending.failed} onRetry={pending.retry} />
  if (ev.question) return <QuestionBox key={ev.question.id} question={ev.question} />
  if (ev.blocked) {
    return (
      <article className="ov-card bad">
        <header>
          <strong>{ev.blocked.title}</strong>
          <span className="ov-tag bad">Bloqueada</span>
        </header>
        <div className="body">{ev.blocked.message}</div>
      </article>
    )
  }
  if (ev.delivery) {
    const d = ev.delivery
    return (
      <article className="ov-card">
        <header>
          <strong>Entrega</strong>
          {d.testsTotal > 0 && (
            <span className="ov-tag">
              {d.testsPassed} de {d.testsTotal}{' '}
              {d.testsTotal === 1 ? 'teste passou' : 'testes passaram'}
            </span>
          )}
        </header>
        {d.summary && <div className="body">{d.summary}</div>}
        {d.files.length > 0 && (
          <ul className="ov-files" aria-label="Arquivos da entrega">
            {capFiles(d.files).shown.map((f) => (
              <li key={f.path}>
                <code>{f.path}</code>
                <span>{CHANGE_TEXT[f.change]}</span>
              </li>
            ))}
            {capFiles(d.files).more > 0 && (
              <li className="more">
                e mais {capFiles(d.files).more}{' '}
                {capFiles(d.files).more === 1 ? 'arquivo' : 'arquivos'}
              </li>
            )}
          </ul>
        )}
      </article>
    )
  }
  if (ev.finished) {
    const f = ev.finished
    return (
      <section className="ov-done" data-testid="overview-done">
        <header>Tarefa pronta para a sua revisão</header>
        <div className="ov-checks">
          <span>
            <b>
              {f.partsDone} de {f.partsTotal}
            </b>
            partes prontas
          </span>
          <span>
            <b>{f.files}</b>
            {f.files === 1 ? 'arquivo alterado' : 'arquivos alterados'}
          </span>
          <span>
            <b>
              {f.testsPassed} de {f.testsTotal}
            </b>
            testes passaram
          </span>
        </div>
        <footer>
          <button type="button" className="primary" onClick={() => store.setMidTab('review')}>
            Abrir a Revisão
          </button>
        </footer>
      </section>
    )
  }
  return null
}

/** Aba Visão: linha do tempo da tarefa, só com dados que a tela já tem. */
export function OverviewView({ task }: { task: Task }) {
  const store = useStore()
  const subtasks = useAppState((s) => s.subtasks[task.id])
  const questions = useAppState((s) => s.questions)
  const details = useAppState((s) => s.details)
  const roles = useAppState((s) => s.roles)
  const activity = useAppState((s) => s.activity)
  const statusDefs = useAppState((s) => s.statusDefs)
  const [expanded, setExpanded] = useState(false)
  const [failedIds, setFailedIds] = useState<ReadonlySet<string>>(new Set())

  // Entrega precisa do detalhe: pede uma vez por subtarefa pronta.
  const asked = useRef(new Set<string>())
  const load = (id: string) => {
    setFailedIds((f) => (f.has(id) ? new Set([...f].filter((x) => x !== id)) : f))
    void store.loadDetail(id).then(() => {
      if (!store.getState().details[id]) setFailedIds((f) => new Set(f).add(id))
    })
  }
  useEffect(() => {
    for (const s of subtasks ?? []) {
      if (s.state === 'completed' && !details[s.id] && !asked.current.has(s.id)) {
        asked.current.add(s.id)
        load(s.id)
      }
    }
    // load só usa o store e setState
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subtasks, details, store])

  const o = buildOverview(task, subtasks ?? [], questions, details, roles, activity)
  const { shown, hidden } = collapseEvents(o.events, expanded)

  return (
    <div className="ov-wrap" data-testid="overview">
      <div className="ov-grid">
        {/* Em tela larga: resumo e plano numa coluna fixa à esquerda, linha do tempo à direita. */}
        <aside className="ov-side">
          <div className="ov-head">
            <h1>
              {task.name}
              <span className="ov-chip">{taskStatusName(statusDefs, task)}</span>
            </h1>
            <p>{o.summary}</p>
          </div>
          {o.parts.length === 0 ? (
            <div className="ov-empty">
              <b>Ainda sem plano.</b> O Líder lê o pedido e o código antes de dividir o trabalho.
            </div>
          ) : (
            <div className="ov-plan" aria-label="Plano do Líder">
              {o.parts.map((p) => (
                <div key={p.id} className="ov-step" style={{ '--role': p.color } as CSSProperties}>
                  <div className="n">
                    <span>Parte {p.n}</span>
                    <b>{p.label}</b>
                  </div>
                  <div className="s">{p.title}</div>
                  <div className={`bar ${p.bar}`} aria-hidden="true">
                    <i />
                  </div>
                </div>
              ))}
            </div>
          )}
        </aside>
        {/* Mais novo primeiro: o que vem depois, o que roda agora e o histórico de cima para baixo. */}
        <ol className="ov-feed">
          {o.next && (
            <li className="ov-ev">
              <time />
              <div className="node">
                <span />
              </div>
              <div className="what">
                <div className="ov-next">{o.next}</div>
              </div>
            </li>
          )}
          {o.live.map((l) => (
            <li key={l.id} className="ov-ev live" style={{ '--seg': l.color } as CSSProperties}>
              <time>agora</time>
              <div className="node">
                <span />
              </div>
              <div className="what">
                <span className="who">{l.who}</span>
                {l.text}
              </div>
            </li>
          ))}
          {[...shown].reverse().map((ev) => (
            <li
              key={ev.id}
              className={`ov-ev${ev.dim ? ' dim' : ''}`}
              style={{ '--seg': ev.color } as CSSProperties}
            >
              <time>{clock(ev.at)}</time>
              <div className="node">
                <span />
              </div>
              <div className="what">
                <span className="who">{ev.who}</span>
                {ev.text}
                {ev.sub && <span className="sub"> “{ev.sub}”</span>}
                <EventCard
                  ev={ev}
                  pending={
                    ev.kind === 'delivered' && !ev.delivery && !details[ev.id.slice(4)]
                      ? { failed: failedIds.has(ev.id.slice(4)), retry: () => load(ev.id.slice(4)) }
                      : null
                  }
                />
              </div>
            </li>
          ))}
          {hidden > 0 && (
            <li className="ov-ev">
              <time />
              <div className="node">
                <span />
              </div>
              <div className="what">
                <button type="button" className="ov-fold" onClick={() => setExpanded(true)}>
                  Mostrar {hidden} {hidden === 1 ? 'evento anterior' : 'eventos anteriores'}
                </button>
              </div>
            </li>
          )}
        </ol>
      </div>
    </div>
  )
}
