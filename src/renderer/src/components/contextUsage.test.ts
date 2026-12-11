import { describe, expect, it } from 'vitest'
import { contextMeter } from './contextUsage'

const nb = ' '

describe('contextMeter', () => {
  it('zero e abaixo de mil mostram o número', () => {
    expect(contextMeter(0, 200000)).toEqual({
      percent: 0,
      level: 'ok',
      alert: false,
      tokens: `0 de 200${nb}mil tokens`,
      text: `Contexto: 0 de 200${nb}mil tokens (0%)`,
    })
    expect(contextMeter(999, 200000).tokens).toBe(`999 de 200${nb}mil tokens`)
  })
  it('dá o percentual inteiro e abrevia em mil', () => {
    const m = contextMeter(45000, 200000)
    expect(m.percent).toBe(23)
    expect(m.text).toBe(`Contexto: 45${nb}mil de 200${nb}mil tokens (23%)`)
  })
  it('faixas: até 60, 60 a 80, acima de 80, acima de 95', () => {
    const level = (p: number) => contextMeter(p, 100).level
    expect([60, 61, 80, 81, 95, 96].map(level)).toEqual(['ok', 'mid', 'mid', 'warn', 'warn', 'bad'])
  })
  it('acima de 80% alerta e o texto diz quase cheio', () => {
    expect(contextMeter(160000, 200000).alert).toBe(false)
    const m = contextMeter(172000, 200000)
    expect(m.alert).toBe(true)
    expect(m.text).toBe(`Contexto: 172${nb}mil de 200${nb}mil tokens (86%), quase cheio`)
  })
  it('janela de 1 milhão e uma casa decimal', () => {
    expect(contextMeter(250000, 1000000).tokens).toBe(`250${nb}mil de 1${nb}mi tokens`)
    expect(contextMeter(1500, 1000000).tokens.split(' de ')[0]).toBe(`1,5${nb}mil`)
  })
  it('valores extremos: acima da janela e janela zero', () => {
    expect(contextMeter(300000, 200000)).toMatchObject({ percent: 100, level: 'bad' })
    expect(contextMeter(5, 0)).toMatchObject({ percent: 0, level: 'ok' })
  })
})
