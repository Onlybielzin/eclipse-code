import { describe, expect, it } from 'vitest'
import { XTERM_THEME } from './theme'

const lum = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

describe('tema do xterm (direção B)', () => {
  it('usa os tokens da B: fundo --term e cursor --accent', () => {
    expect(XTERM_THEME.background).toBe('#07080b')
    expect(XTERM_THEME.cursor).toBe('#b4b2ff')
  })
  it('texto, cinza (brightBlack) e cores ANSI legíveis: AA 4,5:1 sobre o fundo', () => {
    const bg = XTERM_THEME.background
    const keys = [
      'foreground',
      'brightBlack',
      'red',
      'green',
      'yellow',
      'blue',
      'magenta',
      'cyan',
      'white',
      'brightRed',
      'brightGreen',
      'brightYellow',
      'brightBlue',
      'brightMagenta',
      'brightCyan',
      'brightWhite',
    ] as const
    for (const k of keys) expect(contrast(XTERM_THEME[k], bg), k).toBeGreaterThanOrEqual(4.5)
  })
  it('as cores ANSI continuam distintas entre si', () => {
    const c = ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan'].map(
      (k) => XTERM_THEME[k as 'red'],
    )
    expect(new Set(c).size).toBe(6)
  })
})
