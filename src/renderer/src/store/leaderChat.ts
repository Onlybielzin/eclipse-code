import type { LeaderActivityEvent } from '@shared/domain'

/**
 * "Trabalhando": o ultimo 'prompt' do Lider ainda nao tem 'turn_end' depois dele.
 * A lista vem ordenada por id; sem nenhum prompt, o Lider nao esta trabalhando.
 */
export function isLeaderWorking(events: readonly LeaderActivityEvent[]): boolean {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const kind = events[i]?.payload.kind
    if (kind === 'turn_end') return false
    if (kind === 'prompt') return true
  }
  return false
}

/** Junta eventos novos a lista (ordenada por id) sem repetir o mesmo id. */
export function mergeLeaderEvents(
  list: readonly LeaderActivityEvent[],
  incoming: readonly LeaderActivityEvent[],
): LeaderActivityEvent[] {
  const seen = new Set(list.map((e) => e.id))
  const fresh = incoming.filter((e) => !seen.has(e.id) && seen.add(e.id))
  return fresh.length === 0 ? [...list] : [...list, ...fresh].sort((a, b) => a.id - b.id)
}

/** Le o arquivo e devolve o conteudo em base64. */
export async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  // Em blocos: String.fromCharCode(...bytes) estoura a pilha em arquivo grande.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}
