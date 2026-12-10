import type { ReactNode } from 'react'

// Italico: *texto* colado nos asteriscos ("2 * 3" e "a*b" continuam texto).
const ITALIC = /^\*[^\s*](?:[^*\n]*[^\s*])?\*$/

/** Negrito, italico e codigo inline. Sem HTML cru: tudo vira elemento React, nunca innerHTML. */
function inline(text: string): ReactNode[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^\s*](?:[^*\n]*[^\s*])?\*)/g).map((part, i) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return <code key={i}>{part.slice(1, -1)}</code>
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={i}>{part.slice(2, -2)}</strong>
    }
    if (ITALIC.test(part)) return <em key={i}>{part.slice(1, -1)}</em>
    return part
  })
}

const BULLET = /^\s*[-*]\s+(.*)$/
const NUMBER = /^\s*\d+[.)]\s+(.*)$/

/** Markdown basico: paragrafo, lista (- ou 1.), codigo inline e bloco com cerca. */
export function LeaderMarkdown({ text }: { text: string }) {
  const out: ReactNode[] = []
  const lines = text.split('\n')
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    if (line.trim() === '') {
      i += 1
    } else if (line.trimStart().startsWith('```')) {
      const body: string[] = []
      i += 1
      while (i < lines.length && !lines[i]!.trimStart().startsWith('```')) body.push(lines[i++]!)
      i += 1
      out.push(
        <pre key={out.length}>
          <code>{body.join('\n')}</code>
        </pre>,
      )
    } else if (BULLET.test(line) || NUMBER.test(line)) {
      const ordered = NUMBER.test(line)
      const re = ordered ? NUMBER : BULLET
      const items: string[] = []
      while (i < lines.length && re.test(lines[i]!)) items.push(re.exec(lines[i++]!)![1]!)
      const li = items.map((t, k) => <li key={k}>{inline(t)}</li>)
      out.push(ordered ? <ol key={out.length}>{li}</ol> : <ul key={out.length}>{li}</ul>)
    } else {
      const para: string[] = []
      while (
        i < lines.length &&
        lines[i]!.trim() !== '' &&
        !lines[i]!.trimStart().startsWith('```') &&
        !BULLET.test(lines[i]!) &&
        !NUMBER.test(lines[i]!)
      ) {
        para.push(lines[i++]!)
      }
      out.push(<p key={out.length}>{inline(para.join(' '))}</p>)
    }
  }
  return <>{out}</>
}
