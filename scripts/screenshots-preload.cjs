// Preload so das capturas do README: expoe window.eclipse com dados FALSOS (projeto
// "loja-exemplo"). Nao le o SQLite nem nenhuma pasta do usuario. A cena vem do hash da URL.
const scene = globalThis.location.hash.slice(1)
const now = Date.now()
// Cenas 'chat' e 'extremo' (break-ui) usam a conversa falsa do Líder; 'extremo' acrescenta o pior caso.
const isChat = scene === 'chat' || scene === 'extremo' || scene === 'chatmisto'
const min = (n) => now - n * 60_000
const P = 'p1'

const project = {
  id: P,
  // break-ui: cena 'extremo' usa um nome de 60 letras.
  name:
    scene === 'extremo'
      ? 'loja-exemplo-com-um-nome-de-projeto-muito-comprido-de-sessenta'
      : 'loja-exemplo',
  rootPath: '/home/dev/loja-exemplo',
  textColor: null,
  bgColor: null,
  createdAt: min(900),
  updatedAt: min(900),
}
const role = (id, name, extra = {}) => ({
  id,
  projectId: P,
  name,
  description: '',
  provider: 'claude',
  model: 'sonnet',
  promptTemplate:
    'Você é o {{role}} do projeto. Leia o pedido, faça só o que foi pedido e entregue com um resumo curto.',
  access: 'no_commit',
  isLead: false,
  createdAt: min(900),
  updatedAt: min(900),
  ...extra,
})
const roles = [
  role('lead', 'Líder', { model: 'opus', isLead: true, access: 'full' }),
  role('dev', 'Dev'),
  role('rev', 'Revisor', { provider: 'codex', model: null, access: 'read_only' }),
]
// break-ui (cena 'extremo'): 20 papéis, um com nome enorme e um com prompt de 5000 letras.
if (scene === 'extremo') {
  roles[1].promptTemplate = 'Escreva testes antes do código. '.repeat(160).slice(0, 5000)
  for (let i = 0; i < 17; i += 1)
    roles.push(
      role(
        `x${i}`,
        i === 0
          ? 'Especialista em migração de relatórios de vendas para a API versão dois'.repeat(2)
          : `Agente ${i}`,
      ),
    )
}
const task = (id, title, workflowStatus, extra = {}) => ({
  id,
  projectId: P,
  contextId: `ctx-${id}`,
  title,
  name: title,
  description: '',
  kind: 'team',
  worktreePath: `/home/dev/.eclipse/worktrees/${id}`,
  branch: `feat/${id}`,
  baseBranch: 'main',
  leadRoleId: 'lead',
  soloProvider: null,
  status: 'open',
  workflowStatus,
  createdAt: min(300),
  updatedAt: min(5),
  archivedAt: null,
  ...extra,
})
function wallTask(id, title, workflowStatus, branch, ago, extra = {}) {
  return {
    id,
    projectId: P,
    projectName: 'loja-exemplo',
    title,
    workflowStatus,
    branch,
    updatedAt: min(ago),
    members: [],
    linesAdded: 0,
    linesRemoved: 0,
    lastFile: null,
    lastLines: [],
    openQuestions: 0,
    ...extra,
  }
}

const tasks = [
  task('busca-categoria', 'Adicionar busca por categoria', 'em_andamento', { updatedAt: min(1) }),
  task('total-carrinho', 'Corrigir total do carrinho', 'pergunta', { updatedAt: min(3) }),
  task('pagina-pedidos', 'Página de pedidos', 'a_fazer', { updatedAt: min(40) }),
  task('frete-cep', 'Calcular frete por CEP', 'em_revisao', { updatedAt: min(25) }),
  task('layout-produto', 'Novo layout da página de produto', 'lancado', {
    status: 'archived',
    archivedAt: min(120),
    updatedAt: min(120),
  }),
]
// Cenas 'tarefas69' e 'tarefas128': só enchem a lista para medir o cabeçalho Tarefas com 2 e 3 dígitos.
const manyTasks = /^tarefas(\d+)$/.exec(scene)
if (manyTasks) {
  const total = Number(manyTasks[1])
  for (let i = tasks.length; i < total; i += 1)
    tasks.push(task(`t${i}`, `Tarefa de exemplo ${i + 1}`, 'a_fazer', { updatedAt: min(60 + i) }))
}
const sub = (id, taskId, roleId, title, state, extra = {}) => ({
  id,
  taskId,
  roleId,
  title,
  instructions: 'Siga o critério de pronto da tarefa.',
  state,
  statusMessage: null,
  failureCode: null,
  referenceTaskIds: [],
  sessionId: `sess-${id}`,
  createdAt: min(60),
  updatedAt: min(2),
  finishedAt: null,
  ...extra,
})
const subtasks = [
  sub('s1', 'busca-categoria', 'dev', 'Filtro por categoria em search.ts', 'completed', {
    finishedAt: min(20),
  }),
  sub('s2', 'busca-categoria', 'dev', 'Campo de categoria na tela de busca', 'working'),
  sub('s3', 'busca-categoria', 'rev', 'Revisar o filtro por categoria', 'working'),
  sub('s4', 'total-carrinho', 'dev', 'Somar o frete no total do carrinho', 'input_required'),
  sub('s5', 'frete-cep', 'dev', 'Cálculo de frete por faixa de CEP', 'completed', {
    finishedAt: min(35),
  }),
  sub('s6', 'frete-cep', 'rev', 'Revisar o cálculo de frete', 'completed', { finishedAt: min(26) }),
]
if (isChat) {
  subtasks.push(
    sub('s7', 'busca-categoria', 'rev', 'Documentar o filtro por categoria no README', 'submitted'),
  )
}
if (scene === 'extremo') {
  const longTitle =
    'Migrar a leitura do carrinho para o novo serviço de preços, mantendo o cálculo de frete por faixa de CEP e o desconto de cupom '
      .repeat(2)
      .slice(0, 200)
  for (let i = 0; i < 28; i += 1)
    subtasks.push(
      sub(
        `x${i}`,
        'busca-categoria',
        i % 2 ? 'rev' : 'dev',
        i === 0 ? longTitle : `Parte extra ${i}`,
        ['working', 'completed', 'submitted', 'failed'][i % 4],
        {
          statusMessage:
            i === 1
              ? 'Editando ' +
                'src/busca/componentes/campo/CampoDeCategoriaComNomeMuitoLongo'.repeat(2) +
                '.tsx'
              : null,
        },
      ),
    )
}
const delivery = (summary, files, tests) => ({
  state: 'completed',
  summary,
  files,
  tests,
  questions: [],
})
const artifacts = [
  {
    id: 'a1',
    taskId: 'busca-categoria',
    subtaskId: 's1',
    sessionId: 'sess-s1',
    turnId: 'turn1',
    format: 'structured',
    parts: [],
    createdAt: min(20),
    delivery: delivery(
      'O filtro por categoria agora aceita uma ou várias categorias e mantém a ordenação por relevância. A busca sem categoria continua igual.',
      [
        { path: 'src/busca/search.ts', change: 'modified' },
        { path: 'src/busca/categorias.ts', change: 'added' },
        { path: 'src/busca/search.test.ts', change: 'modified' },
      ],
      [
        { command: 'pnpm test src/busca', result: '14 testes passaram', passed: true },
        { command: 'pnpm typecheck', result: 'sem erros', passed: true },
      ],
    ),
  },
]
const act = (seq, payload) => ({
  seq,
  sessionId: 'sess-s2',
  subtaskId: 's2',
  turnId: 'turn1',
  at: min(12) + seq * 20_000,
  payload,
})
const activity = [
  act(1, {
    kind: 'prompt',
    text: 'Adicione o campo de categoria na tela de busca e ligue ao filtro de search.ts.',
  }),
  act(2, {
    kind: 'tool_call',
    toolCallId: 'c1',
    title: 'Ler src/telas/Busca.tsx',
    toolKind: 'read',
    status: 'completed',
    input: null,
  }),
  act(3, {
    kind: 'text',
    text: 'A tela já tem o campo de texto. Vou incluir um seletor de categoria ao lado.',
  }),
  act(4, {
    kind: 'tool_call',
    toolCallId: 'c2',
    title: 'Editar src/telas/Busca.tsx',
    toolKind: 'edit',
    status: 'completed',
    input: null,
  }),
  act(5, {
    kind: 'tool_call',
    toolCallId: 'c3',
    title: 'Rodar pnpm test src/telas',
    toolKind: 'execute',
    status: 'in_progress',
    input: null,
  }),
]
const questions =
  scene === 'pergunta' || (isChat && scene !== 'chatmisto')
    ? [
        {
          id: 'q1',
          taskId: isChat ? 'busca-categoria' : 'total-carrinho',
          subtaskId: null,
          status: 'open',
          answers: null,
          createdAt: min(3),
          answeredAt: null,
          items: [
            {
              id: 'i1',
              multiSelect: false,
              allowFreeText: false,
              prompt:
                'O frete entra no desconto do cupom? Isso muda o total de todos os pedidos com cupom.',
              options: [
                {
                  id: 'o1',
                  label: 'Não, o cupom vale só para os produtos',
                  description: 'Custo: o cliente paga o frete cheio.',
                },
                {
                  id: 'o2',
                  label: 'Sim, o cupom vale para o total com frete',
                  description: 'Custo: a loja perde margem no frete.',
                },
                {
                  id: 'o3',
                  label: 'Só em cupons de frete grátis',
                  description: 'Custo: uma regra a mais para manter.',
                },
              ],
            },
          ],
        },
      ]
    : []

// Conversa falsa do Lider ACP (cena "chat"): mensagens, cartoes de subtarefa e pergunta aberta.
let leaderId = 0
const lev = (ago, payload) => ({
  id: ++leaderId,
  taskId: 'busca-categoria',
  sessionId: 'lead-busca-categoria',
  turnId: `lt${Math.floor(leaderId / 4)}`,
  at: min(ago),
  payload,
})
const mcpCall = (ago, n, name, input, output) => [
  lev(ago, {
    kind: 'tool_call',
    toolCallId: `m${n}`,
    title: `mcp__eclipse__${name}`,
    toolKind: 'other',
    status: 'completed',
    input,
  }),
  lev(ago, { kind: 'tool_result', toolCallId: `m${n}`, status: 'completed', output }),
]
const leaderActivity = isChat
  ? [
      lev(62, {
        kind: 'prompt',
        text: 'Quero filtrar a busca por categoria, com várias categorias ao mesmo tempo e sem mudar a ordenação por relevância.',
      }),
      lev(61, {
        kind: 'text',
        text: 'Li `src/busca/search.ts` e a tela de busca. O plano tem **4 partes**: o filtro, o campo na tela, a revisão e a documentação.',
      }),
      ...mcpCall(
        60,
        1,
        'subtarefa_criar',
        null,
        JSON.stringify({ id: 's1', papel: 'Dev', titulo: 'Filtro por categoria em search.ts' }),
      ),
      ...mcpCall(
        60,
        2,
        'subtarefa_criar',
        null,
        JSON.stringify({ id: 's2', papel: 'Dev', titulo: 'Campo de categoria na tela de busca' }),
      ),
      ...mcpCall(
        59,
        3,
        'subtarefa_criar',
        null,
        JSON.stringify({ id: 's3', papel: 'Revisor', titulo: 'Revisar o filtro por categoria' }),
      ),
      ...mcpCall(
        59,
        4,
        'subtarefa_criar',
        null,
        JSON.stringify({
          id: 's7',
          papel: 'Revisor',
          titulo: 'Documentar o filtro por categoria no README',
        }),
      ),
      lev(40, {
        kind: 'prompt',
        text: 'Pode seguir. Mantenha os testes atuais.',
      }),
      lev(21, {
        kind: 'text',
        text: 'O Dev entregou o filtro: 3 arquivos mudados, 14 testes passando.\n\n```ts\nexport function porCategoria(itens: Item[], categorias: string[]) {\n  return itens.filter((i) => categorias.includes(i.categoria))\n}\n```\n\nFalta uma decisão sua para liberar a tela.',
      }),
      ...(scene === 'extremo'
        ? [
            lev(30, {
              kind: 'text',
              text:
                'Linha sem quebra: ' +
                'x'.repeat(400) +
                '\n\n```\n' +
                'const resultado = calcularTotalDoCarrinhoComFreteDescontoECupomParaTodosOsPedidos(pedido, cupom, frete, regras, opcoes)\n```\n\n' +
                'Texto longo. '.repeat(250),
            }),
            lev(29, {
              kind: 'prompt',
              text: 'Mensagem enorme do usuário sem quebra: ' + 'y'.repeat(600),
            }),
          ]
        : []),
      ...mcpCall(
        20,
        5,
        'subtarefas_esperar',
        null,
        JSON.stringify({ subtarefas: [{ estado: 'pronto' }] }),
      ),
      lev(2, { kind: 'turn_end', stopReason: 'end_turn', error: null }),
    ]
  : []

const C = '\x1b[38;5;75m',
  G = '\x1b[32m',
  D = '\x1b[90m',
  B = '\x1b[1m',
  R = '\x1b[0m'
const leaderText = (lines) => lines.join('\r\n')
const scrollbacks = {
  'busca-categoria': leaderText([
    `${D}~/loja-exemplo (feat/busca-categoria)${R}`,
    `${C}${B}Líder${R} Li a tarefa e o código de src/busca. Plano:`,
    `  1. Filtro por categoria em search.ts  ${G}(Dev, pronto)${R}`,
    `  2. Campo de categoria na tela de busca  (Dev, em andamento)`,
    `  3. Revisão do filtro  (Revisor, em andamento)`,
    '',
    `${C}${B}Líder${R} O Dev entregou o filtro com 14 testes passando.`,
    `  O Revisor confere agora. Aviso quando as duas subtarefas terminarem.`,
    '',
    `${D}> ${R}`,
  ]),
  'total-carrinho': leaderText([
    `${D}~/loja-exemplo (feat/total-carrinho)${R}`,
    `${C}${B}Líder${R} O total do carrinho ignora o frete quando há cupom.`,
    `  A causa está em src/carrinho/total.ts, na ordem do desconto.`,
    '',
    `${C}${B}Líder${R} Antes de corrigir, preciso de uma decisão sua.`,
    `  A pergunta está embaixo do terminal.`,
    '',
    `${D}> ${R}`,
  ]),
}

// Terminais da aba Terminal (so na tarefa busca-categoria; as outras ficam vazias, para o estado vazio).
const terminals = [
  {
    id: 'tt1',
    taskId: 'busca-categoria',
    title: 'Shell',
    command: null,
    shortcutId: null,
    status: 'running',
    exitCode: null,
    ptyId: 'pty-tt1',
    createdAt: min(30),
  },
  {
    id: 'tt2',
    taskId: 'busca-categoria',
    title: 'Testes',
    command: 'pnpm test',
    shortcutId: 'sc1',
    status: 'exited',
    exitCode: 1,
    ptyId: 'pty-tt2',
    createdAt: min(20),
  },
]
const ANSI = (n) => `\x1b[${n}m`
const termScroll = {
  'pty-tt1': [
    `${ANSI(32)}dev@loja${ANSI(0)}:${ANSI(34)}~/loja-exemplo${ANSI(0)}$ git status -sb`,
    `## feat/busca-categoria...origin/main [ahead 2]`,
    ` ${ANSI(33)}M${ANSI(0)} src/busca/search.ts`,
    `${ANSI(31)}??${ANSI(0)} src/busca/categorias.ts`,
    `${ANSI(32)}dev@loja${ANSI(0)}:${ANSI(34)}~/loja-exemplo${ANSI(0)}$ ls --color`,
    `${ANSI(34)}src${ANSI(0)}  ${ANSI(34)}tests${ANSI(0)}  package.json  ${ANSI(36)}README.md${ANSI(0)}  ${ANSI(35)}logo.png${ANSI(0)}  ${ANSI(90)}.gitignore (cinza)${ANSI(0)}`,
    `${ANSI(32)}dev@loja${ANSI(0)}:${ANSI(34)}~/loja-exemplo${ANSI(0)}$ `,
  ].join('\r\n'),
  'pty-tt2': [
    `$ pnpm test`,
    ` ${ANSI(32)}PASS${ANSI(0)}  src/busca/search.test.ts`,
    ` ${ANSI(31)}FAIL${ANSI(0)}  src/busca/categorias.test.ts`,
    `${ANSI(90)}  esperado 3, recebido 2 (linha cinza)${ANSI(0)}`,
    ...(scene === 'extremo' ? ['x'.repeat(2000)] : []),
  ].join('\r\n'),
}
// Revisao: tres arquivos mudados; o diff de search.ts e comprido. Em 'extremo', um diff de 3000 linhas e uma linha de 2000 letras.
const reviewFiles = [
  { path: 'src/busca/search.ts', oldPath: null, status: 'M', added: 18, removed: 4, binary: false },
  {
    path: 'src/busca/categorias.ts',
    oldPath: null,
    status: 'A',
    added: 42,
    removed: 0,
    binary: false,
  },
  {
    path: 'src/busca/search.test.ts',
    oldPath: null,
    status: 'M',
    added: 31,
    removed: 2,
    binary: false,
  },
  { path: 'public/banner.png', oldPath: null, status: 'M', added: 0, removed: 0, binary: true },
  {
    path: 'src/busca/componentes/campo/CampoDeCategoriaComNomeMuitoLongoQueNaoCabeNaColuna/index.tsx',
    oldPath: null,
    status: 'A',
    added: 3000,
    removed: 0,
    binary: false,
  },
]
const diffLines = (path) => {
  if (path.includes('CampoDeCategoria')) {
    const lines = [{ kind: 'hunk', oldNo: null, newNo: null, text: '@@ -0,0 +1,3000 @@' }]
    for (let i = 1; i <= 3000; i += 1)
      lines.push({
        kind: 'add',
        oldNo: null,
        newNo: i,
        text: i === 2 ? 'const longa = "' + 'x'.repeat(2000) + '"' : `const linha${i} = ${i}`,
      })
    return lines
  }
  return [
    {
      kind: 'hunk',
      oldNo: null,
      newNo: null,
      text: '@@ -12,8 +12,22 @@ export function buscar(termo: string) {',
    },
    { kind: 'ctx', oldNo: 12, newNo: 12, text: '  const itens = carregar()' },
    {
      kind: 'del',
      oldNo: 13,
      newNo: null,
      text: '  return itens.filter((i) => i.nome.includes(termo))',
    },
    {
      kind: 'add',
      oldNo: null,
      newNo: 13,
      text: '  const porNome = itens.filter((i) => i.nome.includes(termo))',
    },
    {
      kind: 'add',
      oldNo: null,
      newNo: 14,
      text: '  return porCategoria(porNome, categoriasDaTela())',
    },
    { kind: 'ctx', oldNo: 14, newNo: 15, text: '}' },
  ]
}

const listeners = new Map()
const handlers = {
  'app.info': () => ({
    version: '0.2.0',
    appId: 'app.eclipsecode.next',
    userDataPath: '/home/dev/.config/eclipse-code',
    platform: 'linux',
    electron: '41',
  }),
  'app.whatsNew': () =>
    scene === 'novidades'
      ? {
          version: '0.2.0',
          notes: [
            '- A pergunta do Líder aparece embaixo do terminal, com as opções e o custo de cada uma.',
            '- A lista de tarefas ganhou filtros por status e um seletor de projeto.',
            '- O app baixa a versão nova sozinho e só reinicia quando você clica.',
          ].join('\n'),
        }
      : null,
  'app.whatsNewSeen': () => undefined,
  'update.state': () =>
    // O fundo do modal borra o topo; por isso o botao "Fechar e instalar" fica fora desta cena.
    ({ status: 'idle', version: null }),
  'update.install': () => undefined,
  'projects.list': () => (scene === 'zero' ? [] : [project]),
  'projects.branches': () => ({
    defaultBranch: 'main',
    branches: ['main', 'develop', 'feat/checkout'],
  }),
  'projects.summary': () => ({
    homeDir: '/home/dev',
    projects: [{ projectId: P, openTasks: 4, needsYou: 1 }],
  }),
  'remote.get': () => ({
    enabled: true,
    port: 7788,
    token: 'tok-falso-0000',
    pairUrlPath: '/pair/falso',
    running: true,
    error: null,
    ntfyEnabled: true,
    ntfyServer: 'https://ntfy.sh',
    ntfyTopic: 'eclipse-exemplo',
    ntfyTokenSet: false,
    publicUrl: 'https://meu-pc.exemplo.ts.net',
  }),
  // Só na cena 'extremo': status personalizado com nome de 40 letras (limite do main). Nas outras, o app usa os padrões.
  ...(scene === 'extremo'
    ? {
        'taskStatuses.list': () =>
          ['a_fazer', 'em_andamento', 'pergunta', 'em_revisao', 'em_espera', 'lancado']
            .map((id, i) => ({
              id,
              builtin: true,
              name: id.replace(/_/g, ' '),
              defaultName: id.replace(/_/g, ' '),
              color: i === 2 ? '#2dd4bf' : null,
              taskCount: 0,
              selectable: true,
              behavior: null,
              archives: false,
            }))
            .concat([
              {
                id: 'c-1',
                builtin: false,
                name: 'Aguardando aprovação do cliente e do jurídico'.slice(0, 40),
                defaultName: null,
                color: '#f2b84b',
                taskCount: 1,
                selectable: true,
                behavior: 'standby',
                archives: false,
              },
            ]),
      }
    : {}),
  'settings.get': () => ({
    maxLiveAgents: 6,
    maxLiveMembersPerTask: 3,
    idleStandbyHours: 12,
    releasedDoneHours: 24,
    leaderMode: 'chat',
  }),
  'wall.snapshot': () => ({
    at: now,
    workingAgents: 3,
    maxLiveAgents: 6,
    doneToday: 4,
    inReview: 1,
    openQuestions: 1,
    tasks: [
      wallTask('t1', 'Adicionar busca por categoria', 'em_andamento', 'feat/busca-categoria', 1, {
        members: [
          {
            subtaskId: 's2',
            role: 'Dev',
            title: 'Campo de categoria na tela de busca',
            state: 'working',
          },
          {
            subtaskId: 's3',
            role: 'Revisor',
            title: 'Revisar o filtro por categoria',
            state: 'working',
          },
        ],
        linesAdded: 184,
        linesRemoved: 22,
        lastFile: 'src/busca/CampoCategoria.tsx',
        lastLines: [
          '+export function CampoCategoria({ valor, aoMudar }: Props) {',
          '+  const categorias = useCategorias()',
          '+  return (',
          '+    <select value={valor} onChange={(e) => aoMudar(e.target.value)}>',
          '-  return null',
        ],
      }),
      wallTask('t2', 'Corrigir total do carrinho', 'pergunta', 'feat/total-carrinho', 3, {
        members: [
          {
            subtaskId: 's4',
            role: 'Dev',
            title: 'Somar o frete no total do carrinho',
            state: 'input_required',
          },
        ],
        linesAdded: 12,
        linesRemoved: 5,
        lastFile: 'src/carrinho/total.ts',
        lastLines: [
          '-  const total = subtotal - desconto',
          '+  const total = subtotal + frete - desconto',
        ],
        openQuestions: 1,
      }),
      wallTask('t3', 'Calcular frete por CEP', 'em_revisao', 'feat/frete-cep', 25, {
        linesAdded: 96,
        linesRemoved: 8,
        lastFile: 'src/frete/cep.ts',
        lastLines: [
          '+export async function freteParaCep(cep: string) {',
          '+  const faixa = faixaDoCep(cep)',
        ],
      }),
      wallTask('t4', 'Página de pedidos', 'a_fazer', null, 40),
      // break-ui: 46 tarefas a mais (50 no total), uma com título de 200 letras.
      ...(scene === 'extremo'
        ? Array.from({ length: 46 }, (_, i) =>
            wallTask(
              `x${i}`,
              i === 0
                ? 'Título muito comprido '.repeat(10).slice(0, 200)
                : `Tarefa de carga ${i + 1}`,
              ['em_andamento', 'a_fazer', 'em_revisao', 'pergunta'][i % 4],
              `feat/carga-${i}`,
              i + 2,
            ),
          )
        : []),
    ],
  }),
  'brain.status': () => ({ hasKey: false, keyLast4: null, connected: false, lastError: null }),
  'brain.graph': () => ({ nodes: [], edges: [] }),
  'brain.subscribe': () => undefined,
  'brain.unsubscribe': () => undefined,
  'roles.list': () => roles,
  'tasks.list': () => tasks,
  'questions.list': () => questions,
  'subtasks.list': ({ taskId }) => subtasks.filter((s) => s.taskId === taskId),
  'subtasks.detail': ({ subtaskId }) => ({
    subtask: subtasks.find((s) => s.id === subtaskId),
    messages: [],
    artifacts: artifacts.filter((a) => a.subtaskId === subtaskId),
    turns: [],
    session: null,
  }),
  'activity.list': ({ subtaskId }) => {
    const events = activity.filter((e) => e.subtaskId === subtaskId)
    return { events, lastSeq: events.at(-1)?.seq ?? null, hasMore: false }
  },
  'leader.activity': ({ taskId }) => {
    const events = leaderActivity.filter((e) => e.taskId === taskId)
    return { events, lastId: events.at(-1)?.id ?? null, hasMore: false }
  },
  'leader.context': () => (isChat ? { used: 124000, size: 200000 } : null),
  'leader.commands': () => [{ name: 'compact', description: 'Resume a conversa' }],
  'shortcuts.list': () =>
    isChat
      ? [
          {
            id: 'sc1',
            projectId: P,
            name: 'Testes',
            command: 'pnpm test',
            position: 0,
            createdAt: min(90),
            updatedAt: min(90),
          },
          {
            id: 'sc2',
            projectId: P,
            name: 'Tipos',
            command: 'pnpm typecheck',
            position: 1,
            createdAt: min(90),
            updatedAt: min(90),
          },
        ]
      : [],
  'leader.ensure': ({ taskId }) => ({
    id: `lead-${taskId}`,
    taskId,
    subtaskId: null,
    roleId: 'lead',
    kind: isChat ? 'leader-acp' : 'leader-pty',
    provider: 'claude',
    model: 'opus',
    cwd: '/home/dev/loja-exemplo',
    providerSessionId: null,
    pid: 1,
    status: 'running',
    activeTurnId: null,
    startedAt: min(60),
    endedAt: null,
    endReason: null,
    exitCode: null,
  }),
  'taskTerminals.list': ({ taskId }) => terminals.filter((t) => t.taskId === taskId),
  'taskTerminals.attach': ({ terminalId }) => {
    const terminal = terminals.find((t) => t.id === terminalId)
    return {
      terminal,
      cols: 80,
      rows: 24,
      scrollback: termScroll[terminal.ptyId] ?? '',
      cwd: '/home/dev/.eclipse/worktrees/busca-categoria',
    }
  },
  'review.changes': () => ({
    base: 'main',
    hasWorktree: true,
    files: scene === 'extremo' ? reviewFiles : reviewFiles.slice(0, 4),
  }),
  'review.tree': () => ({
    paths: reviewFiles.map((f) => f.path).concat(['package.json', 'src/busca/index.ts']),
    truncated: false,
  }),
  'review.diff': ({ path }) => ({ path, binary: false, truncated: false, lines: diffLines(path) }),
  'review.file': ({ path }) => ({
    path,
    content: 'linha 1\nlinha 2',
    truncated: false,
    binary: false,
  }),
  'terminal.attach': ({ sessionId }) => ({
    sessionId,
    alive: true,
    cols: 80,
    rows: 24,
    scrollback: scrollbacks[sessionId.replace('lead-', '')] ?? '',
  }),
  'terminal.write': () => undefined,
  'terminal.resize': () => undefined,
}

// break-ui: aviso com texto longo, disparado pelo canal de eventos depois da carga.
if (scene === 'extremo') {
  globalThis.setTimeout(() => {
    for (const l of listeners.get('notice.created') ?? [])
      l({
        id: 'n1',
        taskId: 'busca-categoria',
        taskName: 'Adicionar busca por categoria com um nome de tarefa bem comprido',
        projectId: P,
        projectName: 'loja-exemplo-com-um-nome-de-projeto-muito-comprido-de-sessenta',
        text: 'O Dev terminou a parte 2 e precisa de uma decisão sobre o formato do filtro. '.repeat(
          4,
        ),
        createdAt: Date.now(),
      })
  }, 1500)
}

globalThis.eclipse = {
  invoke: async (channel, input) => {
    const handler = handlers[channel]
    if (!handler)
      return { ok: false, error: { code: 'invalid_input', message: `sem resposta: ${channel}` } }
    return { ok: true, value: handler(input ?? {}) }
  },
  on: (channel, listener) => {
    const set = listeners.get(channel) ?? new Set()
    set.add(listener)
    listeners.set(channel, set)
    return () => set.delete(listener)
  },
}
