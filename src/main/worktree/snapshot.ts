/**
 * Foto dos arquivos da worktree para o rewind do chat. A foto e um commit solto (sem pai)
 * guardado em refs/worktree/eclipse/rewind/<nome>: o ref e por worktree, some junto com ela e
 * nao vai no push de branches. Tudo roda num indice temporario: HEAD, commits, o indice real
 * (staged) e os arquivos ignorados nao mudam.
 * shortcut: repo aninhado e submodulo entram como gitlink e o conteudo deles nao volta; tratar quando pedirem.
 */
import { randomUUID } from 'node:crypto'
import { copyFile, lstat, rm, stat, utimes } from 'node:fs/promises'
import { devNull } from 'node:os'
import { join } from 'node:path'
import { DomainError } from '@shared/domain'
import { runGit } from './git'

const REF_PREFIX = 'refs/worktree/eclipse/rewind/'
const NAME_FORMAT = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

/** commit-tree nao pode falhar por falta de identidade nem por gpgsign; sem hooks. */
const GIT_FLAGS = [
  '-c',
  'user.name=Eclipse Code',
  '-c',
  'user.email=eclipse@localhost',
  '-c',
  'commit.gpgsign=false',
  '-c',
  `core.hooksPath=${devNull}`,
]

/** Saida crua (sem trim): listas com -z e nomes com espaco ou quebra de linha. */
async function gitRaw(
  args: string[],
  cwd: string,
  env?: Record<string, string>,
  input?: string,
): Promise<string> {
  const result = await runGit([...GIT_FLAGS, ...args], cwd, 'mutation', env, input)
  if (result.exitCode !== 0) {
    throw new DomainError('unavailable', 'Não foi possível guardar ou voltar os arquivos.', {
      reason: 'rewind_git_failed',
      debug: `git ${args[0]}: ${result.stderr.trim().slice(0, 500)}`,
    })
  }
  return result.stdout
}

async function git(
  args: string[],
  cwd: string,
  env?: Record<string, string>,
  input?: string,
): Promise<string> {
  return (await gitRaw(args, cwd, env, input)).trim()
}

const nulList = (out: string): string[] => out.split('\0').filter((p) => p.length > 0)

/** Arquivos ignorados agora (pastas inteiras vêm com "/" no fim). */
async function listIgnored(worktree: string): Promise<string[]> {
  return nulList(
    await gitRaw(['ls-files', '-o', '-i', '--exclude-standard', '--directory', '-z'], worktree),
  )
}

/** Caminhos da foto (so arquivos), nomes crus. */
async function listTree(worktree: string, name: string): Promise<string[]> {
  return nulList(
    await gitRaw(['ls-tree', '-r', '-z', '--name-only', `${REF_PREFIX}${name}`], worktree),
  )
}

/** A lista de ignorados fica em JSON na ultima linha do corpo do commit da foto. */
async function readIgnored(worktree: string, name: string): Promise<string[]> {
  const body = await git(['log', '-1', '--format=%B', `${REF_PREFIX}${name}`], worktree)
  try {
    const parsed: unknown = JSON.parse(body.split('\n').pop() ?? '')
    return Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === 'string') : []
  } catch {
    return [] // foto antiga, sem lista
  }
}

const isIgnoredBy = (path: string, ignored: readonly string[]): boolean =>
  ignored.some((e) => e === path || (e.endsWith('/') && path.startsWith(e)))

function assertName(name: string): void {
  if (!NAME_FORMAT.test(name)) throw new DomainError('invalid_input', 'nome de foto inválido')
}

/** Indice temporario com o conteudo da worktree inteira (novos incluidos, ignorados fora). `force`: caminhos que entram mesmo ignorados. */
async function stage(
  worktree: string,
  force: readonly string[] = [],
): Promise<{ indexFile: string; tree: string }> {
  const gitDir = await git(['rev-parse', '--absolute-git-dir'], worktree)
  const indexFile = join(gitDir, `eclipse-rewind-${randomUUID()}.idx`)
  try {
    // Parte do indice real para o add -A so reler o que mudou. Sem indice ainda: parte do vazio.
    // O git desconfia (racy) do arquivo com mtime >= mtime do indice e relê o conteudo. A copia
    // ganha mtime novo e a protecao some: uma edicao de mesmo tamanho no mesmo segundo do ultimo
    // add ficaria fora da foto. Por isso a copia leva o mtime do real, em segundos inteiros para
    // baixo (utimes do Node perde os nanossegundos; arredondar para cima esconderia o racy).
    // Se nao der para igualar o mtime, a copia nao serve: parte do vazio.
    try {
      const mtime = Math.floor((await stat(join(gitDir, 'index'))).mtimeMs / 1000)
      await copyFile(join(gitDir, 'index'), indexFile)
      await utimes(indexFile, mtime, mtime)
    } catch {
      await rm(indexFile, { force: true })
    }
    const env = { GIT_INDEX_FILE: indexFile }
    await git(['add', '-A'], worktree, env)
    if (force.length > 0)
      await gitRaw(
        ['add', '-f', '--pathspec-from-file=-', '--pathspec-file-nul'],
        worktree,
        { ...env, GIT_LITERAL_PATHSPECS: '1' },
        force.join('\0'),
      )
    return { indexFile, tree: await git(['write-tree'], worktree, env) }
  } catch (error) {
    await rm(indexFile, { force: true })
    throw error
  }
}

async function commitAs(worktree: string, name: string, tree: string): Promise<void> {
  const body = `eclipse rewind ${name}\n\n${JSON.stringify(await listIgnored(worktree))}\n`
  const commit = await git(['commit-tree', tree, '-F', '-'], worktree, undefined, body)
  await git(['update-ref', `${REF_PREFIX}${name}`, commit], worktree)
}

/** Guarda o estado dos arquivos da worktree com este nome (o mesmo nome sobrescreve). */
export async function takeSnapshot(worktree: string, name: string): Promise<void> {
  assertName(name)
  const { indexFile, tree } = await stage(worktree)
  try {
    await commitAs(worktree, name, tree)
  } finally {
    await rm(indexFile, { force: true })
  }
}

export async function hasSnapshot(worktree: string, name: string): Promise<boolean> {
  if (!NAME_FORMAT.test(name)) return false
  const result = await runGit(
    ['rev-parse', '--verify', '--quiet', `${REF_PREFIX}${name}^{commit}`],
    worktree,
    'observation',
  )
  return result.exitCode === 0
}

/**
 * Volta os arquivos para a foto `name`. Antes tira `antes-<id>` (rede de seguranca, devolvida
 * em `safety`); se ela falhar nada e restaurado. A `antes-` leva tambem os arquivos da foto que
 * hoje estao ignorados (o read-tree vai sobrescreve-los). Arquivo que a foto listava como
 * ignorado nao e apagado: o read-tree nao o enxerga mais.
 */
export async function restoreSnapshot(worktree: string, name: string): Promise<{ safety: string }> {
  assertName(name)
  if (!(await hasSnapshot(worktree, name)))
    throw new DomainError('unavailable', 'Não há foto dos arquivos para este ponto.', {
      reason: 'rewind_no_snapshot',
    })
  const safety = `antes-${randomUUID()}`
  const target = await listTree(worktree, name)
  const targetSet = new Set(target)
  // So forca arquivo da foto que esta ignorado agora e existe como arquivo: pasta, symlink no
  // caminho ou repo aninhado falhariam no add -f, e pasta ignorada levaria tudo de dentro.
  const ignoredNow = await listIgnored(worktree)
  const onDisk: string[] = []
  await Promise.all(
    target
      .filter((p) => isIgnoredBy(p, ignoredNow))
      .map((p) =>
        lstat(join(worktree, p)).then(
          (st) => void (st.isDirectory() || onDisk.push(p)),
          () => undefined,
        ),
      ),
  )
  // O read-tree -u apaga arquivo ignorado que esta no caminho (pasta no lugar de arquivo da foto
  // ou arquivo no lugar de pasta). Recusa antes de mexer em qualquer coisa.
  const blocked = (p: string): boolean =>
    ignoredNow.some((e) =>
      e.endsWith('/') ? e.startsWith(`${p}/`) : p.startsWith(`${e}/`) || e.startsWith(`${p}/`),
    )
  if (target.some(blocked))
    throw new DomainError('unavailable', 'Há arquivos ignorados no caminho; nada foi mudado.', {
      reason: 'rewind_ignored_in_the_way',
    })
  const { indexFile, tree } = await stage(worktree, onDisk)
  const env = { GIT_INDEX_FILE: indexFile }
  try {
    // Repo aninhado onde a foto tem arquivos: o read-tree apagaria o conteudo dele.
    const nested = nulList(await gitRaw(['ls-files', '-s', '-z'], worktree, env))
      .filter((l) => l.startsWith('160000 '))
      .map((l) => l.slice(l.indexOf('\t') + 1))
    if (target.some((p) => nested.some((g) => p.startsWith(`${g}/`))))
      throw new DomainError(
        'unavailable',
        'Há um repositório dentro dos arquivos; nada foi mudado.',
        {
          reason: 'rewind_nested_repo',
        },
      )
    await commitAs(worktree, safety, tree)
    // Lista da `antes-` lida agora: se falhar aqui nada mudou; depois do read-tree uma leitura
    // falha apagaria a foto inteira na limpeza.
    const before = new Set(await listTree(worktree, safety))
    // Caminho que sairia (esta em `antes-`, nao na foto) mas a foto listava como ignorado: sai so
    // do indice temporario e vira "nao rastreado"; o arquivo fica no disco.
    const ignored = await readIgnored(worktree, name)
    const keep = [...before].filter((p) => !targetSet.has(p) && isIgnoredBy(p, ignored))
    if (keep.length > 0)
      await gitRaw(
        ['update-index', '--force-remove', '-z', '--stdin'],
        worktree,
        env,
        keep.join('\0'),
      )
    // O read-tree parte do indice sem os caminhos guardados: com `antes-` como origem ele
    // tentaria remove-los e recusaria o "arquivo nao rastreado".
    const from =
      keep.length > 0 ? await git(['write-tree'], worktree, env) : `${REF_PREFIX}${safety}`
    try {
      await git(['read-tree', '-m', '-u', from, `${REF_PREFIX}${name}`], worktree, env)
    } catch (error) {
      // Falhou no meio (permissao, disco): volta para a foto de seguranca. --reset -u nao apaga
      // arquivo ignorado. Se o retorno tambem falhar, o erro original sai do mesmo jeito.
      await git(['read-tree', '--reset', '-u', `${REF_PREFIX}${safety}`], worktree, env).catch(
        () => undefined,
      )
      // Arquivo da foto que a tentativa recriou e que `antes-` nao tem (nao existia no disco).
      // Pasta que hoje e symlink fica de fora: o rm seguiria o link e apagaria o destino.
      const underFile = (p: string): boolean =>
        p.split('/').some((_, i, parts) => i > 0 && before.has(parts.slice(0, i).join('/')))
      await Promise.all(
        target
          .filter((p) => !before.has(p) && !underFile(p))
          .map((p) => rm(join(worktree, p), { force: true })),
      )
      if (error instanceof DomainError)
        throw new DomainError(error.code, error.message, { ...error.details, safety })
      throw error
    }
  } finally {
    await rm(indexFile, { force: true })
  }
  return { safety }
}
