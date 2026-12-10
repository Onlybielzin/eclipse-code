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

## Tokens

### Cores de fundo (camadas)

Da mais escura para a mais clara: terminal, painéis laterais, topo e cabeçalhos, cartões, elevado.

| Token       | Valor                   | Quando usar                                                       |
| ----------- | ----------------------- | ----------------------------------------------------------------- |
| `--term`    | `#07090e`               | Fundo do terminal xterm. Só terminal.                             |
| `--bg`      | `#0a0d14`               | Fundo da barra do topo e base do app. Também `--app-bg`.          |
| `--panel`   | `#0f131c`               | Colunas laterais e blocos recolhíveis.                            |
| `--surface` | `#131824`               | Cartões, menus, popovers e modais.                                |
| `--head`    | `#131824`               | Cabeçalho de coluna e faixa de abas. Mesmo valor de surface.      |
| `--raised`  | `#1a2030`               | Elemento sobre um cartão: dica, campo, chip. Igual a `--code-bg`. |
| `--hover`   | `rgb(233 237 243 / 4%)` | Fundo de linha ou botão em hover.                                 |

### Texto e linhas

| Token      | Valor                    | Quando usar                                             |
| ---------- | ------------------------ | ------------------------------------------------------- |
| `--fg`     | `#e9edf3`                | Texto principal.                                        |
| `--muted`  | `#8891a1`                | Texto de apoio, rótulo, aba inativa.                    |
| `--faint`  | `#7a8495`                | Dica discreta (atalho, hora). Não use sobre `--raised`. |
| `--line`   | `rgb(233 237 243 / 8%)`  | Divisor e borda de cartão.                              |
| `--line-2` | `rgb(233 237 243 / 14%)` | Borda de campo, dica e barra de rolagem.                |

Contraste medido (razão WCAG, mínimo AA 4,5:1): `--fg` 13,8 a 16,5; `--muted` 5,1 a 6,1;
`--faint` 4,3 a 5,2 (falha só sobre `--raised`); `--accent` 7,6 a 9,1.

### Cores de ação e alerta

| Token                          | Valor      | Quando usar                                        |
| ------------------------------ | ---------- | -------------------------------------------------- |
| `--accent` (igual a `--blue`)  | `#5ab9fc`  | Ação principal, foco, aba selecionada, item ativo. |
| `--accent-ink`                 | `#06121f`  | Texto sobre fundo `--accent` (botão primário).     |
| `--accent-soft`, `--blue-soft` | azul a 12% | Fundo suave de item ativo.                         |
| `--warn`, `--warn-soft`        | `#f2b84b`  | Atenção que não bloqueia.                          |
| `--bad`, `--bad-soft`          | `#f87171`  | Erro e ação destrutiva.                            |
| `--violet`                     | `#a78bfa`  | Revisão e destaque do Líder. Uso raro.             |
| `--on-ic`                      | `#0f131c`  | Miolo escuro de ícone preenchido.                  |

### Status (`--st-*`)

Cor nunca vem sozinha: cada status também tem forma de ícone e nome em texto.

| Token         | Valor     | Status ou estado                                     |
| ------------- | --------- | ---------------------------------------------------- |
| `--st-amber`  | `#f2b84b` | A fazer (círculo tracejado).                         |
| `--st-blue`   | `#5ab9fc` | Em andamento (meio círculo) e membro trabalhando.    |
| `--st-pink`   | `#f472b6` | Pergunta para você (círculo cheio com interrogação). |
| `--st-violet` | `#a78bfa` | Em revisão.                                          |
| `--st-teal`   | `#2dd4bf` | Pronto pra lançar (seta para cima).                  |
| `--st-green`  | `#4ade80` | Concluída e subtarefa pronta (marca de certo).       |
| `--st-red`    | `#f87171` | Subtarefa bloqueada ou com falha.                    |
| `--st-gray`   | `#8891a1` | Esperando, cancelada.                                |

Os ícones de status são classes `ts-*` (tarefa) e `st-*` (subtarefa) em `styles.css`, cada uma
com um SVG embutido. Status personalizado ou com cor escolhida usa `.ts-colored` com `--ts-color`.

### Forma e movimento

| Token              | Valor                            | Quando usar                             |
| ------------------ | -------------------------------- | --------------------------------------- |
| `--r-sm`           | `6px`                            | Botão pequeno, dica, chip.              |
| `--r-md`           | `8px`                            | Botão, campo, cartão pequeno.           |
| `--r-lg`           | `12px`                           | Cartão grande, pergunta, modal.         |
| `99px` (sem token) | pílula                           | Selo e contador.                        |
| `--ease`           | `cubic-bezier(0.2, 0.8, 0.2, 1)` | Curva padrão de entrada.                |
| `--m-in`           | `150ms`                          | Entrada de popover, menu e dica.        |
| `--m-out`          | `120ms`                          | Saída. Sempre mais curta que a entrada. |

### Fontes

| Token      | Valor                                                   | Uso                                         |
| ---------- | ------------------------------------------------------- | ------------------------------------------- |
| `--f-ui`   | `'Geist Variable', system-ui, sans-serif`               | Toda a interface. Corpo a 13px, linha 1,45. |
| `--f-mono` | `'Geist Mono Variable', ui-monospace, Menlo, monospace` | Código, caminho, hash, `code`, `kbd`.       |

## Tipografia e espaçamento (uso real)

Tamanhos mais comuns em `styles.css`: 12px (46 usos), 12,5px (25), 13px (23, corpo), 11px (28,
legenda e contador), 11,5px, 10,5px, 13,5px. Títulos de tela usam 15 a 18px. 22px só em
títulos de página (Visão).

Pesos: 500 (rótulo e aba), 600 e 650 (nome em lista), 700 (título de cartão), 800 só na marca.

Espaço: múltiplos de 2px. Os mais usados: `gap` 8px, 6px, 10px, 4px; `padding` 4px, 6px, 10px, 8px, 12px.
Cartão: padding 9 a 14px. Cabeçalho de coluna: 8px 10px.

Número em coluna ou contador usa `font-variant-numeric: tabular-nums`.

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

### Botões

- Classes globais: `.primary` (fundo `--accent`, texto `--accent-ink`), `.ghost` (sem fundo), `button.danger`.
- Uma ação primária por área. Desabilitado mostra o motivo em texto perto do botão.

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

Desvios que o código tem hoje em relação às regras acima. Esta tarefa não corrigiu nenhum.

1. **`window.confirm` em uso** em `TypeBar.tsx` (Ctrl+C no terminal), `SettingsPage.tsx` (instalar atualização) e `TitleBar.tsx`. Deveria ser `ConfirmBar`.
2. **`<select>` nativo** em `SettingsPage.tsx` (3 usos) e `StatusSettings.tsx` (1 uso).
3. **`<input type="checkbox">` nativo** em 8 pontos (`TaskFilters`, `AddProjectModal`, `RemoteSettings`).
4. **`title=` nativo em cerca de 28 pontos** (por exemplo `TaskFilters`, `SubtaskPanel`, `ProjectPicker`, `TitleBar`, `SoloAgentButton`, `TaskStatusMenu`, `ReviewTab`, `DeliveryView`). Só 3 arquivos usam `useTooltip`.
5. **Contraste:** `--faint` sobre `--raised` dá 4,3:1, abaixo de AA. `--faint` sobre `--surface` dá 4,7:1, no limite.
6. **Tokens duplicados:** `--head` e `--surface` têm o mesmo valor. `--blue` repete `--accent`, `--code-bg` repete `--raised`, `--app-bg` repete `--bg`.
7. **`.cols` definido duas vezes** em `styles.css`: 330/300px (linha 414) e 304/344px (linha 2367). Vale o segundo. Remova o primeiro.
8. **Regras repetidas:** `.tabs button`, `.side-panel` e `.question-card > h4` aparecem em mais de um bloco de `styles.css`. O arquivo tem quase 4 mil linhas e acumula camadas de redesenhos.
9. **Cor solta fora de `:root`:** há cerca de 44 hex em `styles.css`, quase todos nos SVG de status (que não aceitam `var()` em data URI) e `rgb()` de sombra e borda em `overview.css` e `.question-card`.
10. **Ícones fora de `icons.tsx`:** só 4 ícones estão lá. Os demais são SVG inline em cada componente, e os de status ficam em CSS.
11. **Raio sem token:** 6px (18 usos), 4px e 8px aparecem fixos ao lado de `--r-sm` e `--r-md`.
12. **Tamanhos de fonte fracionados** (9,5px, 10,5px, 11,5px, 12,5px, 13,5px) sem escala definida.
13. **`prefers-reduced-motion`:** há 8 blocos, mas a regra não é global. Confira cada animação nova.
