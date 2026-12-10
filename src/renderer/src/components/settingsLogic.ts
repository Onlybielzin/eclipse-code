export const LIMIT_ERROR = 'Informe um número inteiro de 1 a 100, ou deixe vazio para sem limite.'
export const IDLE_ERROR = 'Informe um número inteiro de horas, de 0 a 720 (0 desliga).'

/** Campo vazio = sem limite (null). Devolve undefined se o texto não é inteiro de 1 a 100. */
export function parseLimit(text: string): number | null | undefined {
  const t = text.trim()
  if (t === '') return null
  const n = Number(t)
  return Number.isInteger(n) && n >= 1 && n <= 100 ? n : undefined
}

/** Horas de espera automática: inteiro de 0 a 720; undefined se o texto não serve. */
export function parseIdleHours(text: string): number | undefined {
  const n = Number(text.trim() === '' ? '0' : text.trim())
  return Number.isInteger(n) && n >= 0 && n <= 720 ? n : undefined
}

/** Texto do "era ..." de um limite salvo: vazio significa sem limite. */
export const limitWas = (saved: string): string => (saved === '' ? 'sem limite' : saved)

/** Texto de "N alterações não salvas nesta seção". */
export const dirtyMessage = (count: number): string =>
  `${count} ${count === 1 ? 'alteração não salva' : 'alterações não salvas'} nesta seção`
