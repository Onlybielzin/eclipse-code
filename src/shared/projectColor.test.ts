import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  BG_COLORS,
  FG_COLORS,
  FAINT_HEX,
  PANEL_HEX,
  contrastRatio,
  parseHexInput,
  projectColorSchema,
} from './projectColor'

describe('projectColorSchema', () => {
  it('aceita #rrggbb, #rrggbbaa e null; recusa o resto', () => {
    expect(projectColorSchema.safeParse('#5ab9fc').success).toBe(true)
    expect(projectColorSchema.safeParse('#5ab9fc29').success).toBe(true)
    expect(projectColorSchema.safeParse(null).success).toBe(true)
    for (const bad of ['5ab9fc', '#5AB9FC', '#fff', '#5ab9fg', 'red', '#5ab9fc2', ''])
      expect(projectColorSchema.safeParse(bad).success).toBe(false)
  })
})

describe('parseHexInput', () => {
  it('normaliza para minúsculas com "#" e devolve null se inválido', () => {
    expect(parseHexInput('5AB9FC')).toBe('#5ab9fc')
    expect(parseHexInput('  #5Ab9fC ')).toBe('#5ab9fc')
    expect(parseHexInput('#fff')).toBeNull()
    expect(parseHexInput('#12345g')).toBeNull()
    expect(parseHexInput('')).toBeNull()
  })
})

describe('contrastRatio', () => {
  it('branco sobre preto é 21 e o mesmo tom é 1', () => {
    expect(contrastRatio('#ffffff', '#000000', PANEL_HEX)).toBeCloseTo(21, 1)
    expect(contrastRatio('#5ab9fc', '#5ab9fc', PANEL_HEX)).toBeCloseTo(1, 5)
  })
  it('sem cor de texto usa --faint e sem fundo usa o painel', () => {
    expect(contrastRatio(null, null, PANEL_HEX)).toBeCloseTo(
      contrastRatio(FAINT_HEX, null, PANEL_HEX),
      5,
    )
  })
  it('compõe o fundo com alfa sobre o painel (Azul sobre Azul suave)', () => {
    const r = contrastRatio('#5ab9fc', '#5ab9fc29', PANEL_HEX)
    expect(r).toBeGreaterThan(6)
    expect(r).toBeLessThan(8)
  })
})

describe('paletas', () => {
  it('todas as cores passam no schema e a primeira é "Sem cor"', () => {
    for (const list of [FG_COLORS, BG_COLORS]) {
      expect(list[0]).toEqual({ label: 'Sem cor', value: null })
      for (const c of list) expect(projectColorSchema.safeParse(c.value).success).toBe(true)
    }
    expect(BG_COLORS.find((c) => c.label === 'Azul suave')?.value).toBe('#5ab9fc29')
  })
})

describe('base do contraste', () => {
  // O contraste do editor de projeto precisa medir sobre o tema atual, não sobre um tema antigo.
  it('PANEL_HEX e FAINT_HEX são --surface e --faint do styles.css', () => {
    const css = readFileSync(resolve(__dirname, '../renderer/src/styles.css'), 'utf8')
    const token = (name: string) => new RegExp(`${name}:\\s*(#[0-9a-f]{6})`).exec(css)?.[1]
    expect(PANEL_HEX).toBe(token('--surface'))
    expect(FAINT_HEX).toBe(token('--faint'))
  })
})
