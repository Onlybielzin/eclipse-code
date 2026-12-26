/**
 * Compara o historico que o session/load devolve com o que o chat do Lider ja tem gravado e
 * devolve so o que falta no fim (o que aconteceu no terminal).
 *
 * Chave de comparacao: toolCallId para ferramentas (e o id do tool_use do .jsonl, igual no
 * chat e no replay) e o texto, em ordem, para mensagens. O messageId do adaptador nao serve:
 * o chat nao o guarda e o app parte o texto em pedacos (textFlushMs) que o replay nao parte.
 */
import type { ActivityPayload } from '@shared/domain'

interface Entry {
  kind: 'prompt' | 'text' | 'thought' | 'tool'
  /** toolCallId (ferramenta) ou texto normalizado. */
  key: string
  payloads: ActivityPayload[]
}

export const norm = (s: string): string => s.replace(/…$/, '').replace(/\s+/g, ' ').trim()

/** Texto truncado (…) ou ainda incompleto no banco continua casando com o inteiro. */
export function sameText(a: string, b: string): boolean {
  return a === b || (a !== '' && b !== '' && (a.startsWith(b) || b.startsWith(a)))
}

/** Junta pedacos de texto seguidos e as varias atualizacoes de uma ferramenta num item so. */
function entries(list: readonly ActivityPayload[]): Entry[] {
  const out: Entry[] = []
  const tools = new Map<string, Entry>()
  for (const p of list) {
    if (p.kind === 'error' || p.kind === 'turn_end') continue
    if (p.kind === 'tool_call' || p.kind === 'tool_result') {
      const known = tools.get(p.toolCallId)
      if (known) known.payloads.push(p)
      else {
        const entry: Entry = { kind: 'tool', key: p.toolCallId, payloads: [p] }
        tools.set(p.toolCallId, entry)
        out.push(entry)
      }
      continue
    }
    const last = out[out.length - 1]
    if (last && last.kind === p.kind && p.kind !== 'prompt') {
      last.key = norm(last.key + p.text)
      last.payloads.push(p)
    } else out.push({ kind: p.kind, key: norm(p.text), payloads: [p] })
  }
  return out
}

/**
 * Alinha o banco com o replay em ordem. Sobra no banco algo que o replay nao tem (conversa
 * compactada ou limpa)? Nao importa nada: o banco nunca perde evento e nao ha como saber onde
 * o trecho novo comecaria. Prompt sem par e tolerado (o texto do app pode diferir do .jsonl).
 */
export function newReplaySuffix(
  existing: readonly ActivityPayload[],
  replay: readonly ActivityPayload[],
): ActivityPayload[] {
  const have = entries(existing)
  const incoming = entries(replay)
  let next = 0
  for (const entry of have) {
    const at = incoming.findIndex(
      (r, i) =>
        i >= next &&
        r.kind === entry.kind &&
        (entry.kind === 'tool' ? r.key === entry.key : sameText(r.key, entry.key)),
    )
    if (at >= 0) next = at + 1
    else if (entry.kind !== 'prompt') return []
  }
  return incoming.slice(next).flatMap((e) => e.payloads)
}
