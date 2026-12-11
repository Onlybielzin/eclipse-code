/** Medidor de uso do contexto do chat do Líder: faixa, percentual e textos. */
export const CONTEXT_ALERT_PERCENT = 80
export const CONTEXT_CRITICAL_PERCENT = 95
const CONTEXT_MID_PERCENT = 60

export type ContextLevel = 'ok' | 'mid' | 'warn' | 'bad'

const compact = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 })
const tokens = (n: number): string => compact.format(n)

export type ContextMeter = {
  /** Percentual inteiro, preso entre 0 e 100 (a barra não passa do trilho). */
  percent: number
  level: ContextLevel
  /** Acima de 80%: a tela mostra "quase cheio", além da cor. */
  alert: boolean
  /** "172 mil de 200 mil tokens", para a dica. */
  tokens: string
  /** "Contexto: 172 mil de 200 mil tokens (86%), quase cheio", para aria-valuetext. */
  text: string
}

export function contextMeter(used: number, size: number): ContextMeter {
  const raw = size > 0 ? Math.round((used / size) * 100) : 0
  const percent = Math.min(100, Math.max(0, raw))
  const level: ContextLevel =
    raw > CONTEXT_CRITICAL_PERCENT
      ? 'bad'
      : raw > CONTEXT_ALERT_PERCENT
        ? 'warn'
        : raw > CONTEXT_MID_PERCENT
          ? 'mid'
          : 'ok'
  const alert = raw > CONTEXT_ALERT_PERCENT
  const amount = `${tokens(used)} de ${tokens(size)} tokens`
  const base = `Contexto: ${amount} (${raw}%)`
  return { percent, level, alert, tokens: amount, text: alert ? `${base}, quase cheio` : base }
}
