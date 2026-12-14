import { describe, expect, it } from 'vitest'
import {
  colorOptions,
  DEFAULT_STATUS_COLOR,
  defaultColorOptions,
  defaultStatusColor,
  STATUS_COLORS,
} from './statusColors'

describe('colorOptions', () => {
  it('devolve só a paleta quando a cor atual é da paleta', () => {
    expect(colorOptions('#4ADE80').map((c) => c.id)).toEqual(STATUS_COLORS.map((c) => c.id))
  })
  it('põe a cor de fora da paleta no topo, com o código no nome', () => {
    const [first, ...rest] = colorOptions('#FF00AA')
    expect(first).toEqual({ id: '#ff00aa', label: 'Personalizada (#ff00aa)', color: '#ff00aa' })
    expect(rest).toHaveLength(STATUS_COLORS.length)
  })
})

describe('defaultStatusColor', () => {
  it('devolve a cor do ícone de cada status embutido', () => {
    expect(defaultStatusColor('a_fazer')).toBe('#f2b84b')
    expect(defaultStatusColor('em_andamento')).toBe('#6cb8ff')
    expect(defaultStatusColor('lancado')).toBe('#4ade80')
  })
  it('usa o cinza para status sem cor própria', () => {
    expect(defaultStatusColor('inventado')).toBe(DEFAULT_STATUS_COLOR)
  })
})

describe('defaultColorOptions', () => {
  it('Padrão mostra a cor real do status e a paleta inteira continua disponível', () => {
    const [def, ...rest] = defaultColorOptions('a_fazer')
    expect(def).toEqual({ id: '', label: 'Padrão', color: '#f2b84b' })
    expect(rest.map((c) => c.id)).toEqual(STATUS_COLORS.map((c) => c.id))
  })
  it('Cinza não some quando o padrão do status é cinza', () => {
    const ids = defaultColorOptions('em_espera').map((c) => c.id)
    expect(ids).toContain('#a4abb9')
  })
})
