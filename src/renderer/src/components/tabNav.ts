/** Aba seguinte para as setas, Home e End de uma tablist (sem rotação além das pontas, com volta circular nas setas). */
export function nextTabId(ids: string[], current: string | null, key: string): string | null {
  if (ids.length === 0) return null
  const i = current === null ? -1 : ids.indexOf(current)
  if (key === 'Home') return ids[0]!
  if (key === 'End') return ids.at(-1)!
  if (key === 'ArrowRight') return ids[(i + 1) % ids.length]!
  if (key === 'ArrowLeft') return ids[(i <= 0 ? ids.length : i) - 1]!
  return null
}
