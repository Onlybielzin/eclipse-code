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
    expect(css).toMatch(/--term:\s*#07080b;/)
    expect(css).toMatch(/--panel:\s*#07080b;/)
    expect(css).toMatch(/--surface:\s*#12141a;/)
    expect(css).not.toMatch(/--head:/)
    expect(css).toMatch(/--on-ic:\s*#12141a;/)
  })

  it('usa as camadas nos seletores que vencem', () => {
    // F1: o painel (.cols > .col) carrega a camada --surface; topo e cabeçalhos ficam transparentes sobre ela.
    expect(css).toMatch(
      /\.cols > :is\(\.col, \.settings-page, \.team-page\) \{[^}]*background: var\(--surface\)/,
    )
    expect(rule('.titlebar')).toContain('background: transparent')
    expect(rule('.side-head')).toContain('background: transparent')
    expect(rule('.colhead')).toContain('background: transparent')
    expect(rule('.side-panel')).toContain('background: transparent')
    expect(rule('.mid')).toContain('background: var(--term)')
    expect(rule('.task-search-box')).toContain('background: var(--term)')
    expect(rule('.modal')).toContain('background: var(--surface)')
    expect(rule('.sub-item.sel')).toContain('background: var(--accent-soft)')
  })

  it('o ícone de revisão tem furo transparente e o xterm o fundo do terminal', () => {
    expect(css).toContain("fill-rule='evenodd'")
    expect(css).not.toContain("r='2' fill='%230f131c'")
    expect(
      readFileSync(resolve(__dirname, '../src/renderer/src/terminal/theme.ts'), 'utf8'),
    ).toContain("background: '#07080b'")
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
    expect(css.match(/--col-left-w:\s*320px/g)).toHaveLength(1)
    expect(css.match(/--col-right-w:\s*clamp\(280px, 24vw, 350px\)/g)).toHaveLength(1)
    expect(css).not.toMatch(/grid-template-columns:\s*(320|330|344|350)px/)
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

describe('cabeçalho Tarefas', () => {
  it('título e contagem não encolhem; o rótulo dos botões some numa container query antes', () => {
    expect(css).toMatch(
      /\[data-panel-id='tasks'\] \.side-headrow \.side-head \{[^}]*min-width:\s*max-content/,
    )
    expect(css).toMatch(
      /@container hd \(max-width: \d+px\) \{\s*\.hd-btn \.hd-label \{\s*display: none/,
    )
    expect(css).toMatch(/\.hd-btn \{[^}]*color: var\(--accent\)/)
  })
})

describe('F1: conflitos de cascata da moldura', () => {
  const decl = (sel: string) => rule(sel.replace(/ /g, ' '))
  it('Configurações sem projeto não força display: block', () => {
    expect(css).not.toMatch(/\.cols\.alone \{[^}]*display:\s*block/)
  })
  it('o painel lateral vence o fundo transparente herdado', () => {
    // O seletor do painel precisa pesar mais que `.col-left` (0,1,0): usa :is, não :where.
    expect(css).toMatch(
      /\.cols > :is\(\.col, \.settings-page, \.team-page\) \{[^}]*background: var\(--surface\)/,
    )
    expect(css).not.toMatch(
      /\.col-left,\s*\.col-right,\s*\.side-panel \{[^}]*background: transparent/,
    )
    expect(decl('.side-panel')).toContain('background: transparent')
  })
  it('a compactação do topo no celular vem depois da regra base', () => {
    const media = css.indexOf('.titlebar {\n    gap: 6px;')
    const bases = [...css.matchAll(/\n\.titlebar \{[^}]*(?:gap|padding)[^}]*\}/g)]
    expect(media).toBeGreaterThan(0)
    for (const m of bases) expect(m.index!).toBeLessThan(media)
  })
  it('sem coluna lateral, o espaço entre painéis visíveis fica', () => {
    expect(css).not.toMatch(/\.cols\.no-left,\s*\.cols\.no-right \{\s*gap: 0/)
    expect(css).toMatch(/\.cols\.no-left > \.col-mid/)
  })
  it('sem regra .col + .col sobrando', () => {
    expect(css.slice(css.indexOf('direção B, F1'))).not.toContain('.col + .col')
  })
  it('Parede e Time abertos usam o destaque de acento', () => {
    expect(css).toMatch(/\.top-time\[aria-pressed='true'\] \{[^}]*var\(--accent\)/)
  })
})

describe('janela de PC estreita (721 a 900 px)', () => {
  it('o modo celular vale até 720 px e as laterais encolhem entre 721 e 900 px', () => {
    const remote = readFileSync(resolve(__dirname, '../src/renderer/src/remote.ts'), 'utf8')
    expect(remote).toContain("'(max-width: 720px)'")
    expect(css).toMatch(
      /@media \(min-width: 721px\) and \(max-width: 900px\)\s*\{\s*\.cols\s*\{[^}]*--col-right-w: 192px/,
    )
    // A regra do .mobile-nav/.cols em coluna única acompanha o corte do useIsPhone.
    expect(css).toMatch(/@media \(max-width: 720px\)\s*\{\s*html,/)
  })
})

describe('cores soltas (F6)', () => {
  // O SVG em data URI não aceita var(): o hex copia o token --st-*; se o token mudar e o SVG não, falha aqui.
  it('todo hex de SVG de status é um token --st-* ou um miolo escuro conhecido', () => {
    const tokens = new Set(
      [...css.matchAll(/--st-[a-z]+:\s*(#[0-9a-f]{6})/g)].map((m) => m[1]!.toLowerCase()),
    )
    const inks = new Set(['#04211d', '#052e14', '#1f0614'])
    const used = [...css.matchAll(/data:image\/svg[^"]*"/g)]
      .flatMap((m) => [...m[0].matchAll(/%23([0-9a-f]{6})/g)])
      .map((m) => `#${m[1]}`)
    expect(used.length).toBeGreaterThan(0)
    for (const hex of used) expect(tokens.has(hex) || inks.has(hex), hex).toBe(true)
  })
  it('o azul antigo da Parede e o violeta antigo do Time não voltam', () => {
    const wall = readFileSync(resolve(__dirname, '../src/renderer/src/wall/wall.css'), 'utf8')
    expect(wall).not.toMatch(/rgb\(90 185 252/)
    expect(css).not.toMatch(/rgb\(167 139 250/)
  })
})
