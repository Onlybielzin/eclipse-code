/**
 * Clique no cartão da tarefa. Cartão ainda não selecionado: seleciona (a seleção já abre as
 * subtarefas). Cartão selecionado com subtarefas: abre ou fecha. Sem subtarefas: só seleciona.
 * `selected` = a tarefa está selecionada, sem subtarefa selecionada, e é a que a tela mostra.
 */
export function cardClickAction(c: { selected: boolean; hasSubs: boolean }): 'select' | 'toggle' {
  return c.selected && c.hasSubs ? 'toggle' : 'select'
}
