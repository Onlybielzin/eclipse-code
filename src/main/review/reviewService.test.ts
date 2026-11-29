// Revisao contra repositorios git temporarios reais.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { gitEnv } from '../worktree/git'
import { readChanges, readDiff, readFile, readTree } from './reviewService'

let dir: string
let outside: string
function git(...args: string[]): void {
  execFileSync(
    'git',
    ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args],
    { cwd: dir, env: gitEnv('mutation') },
  )
}
const ctx = () => ({ cwd: dir, baseBranch: 'main' as string | null })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'review-'))
  outside = mkdtempSync(join(tmpdir(), 'review-out-'))
  git('init', '-q', '-b', 'main')
  writeFileSync(join(dir, 'a.txt'), 'um\ndois\ntres\n')
  writeFileSync(join(dir, 'velho.txt'), 'conteudo longo o bastante\npara o rename\nser detectado\n')
  writeFileSync(join(dir, 'gone.txt'), 'x\n')
  writeFileSync(join(dir, '.gitignore'), 'ignorado.log\n')
  git('add', '.')
  git('commit', '-q', '-m', 'base')
  git('checkout', '-q', '-b', 'feat')
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  rmSync(outside, { recursive: true, force: true })
})

describe('readChanges', () => {
  it('lista commitado, não commitado, não rastreado, removido, renomeado e binário', async () => {
    writeFileSync(join(dir, 'c.txt'), 'novo\n')
    git('add', 'c.txt')
    git('commit', '-q', '-m', 'c')
    writeFileSync(join(dir, 'a.txt'), 'um\nDOIS\ntres\nquatro\n') // +2 -1
    git('mv', 'velho.txt', 'novo.txt')
    git('rm', '-q', 'gone.txt')
    writeFileSync(join(dir, 'solto.txt'), 'a\nb\n') // nao rastreado
    writeFileSync(join(dir, 'ignorado.log'), 'lixo\n')
    writeFileSync(join(dir, 'bin.dat'), Buffer.from([0, 1, 2, 0, 3]))
    const r = await readChanges(ctx())
    expect(r.base).toBe('main')
    const by = Object.fromEntries(r.files.map((f) => [f.path, f]))
    expect(by['c.txt']).toMatchObject({ status: 'A', added: 1, removed: 0 })
    expect(by['a.txt']).toMatchObject({ status: 'M', added: 2, removed: 1 })
    expect(by['novo.txt']).toMatchObject({ status: 'R', oldPath: 'velho.txt' })
    expect(by['gone.txt']).toMatchObject({ status: 'D', removed: 1 })
    expect(by['solto.txt']).toMatchObject({ status: 'A', added: 2 })
    expect(by['bin.dat']).toMatchObject({ status: 'A', binary: true })
    expect(by['ignorado.log']).toBeUndefined()
  })

  it('sem mudança devolve lista vazia', async () => {
    expect((await readChanges(ctx())).files).toEqual([])
  })

  it('base inexistente vira erro de domínio em português', async () => {
    await expect(readChanges({ cwd: dir, baseBranch: 'nao-existe' })).rejects.toThrow(/base/)
  })
})

describe('readDiff', () => {
  it('devolve linhas com números antigo e novo', async () => {
    writeFileSync(join(dir, 'a.txt'), 'um\nDOIS\ntres\n')
    const d = await readDiff(ctx(), 'a.txt')
    expect(d.lines[0]).toMatchObject({ kind: 'hunk' })
    expect(d.lines).toContainEqual({ kind: 'del', oldNo: 2, newNo: null, text: 'dois' })
    expect(d.lines).toContainEqual({ kind: 'add', oldNo: null, newNo: 2, text: 'DOIS' })
    expect(d.lines).toContainEqual({ kind: 'ctx', oldNo: 1, newNo: 1, text: 'um' })
  })

  it('arquivo não rastreado vira tudo adicionado', async () => {
    writeFileSync(join(dir, 'solto.txt'), 'a\nb\n')
    const d = await readDiff(ctx(), 'solto.txt')
    expect(d.lines.filter((l) => l.kind === 'add')).toHaveLength(2)
  })

  it('rename mostra só o que mudou', async () => {
    git('mv', 'velho.txt', 'novo.txt')
    writeFileSync(join(dir, 'novo.txt'), 'conteudo longo o bastante\npara o rename\nser detectado!\n')
    const d = await readDiff(ctx(), 'novo.txt')
    expect(d.lines.filter((l) => l.kind === 'add' || l.kind === 'del')).toHaveLength(2)
  })

  it('binário não mostra linhas', async () => {
    writeFileSync(join(dir, 'bin.dat'), Buffer.from([0, 1, 2, 0, 3]))
    const d = await readDiff(ctx(), 'bin.dat')
    expect(d).toMatchObject({ binary: true, lines: [] })
  })

  it('diff enorme é truncado', async () => {
    writeFileSync(join(dir, 'grande.txt'), 'linha de teste\n'.repeat(120_000)) // ~1,7 MB
    const d = await readDiff(ctx(), 'grande.txt')
    expect(d.truncated).toBe(true)
    expect(d.lines.length).toBeLessThan(120_000)
  })
})

describe('caminhos recusados', () => {
  it('recusa .., absoluto, vazio e symlink para fora', async () => {
    writeFileSync(join(outside, 'segredo.txt'), 'segredo\n')
    symlinkSync(join(outside, 'segredo.txt'), join(dir, 'link.txt'))
    symlinkSync(outside, join(dir, 'pasta-link'))
    for (const p of ['../x', 'a/../../x', '/etc/passwd', '', 'link.txt', 'pasta-link/segredo.txt']) {
      await expect(readFile(ctx(), p)).rejects.toThrow()
    }
    await expect(readDiff(ctx(), '../x')).rejects.toThrow()
    await expect(readDiff(ctx(), '/etc/passwd')).rejects.toThrow()
  })

  it('symlink para fora não rastreado não vaza na lista de mudados', async () => {
    writeFileSync(join(outside, 'segredo.txt'), 'segredo\n')
    symlinkSync(join(outside, 'segredo.txt'), join(dir, 'link.txt'))
    const r = await readChanges(ctx())
    expect(r.files.find((f) => f.path === 'link.txt')?.added).toBe(0)
    await expect(readDiff(ctx(), 'link.txt')).rejects.toThrow()
  })
})

describe('FIFO na worktree', () => {
  it('não trava a lista nem a leitura', async () => {
    execFileSync('mkfifo', [join(dir, 'cano')])
    // O git nao lista FIFO; quem pode travar e o open direto pedido pela tela.
    await readChanges(ctx())
    await expect(readFile(ctx(), 'cano')).rejects.toThrow()
  })
})

describe('readFile e readTree', () => {
  it('lê o arquivo, trunca o grande e marca binário', async () => {
    mkdirSync(join(dir, 'sub'))
    writeFileSync(join(dir, 'sub', 'f.txt'), 'oi\n')
    writeFileSync(join(dir, 'big.txt'), 'x'.repeat(1_100_000))
    writeFileSync(join(dir, 'bin.dat'), Buffer.from([0, 1, 2]))
    expect(await readFile(ctx(), 'sub/f.txt')).toMatchObject({ content: 'oi\n', truncated: false, binary: false })
    const big = await readFile(ctx(), 'big.txt')
    expect(big.truncated).toBe(true)
    expect(big.content.length).toBe(1_048_576)
    expect(await readFile(ctx(), 'bin.dat')).toMatchObject({ binary: true, content: '' })
  })

  it('árvore tem rastreados e não rastreados sem ignorados', async () => {
    writeFileSync(join(dir, 'solto.txt'), 'a')
    writeFileSync(join(dir, 'ignorado.log'), 'a')
    const t = await readTree(ctx())
    expect(t.paths).toContain('a.txt')
    expect(t.paths).toContain('solto.txt')
    expect(t.paths).not.toContain('ignorado.log')
  })
})
