/** Cores que o usuário escolhe para um status. Mesmos valores dos `--st-*` de styles.css (DESIGN.md). */
export const STATUS_COLORS = [
  { id: '#f2b84b', label: 'Âmbar' },
  { id: '#fb923c', label: 'Laranja' },
  { id: '#ff8080', label: 'Vermelho' },
  { id: '#f472b6', label: 'Rosa' },
  { id: '#b59cff', label: 'Violeta' },
  { id: '#b4b2ff', label: 'Índigo' },
  { id: '#6cb8ff', label: 'Azul' },
  { id: '#2dd4bf', label: 'Verde-água' },
  { id: '#4ade80', label: 'Verde' },
  { id: '#a4abb9', label: 'Cinza' },
] as const

/** Cor de um status novo e de quem ainda não tem cor escolhida. */
export const DEFAULT_STATUS_COLOR = '#a4abb9'

/** Opções da lista de cores: a paleta, mais a cor atual se ela veio de fora da paleta. */
export function colorOptions(current: string): { id: string; label: string; color: string }[] {
  const list: { id: string; label: string; color: string }[] = STATUS_COLORS.map((c) => ({
    ...c,
    color: c.id,
  }))
  const own = current.toLowerCase()
  if (!list.some((c) => c.id === own)) {
    list.unshift({ id: own, label: `Personalizada (${own})`, color: own })
  }
  return list
}

/** Cor do ícone de cada status embutido (a mesma de `.ts-*` em styles.css). */
const BUILTIN_COLORS: Record<string, string> = {
  a_fazer: '#f2b84b',
  em_andamento: '#6cb8ff',
  pergunta: '#f472b6',
  em_revisao: '#b59cff',
  pronto_lancar: '#2dd4bf',
  subiu: '#4ade80',
  lancado: '#4ade80',
  esperando_outra: '#a4abb9',
  em_espera: '#a4abb9',
  cancelado: '#a4abb9',
}

/** Cor que o status mostra quando não tem cor escolhida. */
export function defaultStatusColor(statusId: string): string {
  return BUILTIN_COLORS[statusId] ?? DEFAULT_STATUS_COLOR
}

/** Lista do status sem cor escolhida: "Padrão" na cor real, mais a paleta inteira. */
export function defaultColorOptions(statusId: string) {
  return [
    { id: '', label: 'Padrão', color: defaultStatusColor(statusId) },
    ...STATUS_COLORS.map((c) => ({ ...c, color: c.id as string })),
  ]
}
