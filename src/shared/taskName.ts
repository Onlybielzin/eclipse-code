import { MAX_TASK_NAME_CHARS } from './schemas'

/** Nome da tarefa a partir do texto: corta no último espaço dentro do limite; sem espaço, corta seco. */
export function truncateAtWord(text: string, max: number = MAX_TASK_NAME_CHARS): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  // Se o próximo caractere já é espaço, o corte caiu entre palavras.
  if (/\s/.test(text.charAt(max))) return cut.trimEnd()
  const space = cut.search(/\s\S*$/)
  return space > 0 ? cut.slice(0, space).trimEnd() : cut
}
