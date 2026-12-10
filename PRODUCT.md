# PRODUCT.md do Eclipse Code

Este arquivo explica para quem o app existe e o que ele faz. Leia antes de decidir uma tela ou um
texto. O `README.md` tem a visão geral, a instalação e o fluxo passo a passo: não repetimos aqui.
Linguagem visual: `DESIGN.md`.

## Para quem é

- O usuário é uma pessoa só: o vings, dono do projeto. Não há conta, equipe de usuários nem venda.
- Ele usa o app no PC, com Linux e KDE, na maior parte do tempo.
- Ele também usa no celular, pelo acesso remoto (Configurações > Celular, com a Tailscale). A tela do celular mostra uma coluna por vez.
- Ele conhece o fluxo e quer rapidez. A tela deve mostrar o estado do trabalho de relance e pedir decisão só quando precisa.

## O que o app faz

O Eclipse Code é um app de desktop que organiza trabalho com agentes de código (Claude Code e Codex).

1. O vings escreve uma tarefa num projeto (uma pasta com git).
2. O app cria uma worktree e uma branch só para a tarefa. O checkout principal não muda.
3. Um Líder assume a tarefa. Ele lê o código, pergunta quando só o vings pode decidir e divide o trabalho em subtarefas.
4. Os membros do time (por exemplo Dev e Revisor) fazem as subtarefas, sem terminal, e entregam resumo, arquivos mudados e testes.
5. O Líder faz o commit na branch da tarefa e manda a tarefa para revisão. O vings revisa e lança.

Duas pontes ligam os agentes ao app:

- **MCP** (Model Context Protocol): o Líder usa as ferramentas do app por ele, por exemplo criar subtarefa e perguntar ao vings.
- **ACP** (Agent Client Protocol): o app fala com os membros por ele. O membro termina cada turno com a ferramenta `entregar`.

Detalhes técnicos e comandos estão no `README.md`.

## Conceitos e termos

Use sempre estes nomes na tela. Um nome, um significado.

| Termo               | Significado                                                                                                                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Projeto             | Pasta com git. Cada projeto tem tarefas e um time.                                                                                                                                                                                         |
| Tarefa              | Pedido do vings. Tem uma worktree, uma branch, um Líder e um status.                                                                                                                                                                       |
| Líder               | Agente que recebe a tarefa, planeja, pergunta, delega e faz o commit. Abre como chat ou como terminal.                                                                                                                                     |
| Membro              | Agente de um papel do time que faz uma subtarefa. Roda sem terminal.                                                                                                                                                                       |
| Papel               | Função de um membro no projeto (Dev, Revisor, Dev Frontend). Define o modelo e as instruções.                                                                                                                                              |
| Time                | Os papéis de um projeto. Aparece no bloco Time da coluna esquerda.                                                                                                                                                                         |
| Subtarefa           | Pedaço do trabalho, com instruções e critério de pronto. Um membro faz cada uma.                                                                                                                                                           |
| Estado da subtarefa | Na fila, trabalhando, dúvida, pronto, bloqueado ou cancelada. Pronto, bloqueado e cancelada são finais. O estado final nunca muda.                                                                                                         |
| Status da tarefa    | A fase da tarefa: A fazer, Em andamento, Pergunta para você, Em revisão, Pronto pra lançar, Concluída. O app move os quatro primeiros. Só o vings marca os dois últimos. O vings pode renomear, recolorir e criar status em Configurações. |
| Pergunta            | Decisão que só o vings pode tomar. O Líder mostra opções com o custo de cada uma. A tarefa fica em "Pergunta para você" até a resposta.                                                                                                    |
| Seguindo            | Bloco da coluna esquerda com as tarefas que o vings fixou com o alfinete, de qualquer projeto. As paradas aparecem primeiro.                                                                                                               |
| Atalho              | Comando salvo com nome, para rodar de novo no terminal da tarefa. Vale num projeto ou em todos. Fica na coluna direita.                                                                                                                    |
| Agente avulso       | Claude ou Codex aberto na hora, numa worktree nova, sem Líder nem time. Botão "+ agente".                                                                                                                                                  |
| Visão               | Aba da tarefa com a linha do tempo, o plano e a entrega.                                                                                                                                                                                   |
| Revisão             | Aba da tarefa com os arquivos mudados e o diff.                                                                                                                                                                                            |
| Parede              | Painel com as tarefas abertas de todos os projetos, as linhas mudadas e quantos agentes trabalham.                                                                                                                                         |
| Cérebro             | Plugin opcional que mostra a memória do second-brain como um grafo.                                                                                                                                                                        |
| Worktree            | Cópia de trabalho do git, separada do checkout principal.                                                                                                                                                                                  |

## O que importa para decidir uma tela

- **Estado sempre claro.** O vings abre o app para saber: quem trabalha, quem parou, o que espera por ele.
- **Pergunta primeiro.** Uma pergunta do Líder pede resposta rápida. Ela fica visível, com opções e custo.
- **Nada some sem aviso.** O app nunca reinicia sozinho, porque isso para os agentes em andamento. Após um reinício, a subtarefa fica "parada" e o Líder decide retomar ou cancelar.
- **O main manda.** Só o processo principal escreve o estado. A tela lê e pede operações, e espera a resposta antes de mudar.
- **Celular não é versão menor.** Ele serve para acompanhar, responder pergunta e mandar um comando curto ao Líder.

## O que NÃO é objetivo

- Não é produto para outras pessoas: sem login, multiusuário, cobrança ou onboarding para estranhos.
- Não é editor de código nem IDE. O código é editado pelos agentes. O app mostra o resultado (diff e arquivos).
- Não tem canvas. A versão antiga com canvas (fork do OpenCove) foi aposentada.
- Não roda os agentes na nuvem. Eles rodam no PC do vings, com o `claude` e o `codex` dele.
- Não troca o checkout principal: todo trabalho acontece em worktree.
- Não é app de Windows ou macOS. O alvo é Linux x64. O instalador de Windows é experimental e sem atualização automática.
- Não abre o app sozinho em segundo plano nem digita no terminal do Líder: os avisos entram por gancho (hook).
- Não é um conjunto de temas: só existe o tema escuro.

## Documentos relacionados

- `README.md`: instalar, usar, desenvolver e lançar versão.
- `CHANGELOG.md`: novidades por versão. O app mostra esse texto ao usuário.
- `DESIGN.md`: tokens, componentes e regras de interface.
- Planos e mockups em HTML: `~/eclipse-code-planos` (fora do repo).
