import { describe, expect, it, vi } from 'vitest'
import {
  REMOTE_BODY_LIMIT,
  REMOTE_FILE_LIMIT,
  decideRemoteFile,
  mergeRewindDraft,
  pastedFiles,
  prepareLeaderAttachments,
} from './leaderChat'

const file = (name: string, type: string, size: number): File =>
  new File([new Uint8Array(size)], name, { type })

describe('decideRemoteFile', () => {
  it('decide por tipo e tamanho', () => {
    expect(decideRemoteFile(file('a.png', 'image/png', 10))).toBe('keep')
    expect(decideRemoteFile(file('a.png', 'image/png', REMOTE_FILE_LIMIT))).toBe('keep')
    expect(decideRemoteFile(file('a.png', 'image/png', REMOTE_FILE_LIMIT + 1))).toBe('reduce')
    expect(decideRemoteFile(file('a.jpg', 'image/jpeg', REMOTE_FILE_LIMIT + 1))).toBe('reduce')
    expect(decideRemoteFile(file('a.webp', 'image/webp', REMOTE_FILE_LIMIT + 1))).toBe('reduce')
    expect(decideRemoteFile(file('a.gif', 'image/gif', REMOTE_FILE_LIMIT + 1))).toBe('refuse')
    expect(decideRemoteFile(file('a.pdf', 'application/pdf', REMOTE_FILE_LIMIT + 1))).toBe('refuse')
  })
})

describe('prepareLeaderAttachments', () => {
  const big = () => file('foto.png', 'image/png', REMOTE_FILE_LIMIT + 1)

  it('no computador nada muda: sem redução e sem recusa', async () => {
    const reduce = vi.fn()
    const f = file('grande.pdf', 'application/pdf', REMOTE_FILE_LIMIT + 1)
    const out = await prepareLeaderAttachments('t', [f, big()], { remote: false, reduce })
    expect(reduce).not.toHaveBeenCalled()
    expect(out.map((a) => a.name)).toEqual(['grande.pdf', 'foto.png'])
  })

  it('no celular reduz a imagem grande e troca a extensão para .jpg', async () => {
    const reduce = vi.fn(async () => new Blob([new Uint8Array(1000)], { type: 'image/jpeg' }))
    const out = await prepareLeaderAttachments('oi', [big()], { remote: true, reduce })
    expect(reduce).toHaveBeenCalledTimes(1)
    expect(out).toHaveLength(1)
    expect(out[0]?.name).toBe('foto.jpg')
    expect(out[0]?.mimeType).toBe('image/jpeg')
  })

  it('tenta de novo com valores menores e desiste com erro', async () => {
    const reduce = vi.fn(async () => new Blob([new Uint8Array(REMOTE_FILE_LIMIT + 1)]))
    await expect(prepareLeaderAttachments('', [big()], { remote: true, reduce })).rejects.toThrow(
      /reduzir/,
    )
    expect(reduce).toHaveBeenCalledTimes(2)
  })

  it('no celular recusa arquivo que não é imagem acima de 1 MB', async () => {
    const f = file('a.pdf', 'application/pdf', REMOTE_FILE_LIMIT + 1)
    await expect(
      prepareLeaderAttachments('', [f], { remote: true, reduce: vi.fn() }),
    ).rejects.toThrow(
      'Pelo celular, arquivos acima de 1 MB não são enviados. Anexe pelo computador.',
    )
  })

  it('recusa quando a soma passa do corpo máximo', async () => {
    const files = [1, 2, 3].map((i) => file(`f${i}.txt`, 'text/plain', 600_000))
    expect(REMOTE_BODY_LIMIT).toBe(1_500_000)
    await expect(
      prepareLeaderAttachments('', files, { remote: true, reduce: vi.fn() }),
    ).rejects.toThrow(/soma/)
  })
})

describe('pastedFiles', () => {
  const at = new Date(2026, 11, 10, 14, 5, 9)
  it('sem arquivo no Ctrl+V não devolve nada (texto colado segue normal)', () => {
    expect(pastedFiles({ files: [] as unknown as FileList }, at)).toEqual([])
    expect(pastedFiles(null, at)).toEqual([])
  })
  it('imagem colada ganha nome com a hora; arquivo com nome próprio fica igual', () => {
    const shot = new File(['x'], 'image.png', { type: 'image/png' })
    const doc = new File(['y'], 'notas.txt', { type: 'text/plain' })
    const out = pastedFiles({ files: [shot, doc] as unknown as FileList }, at)
    expect(out.map((f) => f.name)).toEqual(['imagem-colada-140509-1.png', 'notas.txt'])
    expect(out[0]!.type).toBe('image/png')
  })
  it('jpeg colado vira .jpg', () => {
    const jpg = new File(['x'], 'image.png', { type: 'image/jpeg' })
    expect(pastedFiles({ files: [jpg] as unknown as FileList }, at)[0]!.name).toBe(
      'imagem-colada-140509.jpg',
    )
  })
})

describe('mergeRewindDraft', () => {
  it('sem rascunho, só o texto devolvido; com rascunho, o devolvido vem antes, em outro parágrafo', () => {
    expect(mergeRewindDraft('faça isto', '')).toBe('faça isto')
    expect(mergeRewindDraft('faça isto', '  \n')).toBe('faça isto')
    expect(mergeRewindDraft('faça isto', 'e depois aquilo')).toBe('faça isto\n\ne depois aquilo')
  })
  it('nunca apaga o rascunho, mesmo se o texto devolvido vier vazio (mensagem só com anexo)', () => {
    expect(mergeRewindDraft('', 'rascunho')).toBe('rascunho')
  })
})
