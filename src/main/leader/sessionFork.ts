/**
 * Copia da conversa do Lider ate antes de uma mensagem do usuario (rewind do chat). Usa o
 * @anthropic-ai/claude-agent-sdk que o adaptador ACP ja traz: getSessionMessages le o
 * transcript e forkSession grava a copia (o original nao muda).
 */
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { DomainError } from '@shared/domain'
import { resolveAcpAgentScript } from '../acp'
import { norm } from '../tasks/leaderReplay'

export interface TranscriptMessage {
  type: string
  uuid: string
  message: unknown
}

export interface SessionCopier {
  messages(providerSessionId: string, cwd: string): Promise<TranscriptMessage[]>
  /** Copia a conversa ate `upToMessageId` (inclusive) e devolve o id da copia. */
  fork(providerSessionId: string, cwd: string, upToMessageId: string): Promise<string>
}

/** Primeiro bloco de texto da mensagem; tool_result e outros blocos nao contam. */
function firstText(message: unknown): string | null {
  const content = (message as { content?: unknown } | null)?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return null
  const block = content.find((b: unknown) => (b as { type?: unknown } | null)?.type === 'text') as
    { text?: unknown } | undefined
  return typeof block?.text === 'string' ? block.text : null
}

/**
 * Texto do banco x texto do transcript. Prefixo so vale quando o do banco foi truncado (termina
 * em "…", olhado antes do norm); senao "sim" casaria com "simplifique isso".
 */
export function sameUserText(dbText: string, transcriptText: string): boolean {
  const a = norm(dbText)
  const b = norm(transcriptText)
  return a === b || (a !== '' && dbText.trimEnd().endsWith('…') && b.startsWith(a))
}

/** Quantas mensagens do usuario no transcript casam com `text` (rewind com texto repetido). */
export function countUserText(messages: readonly TranscriptMessage[], text: string): number {
  return messages.filter((m) => {
    const own = m.type === 'user' ? firstText(m.message) : null
    return own !== null && sameUserText(text, own)
  }).length
}

/**
 * Uuid da mensagem que vem antes da mensagem do usuario que casa com `text`.
 * `laterSame`: quantos prompts ativos iguais vieram depois do escolhido; com texto repetido
 * ("continua") pega o mesmo a contar do fim.
 */
export function findForkPoint(
  messages: readonly TranscriptMessage[],
  text: string,
  laterSame: number,
): string {
  const hits: number[] = []
  messages.forEach((m, i) => {
    if (m.type !== 'user') return
    const own = firstText(m.message)
    if (own !== null && sameUserText(text, own)) hits.push(i)
  })
  const at = hits[hits.length - 1 - laterSame]
  if (at === undefined)
    throw new DomainError('unavailable', 'Não achei essa mensagem na conversa do Líder.', {
      reason: 'rewind_not_found',
    })
  const before = messages[at - 1]
  if (!before)
    throw new DomainError('invalid_input', 'Não dá para voltar antes da primeira mensagem.', {
      reason: 'rewind_first_message',
    })
  return before.uuid
}

interface Sdk {
  getSessionMessages(id: string, o: { dir: string }): Promise<TranscriptMessage[]>
  forkSession(id: string, o: { dir: string; upToMessageId: string }): Promise<{ sessionId: string }>
}

/** SDK pelo caminho do adaptador (funciona no app empacotado: resolve a partir do script dele). */
export function createSessionCopier(): SessionCopier {
  let sdk: Promise<Sdk> | null = null
  const load = (): Promise<Sdk> => {
    sdk ??= import(
      pathToFileURL(
        createRequire(resolveAcpAgentScript('claude')).resolve('@anthropic-ai/claude-agent-sdk'),
      ).href
    ) as Promise<Sdk>
    return sdk
  }
  return {
    messages: async (id, cwd) => (await load()).getSessionMessages(id, { dir: cwd }),
    fork: async (id, cwd, upToMessageId) =>
      (await (await load()).forkSession(id, { dir: cwd, upToMessageId })).sessionId,
  }
}
