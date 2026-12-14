import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(resolve(__dirname, '../src/renderer/src/styles.css'), 'utf8')

const rule = (sel: string): string => {
  const all = [
    ...css.matchAll(new RegExp(`(?:^|\\n)${sel.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`, 'g')),
  ]
  // A última regra com o mesmo seletor é a que vence na cascata.
  return all.at(-1)?.[1] ?? ''
}

describe('opção 1: fundos em camadas', () => {
  it('define os tokens de camada', () => {
    expect(css).toMatch(/--term:\s*#07090e;/)
    expect(css).toMatch(/--panel:\s*#07080b;/)
    expect(css).toMatch(/--surface:\s*#12141a;/)
    expect(css).not.toMatch(/--head:/)
    expect(css).toMatch(/--on-ic:\s*#12141a;/)
  })

  it('usa as camadas nos seletores que vencem', () => {
    expect(rule('.titlebar')).toContain('background: var(--surface)')
    expect(rule('.side-head')).toContain('background: var(--surface)')
    expect(rule('.colhead')).toContain('background: var(--surface)')
    expect(rule('.side-panel')).toContain('background: var(--panel)')
    expect(rule('.col-left')).toContain('background: var(--panel)')
    expect(rule('.col-right')).toContain('background: var(--panel)')
    expect(rule('.mid')).toContain('background: var(--term)')
    expect(rule('.task-search-box')).toContain('background: var(--term)')
    expect(rule('.modal')).toContain('background: var(--raised)')
    expect(rule('.sub-item.sel')).toContain('background: var(--raised)')
  })

  it('o ícone de revisão tem furo transparente e o xterm o fundo do terminal', () => {
    expect(css).toContain("fill-rule='evenodd'")
    expect(css).not.toContain("r='2' fill='%230f131c'")
    expect(
      readFileSync(resolve(__dirname, '../src/renderer/src/terminal/createXterm.ts'), 'utf8'),
    ).toContain("background: '#07090e'")
  })
})

describe('design C: tokens e movimento', () => {
  it('cada status tem um desenho próprio (não só cor)', () => {
    // Seletores .st-*/.ts-* no mesmo bloco dividem o SVG de propósito; blocos diferentes não.
    const re =
      /((?:\.(?:st|ts)-[a-z]+,\s*)*\.(?:st|ts)-[a-z]+)\s*\{[^}]*url\("data:image\/svg\+xml,([^"]+)"\)/g
    const svgs = [...css.matchAll(re)].map((m) => m[2])
    expect(svgs.length).toBeGreaterThanOrEqual(8)
    expect(new Set(svgs).size).toBe(svgs.length)
  })

  it('desliga animação e transição com prefers-reduced-motion', () => {
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*\*/)
  })
})

describe('blocos móveis (CSS lido como texto; o visual não é verificado no jsdom)', () => {
  const settings = readFileSync(
    resolve(__dirname, '../src/renderer/src/components/settings.css'),
    'utf8',
  )
  const team = readFileSync(resolve(__dirname, '../src/renderer/src/components/team.css'), 'utf8')

  it('Configurações e Time escondem as colunas sem Tarefas, não a esquerda', () => {
    expect(settings).toContain('.cols.settings-open > .col:not(.has-tasks)')
    expect(team).toContain('.cols.team-open > .col:not(.has-tasks)')
    expect(settings + team).not.toContain(':not(.col-left)')
    expect(rule('.cols.tasks-right > .settings-page,\n.cols.tasks-right > .team-page')).toContain(
      'grid-column: 1 / 3',
    )
  })

  it('colunas e páginas ficam na linha 1 do grid (Tarefas na direita não empurra a página)', () => {
    expect(rule('.cols > .col,\n.cols > .settings-page,\n.cols > .team-page')).toContain(
      'grid-row: 1',
    )
  })

  it('no celular só o bloco Seguindo some da coluna de Tarefas', () => {
    expect(css).toContain(".col-left [data-testid='panel-running']")
    expect(css).not.toContain('.col-left .side-panel:not(.grow)')
  })

  it('larguras das colunas vêm de variáveis definidas uma vez', () => {
    expect(css.match(/--col-left-w:\s*304px/g)).toHaveLength(1)
    expect(css.match(/--col-right-w:\s*344px/g)).toHaveLength(1)
    expect(css).not.toMatch(/grid-template-columns:\s*(304|330|344)px/)
  })

  it('Cérebro mostra o conteúdo inteiro, sem limite de 220 px', () => {
    const brain = readFileSync(resolve(__dirname, '../src/renderer/src/brain/brain.css'), 'utf8')
    expect(brain).toMatch(/\.brain-panel > \.side-body\s*\{[^}]*max-height:\s*none/)
  })

  it('F0: sem cor solta fora de :root e sem --blue em uso', () => {
    const team = readFileSync(resolve(__dirname, '../src/renderer/src/components/team.css'), 'utf8')
    const body = css.slice(css.indexOf('\n}\n', css.indexOf(':root')))
    for (const src of [body, team]) {
      expect(src).not.toMatch(/#b4b2ff|rgb\(180 178 255|#2b2a6b|#222633|#ff808033|#fff5|#fffd/i)
      expect(src).not.toMatch(/var\(--blue(-soft)?\)/)
    }
    expect(body).not.toContain('90,185,252')
  })

  it('F0: botão dividido Agente vence a regra do botão base e há um bloco reduced-motion', () => {
    expect(css).toContain('.add-agent .add-agent-main {')
    expect(css).toContain('.add-agent .add-agent-arrow {')
    expect(css).not.toContain('animation-iteration-count: 1 !important')
  })
})
