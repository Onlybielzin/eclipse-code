/**
 * O Lider estava no meio do turno quando o app caiu? Le so a cauda do transcript do
 * provedor e pega o ultimo registro com sinal (mesma regra do turnState).
 */
import { open } from 'node:fs/promises'
import type { Provider } from '@shared/domain'
import { detectTranscriptTurnState } from './turnState'

export const TAIL_BYTES = 64 * 1024

function userText(parsed: unknown): string | null {
  if (!parsed || typeof parsed !== 'object') return null
  const record = parsed as Record<string, unknown>
  if (record['type'] !== 'user') return null
  const message = record['message'] as Record<string, unknown> | undefined
  const content = message?.['content']
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return null
  const first = content[0] as Record<string, unknown> | undefined
  return first?.['type'] === 'text' && typeof first['text'] === 'string' ? first['text'] : null
}

// Registros 'user' que nao abrem turno: o usuario interrompeu (o Lider deve ficar parado),
// saida de comando local (/model) e meta. Para o turnState eles valem 'working'.
function isClaudeUserNoise(parsed: unknown): boolean {
  const text = userText(parsed)
  if (text === null) return false
  return (
    (parsed as Record<string, unknown>)['isMeta'] === true ||
    text.startsWith('[Request interrupted by user') ||
    text.startsWith('<local-command-') ||
    text.startsWith('<command-name>')
  )
}

/** Interrupcao do usuario encerra o turno (idle); o resto nao diz nada (segue procurando). */
function claudeNoiseSignal(parsed: unknown): 'idle' | null {
  return userText(parsed)?.startsWith('[Request interrupted by user') ? 'idle' : null
}

/** Sem arquivo, sem sinal ou erro de leitura = false: acordar o Lider e um turno pago. */
export async function wasTranscriptMidTurn(
  provider: Provider,
  file: string | null,
): Promise<boolean> {
  if (!file) return false
  try {
    const handle = await open(file, 'r')
    try {
      const { size } = await handle.stat()
      const start = Math.max(0, size - TAIL_BYTES)
      const buffer = Buffer.alloc(size - start)
      await handle.read(buffer, 0, buffer.length, start)
      const lines = buffer.toString('utf8').split('\n')
      // Cauda cortada no meio: a primeira linha pode estar pela metade.
      if (start > 0) lines.shift()
      for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i]?.trim()
        if (!line) continue
        let parsed: unknown
        try {
          parsed = JSON.parse(line)
        } catch {
          continue
        }
        const signal =
          provider === 'claude' && isClaudeUserNoise(parsed)
            ? claudeNoiseSignal(parsed)
            : detectTranscriptTurnState(provider, parsed)
        if (signal) return signal === 'working'
      }
      return false
    } finally {
      await handle.close()
    }
  } catch {
    return false
  }
}
