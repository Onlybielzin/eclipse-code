/**
 * Trava contra fechar o app sem querer: o primeiro pedido de saida pergunta; so depois do
 * "Fechar" o app sai. Pedidos repetidos enquanto a pergunta esta aberta nao abrem outra.
 */
export interface QuitGuard {
  /** true: pode sair agora. false: a saida foi segurada (e a pergunta foi aberta). */
  check(): boolean
  /** Libera a saida sem perguntar (testes, instalar atualizacao). */
  allow(): void
}

export function createQuitGuard(ask: () => Promise<boolean>, onConfirmed: () => void): QuitGuard {
  let allowed = false
  let asking = false
  return {
    check() {
      if (allowed) return true
      if (!asking) {
        asking = true
        void ask()
          .catch(() => false)
          .then((ok) => {
            asking = false
            if (!ok) return
            allowed = true
            onConfirmed()
          })
      }
      return false
    },
    allow() {
      allowed = true
    },
  }
}
