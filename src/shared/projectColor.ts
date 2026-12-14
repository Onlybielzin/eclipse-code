import { z } from 'zod'

/** Cor do projeto: #rrggbb ou #rrggbbaa em minusculas; null = sem cor. */
export const projectColorSchema = z
  .string()
  .regex(/^#[0-9a-f]{6}([0-9a-f]{2})?$/)
  .nullable()

export interface ColorChoice {
  label: string
  value: string | null
}

/** Fundo do painel elevado (--surface, o mais claro sob o texto) e cor sem escolha (--faint): base do contraste. Tema, não dado do usuário. */
export const PANEL_HEX = '#12141a'
export const FAINT_HEX = '#939bab'

export const FG_COLORS: ColorChoice[] = [
  { label: 'Sem cor', value: null },
  { label: 'Claro', value: '#e9edf3' },
  { label: 'Escuro', value: '#0a0d14' },
  { label: 'Âmbar', value: '#f2b84b' },
  { label: 'Azul', value: '#5ab9fc' },
  { label: 'Rosa', value: '#f472b6' },
  { label: 'Violeta', value: '#a78bfa' },
  { label: 'Verde-água', value: '#2dd4bf' },
  { label: 'Verde', value: '#4ade80' },
  { label: 'Vermelho', value: '#f87171' },
]

// Tons suaves: a cor com 16% de alfa (0x29).
export const BG_COLORS: ColorChoice[] = [
  { label: 'Sem cor', value: null },
  { label: 'Âmbar suave', value: '#f2b84b29' },
  { label: 'Azul suave', value: '#5ab9fc29' },
  { label: 'Rosa suave', value: '#f472b629' },
  { label: 'Violeta suave', value: '#a78bfa29' },
  { label: 'Verde suave', value: '#4ade8029' },
  { label: 'Âmbar', value: '#f2b84b' },
  { label: 'Azul', value: '#5ab9fc' },
  { label: 'Rosa', value: '#f472b6' },
  { label: 'Verde', value: '#4ade80' },
  { label: 'Cinza', value: '#1a2030' },
]

/** Aceita "#rrggbb" ou "rrggbb" em qualquer caixa; devolve "#rrggbb" minusculo ou null. */
export function parseHexInput(text: string): string | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(text.trim())
  return m ? `#${m[1]!.toLowerCase()}` : null
}

const channels = (hex: string): [number, number, number, number] => {
  const n = (i: number) => parseInt(hex.slice(i, i + 2), 16)
  return [n(1), n(3), n(5), hex.length > 7 ? n(7) / 255 : 1]
}

const luminance = ([r, g, b]: number[]): number => {
  const f = (v: number) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!)
}

/** Contraste WCAG do texto sobre o fundo (alfa composto sobre `base`). Sem texto: --faint. */
export function contrastRatio(text: string | null, bg: string | null, base: string): number {
  const baseRgb = channels(base)
  let under = baseRgb
  if (bg) {
    const [r, g, b, a] = channels(bg)
    under = [r, g, b].map((v, i) => v * a + baseRgb[i]! * (1 - a)) as [
      number,
      number,
      number,
      number,
    ]
  }
  const a = luminance(channels(text ?? FAINT_HEX))
  const b = luminance(under)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}
