import { describe, expect, it } from 'vitest'
import { formatContextUsage } from './contextUsage'

describe('formatContextUsage', () => {
  it('zero e abaixo de mil mostram o número', () => {
    expect(formatContextUsage(0, 200000)).toEqual({
      text: 'Contexto: 0 de 200\u00a0mil tokens (0%)',
      alert: false,
    })
    expect(formatContextUsage(999, 200000).text).toBe('Contexto: 999 de 200\u00a0mil tokens (0%)')
  })
  it('arredonda em mil e dá o percentual inteiro', () => {
    expect(formatContextUsage(45000, 200000)).toEqual({
      text: 'Contexto: 45\u00a0mil de 200\u00a0mil tokens (23%)',
      alert: false,
    })
  })
  it('acima de 80% alerta e o texto diz quase cheio', () => {
    expect(formatContextUsage(160000, 200000).alert).toBe(false)
    expect(formatContextUsage(190000, 200000)).toEqual({
      text: 'Contexto: 190\u00a0mil de 200\u00a0mil tokens (95%), quase cheio',
      alert: true,
    })
  })
  it('janela de 1 milhão', () => {
    expect(formatContextUsage(250000, 1000000).text).toBe(
      'Contexto: 250\u00a0mil de 1\u00a0mi tokens (25%)',
    )
  })
  it('abrevia com uma casa decimal', () => {
    const texto = (n: number): string => formatContextUsage(n, 1000000).text.split(' de ')[0] ?? ''
    expect(texto(1500)).toBe('Contexto: 1,5\u00a0mil')
    expect(texto(1234567)).toBe('Contexto: 1,2\u00a0mi')
  })
})
