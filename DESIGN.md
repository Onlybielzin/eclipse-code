# DESIGN.md do Eclipse Code

Este arquivo descreve a linguagem visual do app. Leia antes de mexer em tela, componente ou CSS.
Tudo aqui vem do código em `src/renderer`. Onde o código foge da regra, a seção
[Pendências](#pendências) lista o desvio. Contexto do produto: `PRODUCT.md`.

## Como o CSS é organizado

- Não há Tailwind nem biblioteca de componentes. O CSS é próprio.
- Os tokens ficam em `:root`, no início de `src/renderer/src/styles.css`.
- Telas grandes têm CSS ao lado: `components/overview.css` (Visão), `components/leaderChat.css`
  (chat do Líder), `components/settings.css` (Configurações), `brain/brain.css` (Cérebro).
- Use sempre `var(--token)`. Não escreva cor solta em CSS novo.
- Só existe tema escuro (`color-scheme: dark`).

## Direção visual

Direção B, Painéis (escolhida em 2026-12-14; ver `~/eclipse-code-planos/front-novo/direcao-b.html`).
As áreas se separam por superfície, não por linha: cada coluna é um painel com borda e sombra curta
sobre um fundo mais escuro. Tarefa e subtarefa são cartões. Índigo é o único acento. Da direção C
entra só a listra do chat (trilho vertical, hora em Geist Mono, marcador quadrado). Custo: cabem
menos tarefas por tela do que numa lista de linhas.

## Tokens

Todos em `:root` de `styles.css`. Os nomes antigos continuam; só os valores mudaram.

### Camadas

Da mais escura para a mais clara: terminal, fundo e colunas, painel elevado, elemento sobre painel.

| Token       | Valor       | Quando usar                                                                |
| ----------- | ----------- | -------------------------------------------------------------------------- |
| `--term`    | `#07090e`   | Fundo do xterm. Igual a `terminal/createXterm.ts`. Só terminal.            |
| `--bg`      | `#07080b`   | Fundo do app, da barra do topo, de cartão sobre painel e de campo.         |
| `--panel`   | `#07080b`   | Coluna lateral sem elevação. Igual a `--bg`.                               |
| `--surface` | `#12141a`   | Painel elevado, menu, modal, cabeçalho de coluna e faixa de abas.          |
| `--raised`  | `#1a1d25`   | Elemento sobre `--surface`: botão secundário, chip, dica, trilho de barra. |
| `--hover`   | `#ffffff0d` | Fundo de linha ou botão em hover.                                          |

`--head` foi removido (era igual a `--surface`). Aliases dos nomes antigos, só para as telas atuais e
para o Cérebro: `--blue`, `--blue-soft`, `--violet`, `--code-bg` (= `--raised`), `--app-bg` (= `--bg`).
Não use alias em código novo.

### Texto e linhas

| Token      | Valor     | Quando usar                                  |
| ---------- | --------- | -------------------------------------------- |
| `--fg`     | `#f3f5f9` | Texto principal.                             |
| `--muted`  | `#a4abb9` | Texto de apoio, rótulo, aba inativa.         |
| `--faint`  | `#939bab` | Dica discreta (atalho, hora, placeholder).   |
| `--line`   | `#252935` | Divisor e borda de painel e cartão (sólida). |
| `--line-2` | `#343949` | Borda de campo, botão, menu, dica e rolagem. |

### Acento e alerta

| Token                       | Valor                   | Quando usar                                                                  |
| --------------------------- | ----------------------- | ---------------------------------------------------------------------------- |
| `--accent`                  | `#b4b2ff`               | Texto de destaque, foco, aba selecionada, marcador.                          |
| `--accent-fill`             | `#5b57d6`               | Preenchimento: botão primário, borda de item selecionado.                    |
| `--accent-fill-hover`       | `#524ecb`               | Botão primário em hover.                                                     |
| `--ink`                     | `#ffffff`               | Texto sobre `--accent-fill`.                                                 |
| `--accent-ink`              | `#0d0c24`               | Texto sobre fundo `--accent`.                                                |
| `--accent-soft`             | `#5b57d61f`             | Fundo de item ativo ou selecionado. `--accent-line` é a borda (`#5b57d666`). |
| `--warn`, `--warn-soft`     | `#f2b84b` / `#f2b84b1f` | Atenção que não bloqueia.                                                    |
| `--bad`, `--bad-soft`       | `#ff8080` / `#ff80801f` | Erro e ação destrutiva.                                                      |
| `--pink-fill`, `--pink-ink` | `#f472b6` / `#1e0612`   | Selo cheio "precisam de você".                                               |
| `--on-ic`                   | `#12141a`               | Miolo escuro de ícone preenchido.                                            |

`--accent` é texto e foco; não é fundo de botão (o fundo é `--accent-fill`).

### Status (`--st-*`)

Cor nunca vem sozinha: cada status tem ícone com forma própria e nome em texto.

| Token                            | Valor     | Status ou estado                                     |
| -------------------------------- | --------- | ---------------------------------------------------- |
| `--st-amber`                     | `#f2b84b` | A fazer (círculo tracejado).                         |
| `--st-blue` (+ `--st-blue-soft`) | `#6cb8ff` | Em andamento (meio círculo) e membro trabalhando.    |
| `--st-pink`                      | `#f472b6` | Pergunta para você (círculo cheio com interrogação). |
| `--st-violet`                    | `#b59cff` | Em revisão.                                          |
| `--st-teal`                      | `#2dd4bf` | Pronto pra lançar (seta para cima).                  |
| `--st-green`                     | `#4ade80` | Concluída e subtarefa pronta (marca de certo).       |
| `--st-red`                       | `#ff8080` | Subtarefa bloqueada ou com falha.                    |
| `--st-gray`                      | `#a4abb9` | Esperando, cancelada.                                |

Os ícones de status são classes `ts-*` (tarefa) e `st-*` (subtarefa) em `styles.css`, cada uma com
SVG em data URI, que não aceita `var()`: os hex dessas linhas copiam os valores acima. Ao mudar um
`--st-*`, mude também o SVG. Status com cor escolhida usa `.ts-colored` com `--ts-color`.

### Listra do chat

| Token               | Valor     | Quando usar                                        |
| ------------------- | --------- | -------------------------------------------------- |
| `--stripe-rail`     | `#343949` | Trilho vertical à esquerda das mensagens do Líder. |
| `--stripe-mark`     | `#b4b2ff` | Marcador quadrado.                                 |
| `--stripe-mark-ink` | `#0d0c24` | Texto ou glifo sobre o marcador.                   |

### Forma, espaço e elevação

| Token                  | Valor                                       | Quando usar                                               |
| ---------------------- | ------------------------------------------- | --------------------------------------------------------- |
| `--r-xs`, `--r-sm`     | `5px`, `6px`                                | Chip pequeno, `code`, dica.                               |
| `--r-md`               | `9px`                                       | Botão, campo, item de menu.                               |
| `--r-card`             | `11px`                                      | Cartão de tarefa e de subtarefa.                          |
| `--r-lg`               | `14px`                                      | Painel (coluna) e modal.                                  |
| `--r-pill`             | `99px`                                      | Selo de status e contador.                                |
| `--sp-1` a `--sp-5`    | `4 8 12 16 24px`                            | Espaço (base de 4px). `--gap-panel` = 10px entre painéis. |
| `--h-ctl`, `--h-field` | `30px`, `32px`                              | Altura de botão e de campo.                               |
| `--shadow-panel`       | `0 1px 0 #ffffff08 inset, 0 8px 24px #0006` | Painel elevado.                                           |
| `--shadow-float`       | `0 12px 32px #0008`                         | Menu, dica, modal, pergunta.                              |

Colunas da B: 318px, flexível, 350px. As fases F1 e seguintes aplicam; hoje `.cols` ainda é 304/344.

### Movimento

| Token                | Valor                            | Quando usar                                  |
| -------------------- | -------------------------------- | -------------------------------------------- |
| `--ease`             | `cubic-bezier(0.2, 0.8, 0.2, 1)` | Curva padrão.                                |
| `--m-fast`           | `120ms`                          | Cor, borda e escala (0,98) de botão e campo. |
| `--m-in` / `--m-out` | `150ms` / `120ms`                | Entrada e saída de popover, menu e dica.     |

Sem animação de entrada em tela. O ícone de "trabalhando" gira. Com `prefers-reduced-motion: reduce`
ele para (`animation: none`) e nenhuma transição roda; o bloco global fica em `styles.css`, perto de `.icon-btn`.

### Fontes

| Token      | Valor                                                   | Uso                                               |
| ---------- | ------------------------------------------------------- | ------------------------------------------------- |
| `--f-ui`   | `'Geist Variable', system-ui, sans-serif`               | Toda a interface.                                 |
| `--f-mono` | `'Geist Mono Variable', ui-monospace, Menlo, monospace` | Ramo, modelo, hora, caminho, hash, `code`, `kbd`. |

Escala: `--t-title` 20px (peso 650, tracking -0,02em; título da tarefa), `--t-head` 15px (650; título
de painel), `--t-body` 13px (corpo, linha 1,45), `--t-small` 12px, `--t-tiny` 11px. Pesos: 500
rótulo, 550 a 650 nome e título, 600 botão primário. Número em coluna usa `tabular-nums`.

## Contraste medido

Razão WCAG calculada por script (luminância relativa, sRGB) em 2026-12-14. Mínimo AA para texto: 4,5:1.
Menor razão entre os pares de texto: 5,56:1 (botão primário).

| Texto \ fundo | `--term` | `--bg` | `--surface` | `--raised` |
| ------------- | -------- | ------ | ----------- | ---------- |
| `--fg`        | 18,25    | 18,35  | 16,87       | 15,44      |
| `--muted`     | 8,63     | 8,68   | 7,98        | 7,30       |
| `--faint`     | 7,13     | 7,17   | 6,59        | 6,03       |
| `--accent`    | 10,20    | 10,25  | 9,43        | 8,63       |
| `--warn`      | 11,13    | 11,19  | 10,29       | 9,41       |
| `--bad`       | 8,20     | 8,25   | 7,58        | 6,94       |
| `--st-blue`   | 9,42     | 9,48   | 8,71        | 7,97       |
| `--st-pink`   | 7,52     | 7,56   | 6,95        | 6,36       |
| `--st-violet` | 8,69     | 8,74   | 8,03        | 7,35       |
| `--st-teal`   | 10,70    | 10,76  | 9,89        | 9,05       |
| `--st-green`  | 11,43    | 11,49  | 10,56       | 9,67       |
| `--st-gray`   | 8,63     | 8,68   | 7,98        | 7,30       |

| Par                                                                  | Razão |
| -------------------------------------------------------------------- | ----- |
| `--ink` sobre `--accent-fill` (botão primário)                       | 5,56  |
| `--ink` sobre `--accent-fill-hover`                                  | 6,34  |
| `--accent-ink` sobre `--accent` (e `--stripe-mark-ink`)              | 9,82  |
| `--pink-ink` sobre `--pink-fill` (selo cheio)                        | 7,27  |
| `--fg` sobre `--accent-soft` (selecionado, sobre surface)            | 13,18 |
| `--accent` sobre selecionado (accent-soft sobre bg)                  | 9,01  |
| Chip `--st-*` sobre a própria cor a 14% sobre surface (mínimo: pink) | 5,68  |
| Chip sobre `--raised`, pior caso (pink)                              | 5,11  |
| `--bad` sobre `--bad-soft` (botão perigoso, sobre surface)           | 6,35  |

Chip sobre surface: amber 7,83, blue 6,78, pink 5,68, violet 6,34, teal 7,60, green 8,05, red 6,13, gray 6,31.

Não texto (mínimo 3:1 para controle e foco): `--accent-fill` sobre `--surface` 3,31 (borda de
selecionado); foco `--accent` sobre `--bg` 10,25. `--line` e `--line-2` são decorativos (1,6 a 1,7) e
nunca carregam informação sozinhos.

## Layout geral

Uma grade de três colunas em `.cols` (`styles.css`): `304px minmax(0, 1fr) 344px`.

| Coluna   | Componente               | Conteúdo                                                                                             |
| -------- | ------------------------ | ---------------------------------------------------------------------------------------------------- |
| Esquerda | `TaskList`, `SidePanels` | Lista de tarefas com filtros e agente avulso. No pé: blocos Seguindo e Time.                         |
| Meio     | `MiddlePane`             | Cabeçalho da tarefa, abas (Visão, Líder, Terminal, Revisão), conteúdo e pergunta do Líder.           |
| Direita  | `SubtaskPanel`           | Subtarefas do Líder, Atalhos e Cérebro. Subtarefa aberta mostra as abas Entrega e Atividade no meio. |
| Topo     | `TitleBar`               | Marca, seletor de projeto (Ctrl+O), Parede, Configurações, aviso de versão.                          |

Configurações (`SettingsPage`) abre sobre o meio e a direita. A coluna esquerda fica.
O terminal do Líder continua montado por baixo, para não perder a sessão.

Celular (até 720px, `useIsPhone` em `remote.ts`): uma coluna por vez. `MobileNav` troca entre
Tarefas, Líder e Subtarefas. O app no celular abre pelo acesso remoto e usa o mesmo CSS.
Alvo de toque: `@media (hover: none)` aumenta a área dos botões.

## Componentes e padrões para reusar

Antes de criar algo novo, procure aqui. Se o padrão existe, use-o.

### Abas sublinhadas do meio (estilo A)

- Arquivo: `components/MiddlePane.tsx`, CSS `.mid-tabs` em `styles.css`. Faixa de terminais: `TaskTerminalsTab.tsx`.
- Use para trocar a visão do meio. É `role="tablist"` com `role="tab"` e `aria-selected`.
- Aba inativa em `--muted`, selecionada em `--fg` com sublinhado de 2px em `--accent`. Texto 12,5px, peso 500, espaço de 18px.
- Cada aba tem ícone de 14px (`TabIcon`) e texto. Navegação por teclado em `tabNav.ts`.
- Não use pílula, fundo preenchido nem aba sem texto.

### SidePanel recolhível com alça de altura

- Arquivo: `components/SidePanels.tsx` (`SidePanel`, `SidePanels`). Estado em `localStorage` (`eclipse.sidePanels.collapsed` e `.height`).
- Use para blocos fixos no pé da coluna esquerda (Seguindo em `RunningPanel.tsx`, Time) e para Atalhos na direita.
- Cabeçalho pequeno com seta, título, contador com unidade (`countLabel`) e `action` opcional fora do botão que recolhe.
- A alça de altura fica no topo do corpo. Arrastar para cima cresce. Teclado: Seta para cima e para baixo (16px), Home volta ao padrão. Mínimo 80px, máximo 60% da coluna.
- Não esconda conteúdo sem mostrar o contador. Não crie outro bloco recolhível: use `SidePanel`.

### ConfirmBar

- Arquivo: `components/ConfirmBar.tsx`, CSS `.term-confirm`.
- Use para confirmar ação destrutiva ou que interrompe trabalho (parar, apagar). É faixa com `role="alertdialog"`.
- O foco vai para Cancelar. Esc cancela. O texto (`children`) nomeia o alvo e o efeito. O botão de confirmar repete o verbo da ação.
- Não use `window.confirm` nem `alert`.

### Tooltip próprio

- Arquivo: `components/tooltip.tsx` (`useTooltip`), CSS `.tip`.
- Use no lugar de `title=`. Espalhe `props` no elemento e renderize `tip` dentro dele.
- Abre no hover e no foco, fecha com Esc, tem `role="tooltip"` e `aria-describedby`. Aparece acima do elemento.
- Com `focusable: false`, o elemento não entra na ordem de Tab (use quando ele já é focável).
- Não ponha informação essencial só na dica: no celular não há hover.

### Ícones

- Arquivo: `components/icons.tsx` (`PlusIcon`, `CloseIcon`, `ChevronRightIcon`, `ChevronDownIcon`); outros ficam junto do componente (`PinIcon` em `FollowStar.tsx`, `TabIcon` em `MiddlePane.tsx`).
- Regra: SVG inline, `viewBox="0 0 16 16"`, `fill="none"`, `stroke="currentColor"`, `strokeWidth="1.5"`, pontas e junções redondas, 14 a 16px, `aria-hidden="true"`.
- O ícone herda a cor do texto. Rótulo acessível vai no botão (`aria-label`), não no ícone.
- Ícone de status é a exceção: SVG em CSS (`ts-*`, `st-*`), com forma própria por status.
- Asset novo (ícone, ilustração, logo, imagem) é sempre gerado pelo Codex (`codex exec`), nunca desenhado à mão. Registre o comando e o arquivo na entrega.
- Não misture outra família de ícones. Não use emoji.

### FollowStar e o bloco Seguindo

- Arquivos: `components/FollowStar.tsx` (alfinete), `FollowMenu.tsx`, lógica em `store/followMenu.ts`.
- Use o alfinete (`PinIcon`) para seguir ou deixar de seguir uma tarefa, em qualquer projeto. É o mesmo estado do bloco Seguindo (`RunningPanel.tsx`), que lista as tarefas seguidas com as paradas primeiro. O botão "+" do bloco abre `FollowMenu`.
- `aria-label` com verbo e alvo: "Seguir tarefa: <nome>" ou "Deixar de seguir: <nome>".
- Estado preenchido (`filled`) é seguindo. Não crie outro botão de favorito.

### QuestionBox (pergunta do Líder)

- Arquivo: `components/DeliveryView.tsx` (`QuestionBox`), CSS `.question-card`. Aparece no meio (`MiddlePane`) e no chat (`LeaderChat`).
- Use para toda pergunta que só o vings pode responder. Mostra as opções, o custo de cada uma e um campo livre.
- Borda rosa suave (`--st-pink`, igual ao status Pergunta para você). Atalho de envio: Ctrl+Enter.
- Não faça pergunta em modal separado nem em texto solto no chat.

### Cartões da Visão e do chat

- Visão: `components/OverviewView.tsx`, `overview.css` (`.ov-card`, `.ov-step`, `.ov-ev`, `.ov-tag`). Linha do tempo da tarefa, plano e entrega.
- Chat: `components/LeaderChat.tsx`, `leaderChat.css` (`.lc-card`, `.lc-chip`). Subtarefa criada e subtarefa concluída viram cartão na conversa.
- Cartão: fundo `--surface`, borda `1px solid var(--line)`, raio `--r-md` (chat) ou `--r-lg` (Visão). Cartão de problema usa `.bad` (borda `--bad` a 35%).
- Não aninhe cartão dentro de cartão. Não use sombra pesada: só a pergunta e os popovers têm.

### Pílula de status (TaskStatusMenu)

- Arquivo: `components/TaskStatusMenu.tsx` (`TaskStatusIcon`, `TaskStatusMenu`). Definições em `store/statusDefs.ts`.
- Use o ícone sozinho na linha da lista (`variant="icon"`) e a pílula com nome e seta no cabeçalho (`variant="pill"`).
- O menu lista só os status que o vings escolhe. "Esperando outra" é só do app. A tela espera a resposta do main antes de mudar.
- O nome do status vem de `statusDefOf`. Não escreva nome de status direto na tela.

### Componentes base da direção B

Classes em `styles.css`, bloco "direção B: componentes base". Sem componente React: use a classe.
Antes de criar outro, procure aqui.

| Componente          | Classe                       | Regra                                                                                                                                          |
| ------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Botão secundário    | `.ui-btn`                    | Fundo `--raised`, borda `--line-2`, altura 30px, raio `--r-md`.                                                                                |
| Botão primário      | `.primary`                   | Fundo `--accent-fill`, texto `--ink` (5,56:1). Um por área.                                                                                    |
| Botão fantasma      | `.ghost`                     | Sem fundo nem borda; hover `--hover`.                                                                                                          |
| Botão perigoso      | `button.danger`              | Fundo `--bad-soft`, borda e texto `--bad`. Sempre com confirmação própria.                                                                     |
| Chip de status      | `.ui-badge` + `data-tone`    | Ícone SVG de 13px e texto; cor por `--tone` (`amber`, `blue`, `pink`, `violet`, `teal`, `green`, `red`, `gray`). `.solid` é o selo cheio rosa. |
| Painel elevado      | `.ui-panel`                  | `--surface`, borda `--line`, raio `--r-lg`, `--shadow-panel`.                                                                                  |
| Cartão              | `.ui-card`                   | `--bg` sobre o painel, raio `--r-card`. Selecionado: `aria-current="true"` ou `.sel`. Não aninhe cartão.                                       |
| Campo de texto      | `.ui-field`                  | Altura 32px; rótulo em `<label>` ou `aria-label`; erro em texto com `aria-invalid="true"`.                                                     |
| Menu                | `.ui-menu` + `.ui-menu-item` | `role="menu"` e `role="menuitem"` (ou `menuitemradio` com `aria-checked`). Teclado: setas, Enter, Esc.                                         |
| Dica                | `.tip` (`useTooltip`)        | Ver "Tooltip próprio".                                                                                                                         |
| Barra de subtarefas | `.ui-progress`               | Um `<i>` por subtarefa (`ready`, `work`, `doubt`); `role="img"` com `aria-label` ("2 de 3 subtarefas prontas").                                |

Estados de botão: hover só com `@media (hover: hover)`; `:active` escala 0,98; desabilitado a 55% e
com o motivo em texto perto do botão; foco visível de 2px em `--accent`.

## Regras de interface

1. **Texto.** Português com acento, institucional e neutro. Rótulo curto. Sem gíria, sem exclamação, sem emoji. Mesmo verbo para a mesma ação ("Seguir", "Deixar de seguir", "Parar", "Cancelar").
2. **Ação destrutiva.** Pede confirmação própria (`ConfirmBar` ou modal) que nomeia o alvo e o efeito. Exemplo: "Parar o agente Dev da tarefa X? O trabalho em andamento é interrompido."
3. **Desabilitado.** Mostra o motivo em texto visível, não só em dica.
4. **Carregando, vazio e erro.** Cada lista e cada tela tem os três estados escritos. Erro de app usa `ErrorBar` (`role="alert"`). Vazio diz o que fazer a seguir.
5. **Cor.** Só com significado (tokens `--st-*`, `--warn`, `--bad`). Todo estado tem texto e ícone além da cor.
6. **Contraste.** AA, mínimo 4,5:1 para texto. Meça antes de criar cor nova.
7. **Controle nativo.** Não use `select`, `checkbox`, `input` de data, `title=`, `alert` nem `confirm`. Use componente próprio com `role`, `aria-*`, teclado e foco visível.
8. **Foco.** `:focus-visible` tem contorno de 2px em `--accent`. Nunca remova o contorno sem pôr outro.
9. **Movimento.** Transição só em `color`, `border-color`, `opacity` e `transform`. Envolva em `@media (prefers-reduced-motion: no-preference)` ou zere em `reduce`. Entrada 150ms, saída 120ms, curva `--ease`.
10. **Teclado e toque.** Toda ação tem caminho por teclado. Alvo de toque confortável no celular.
11. **Números.** Todo número diz o que é e a unidade ("3 subtarefas", "120 linhas mudadas"). Use `plural.ts`.
12. **Dados extremos.** Nome longo trunca com reticências e mostra o texto completo em dica própria. Teste lista vazia e número grande (skill `break-ui`).

## Mockups aprovados

Referência visual. Siga o mockup indicado pelo Líder. Não invente outro visual.

Pasta: `~/eclipse-code-planos/capa-mcp`.

| Arquivo                    | O que mostra                                                     |
| -------------------------- | ---------------------------------------------------------------- |
| `mockup-abas-atalhos.html` | Abas novas do meio (estilo A) e o bloco Atalhos.                 |
| `mockup-lider-chat.html`   | Líder como chat.                                                 |
| `mockup-chat.html`         | Líder como chat, sem terminal (variações).                       |
| `mockup-terminal.html`     | Aba Terminal do Líder com a capa.                                |
| `mockup-rodando.html`      | Bloco de tarefas rodando em todos os projetos (hoje "Seguindo"). |
| `mockups-a.html`           | Direção A: telas por situação.                                   |
| `mockups.html`             | Primeiros mockups da capa sobre o Líder.                         |
| `a/*.png`                  | Prints dos mockups (1440 e 375 px).                              |

Outros mockups em `~/eclipse-code-planos`: `parede-eclipse.html`, `modal-criar-tarefa.html`,
`membros-minimizados.html`, `cards-perguntas-afazeres.html`, `aviso-fim-de-turno.html`.

Para provar visual sem janela, gere print de HTML estático:
`chromium --headless=new --screenshot=<arquivo> --window-size=1440,900 file://<html>`.
Repita com `375,812`. Não abra o app.

## Pendências

Desvios que o código tem hoje em relação às regras acima. A F0 (tokens e componentes base) resolveu os itens 5, 6 (parte) e 13.

1. **`window.confirm` em uso** em `TypeBar.tsx` (Ctrl+C no terminal), `SettingsPage.tsx` (instalar atualização) e `TitleBar.tsx`. Deveria ser `ConfirmBar`.
2. **`<select>` nativo** em `SettingsPage.tsx` (3 usos) e `StatusSettings.tsx` (1 uso).
3. **`<input type="checkbox">` nativo** em 8 pontos (`TaskFilters`, `AddProjectModal`, `RemoteSettings`).
4. **`title=` nativo em cerca de 28 pontos** (por exemplo `TaskFilters`, `SubtaskPanel`, `ProjectPicker`, `TitleBar`, `SoloAgentButton`, `TaskStatusMenu`, `ReviewTab`, `DeliveryView`). Só 3 arquivos usam `useTooltip`.
5. ~~Contraste de `--faint`~~ Resolvido na F0: menor razão de texto é 5,56:1.
6. **Aliases ainda em uso:** `--head` saiu; `--blue`, `--blue-soft`, `--violet`, `--code-bg` e `--app-bg` seguem como aliases porque telas atuais e o Cérebro os usam. Remova cada um quando a fase da tela correspondente migrar.
7. **`.cols` definido duas vezes** em `styles.css` (330/300px e 304/344px). Vale o segundo. A F1 (moldura) remove o primeiro e passa para 318/flexível/350.
8. **Regras repetidas:** `.tabs button`, `.side-panel` e `.question-card > h4` aparecem em mais de um bloco de `styles.css`. O arquivo tem cerca de 4 mil linhas e acumula camadas de redesenho; as fases F1 a F6 limpam por tela.
9. **Cor solta fora de `:root`:** os SVG de status (data URI) repetem os `--st-*` em hex; `rgb()` de sombra e borda em `overview.css`, `team.css` e `.question-card` ainda usa o índigo em número. `brain/brain.css` (34 hex) não muda em nenhuma fase.
10. **Ícones fora de `icons.tsx`:** só 4 ícones estão lá. Os demais são SVG inline em cada componente, e os de status ficam em CSS.
11. **Raio sem token:** 6px, 4px e 8px aparecem fixos ao lado dos tokens `--r-*`.
12. **Tamanhos de fonte fracionados** (9,5px, 10,5px, 11,5px, 12,5px, 13,5px) sem escala fechada; a escala nova (`--t-*`) cobre 20, 15, 13, 12 e 11.
13. ~~`prefers-reduced-motion` não global~~ Resolvido na F0: bloco global em `styles.css` (único).
14. **Cor de projeto:** `src/shared/projectColor.ts` mede contraste contra `PANEL_HEX = #0f131c` (painel antigo) e oferece o azul `#5ab9fc`. Atualizar para `--surface` (`#12141a`) e ao índigo é decisão de produto (muda cor salva no banco); não feito.
15. **Terminal:** `terminal/createXterm.ts` ainda usa o azul antigo (`#5ab9fc`) no cursor e na cor azul do xterm. Fica para a F4 (aba Terminal).

## Modais (F6)

Todo diálogo usa `components/Modal.tsx`: `useDialog` (foco inicial, Tab preso, Esc fecha só o de cima, foco volta a quem abriu) e `Scrim` (portal no body com o véu `.ui-scrim`). Não crie outro mecanismo. O corpo é `.modal` (surface, `--r-lg`, `--shadow-float`). Ponto de quebra do celular: 900 px (`useIsPhone` e `@media` de coluna única).
