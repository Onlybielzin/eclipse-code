/** Texto da linha de contexto do chat do Líder. */
export const CONTEXT_ALERT_PERCENT = 80

const compact = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 })
const tokens = (n: number): string => compact.format(n)

/** "Contexto: 45 mil de 200 mil tokens (23%)"; acima de 80% acrescenta "quase cheio". */
export function formatContextUsage(used: number, size: number): { text: string; alert: boolean } {
  const percent = Math.round((used / size) * 100)
  const alert = percent > CONTEXT_ALERT_PERCENT
  const base = `Contexto: ${tokens(used)} de ${tokens(size)} tokens (${percent}%)`
  return { text: alert ? `${base}, quase cheio` : base, alert }
}
