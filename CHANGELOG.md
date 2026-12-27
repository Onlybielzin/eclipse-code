# Changelog

Cada versão tem uma seção `## X.Y.Z - AAAA-MM-DD` com itens `- `. O app mostra a seção da versão nova depois de atualizar.

## 0.1.60 - 2026-12-27

- Cada mensagem sua no chat do Líder Claude tem o botão Voltar para cá. A conversa volta para antes dela e o texto retorna à caixa, para editar e reenviar. A primeira mensagem não tem o botão.
- Na confirmação você escolhe Só a conversa ou Conversa e arquivos. A segunda opção também volta os arquivos da worktree e desfaz o que você, o Líder e os membros editaram depois. Os commits ficam.
- Os arquivos só voltam em mensagens enviadas a partir desta versão, em tarefa com worktree própria e sem membro trabalhando.
- Anexos não voltam para a caixa: anexe de novo.

## 0.1.59 - 2026-12-22

- O comando do atalho aceita variáveis: {worktree_path}, {project_path}, {project_name}, {branch}, {base_branch}, {task_id} e {task_name}. Exemplo: `code {worktree_path}` abre a pasta da tarefa aberta.
- O valor da variável já entra entre aspas. Caminho com espaço funciona, e o nome da tarefa não vira comando.
- O editor do atalho mostra as variáveis disponíveis.
- No Windows, atalho com aspas no comando agora funciona.

## 0.1.58 - 2026-12-22

- O texto da pergunta para você aceita markdown: negrito, itálico, código, listas, tabelas e blocos de código.
- A descrição das opções da pergunta aceita negrito, itálico e código.
- Links no texto da pergunta e no chat do Líder abrem no navegador com um clique.

## 0.1.57 - 2026-12-21

- O cartão de tarefa na lista não mostra mais a barra de progresso das subtarefas. A contagem de subtarefas prontas continua no painel de Subtarefas.

## 0.1.56 - 2026-12-21

- No chat do Líder, cada mensagem "Na fila" tem os botões Editar, Excluir e Parar e enviar.
- Editar abre o texto da mensagem na própria fila. Salvar troca o texto antes de ela ir ao Líder.
- Excluir pede confirmação. A mensagem excluída não vai ao Líder.
- Parar e enviar para o turno atual do Líder e manda a fila na hora.

## 0.1.55 - 2026-12-21

- O botão "+ agente" abre o agente avulso na pasta do projeto, na branch atual. Ele não cria mais worktree nem branch.
- O botão "+ agente" mostra o rótulo "agente". A seta ao lado abre "Abrir com Claude" ou "Abrir com Codex": o agente abre na hora e vira o padrão.
- A página Time não mostra mais a faixa "Ativos agora".
- O ícone de Configurações no topo agora é uma engrenagem.
- Em Configurações, a seção "Agentes" se chama "Limites e Líder" e tem o botão "Abrir Time".

## 0.1.54 - 2026-12-21

- Na Nova tarefa, com "Worktree nova", o campo "Branch de origem" fica visível. Escolha de qual branch a tarefa nasce.
- A lista mostra a branch padrão (escolhida por padrão), as tarefas abertas com a branch de cada uma e as branches locais. Escolha uma tarefa aberta para criar a nova em cima dela.
- Digite para filtrar a lista. Um nome de branch fora da lista também vale.

## 0.1.53 - 2026-12-20

- A tarefa pode ficar ligada a uma issue do GitHub (ex.: ereemby/tasks#72). O Líder liga com a ferramenta tarefa_vincular_issue, se as instruções do papel dele mandarem.
- O bloco GitHub mostra a issue ligada, mesmo sem PR: número, título e link. O ícone diz se ela está aberta, bloqueada por outra issue, fechada ou não planejada.
- Quando a issue está num quadro do GitHub Projects, o bloco mostra a coluna dela (ex.: "Em andamento").
- Projeto sem remote mostra "sem remote do GitHub", e cota da API esgotada mostra "limite da API do GitHub", no lugar de "gh falhou".

## 0.1.52 - 2026-12-20

- Cada projeto pode ter a própria pasta das worktrees. Escolha a pasta em "Adicionar projeto" ou troque depois em "Editar projeto".
- Sem pasta escolhida, as worktrees ficam na pasta padrão do app, como antes. O botão "Usar o padrão" volta para ela.
- A pasta nova vale para as tarefas novas. As worktrees que já existem ficam onde estão.

## 0.1.51 - 2026-12-17

- Tarefa nova com worktree nasce da origin/main atualizada, não da main local parada. O app busca a origin antes de criar a branch.
- A branch nova não fica ligada à main remota: um `git push` sem argumentos não vai mais para a main.
- Sem rede ou sem origin, a tarefa nasce da main local, como antes, e o app registra um aviso no log.

## 0.1.50 - 2026-12-14

- Bloco GitHub novo nas colunas laterais: mostra a branch da tarefa aberta e a branch de origem (main ← branch), quantos commits ela está à frente e atrás, mudanças sem commit e o que falta enviar.
- O bloco mostra a PR da branch como no GitHub: estado (Aberta, Rascunho, Mesclada, Fechada), título com o número, checks e revisão. Clique no título para abrir a PR no navegador.
- O bloco usa o `gh` do computador. Sem o `gh`, sem login ou sem rede, a parte local continua e o bloco diz o motivo. O botão Atualizar lê de novo; com o bloco aberto, ele também atualiza a cada 60 s.

## 0.1.49 - 2026-12-14

- Tarefa empilhada: o Líder cria uma tarefa em cima da branch de outra tarefa, ainda sem merge (tarefa_iniciar com base_branch, ou `eclipse-code tarefa iniciar --base <branch>`). A PR dela abre com a base nessa branch.
- O Líder vê as branches de um projeto e as tarefas abertas com branch (ferramenta projeto_branches).
- A tela da tarefa empilhada mostra "Em cima de <branch>". O app avisa quando essa branch entra na main ou é apagada.
- Botão "Mover para a main": refaz os commits da tarefa em cima da origin/main. Em conflito, nada muda e a tela lista os arquivos. O botão não faz push.

## 0.1.48 - 2026-12-14

- Chat do Líder: as suas mensagens têm fundo índigo escuro, diferente das mensagens do Líder.

## 0.1.47 - 2026-12-14

- Chat do Líder: as suas mensagens aparecem à direita, fora da linha do tempo. A linha do tempo fica só para o Líder.
- Chat do Líder: o cartão de cada subtarefa mostra o título em cima e, embaixo, o status, o papel e a parte, como na coluna Subtarefas.
- Lista de tarefas: os botões do cabeçalho ficaram menores e não cobrem mais a contagem. O botão de agente tem um ícone próprio. A seta ao lado dele escolhe o agente padrão.

## 0.1.46 - 2026-12-14

- Visual novo em todas as telas: painéis elevados, tarefas e subtarefas em cartões e cor de destaque índigo. As telas e as funções continuam as mesmas. O Cérebro não mudou.
- Chat do Líder: uma linha do tempo à esquerda mostra a hora de cada mensagem. A pergunta aberta mostra as opções em cartões, e o botão Responder aceita Ctrl+Enter.
- Lista de tarefas: cada tarefa mostra o status, o tempo e uma barra com as subtarefas prontas (ex.: 1/4). Clique na tarefa para abrir as subtarefas dentro do cartão. Clique de novo para fechar.
- Blocos laterais: arraste o cabeçalho de um bloco para mudar a posição dele, na mesma coluna ou na outra. Uma coluna vazia mostra "Solte aqui" durante o arraste. Esc cancela. O menu Mover continua.
- Janelas (nova tarefa, projeto, confirmação): o foco fica dentro da janela, e Esc fecha. Ao fechar, o foco volta ao botão que abriu a janela.
- Cor do status: escolha a cor numa lista própria. Uma cor personalizada antiga continua aparecendo até você trocar.

## 0.1.45 - 2026-12-13

- Tela: a janela não rola mais sozinha. Antes, uma faixa vazia aparecia no rodapé e a barra do topo sumia, por exemplo ao clicar no campo do Líder.

## 0.1.44 - 2026-12-11

- Chat do Líder: a caixa de mensagem mostra quanto do contexto do modelo já foi usado, com o rótulo "Contexto", uma barra e o percentual. Acima de 80% a barra fica amarela e diz "quase cheio"; acima de 95% fica vermelha. Passe o mouse para ver os tokens (ex.: 172 mil de 200 mil). O valor aparece depois da primeira resposta do Líder.

## 0.1.43 - 2026-12-11

- Cor do projeto: em Editar projeto (Ctrl+O, lápis ou F2), escolha uma cor de texto e uma de fundo, da paleta ou personalizada em hex. O nome do projeto vira uma etiqueta colorida no Seguindo. A prévia mostra o contraste e avisa quando fica difícil de ler.
- Nova tarefa: o Título e a Descrição mostram quantas letras faltam (ex.: 12/80). O título aceita até 80 letras. O nome da tarefa e da branch não cortam mais palavra no meio.
- Seguindo: com Tarefas recolhida, o bloco ocupa o espaço livre da coluna e não rola mais com espaço vazio embaixo.

## 0.1.42 - 2026-12-11

- Chat do Líder: tabela em markdown agora aparece como tabela, com cabeçalho e bordas. Antes o texto saía corrido, com os | à mostra. Tabela larga rola de lado dentro do balão.

## 0.1.41 - 2026-12-10

- Time: o botão "Time" no topo abre a página do time. Ela mostra quem está trabalhando agora (e quem espera o Líder) e a ficha de cada agente, para ler, editar, criar e remover. O Líder não pode ser removido. O bloco Time saiu da lateral.
- Configurações refeitas: as seções ficam num menu à esquerda, uma por vez. O botão Salvar aparece só quando você muda um texto ou número; os interruptores valem na hora. Sair com alteração não salva pergunta antes.
- Blocos laterais: Tarefas, Subtarefas, Seguindo, Atalhos e Cérebro agora são blocos iguais. Pelo botão de três pontos no cabeçalho, mude o bloco de lado, suba ou desça. Coluna sem bloco some e o meio fica maior.
- Chat do Líder: Parar fica ao lado de Enviar, e a mensagem enviada com o Líder trabalhando aparece "Na fila", presa na caixa. A resposta do Líder não se parte mais em vários balões, e o texto em *itálico* aparece formatado.
- Visão: o mais novo aparece primeiro e, com espaço, o resumo e o plano ficam numa coluna à esquerda.
- "Precisa de você" não conta mais pergunta de tarefa em espera (aparecia "1 precisa de você" sem nada para responder).
- O motivo de "Abrir no terminal" desabilitado agora aparece ao passar o mouse.

## 0.1.40 - 2026-12-10

- Altura dos blocos Seguindo e Time: arrastar a alça para cima agora aumenta o bloco. Antes o bloco encolhia e o layout quebrava. Se o bloco ficou pequeno, dê duplo clique na alça para voltar ao tamanho padrão.

## 0.1.39 - 2026-12-10

- Foco do teclado: ao abrir a aba do Líder ou do Terminal, o teclado já vai para o chat ou para o terminal. Se você clicar fora e começar a digitar, a letra cai no chat ou no terminal que está na tela. Com janela, menu ou Configurações abertos, nada muda.

## 0.1.38 - 2026-12-10

- Reinício do app: o Líder que estava trabalhando quando o app reiniciou agora recebe um aviso e volta ao trabalho sozinho. O Líder que estava parado continua parado, sem gastar cota. Se você parou o Líder de propósito, ele também continua parado.

## 0.1.37 - 2026-12-10

- Chat do Líder e terminal em dia: quando o Líder volta do terminal para o chat (ou o app reinicia), o chat mostra também o que foi feito no terminal, com a marca "Feito no terminal". Não gasta token e não repete mensagens.

## 0.1.36 - 2026-12-10

- Chat do Líder: colar uma imagem com Ctrl+V (um print copiado, por exemplo) já anexa a imagem à mensagem. Texto colado continua normal.

## 0.1.35 - 2026-12-10

- Topo da tarefa novo: nome, status, alfinete de seguir e as abas Visão, Líder, Terminal e Revisão, com ícone. A aba "Iniciar" saiu.
- A aba Terminal tem vários terminais, cada um numa aba interna com estado (rodando, terminou, erro). O "+" abre um shell novo, o "×" fecha e "Rodar de novo" repete o comando.
- Atalhos: na coluna da direita, acima do Cérebro, salve comandos com nome (para este projeto ou para todos). Um clique abre um terminal novo com o comando na pasta da tarefa. Rodando, o atalho vira Parar.
- Seguindo: no rodapé da coluna esquerda, acompanhe tarefas de qualquer projeto. Cada uma mostra se está rodando (e quem roda) ou parada (e o motivo). Um clique abre a tarefa no projeto certo. Siga pelo alfinete na lista, no topo da tarefa ou pelo "+" do bloco. Quando uma tarefa seguida para, aparece um aviso.
- Os blocos laterais (Seguindo, Time e Atalhos) têm altura ajustável: arraste a borda de cima.
- O Líder pode trocar entre chat e terminal na mesma conversa, pelo botão no topo da tarefa. Em Configurações, escolha o modo das tarefas novas.
- A seção "Status" da coluna esquerda saiu; o filtro do topo da lista faz o mesmo.
- Ctrl+clique no terminal abre links como chrome://extensions no seu navegador.
- Ao trocar de tarefa, a caixa do chat já fica pronta para digitar.
- Chat do Líder: cartões das subtarefas mostram papel e título certos, o selo de estado não gira mais e as ferramentas aparecem com nome em português.
- Ícones, dicas e confirmações novas no padrão do app, com acesso pelo teclado.

## 0.1.34 - 2026-12-10

- O Líder volta para a mesma conversa quando o app reinicia, também nas tarefas cuja pasta passa por um atalho (symlink). Antes, ele abria uma conversa nova. Vale para o Líder Claude e o Líder Codex.

## 0.1.33 - 2026-12-10

- Aba "Visão" na tarefa: a linha do tempo do trabalho. Mostra o plano do Líder em partes, cada entrega com os arquivos e os testes, os bloqueios e as perguntas. Você responde a pergunta na própria aba.
- O Líder virou chat. Nas tarefas novas com time e Líder Claude, a aba "Líder" mostra uma conversa no lugar do terminal: o que o Líder escreve, as ferramentas recolhidas numa linha, as subtarefas como cartões e a pergunta aberta.
- Na caixa do chat: Enter envia, Shift+Enter quebra a linha, "+" anexa imagem ou arquivo (até 5, com até 10 MB cada) e "/" mostra os comandos. Se o Líder estiver trabalhando, a mensagem entra na fila e vai quando ele terminar. O botão "Parar" interrompe o Líder.
- Responder no chat fecha a pergunta aberta do Líder.
- Pelo celular, a foto acima de 1 MB é reduzida antes do envio. Outro arquivo acima de 1 MB só vai pelo computador.
- Tarefas que já estavam abertas, o Líder Codex e o agente avulso continuam no terminal.

## 0.1.32 - 2026-12-06

- Botão "+ agente" no topo da lista de tarefas: abre o Claude ou o Codex na hora, numa worktree nova, sem título nem perguntas. A seta ao lado escolhe o agente padrão.
- O modal "Nova tarefa" não tem mais o cartão "Agente avulso".

## 0.1.31 - 2026-12-06

- Nova tarefa sem título: com a descrição preenchida, o título fica opcional. A 1ª linha da descrição vira o nome, e o Líder troca o nome depois.

## 0.1.30 - 2026-12-03

- Aba Atividade do membro em dois painéis. À esquerda, a linha do tempo: ícone por tipo de ação, leituras agrupadas, comandos com selo "passou" ou "falhou" e o tempo, e a entrega num cartão verde. À direita, os arquivos mexidos em árvore, com +/− linhas, e a lista de comandos.
- Clique num arquivo para ver o diff dele. Sem clique, aparece o diff do último arquivo editado. Só turnos novos têm diff; a atividade antiga mostra só a linha "Editou".
- Nada de JSON cru na atividade: nomes de ferramentas MCP ficam curtos e os campos viram etiquetas.

## 0.1.29 - 2026-12-02

- Ordem dos projetos: no seletor de projetos (Ctrl+O), arraste um projeto para outra posição ou use Alt+Seta para cima e para baixo. A ordem fica salva. Com texto na busca, a ordem não muda.

## 0.1.28 - 2026-11-29

- Status próprios: cada status novo escolhe o que acontece com os agentes. "Continuam trabalhando", "Param (como Em espera)" fecha o Líder e os membros e deixa a tarefa aberta, e "Param e concluem a tarefa (como Concluída)" fecha os agentes e encerra a tarefa. Um status com tarefas não muda de opção.

## 0.1.27 - 2026-11-29

- Aba Revisão na tarefa: mostra os arquivos mudados contra a base, o diff colorido com números de linha, o arquivo inteiro e a árvore de pastas. Só leitura.
- Status próprios: em Configurações > Status, crie status novos e troque o nome e a cor de todos.
- Fechar a janela ou sair do app agora pede confirmação. Cancelar é o padrão.
- Terminal: corrigidas as letras trocadas que às vezes apareciam no meio das palavras. O terminal se redesenha quando a janela ganha foco, quando a aba volta a ficar visível, quando o zoom ou o monitor muda e quando as fontes terminam de carregar.

## 0.1.26 - 2026-11-27

- Eclipse no celular: em Configurações > Celular, ligue o acesso e abra o link de pareamento no celular, pela Tailscale (rode uma vez `tailscale serve --bg 47821`). A tela de celular mostra uma coluna por vez (Tarefas, Líder, Subtarefas), com uma barra para digitar no terminal do Líder. No Chrome, "Adicionar à tela inicial" instala como app.
- Aviso no celular pelo ntfy quando uma tarefa pede você ou quando chega um aviso rápido (desligado por padrão, em Configurações > Celular).

## 0.1.25 - 2026-11-23

- Status novo "Lançada": o chat continua aberto depois de lançar. Depois de 24 horas sem atividade, a tarefa vai sozinha para "Concluída". O prazo muda em Configurações ("Concluir lançadas após"); 0 desliga.
- Tarefa que espera outra: peça ao Líder para iniciar uma tarefa "depois de" outra (`depois_de` no tarefa_iniciar, `--depois-de` na linha de comando). Ela fica em "Esperando outra", sem Líder. Quando a outra vai para "Lançada" ou "Concluída", a branch dela é atualizada pela base e o Líder abre sozinho. O botão "Iniciar agora" começa antes.
- Aviso rápido: o Líder avisa quando termina algo (ferramenta avisar), e o app avisa sozinho quando uma tarefa vai para "Em revisão". O aviso aparece no canto da tela e, com a janela sem foco, como notificação do sistema.

## 0.1.24 - 2026-11-23

- Comando de linha novo: `eclipse-code tarefa iniciar --projeto <nome> --titulo "..."`. Ele cria uma tarefa com Líder no app aberto, e o Líder começa sozinho. Aceita `--descricao` (ou `-` para ler do stdin), `--sem-worktree` e `--json`. `--help` mostra a ajuda.

## 0.1.23 - 2026-11-22

- Nova tarefa tem "Título" e "Descrição". O Líder lê os dois e dá um nome curto à tarefa logo no começo.
- O Líder pode iniciar uma tarefa com Líder em outro projeto (ferramenta tarefa_iniciar). O Líder da tarefa nova começa sozinho.
- Nas subtarefas da lista, o botão "N encerradas" / "esconder encerradas" fica no topo. As em andamento vêm primeiro, e a mais recente fica em cima.

## 0.1.22 - 2026-11-20

- Status novo "Em espera" no menu da tarefa. Ele fecha o Líder e os membros, mas a tarefa continua aberta e a worktree fica. O botão "Retomar" traz o Líder de volta.
- Configurações: "Colocar em espera após N horas sem atividade". Vem desligado (0). O app não mexe em tarefa com agente trabalhando ou com pergunta aberta para você.

## 0.1.21 - 2026-11-19

- A janela não mostra mais a barra de menu File, Edit, View e Window. Os atalhos dela (zoom, recarregar e ferramentas de desenvolvedor) saíram junto.

## 0.1.20 - 2026-11-19

- Reiniciar o app não faz mais todas as tarefas subirem na lista. Só a atividade de verdade (turno do Líder, subtarefa, pergunta) muda a ordem.

## 0.1.19 - 2026-11-19

- A lista de tarefas fica na ordem da última atividade. Conversa com o Líder, subtarefa e pergunta agora sobem a tarefa para o topo. A opção de ordem "Atualizada" virou "Última atividade".

## 0.1.18 - 2026-11-19

- Subtarefa que já estava parada por um reinício anterior também volta sozinha no reinício seguinte. Antes, o Líder recebia "Nenhuma subtarefa parou" e não retomava.

## 0.1.17 - 2026-11-19

- Depois de reiniciar o PC ou o app, o Líder que tinha subtarefa rodando acorda sozinho e manda o membro continuar de onde parou. Antes, ele esperava você escrever no terminal.

## 0.1.16 - 2026-11-17

- A lista de tarefas da esquerda não agrupa mais por status. As tarefas abertas ficam numa lista só, com a mais recente em cima. A bolinha mostra o status.
- Tarefa com pergunta para você fica sempre no topo da lista.
- Concluída e Cancelada ficam no bloco "Encerradas", recolhido no fim da lista.
- No botão "Filtros", escolha a ordem (Atualizada, Criada, Nome ou Status) e se quer agrupar por status. A escolha fica salva por projeto, e "Limpar filtros" não muda a ordem.
- No painel Status, clicar num status filtra a lista por esse status.

## 0.1.15 - 2026-11-17

- Os subagentes Claude seguem o rodízio de contas. Quando o rodízio troca de conta, o subagente reabre na conta nova antes do próximo turno e continua a mesma conversa.

## 0.1.14 - 2026-11-17

- A tarefa tem um nome curto, separado do pedido. O Líder dá e troca o nome; a busca acha pelo nome ou pelo pedido.
- Status novo "Cancelada": arquiva a tarefa como "Concluída". Os agentes fecham, o terminal some e a worktree fica.
- No terminal, Ctrl+clique num link abre o navegador padrão, sem janela do app.
- Ctrl+Backspace apaga a palavra, e Shift+Enter quebra a linha no Claude e no Codex sem enviar.
- Soltar um arquivo no terminal escreve o caminho dele.

## 0.1.13 - 2026-11-17

- Dá para renomear e excluir um projeto. No seletor do topo (Ctrl+O), clique no lápis do projeto, aperte F2 ou use "Editar projeto" no rodapé.
- Excluir tira do app o projeto, as tarefas e o histórico. A pasta e as worktrees ficam no disco. Com agente aberto, o app não exclui.
- Ao adicionar uma pasta sem git, a opção "Iniciar git nesta pasta" cria o repositório e um primeiro commit vazio. Se o commit falhar por falta de user.name ou user.email, configure o git e tente de novo.

## 0.1.12 - 2026-11-17

- O papel agora vale de verdade. O Revisor não edita arquivo, e o Dev e o Revisor não fazem commit, push nem merge. Antes, essas regras existiam só no prompt.
- Os papéis que já existem recebem o acesso pelo nome: Revisor fica só leitura, Dev fica sem commit, e os outros ficam com acesso total.
- Limite: o Claude só leitura ainda grava arquivo por comando no terminal, e o Codex sem commit ainda não tem trava.

## 0.1.11 - 2026-11-16

- O Líder Claude parado volta a trabalhar sozinho quando você responde um cartão de pergunta ou quando um membro termina o turno. Antes, a resposta ficava esperando até você digitar no terminal dele.
- Aviso que já estava na fila quando o app abriu não acorda o Líder: as tarefas continuam sem começar sozinhas na abertura.

## 0.1.10 - 2026-11-15

- Ao voltar para um projeto, o app reabre a última tarefa que estava selecionada nele, com a subtarefa que estava aberta.

## 0.1.9 - 2026-11-15

- Ao abrir o app, os Líderes voltam com a conversa anterior, mas nenhum começa a trabalhar sozinho.
- Avisos ao Líder Claude (reinício do app e fim de turno de subtarefa) chegam pelo gancho, sem texto colado no terminal.
- Tarefa nova mostra só "Tarefa: <título>. Comece." no terminal. O papel do Líder vai escondido, no prompt de sistema.

## 0.1.8 - 2026-11-15

- Criar tarefa agora abre um modal com 3 tipos: Com Líder e time, Agente avulso e Terminal.
- Novo tipo Terminal: abre só o shell, sem agente. Por padrão roda na pasta do projeto, sem worktree.
- Tarefa com Líder e time pode rodar sem worktree, na pasta do projeto e na branch atual.
- O modal mostra antes de criar a branch ou a pasta que a tarefa vai usar, e aceita uma branch de origem.

## 0.1.7 - 2026-11-14

- Projeto novo já nasce com o time padrão: Líder, Dev e Revisor. Antes não dava para criar tarefa de time num projeto novo.

## 0.1.6 - 2026-11-14

- Terminal do Líder: selecionar texto já copia, Ctrl+C com seleção copia e Ctrl+V cola. Sem seleção, Ctrl+C continua interrompendo.
- Saiu o botão Abrir no terminal e a seção Terminal das Configurações.

## 0.1.5 - 2026-11-14

- Novo botão Abrir no terminal: abre a pasta da tarefa no terminal que você escolher nas Configurações.
- Ao voltar para uma tarefa, o app reabre o último chat que você deixou aberto nela.

## 0.1.4 - 2026-11-14

- Versão para Windows: o release ganha o instalador .exe, que também se atualiza sozinho.

## 0.1.3 - 2026-11-14

- O app acha o claude e o codex mesmo quando é aberto pelo menu ou depois de atualizar.
- Botão Verificar atualização nas Configurações.

## 0.1.2 - 2026-11-14

- Nova aba Iniciar: você salva o comando da tarefa (por exemplo, `pnpm dev`) e liga o projeto na worktree com um clique. O log aparece no meio, com Parar e Reiniciar.
- Nova aba Terminal: um shell livre na pasta da tarefa.

## 0.1.1 - 2026-11-14

- Nova Parede: um painel com todas as tarefas abertas e o que cada uma está fazendo agora.
- As Configurações abrem como página, no lugar do terminal.
- A tela ganhou hierarquia de cor, com fundos em camadas.
- O Líder recebe os avisos das subtarefas sem que o app digite no terminal dele.
- O aviso de uma subtarefa não cola mais sobre o que você está escrevendo para o Líder.
- Primeiros ajustes para rodar no Windows: caminhos de projeto e PATH do Windows.

## 0.1.0 - 2026-11-14

- Lista de tarefas por projeto, com os status A fazer, Em andamento, Pergunta para você, Em revisão, Pronto pra lançar e Concluída.
- Cada tarefa ganha uma worktree e uma branch próprias.
- O Líder trabalha num terminal no meio da tela, com Claude Code ou Codex.
- O Líder divide o pedido em subtarefas para Dev e Revisor, que rodam sem terminal.
- A aba Atividade mostra o que cada membro fez; a entrega abre primeiro.
- Perguntas do Líder aparecem embaixo do terminal e no botão "precisa de você" do topo.
- Configurações com limite de agentes ao mesmo tempo.
- Plugin Cérebro, ligado ao second-brain.
- Atualização automática: o app baixa a versão nova e avisa no topo. Ele só reinicia quando você clica.
- Janela "Novidades da versão" na primeira abertura depois de atualizar.
