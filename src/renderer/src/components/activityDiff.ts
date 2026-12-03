export interface DiffLine {
  kind: 'context' | 'add' | 'del'
  text: string
}

export interface FileDiff {
  lines: DiffLine[]
  added: number
  removed: number
}

/** Linhas iguais de contexto antes e depois do trecho que mudou. */
const CONTEXT = 2

function splitLines(text: string): string[] {
  if (text === '') return []
  const lines = text.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

/**
 * Diff simples por linhas, sem dependência: corta o prefixo e o sufixo iguais e trata o miolo
 * como removido (old) e adicionado (new). Sem número de linha, o ACP não manda.
 * shortcut: não acha linhas iguais dentro do miolo; edições distantes viram um bloco só.
 */
export function diffText(oldText: string | null, newText: string): FileDiff {
  const oldLines = oldText === null ? [] : splitLines(oldText)
  const newLines = splitLines(newText)
  let start = 0
  const max = Math.min(oldLines.length, newLines.length)
  while (start < max && oldLines[start] === newLines[start]) start++
  let end = 0
  while (
    end < max - start &&
    oldLines[oldLines.length - 1 - end] === newLines[newLines.length - 1 - end]
  ) {
    end++
  }
  if (start === oldLines.length && start === newLines.length) return { lines: [], added: 0, removed: 0 }
  const removed = oldLines.slice(start, oldLines.length - end)
  const added = newLines.slice(start, newLines.length - end)
  const before = oldLines.slice(Math.max(0, start - CONTEXT), start)
  const after = oldLines.slice(oldLines.length - end, oldLines.length - end + CONTEXT)
  const lines: DiffLine[] = [
    ...before.map((text) => ({ kind: 'context' as const, text })),
    ...removed.map((text) => ({ kind: 'del' as const, text })),
    ...added.map((text) => ({ kind: 'add' as const, text })),
    ...after.map((text) => ({ kind: 'context' as const, text })),
  ]
  return { lines, added: added.length, removed: removed.length }
}
