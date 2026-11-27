/**
 * Aba Revisao (so leitura): arquivos mudados contra a base, diff pronto para a tela, arvore e
 * conteudo de arquivo. Git so em modo 'observation'. `path` vem da tela: nunca confie nele
 * (sem absoluto, sem `..`, e o realpath tem de ficar dentro da pasta da tarefa).
 *
 * shortcut: lista de mudados le ate 1 MB de cada arquivo nao rastreado so para contar linhas;
 * mover para stream se aparecer pasta com milhares de arquivos novos grandes.
 */
import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { isAbsolute, join, sep } from 'node:path'
import { DomainError } from '@shared/domain'
import type {
  DiffLine,
  ReviewChanges,
  ReviewDiff,
  ReviewFile,
  ReviewFileContent,
  ReviewStatus,
  ReviewTree,
} from '@shared/review'
import { runGit } from '../worktree/git'

export const MAX_BYTES = 1024 * 1024
const MAX_TREE_PATHS = 20_000

export interface ReviewContext {
  /** Worktree da tarefa, ou a raiz do projeto quando a tarefa nao tem worktree. */
  cwd: string
  baseBranch: string | null
}

async function git(cwd: string, args: string[]): Promise<string> {
  // --literal-pathspecs: o caminho da tela nunca vira glob nem pathspec magico.
  const r = await runGit(['--literal-pathspecs', ...args], cwd, 'observation')
  if (r.exitCode !== 0) {
    throw new DomainError('unavailable', 'Não foi possível ler as mudanças com o git.', {
      debug: r.stderr.slice(0, 500),
    })
  }
  return r.stdout
}

async function resolveBase(cwd: string, baseBranch: string | null): Promise<string> {
  const name = baseBranch ?? 'HEAD'
  const mb = await runGit(['merge-base', 'HEAD', name], cwd, 'observation')
  const sha = mb.stdout.trim()
  if (mb.exitCode !== 0 || !sha) {
    throw new DomainError('unavailable', `Não foi possível achar a base "${name}" desta tarefa.`)
  }
  return sha
}

/** Valida o caminho vindo da tela. Devolve o caminho absoluto, ou null se o arquivo nao existe. */
async function safePath(cwd: string, path: string): Promise<string | null> {
  const bad = () => new DomainError('invalid_input', 'Caminho de arquivo inválido.')
  if (!path || path.includes('\0') || isAbsolute(path) || path.startsWith('\\')) throw bad()
  if (path.split(/[\\/]/).includes('..')) throw bad()
  const full = join(cwd, path)
  try {
    const [real, root] = await Promise.all([realpath(full), realpath(cwd)])
    if (real !== root && !real.startsWith(root + sep)) {
      throw new DomainError('invalid_input', 'O arquivo fica fora da pasta da tarefa.')
    }
    // Abre o caminho ja resolvido: menos janela para trocar o arquivo por symlink depois da conferencia.
    return real
  } catch (error) {
    if (error instanceof DomainError) throw error
    return null
  }
}

function looksBinary(buf: Buffer): boolean {
  return buf.subarray(0, 8000).includes(0)
}

/** Le ate MAX_BYTES do arquivo. */
async function readHead(full: string): Promise<{ buf: Buffer; truncated: boolean }> {
  // O_NONBLOCK: FIFO (mkfifo na worktree) nao trava o open; isFile recusa FIFO, socket e device.
  const handle = await open(full, constants.O_RDONLY | constants.O_NONBLOCK)
  try {
    if (!(await handle.stat()).isFile()) {
      throw new DomainError('invalid_input', 'Este caminho não é um arquivo comum.')
    }
    const buf = Buffer.alloc(MAX_BYTES + 1)
    const { bytesRead } = await handle.read(buf, 0, MAX_BYTES + 1, 0)
    return { buf: buf.subarray(0, Math.min(bytesRead, MAX_BYTES)), truncated: bytesRead > MAX_BYTES }
  } finally {
    await handle.close()
  }
}

function splitRecords(out: string): string[] {
  return out.split('\0').filter((x) => x !== '')
}

/** Arquivo nao rastreado: soma linhas lendo o conteudo; link simbolico e binario nao contam. */
async function untrackedFile(cwd: string, path: string): Promise<ReviewFile> {
  const file: ReviewFile = { path, oldPath: null, status: 'A', added: 0, removed: 0, binary: false }
  try {
    const full = join(cwd, path)
    if ((await lstat(full)).isSymbolicLink()) return file
    const { buf } = await readHead(full)
    if (looksBinary(buf)) return { ...file, binary: true }
    const text = buf.toString('utf8')
    const lines = text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
    return { ...file, added: lines }
  } catch {
    return file
  }
}

export async function readChanges(ctx: ReviewContext): Promise<ReviewChanges> {
  const { cwd } = ctx
  const base = await resolveBase(cwd, ctx.baseBranch)
  const [numstat, nameStatus, untracked] = await Promise.all([
    git(cwd, ['diff', '--numstat', '-z', '-M', base]),
    git(cwd, ['diff', '--name-status', '-z', '-M', base]),
    git(cwd, ['ls-files', '-o', '--exclude-standard', '-z']),
  ])

  // numstat -z: "a\td\tcaminho" ou, em rename, "a\td\t" seguido de dois registros (antigo, novo).
  const counts = new Map<string, { added: number; removed: number; binary: boolean }>()
  const nums = numstat.split('\0')
  for (let i = 0; i < nums.length; i++) {
    const row = nums[i] ?? ''
    const [a, d, ...rest] = row.split('\t')
    if (a === undefined || d === undefined) continue
    let path = rest.join('\t')
    if (path === '') {
      path = nums[i + 2] ?? ''
      i += 2
    }
    counts.set(path, { added: Number(a) || 0, removed: Number(d) || 0, binary: a === '-' })
  }

  const files: ReviewFile[] = []
  const stat = splitRecords(nameStatus)
  for (let i = 0; i < stat.length; i++) {
    const code = (stat[i] ?? '')[0]
    const renamed = code === 'R' || code === 'C'
    const oldPath = renamed ? (stat[i + 1] ?? '') : null
    const path = (renamed ? stat[i + 2] : stat[i + 1]) ?? ''
    i += renamed ? 2 : 1
    const status: ReviewStatus = renamed ? 'R' : code === 'A' ? 'A' : code === 'D' ? 'D' : 'M'
    const c = counts.get(path) ?? { added: 0, removed: 0, binary: false }
    files.push({ path, oldPath, status, ...c })
  }
  for (const path of splitRecords(untracked)) files.push(await untrackedFile(cwd, path))
  files.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0))
  return { base: ctx.baseBranch ?? 'HEAD', hasWorktree: true, files }
}

/** Transforma o patch do git nas linhas da tela, com numero antigo e novo. */
export function parsePatch(patch: string): DiffLine[] {
  const out: DiffLine[] = []
  let oldNo = 0
  let newNo = 0
  let inHunk = false
  const rows = patch.split('\n')
  if (rows[rows.length - 1] === '') rows.pop()
  for (const row of rows) {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(row)
    if (m) {
      inHunk = true
      oldNo = Number(m[1])
      newNo = Number(m[2])
      out.push({ kind: 'hunk', oldNo: null, newNo: null, text: row })
      continue
    }
    if (!inHunk) continue // cabecalho (diff --git, index, ---, +++)
    const sign = row[0]
    if (sign === '+') out.push({ kind: 'add', oldNo: null, newNo: newNo++, text: row.slice(1) })
    else if (sign === '-') out.push({ kind: 'del', oldNo: oldNo++, newNo: null, text: row.slice(1) })
    else if (sign === ' ') out.push({ kind: 'ctx', oldNo: oldNo++, newNo: newNo++, text: row.slice(1) })
    // "\ No newline at end of file": ignora
  }
  return out
}

export async function readDiff(ctx: ReviewContext, path: string): Promise<ReviewDiff> {
  const { cwd } = ctx
  const full = await safePath(cwd, path)
  const { files } = await readChanges(ctx)
  const file = files.find((f) => f.path === path)
  if (!file) throw new DomainError('not_found', 'Este arquivo não tem mudança contra a base.')
  if (file.binary) return { path, binary: true, truncated: false, lines: [] }

  const tracked = file.status !== 'A' || file.oldPath !== null || (await isTracked(cwd, path))
  if (!tracked) {
    if (!full) throw new DomainError('not_found', 'O arquivo não existe mais.')
    const { buf, truncated } = await readHead(full)
    const text = buf.toString('utf8')
    const rows = text.split('\n')
    if (rows[rows.length - 1] === '') rows.pop()
    const lines: DiffLine[] = [
      { kind: 'hunk', oldNo: null, newNo: null, text: `@@ -0,0 +1,${rows.length} @@` },
      ...rows.map((t, i): DiffLine => ({ kind: 'add', oldNo: null, newNo: i + 1, text: t })),
    ]
    return { path, binary: false, truncated, lines }
  }

  const base = await resolveBase(cwd, ctx.baseBranch)
  const specs = file.oldPath ? [file.oldPath, path] : [path]
  const out = await git(cwd, ['diff', '-M', '--no-color', '-U3', base, '--', ...specs])
  const bytes = Buffer.from(out)
  const truncated = bytes.length > MAX_BYTES
  // Corta em bytes e descarta a ultima linha incompleta (e o caractere multibyte partido nela).
  const patch = truncated
    ? bytes.subarray(0, MAX_BYTES).toString('utf8').replace(/\n[^\n]*$/, '\n')
    : out
  return { path, binary: false, truncated, lines: parsePatch(patch) }
}

async function isTracked(cwd: string, path: string): Promise<boolean> {
  const out = await git(cwd, ['ls-files', '-z', '--', path])
  return out !== ''
}

export async function readTree(ctx: ReviewContext): Promise<ReviewTree> {
  const { cwd } = ctx
  const [all, deleted] = await Promise.all([
    git(cwd, ['ls-files', '-z', '-c', '-o', '--exclude-standard']),
    git(cwd, ['ls-files', '-z', '-d']),
  ])
  const gone = new Set(splitRecords(deleted))
  const paths = [...new Set(splitRecords(all))].filter((p) => !gone.has(p)).sort()
  const truncated = paths.length > MAX_TREE_PATHS
  return { paths: truncated ? paths.slice(0, MAX_TREE_PATHS) : paths, truncated }
}

export async function readFile(ctx: ReviewContext, path: string): Promise<ReviewFileContent> {
  const full = await safePath(ctx.cwd, path)
  if (!full) throw new DomainError('not_found', 'O arquivo não existe.')
  try {
    const { buf, truncated } = await readHead(full)
    if (looksBinary(buf)) return { path, content: '', truncated: false, binary: true }
    return { path, content: buf.toString('utf8'), truncated, binary: false }
  } catch {
    throw new DomainError('not_found', 'Não foi possível ler o arquivo.')
  }
}
