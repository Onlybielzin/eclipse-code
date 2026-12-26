import { describe, expect, it } from 'vitest'
import {
  createSessionCopier,
  findForkPoint,
  sameUserText,
  type TranscriptMessage,
} from './sessionFork'

const user = (uuid: string, content: unknown): TranscriptMessage => ({
  type: 'user',
  uuid,
  message: { role: 'user', content },
})
const assistant = (uuid: string): TranscriptMessage => ({
  type: 'assistant',
  uuid,
  message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] },
})
const toolResult = (uuid: string): TranscriptMessage =>
  user(uuid, [{ type: 'tool_result', tool_use_id: 't', content: 'saída' }])

describe('sameUserText', () => {
  it('igual depois do norm; prefixo só quando o texto do banco termina em …', () => {
    expect(sameUserText('sim', 'sim')).toBe(true)
    expect(sameUserText('a  b', 'a b')).toBe(true)
    expect(sameUserText('sim', 'simplifique isso')).toBe(false)
    expect(sameUserText('simplifique isso', 'sim')).toBe(false)
    expect(sameUserText('simplif…', 'simplifique isso')).toBe(true)
    expect(sameUserText('sim…', 'simplifique isso')).toBe(true)
    expect(sameUserText('xyz…', 'simplifique isso')).toBe(false)
  })
})

describe('findForkPoint', () => {
  const transcript = [
    user('u1', 'primeira'),
    assistant('a1'),
    user('u2', [
      { type: 'text', text: 'segunda   mensagem' },
      { type: 'text', text: 'Anexos: x' },
    ]),
    assistant('a2'),
    toolResult('r1'),
    user('u3', 'continua'),
    assistant('a3'),
    user('u4', 'continua'),
    assistant('a4'),
  ]

  it('devolve o uuid da mensagem imediatamente anterior', () => {
    expect(findForkPoint(transcript, 'segunda mensagem', 0)).toBe('a1')
    // content em lista: só o primeiro bloco de texto vale.
    expect(() => findForkPoint(transcript, 'Anexos: x', 0)).toThrowError(
      expect.objectContaining({ details: { reason: 'rewind_not_found' } }) as Error,
    )
  })

  it('texto repetido: conta os iguais ativos que vieram depois, a contar do fim', () => {
    expect(findForkPoint(transcript, 'continua', 0)).toBe('a3')
    expect(findForkPoint(transcript, 'continua', 1)).toBe('r1')
  })

  it('tolera o texto truncado com reticências no banco', () => {
    expect(findForkPoint(transcript, 'segunda mens…', 0)).toBe('a1')
  })

  it('"sim" não casa com "simplifique isso"', () => {
    const t = [user('u1', 'oi'), assistant('a1'), user('u2', 'simplifique isso'), assistant('a2')]
    expect(() => findForkPoint(t, 'sim', 0)).toThrowError(
      expect.objectContaining({ details: { reason: 'rewind_not_found' } }) as Error,
    )
    expect(findForkPoint(t, 'simplifique isso', 0)).toBe('a1')
  })

  it('tool result não conta como mensagem do usuário', () => {
    expect(() => findForkPoint(transcript, 'saída', 0)).toThrowError(
      expect.objectContaining({ details: { reason: 'rewind_not_found' } }) as Error,
    )
  })

  it('primeira mensagem e sem par recusam com reason estável', () => {
    expect(() => findForkPoint(transcript, 'primeira', 0)).toThrowError(
      expect.objectContaining({
        code: 'invalid_input',
        details: { reason: 'rewind_first_message' },
      }) as Error,
    )
    expect(() => findForkPoint(transcript, 'não existe', 0)).toThrowError(
      expect.objectContaining({
        code: 'unavailable',
        details: { reason: 'rewind_not_found' },
      }) as Error,
    )
    expect(() => findForkPoint(transcript, 'continua', 2)).toThrowError(
      expect.objectContaining({ details: { reason: 'rewind_not_found' } }) as Error,
    )
  })
})

describe('createSessionCopier', () => {
  it('acha o SDK do adaptador e lê uma conversa que não existe sem erro', async () => {
    const copier = createSessionCopier()
    expect(await copier.messages('00000000-0000-4000-8000-000000000000', '/tmp')).toEqual([])
  })
})
