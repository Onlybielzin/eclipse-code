import { activeLeaderEvents, type LeaderActivityEvent } from '@shared/domain'

/**
 * "Trabalhando": o ultimo 'prompt' do Lider ainda nao tem 'turn_end' depois dele.
 * A lista vem ordenada por id; sem nenhum prompt, o Lider nao esta trabalhando.
 * So contam os eventos ativos: o que um rewind cortou nao vale.
 */
export function isLeaderWorking(all: readonly LeaderActivityEvent[]): boolean {
  const events = activeLeaderEvents(all)
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const kind = events[i]?.payload.kind
    if (kind === 'turn_end') return false
    if (kind === 'prompt') return true
  }
  return false
}

/** Texto devolvido pelo rewind vai antes do rascunho, separado por linha em branco; nunca apaga o rascunho. */
export function mergeRewindDraft(returned: string, draft: string): string {
  if (!draft.trim()) return returned
  return returned ? `${returned}\n\n${draft}` : draft
}

/** Junta eventos novos a lista (ordenada por id) sem repetir o mesmo id. */
export function mergeLeaderEvents(
  list: readonly LeaderActivityEvent[],
  incoming: readonly LeaderActivityEvent[],
): LeaderActivityEvent[] {
  const seen = new Set(list.map((e) => e.id))
  const fresh = incoming.filter((e) => !seen.has(e.id) && seen.add(e.id))
  return fresh.length === 0 ? [...list] : [...list, ...fresh].sort((a, b) => a.id - b.id)
}

/** Le o arquivo e devolve o conteudo em base64. */
export async function fileToBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  // Em blocos: String.fromCharCode(...bytes) estoura a pilha em arquivo grande.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

/** Acesso remoto: o servidor aceita no maximo 1,5 MB por POST (MAX_BODY do remoteServer). */
export const REMOTE_BODY_LIMIT = 1_500_000
/** Pelo celular, cada anexo passa de 1 MB so se for imagem que da para reduzir. */
export const REMOTE_FILE_LIMIT = 1024 * 1024
// Folga para o envelope do POST (comando, ids, chaves JSON).
const REMOTE_BODY_MARGIN = 10_000
const REDUCIBLE = new Set(['image/png', 'image/jpeg', 'image/webp'])
// shortcut: duas tentativas fixas; se a foto ainda nao couber, o usuario recebe o erro.
const REDUCE_STEPS = [
  { maxSide: 1600, quality: 0.82 },
  { maxSide: 1280, quality: 0.7 },
] as const

export type RemoteFileDecision = 'keep' | 'reduce' | 'refuse'

/** Funcao pura: o que fazer com o arquivo no modo remoto (gif conta como arquivo comum). */
export function decideRemoteFile(file: File): RemoteFileDecision {
  if (file.size <= REMOTE_FILE_LIMIT) return 'keep'
  return REDUCIBLE.has(file.type) ? 'reduce' : 'refuse'
}

export type ImageReducer = (file: File, maxSide: number, quality: number) => Promise<Blob>

/** Reduz com canvas (APIs do navegador, sem dependencia): lado maior ate maxSide, saida JPEG. */
export const reduceImageWithCanvas: ImageReducer = async (file, maxSide, quality) => {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Não deu para reduzir a imagem neste navegador.')
  // Fundo branco: PNG transparente vira preto em JPEG.
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', quality))
  if (!blob) throw new Error('Não deu para reduzir a imagem neste navegador.')
  return blob
}

export interface LeaderAttachmentPayload {
  name: string
  mimeType: string
  dataBase64: string
}

/**
 * Monta os anexos em base64. No computador nada muda. No modo remoto reduz imagem grande,
 * recusa outro arquivo grande e confere que o corpo todo cabe em REMOTE_BODY_LIMIT.
 * Lanca Error com a mensagem para a tela.
 */
export async function prepareLeaderAttachments(
  text: string,
  files: readonly File[],
  opts: { remote: boolean; reduce: ImageReducer },
): Promise<LeaderAttachmentPayload[]> {
  const attachments: LeaderAttachmentPayload[] = []
  for (const f of files) {
    let source: Blob = f
    let name = f.name
    let mimeType = f.type || 'application/octet-stream'
    const decision = opts.remote ? decideRemoteFile(f) : 'keep'
    if (decision === 'refuse') {
      throw new Error(
        'Pelo celular, arquivos acima de 1 MB não são enviados. Anexe pelo computador.',
      )
    }
    if (decision === 'reduce') {
      let reduced: Blob | null = null
      for (const step of REDUCE_STEPS) {
        const blob = await opts.reduce(f, step.maxSide, step.quality)
        if (blob.size <= REMOTE_FILE_LIMIT) {
          reduced = blob
          break
        }
      }
      if (!reduced)
        throw new Error(`Não deu para reduzir "${f.name}" até 1 MB. Anexe pelo computador.`)
      source = reduced
      name = name.replace(/\.[^./\\]+$/, '') + '.jpg'
      mimeType = 'image/jpeg'
    }
    attachments.push({
      name,
      mimeType,
      dataBase64: await fileToBase64(source),
    })
  }
  if (opts.remote) {
    const size = JSON.stringify({ text, attachments }).length
    if (size > REMOTE_BODY_LIMIT - REMOTE_BODY_MARGIN) {
      throw new Error(
        'Pelo celular, a soma do texto e dos anexos passa de 1,5 MB. Envie menos anexos ou anexe pelo computador.',
      )
    }
  }
  return attachments
}

/**
 * Arquivos de um Ctrl+V. O navegador chama toda imagem colada de "image.png"; ela ganha um nome
 * com a hora para não repetir entre colagens.
 */
export function pastedFiles(data: Pick<DataTransfer, 'files'> | null, now: Date): File[] {
  const list = data ? Array.from(data.files) : []
  const hhmmss = now.toTimeString().slice(0, 8).replaceAll(':', '')
  return list.map((f, i) => {
    if (f.name && f.name !== 'image.png') return f
    const ext = f.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png'
    const suffix = list.length > 1 ? `-${i + 1}` : ''
    return new File([f], `imagem-colada-${hhmmss}${suffix}.${ext}`, { type: f.type })
  })
}
