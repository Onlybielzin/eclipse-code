import type { ReactNode } from 'react'

// Italico: *texto* colado nos asteriscos ("2 * 3" e "a*b" continuam texto).
const ITALIC = /^\*[^\s*](?:[^*\n]*[^\s*])?\*$/

const LINK = /^\[([^\]]+)\]\(([^)\s]+)\)$/
const SAFE_HREF = /^(?:https?:\/\/|mailto:)/i
const BARE_URL = /^https?:\/\/\S+$/i

/** Tira ".,;:!?" do fim; tira ")" do fim só se sobra ")" sem "(" par. */
function trimUrl(raw: string): string {
  let url = raw
  for (;;) {
    const next = /[.,;:!?]$/.test(url)
      ? url.slice(0, -1)
      : url.endsWith(')') && url.split(')').length > url.split('(').length
        ? url.slice(0, -1)
        : url
    if (next === url) return url
    url = next
  }
}

/** Negrito, italico, codigo e link inline. Sem HTML cru: tudo vira elemento React, nunca innerHTML.
 *  Com links:false o link sai como texto (dentro de button nao cabe <a>). */
function inline(text: string, { links = true } = {}): ReactNode[] {
  const parts = text.split(
    /(`[^`]+`|\*\*[^*]+\*\*|\*[^\s*](?:[^*\n]*[^\s*])?\*|\[[^\]]+\]\([^)\s]+\)|https?:\/\/[^\s<>]+)/g,
  )
  return parts.map((part, i) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return <code key={i}>{part.slice(1, -1)}</code>
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={i}>{part.slice(2, -2)}</strong>
    }
    if (ITALIC.test(part)) return <em key={i}>{part.slice(1, -1)}</em>
    const link = LINK.exec(part)
    if (link) {
      if (!links) return <span key={i}>{inline(link[1]!, { links: false })}</span>
      if (!SAFE_HREF.test(link[2]!)) return part
      return (
        <a key={i} href={link[2]} target="_blank" rel="noreferrer">
          {inline(link[1]!, { links: false })}
        </a>
      )
    }
    if (BARE_URL.test(part)) {
      // Pontuação final da frase não faz parte da URL.
      const url = trimUrl(part)
      if (!links) return part
      return (
        <span key={i}>
          <a href={url} target="_blank" rel="noreferrer">
            {url}
          </a>
          {part.slice(url.length)}
        </span>
      )
    }
    return part
  })
}

/** Só o markdown inline: serve onde só cabe conteúdo de frase (ex.: dentro de button). */
export const MarkdownInline = ({ text }: { text: string }) => <>{inline(text, { links: false })}</>

const BULLET = /^\s*[-*]\s+(.*)$/
const NUMBER = /^\s*\d+[.)]\s+(.*)$/
// Tabela GFM: linha com | seguida da linha de separacao (|---|:--:|).
const TABLE_ROW = /^\s*\|.*\|\s*$/
const TABLE_SEP = /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/

const cells = (row: string): string[] =>
  row
    .trim()
    .slice(1, -1)
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replaceAll('\\|', '|'))

const isTableStart = (lines: string[], i: number): boolean =>
  TABLE_ROW.test(lines[i]!) && TABLE_SEP.test(lines[i + 1] ?? '')

/** Markdown basico: paragrafo, lista (- ou 1.), tabela, codigo inline e bloco com cerca. */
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
    } else if (isTableStart(lines, i)) {
      const head = cells(line)
      const rows: string[][] = []
      i += 2
      while (i < lines.length && TABLE_ROW.test(lines[i]!)) rows.push(cells(lines[i++]!))
      out.push(
        <div className="lc-table" key={out.length}>
          <table>
            <thead>
              <tr>
                {head.map((c, k) => (
                  <th key={k}>{inline(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, k) => (
                <tr key={k}>
                  {head.map((_, j) => (
                    <td key={j}>{inline(r[j] ?? '')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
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
        !isTableStart(lines, i) &&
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
