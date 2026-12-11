/** Nome de branch a partir do título da tarefa; usado pelo main e pela prévia da tela. */
export const DEFAULT_BRANCH_PREFIX = 'feat/'
const MAX_SLUG_CHARS = 48

/** "Corrigir Login Já!" -> "corrigir-login-ja". Vazio vira "tarefa". */
export function slugify(text: string): string {
  const slug = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  // Corte em 48 caindo no meio de palavra volta ao último "-"; sem "-", corte seco.
  let cut = slug.slice(0, MAX_SLUG_CHARS)
  if (slug.length > MAX_SLUG_CHARS && slug[MAX_SLUG_CHARS] !== '-' && cut.includes('-')) {
    cut = cut.slice(0, cut.lastIndexOf('-'))
  }
  cut = cut.replace(/-+$/g, '')
  return cut.length > 0 ? cut : 'tarefa'
}
