/** Lado e ordem dos blocos das colunas laterais. Lógica pura: sem React e sem DOM. */
export const PANEL_IDS = ['tasks', 'running', 'subtasks', 'shortcuts', 'brain', 'github'] as const
export type PanelId = (typeof PANEL_IDS)[number]
export type PanelSide = 'left' | 'right'
export type PanelLayout = Record<PanelSide, PanelId[]>

export const DEFAULT_LAYOUT: PanelLayout = {
  left: ['tasks', 'running'],
  right: ['subtasks', 'shortcuts', 'brain', 'github'],
}

export const isPanelId = (v: unknown): v is PanelId =>
  typeof v === 'string' && (PANEL_IDS as readonly string[]).includes(v)

export const sideOf = (layout: PanelLayout, id: PanelId): PanelSide =>
  layout.left.includes(id) ? 'left' : 'right'

/**
 * Lê o que veio do armazenamento. Id desconhecido ou repetido é ignorado; bloco que faltou
 * volta ao fim do lado padrão dele (também vale para bloco novo de uma versão futura).
 */
export function normalizeLayout(raw: unknown): PanelLayout {
  const out: PanelLayout = { left: [], right: [] }
  const seen = new Set<PanelId>()
  const src = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
  for (const side of ['left', 'right'] as const) {
    const list = src[side]
    if (!Array.isArray(list)) continue
    for (const id of list) {
      if (isPanelId(id) && !seen.has(id)) {
        seen.add(id)
        out[side].push(id)
      }
    }
  }
  for (const side of ['left', 'right'] as const) {
    for (const id of DEFAULT_LAYOUT[side]) if (!seen.has(id)) out[side].push(id)
  }
  return out
}

/** O bloco é o último da coluna? Então a alça de altura fica no topo dele; senão, na base. */
export const isLastInColumn = (layout: PanelLayout, id: PanelId): boolean => {
  const list = layout[sideOf(layout, id)]
  return list[list.length - 1] === id
}

/** Sinal do passo de altura: alça no topo cresce para cima, alça na base cresce para baixo. */
export const resizeSign = (key: 'ArrowUp' | 'ArrowDown', handleOnTop: boolean): 1 | -1 =>
  (key === 'ArrowUp') === handleOnTop ? 1 : -1

/** Leva o bloco para o fim da coluna do outro lado. */
export function moveToSide(layout: PanelLayout, id: PanelId, side: PanelSide): PanelLayout {
  if (sideOf(layout, id) === side) return layout
  const other: PanelSide = side === 'left' ? 'right' : 'left'
  return {
    [side]: [...layout[side], id],
    [other]: layout[other].filter((x) => x !== id),
  } as PanelLayout
}

/** Sobe (-1) ou desce (+1) o bloco dentro da coluna; no limite não muda nada. */
export function moveWithin(layout: PanelLayout, id: PanelId, delta: -1 | 1): PanelLayout {
  const side = sideOf(layout, id)
  const list = [...layout[side]]
  const from = list.indexOf(id)
  const to = from + delta
  if (to < 0 || to >= list.length) return layout
  list.splice(from, 1)
  list.splice(to, 0, id)
  return { ...layout, [side]: list }
}

/**
 * Leva o bloco para a posição final `index` da coluna `side` (mesma coluna ou outra).
 * Índice fora da faixa vira o topo ou o fim; sem mudança, devolve o mesmo layout.
 */
export function moveTo(
  layout: PanelLayout,
  id: PanelId,
  side: PanelSide,
  index: number,
): PanelLayout {
  const from = sideOf(layout, id)
  const rest = layout[side].filter((x) => x !== id)
  const at = Math.max(0, Math.min(index, rest.length))
  if (from === side && layout[side].indexOf(id) === at) return layout
  const next = [...rest]
  next.splice(at, 0, id)
  const other: PanelSide = side === 'left' ? 'right' : 'left'
  return { [side]: next, [other]: layout[other].filter((x) => x !== id) } as PanelLayout
}

/** Posição de soltura: quantos blocos (sem o arrastado) têm o meio acima do ponteiro. */
export const dropIndex = (mids: number[], y: number): number => mids.filter((m) => m < y).length

const KEY = 'eclipse.panelLayout'

export function readLayout(): PanelLayout {
  try {
    const raw = globalThis.localStorage?.getItem(KEY)
    return normalizeLayout(raw ? (JSON.parse(raw) as unknown) : null)
  } catch {
    return normalizeLayout(null)
  }
}

export function saveLayout(layout: PanelLayout): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(layout))
  } catch {
    // armazenamento indisponivel: so perde a lembranca do layout
  }
}
