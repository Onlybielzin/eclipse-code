// Foto dos arquivos da worktree (rewind do chat) com um repo git real em pasta temporária.
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  chmodSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { hasSnapshot, restoreSnapshot, takeSnapshot } from './snapshot'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** Ambiente de git limpo: sem identidade nem gpg da máquina do dev. */
const env = {
  ...process.env,
  HOME: tmpdir(),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
}
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()

function repo(opts: { identity?: boolean } = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'eclipse-snap-'))
  dirs.push(dir)
  git(dir, 'init', '-q', '-b', 'main')
  if (opts.identity !== false) {
    git(dir, 'config', 'user.name', 'T')
    git(dir, 'config', 'user.email', 't@t')
  }
  writeFileSync(join(dir, '.gitignore'), 'ignorado.log\n')
  writeFileSync(join(dir, 'a.txt'), 'a1\n')
  writeFileSync(join(dir, 'b.txt'), 'b1\n')
  git(dir, 'add', '-A')
  git(dir, '-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'base')
  return dir
}
const read = (dir: string, f: string) => readFileSync(join(dir, f), 'utf8')

describe('foto dos arquivos da worktree', () => {
  it('restaura editado, apagado e novo; HEAD, ignorado e índice real ficam', async () => {
    const dir = repo()
    writeFileSync(join(dir, 'ignorado.log'), 'lixo1\n')
    writeFileSync(join(dir, 'staged.txt'), 's1\n')
    git(dir, 'add', 'staged.txt')
    await takeSnapshot(dir, 't1')
    const head = git(dir, 'rev-parse', 'HEAD')
    const indexBefore = git(dir, 'ls-files', '-s')

    writeFileSync(join(dir, 'a.txt'), 'a2\n')
    rmSync(join(dir, 'b.txt'))
    mkdirSync(join(dir, 'pasta'))
    writeFileSync(join(dir, 'pasta', 'novo.txt'), 'n\n')
    writeFileSync(join(dir, 'ignorado.log'), 'lixo2\n')

    await restoreSnapshot(dir, 't1')
    expect(read(dir, 'a.txt')).toBe('a1\n')
    expect(read(dir, 'b.txt')).toBe('b1\n')
    expect(existsSync(join(dir, 'pasta', 'novo.txt'))).toBe(false)
    expect(read(dir, 'ignorado.log')).toBe('lixo2\n')
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(head)
    expect(git(dir, 'ls-files', '-s')).toBe(indexBefore)
    expect(git(dir, 'diff', '--cached', '--name-only')).toBe('staged.txt')
    // Nenhum índice temporário sobra no git-dir.
    const gitDir = git(dir, 'rev-parse', '--absolute-git-dir')
    expect(readdirSync(gitDir).filter((f) => f.includes('eclipse'))).toEqual([])
  })

  it('commit feito depois da foto: HEAD fica, arquivos voltam', async () => {
    const dir = repo()
    await takeSnapshot(dir, 't1')
    writeFileSync(join(dir, 'a.txt'), 'a2\n')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'meio')
    const head = git(dir, 'rev-parse', 'HEAD')
    await restoreSnapshot(dir, 't1')
    expect(read(dir, 'a.txt')).toBe('a1\n')
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(head)
  })

  it('restaurar devolve a foto "antes-" que traz tudo de volta', async () => {
    const dir = repo()
    await takeSnapshot(dir, 't1')
    writeFileSync(join(dir, 'a.txt'), 'a2\n')
    writeFileSync(join(dir, 'novo.txt'), 'n\n')
    const { safety } = await restoreSnapshot(dir, 't1')
    expect(safety).toMatch(/^antes-/)
    expect(existsSync(join(dir, 'novo.txt'))).toBe(false)
    await restoreSnapshot(dir, safety)
    expect(read(dir, 'a.txt')).toBe('a2\n')
    expect(read(dir, 'novo.txt')).toBe('n\n')
  })

  it('repo sem user.name e com gpgsign ligado ainda tira a foto', async () => {
    const dir = repo({ identity: false })
    git(dir, 'config', 'commit.gpgsign', 'true')
    await takeSnapshot(dir, 't1')
    expect(await hasSnapshot(dir, 't1')).toBe(true)
  })

  it('sem foto: hasSnapshot é false e restaurar recusa sem mexer nos arquivos', async () => {
    const dir = repo()
    writeFileSync(join(dir, 'a.txt'), 'a2\n')
    expect(await hasSnapshot(dir, 'nao-existe')).toBe(false)
    await expect(restoreSnapshot(dir, 'nao-existe')).rejects.toMatchObject({
      code: 'unavailable',
      details: { reason: 'rewind_no_snapshot' },
    })
    expect(read(dir, 'a.txt')).toBe('a2\n')
  })

  it('nome fora do formato é recusado', async () => {
    const dir = repo()
    for (const bad of ['', '../x', 'a b', 'a/b', '-x']) {
      await expect(takeSnapshot(dir, bad)).rejects.toMatchObject({ code: 'invalid_input' })
    }
  })

  it('edição de mesmo tamanho no mesmo segundo do índice (racy git) entra na foto', async () => {
    const dir = repo()
    git(dir, 'config', 'core.trustctime', 'false')
    const t = Math.floor(Date.now() / 1000) - 60
    writeFileSync(join(dir, 'a.txt'), '1\n')
    utimesSync(join(dir, 'a.txt'), t, t)
    git(dir, 'add', 'a.txt')
    utimesSync(join(git(dir, 'rev-parse', '--absolute-git-dir'), 'index'), t, t)
    writeFileSync(join(dir, 'a.txt'), '2\n')
    utimesSync(join(dir, 'a.txt'), t, t)
    await takeSnapshot(dir, 't1')
    expect(git(dir, 'show', 'refs/worktree/eclipse/rewind/t1:a.txt')).toBe('2')
  })

  it('pasta que virou symlink: a volta funciona e o destino do link fica intacto', async () => {
    const dir = repo()
    mkdirSync(join(dir, 'd'))
    writeFileSync(join(dir, 'd', 'x.txt'), 'x1\n')
    await takeSnapshot(dir, 't1')
    const fora = mkdtempSync(join(tmpdir(), 'eclipse-snap-fora-'))
    dirs.push(fora)
    writeFileSync(join(fora, 'x.txt'), 'fora\n')
    rmSync(join(dir, 'd'), { recursive: true })
    symlinkSync(fora, join(dir, 'd'))

    const { safety } = await restoreSnapshot(dir, 't1')
    expect(read(dir, 'd/x.txt')).toBe('x1\n')
    expect(read(fora, 'x.txt')).toBe('fora\n')
    await restoreSnapshot(dir, safety)
    expect(read(dir, 'd/x.txt')).toBe('fora\n')
  })

  it('pasta que virou repo aninhado: recusa sem mudar nada', async () => {
    const dir = repo()
    mkdirSync(join(dir, 'd'))
    writeFileSync(join(dir, 'd', 'x.txt'), 'x1\n')
    await takeSnapshot(dir, 't1')
    writeFileSync(join(dir, 'd', 'x.txt'), 'x2\n')
    git(join(dir, 'd'), 'init', '-q', '-b', 'main')
    git(join(dir, 'd'), 'add', '-A')
    git(join(dir, 'd'), '-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'n')

    await expect(restoreSnapshot(dir, 't1')).rejects.toMatchObject({
      code: 'unavailable',
      details: { reason: 'rewind_nested_repo' },
    })
    expect(existsSync(join(dir, 'd', '.git'))).toBe(true)
    expect(read(dir, 'd/x.txt')).toBe('x2\n')
  })

  it('arquivo que virou pasta com ignorado dentro: o ignorado não some', async () => {
    const dir = repo()
    writeFileSync(join(dir, '.gitignore'), 'ignorado.log\n*.env\n')
    writeFileSync(join(dir, 'f'), 'f1\n')
    await takeSnapshot(dir, 't1')
    rmSync(join(dir, 'f'))
    mkdirSync(join(dir, 'f'))
    writeFileSync(join(dir, 'f', 's.env'), 'segredo\n')
    writeFileSync(join(dir, 'f', 'o.txt'), 'o\n')

    // f não pode ser arquivo e pasta ao mesmo tempo: recusa sem apagar o s.env.
    await expect(restoreSnapshot(dir, 't1')).rejects.toMatchObject({
      code: 'unavailable',
      details: { reason: 'rewind_ignored_in_the_way' },
    })
    expect(read(dir, 'f/s.env')).toBe('segredo\n')
    expect(read(dir, 'f/o.txt')).toBe('o\n')
  })

  it.skipIf(process.getuid?.() === 0)(
    'read-tree que falha no meio volta para a foto de segurança e informa o nome dela',
    async () => {
      const dir = repo()
      mkdirSync(join(dir, 'pasta'))
      writeFileSync(join(dir, 'pasta', 'x.txt'), 'x1\n')
      await takeSnapshot(dir, 't1')
      writeFileSync(join(dir, 'a.txt'), 'a2\n')
      writeFileSync(join(dir, 'pasta', 'x.txt'), 'x2\n')
      chmodSync(join(dir, 'pasta'), 0o555)
      try {
        const error = await restoreSnapshot(dir, 't1').then(
          () => null,
          (e: unknown) => e,
        )
        expect(error).toMatchObject({ code: 'unavailable' })
        const safety = (error as { details: { safety: string } }).details.safety
        expect(safety).toMatch(/^antes-/)
        expect(await hasSnapshot(dir, safety)).toBe(true)
        chmodSync(join(dir, 'pasta'), 0o755)
        // Voltou ao estado de antes da tentativa, nada pela metade.
        expect(read(dir, 'a.txt')).toBe('a2\n')
        expect(read(dir, 'pasta/x.txt')).toBe('x2\n')
      } finally {
        chmodSync(join(dir, 'pasta'), 0o755)
      }
    },
  )

  it('arquivo ignorado na foto que deixou de ser ignorado fica no disco na volta', async () => {
    const dir = repo()
    writeFileSync(join(dir, '.gitignore'), 'ignorado.log\n.env\nseg*\ncache/\n')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'ign')
    const odd = 'seg ç\nx.env'
    writeFileSync(join(dir, '.env'), 'segredo\n')
    writeFileSync(join(dir, odd), 'odd\n')
    mkdirSync(join(dir, 'cache'))
    writeFileSync(join(dir, 'cache', 'c.bin'), 'c\n')
    mkdirSync(join(dir, 'node_modules'))
    writeFileSync(join(dir, 'node_modules', 'm.js'), 'm1\n')
    writeFileSync(join(dir, '.gitignore'), 'ignorado.log\n.env\nseg*\ncache/\nnode_modules/\n')
    await takeSnapshot(dir, 't1')
    // O turno tira as linhas do .gitignore: os arquivos passam a ser "novos".
    writeFileSync(join(dir, '.gitignore'), 'ignorado.log\nnode_modules/\n')
    writeFileSync(join(dir, 'node_modules', 'm.js'), 'm2\n')

    const { safety } = await restoreSnapshot(dir, 't1')
    expect(read(dir, '.gitignore')).toBe('ignorado.log\n.env\nseg*\ncache/\nnode_modules/\n')
    expect(read(dir, '.env')).toBe('segredo\n')
    expect(read(dir, odd)).toBe('odd\n')
    expect(read(dir, 'cache/c.bin')).toBe('c\n')
    expect(read(dir, 'node_modules/m.js')).toBe('m2\n')

    await restoreSnapshot(dir, safety)
    expect(read(dir, '.gitignore')).toBe('ignorado.log\nnode_modules/\n')
    expect(read(dir, '.env')).toBe('segredo\n')
    expect(read(dir, odd)).toBe('odd\n')
    expect(read(dir, 'cache/c.bin')).toBe('c\n')
    expect(read(dir, 'node_modules/m.js')).toBe('m2\n')
  })

  it('arquivo da foto que depois virou ignorado: o conteúdo atual volta pela foto "antes-"', async () => {
    const dir = repo()
    writeFileSync(join(dir, 'novo ç.txt'), 'v1\n')
    await takeSnapshot(dir, 't1')
    writeFileSync(join(dir, '.gitignore'), 'ignorado.log\nnovo*\n')
    writeFileSync(join(dir, 'novo ç.txt'), 'v2\n')

    const { safety } = await restoreSnapshot(dir, 't1')
    expect(read(dir, 'novo ç.txt')).toBe('v1\n')
    await restoreSnapshot(dir, safety)
    expect(read(dir, 'novo ç.txt')).toBe('v2\n')
    expect(read(dir, '.gitignore')).toBe('ignorado.log\nnovo*\n')
  })

  it.skipIf(process.getuid?.() === 0)(
    'read-tree que falha no meio não deixa arquivo recriado pela tentativa',
    async () => {
      const dir = repo()
      writeFileSync(join(dir, 'a-novo.txt'), 'n\n')
      mkdirSync(join(dir, 'pasta'))
      writeFileSync(join(dir, 'pasta', 'x.txt'), 'x1\n')
      await takeSnapshot(dir, 't1')
      rmSync(join(dir, 'a-novo.txt'))
      writeFileSync(join(dir, 'pasta', 'x.txt'), 'x2\n')
      chmodSync(join(dir, 'pasta'), 0o555)
      try {
        await expect(restoreSnapshot(dir, 't1')).rejects.toMatchObject({ code: 'unavailable' })
        expect(existsSync(join(dir, 'a-novo.txt'))).toBe(false)
      } finally {
        chmodSync(join(dir, 'pasta'), 0o755)
      }
    },
  )

  it.skipIf(process.getuid?.() === 0)(
    'falha no meio com pasta que virou symlink não apaga o arquivo do destino do link',
    async () => {
      const dir = repo()
      const fora = mkdtempSync(join(tmpdir(), 'eclipse-fora-'))
      dirs.push(fora)
      writeFileSync(join(fora, 'x.txt'), 'de fora\n')
      for (const pasta of ['d', 'pasta']) {
        mkdirSync(join(dir, pasta))
        writeFileSync(join(dir, pasta, 'x.txt'), 'x1\n')
      }
      await takeSnapshot(dir, 't1')
      rmSync(join(dir, 'd'), { recursive: true })
      symlinkSync(fora, join(dir, 'd'))
      writeFileSync(join(dir, 'pasta', 'x.txt'), 'x2\n')
      chmodSync(join(dir, 'pasta'), 0o555)
      try {
        await expect(restoreSnapshot(dir, 't1')).rejects.toMatchObject({ code: 'unavailable' })
        expect(read(fora, 'x.txt')).toBe('de fora\n')
      } finally {
        chmodSync(join(dir, 'pasta'), 0o755)
      }
    },
  )

  it('a foto vive em refs/worktree (não vai nas branches)', async () => {
    const dir = repo()
    await takeSnapshot(dir, 't1')
    expect(git(dir, 'for-each-ref', 'refs/heads')).not.toContain('rewind')
    expect(git(dir, 'rev-parse', '--verify', 'refs/worktree/eclipse/rewind/t1')).toMatch(
      /^[0-9a-f]{40}/,
    )
  })
})
