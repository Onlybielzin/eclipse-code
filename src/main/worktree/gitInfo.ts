/**
 * Estado git e GitHub da tarefa (tasks.gitInfo). A parte local usa git so para leitura e nao faz
 * fetch. A parte do GitHub usa `gh pr view` (execFile, sem shell) e nunca derruba a leitura local.
 */
import { execFile } from 'node:child_process'
import { issueUrl } from '@shared/schemas'
import type { GitHubChecks, GitHubPr, GitHubReview, TaskGitInfo } from '@shared/ipc'
import { runGit } from './git'

const GH_TIMEOUT_MS = 15_000
const CACHE_MS = 20_000
const ISSUE_FIELDS = 'number,title,url,state,stateReason,blockedBy,projectItems'
const GH_FIELDS = 'number,title,url,state,isDraft,reviewDecision,statusCheckRollup'

export interface GitInfoRequest {
  taskId: string
  taskName: string
  cwd: string
  baseBranch: string | null
  ownWorktree: boolean
  /** owner/repo#N da issue ligada a tarefa; null = sem issue. */
  issueRef: string | null
}

export type LocalGitInfo = Omit<TaskGitInfo, 'pr' | 'github' | 'issue'>

/** Roda o gh e devolve o stdout; falha vira erro com `code` e `stderr` (como o execFile). */
export type GhExec = (args: string[], cwd: string) => Promise<string>

const defaultGh: GhExec = (args, cwd) =>
  new Promise((resolve, reject) => {
    execFile(
      'gh',
      args,
      { cwd, timeout: GH_TIMEOUT_MS, encoding: 'utf8', windowsHide: true },
      (error, stdout, stderr) => {
        if (error) reject(Object.assign(error, { stderr: String(stderr ?? '') }))
        else resolve(String(stdout))
      },
    )
  })

const count = (text: string): number => {
  const n = Number.parseInt(text.trim(), 10)
  return Number.isFinite(n) ? n : 0
}

/** Contagens, sujeira e upstream da pasta. Erro de git em um item zera so aquele item. */
export async function readLocalGit(req: Omit<GitInfoRequest, 'taskId' | 'issueRef'>): Promise<LocalGitInfo> {
  const { cwd } = req
  const git = (args: string[]) => runGit(args, cwd, 'observation')
  const head = await git(['rev-parse', '--abbrev-ref', 'HEAD'])
  const name = head.stdout.trim()
  const branch = head.exitCode === 0 && name && name !== 'HEAD' ? name : null

  let baseBranch: string | null = null
  let ahead = 0
  let behind = 0
  if (req.baseBranch) {
    // --left-right --count base...HEAD: esquerda = so na base (atras), direita = so no HEAD (a frente).
    const lr = await git(['rev-list', '--left-right', '--count', `${req.baseBranch}...HEAD`])
    if (lr.exitCode === 0) {
      const [l, r] = lr.stdout.trim().split(/\s+/)
      baseBranch = req.baseBranch
      behind = count(l ?? '')
      ahead = count(r ?? '')
    }
  }

  const status = await git(['status', '--porcelain'])
  const dirty = status.exitCode === 0 && status.stdout.trim() !== ''

  const upstream = await git(['rev-parse', '--abbrev-ref', '@{upstream}'])
  const pushed = upstream.exitCode === 0
  const unpushed = pushed
    ? count((await git(['rev-list', '--count', '@{upstream}..HEAD'])).stdout)
    : 0

  return {
    taskName: req.taskName,
    branch,
    baseBranch,
    ownWorktree: req.ownWorktree,
    ahead,
    behind,
    dirty,
    pushed,
    unpushed,
  }
}

const FAILED = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'STARTUP_FAILURE', 'ACTION_REQUIRED', 'ERROR'])

function checksOf(rollup: unknown): GitHubChecks {
  if (!Array.isArray(rollup) || rollup.length === 0) return 'none'
  let pending = false
  for (const item of rollup as Record<string, unknown>[]) {
    // CheckRun: status + conclusion. StatusContext: so state.
    const verdict = String(item['conclusion'] || item['state'] || '').toUpperCase()
    const running = item['status'] !== undefined && item['status'] !== 'COMPLETED'
    if (FAILED.has(verdict)) return 'failing'
    if (running || verdict === 'PENDING' || verdict === 'EXPECTED' || verdict === '') pending = true
  }
  return pending ? 'pending' : 'passing'
}

const REVIEWS: Record<string, GitHubReview> = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changes_requested',
  REVIEW_REQUIRED: 'review_required',
}

/** Saida do `gh pr view --json ...` para o formato da tela; null se nao for uma PR valida. */
export function parseGhPr(stdout: string): GitHubPr | null {
  let raw: unknown
  try {
    raw = JSON.parse(stdout)
  } catch {
    return null
  }
  if (typeof raw !== 'object' || raw === null) return null
  const o = raw as Record<string, unknown>
  if (typeof o['number'] !== 'number' || typeof o['title'] !== 'string' || typeof o['url'] !== 'string') {
    return null
  }
  const state =
    o['state'] === 'MERGED' ? 'merged' : o['state'] === 'CLOSED' ? 'closed' : o['isDraft'] === true ? 'draft' : 'open'
  return {
    number: o['number'],
    title: o['title'],
    url: o['url'],
    state,
    checks: checksOf(o['statusCheckRollup']),
    review: REVIEWS[String(o['reviewDecision'])] ?? 'none',
  }
}

/** Motivo curto (para a tela) de o gh nao ter respondido. */
function ghReason(error: unknown): string {
  const e = error as { code?: unknown; killed?: unknown; stderr?: unknown; message?: unknown }
  if (e.code === 'ENOENT') return 'gh não instalado'
  if (e.killed === true) return 'gh demorou demais'
  const text = `${String(e.stderr ?? '')} ${String(e.message ?? '')}`.toLowerCase()
  if (/rate limit/.test(text)) return 'limite da API do GitHub'
  if (/gh auth login|not logged in|authentication|gh_token/.test(text)) return 'sem login no gh'
  if (/known github host|no git remotes found/.test(text)) return 'sem remote do GitHub'
  if (/error connecting|could not resolve|dial tcp|network|timed out|econnrefused/.test(text)) return 'sem rede'
  return 'gh falhou'
}

type GithubPart = Pick<TaskGitInfo, 'pr' | 'github'>
type IssuePart = TaskGitInfo['issue']

const asList = (v: unknown): unknown[] =>
  Array.isArray(v) ? v : Array.isArray((v as { nodes?: unknown })?.nodes) ? (v as { nodes: unknown[] }).nodes : []

/** Nome da coluna Status: aceita {name} ou texto; o formato real do gh nao foi conferido (cota). */
const statusName = (v: unknown): string | null => {
  const name = typeof v === 'string' ? v : (v as { name?: unknown } | null)?.name
  return typeof name === 'string' && name.trim() ? name.trim() : null
}

/** Saida do `gh issue view --json ...`; so estado, titulo e status do quadro vem do gh, a url vem do ref. */
export function parseGhIssue(
  stdout: string,
): { title: string; state: NonNullable<IssuePart>['state']; projectStatus: string | null } | null {
  try {
    const o = JSON.parse(stdout) as Record<string, unknown>
    if (typeof o['title'] !== 'string') return null
    if (o['state'] !== 'OPEN' && o['state'] !== 'CLOSED') return null
    const projectStatus =
      asList(o['projectItems'])
        .map((i) => statusName((i as { status?: unknown } | null)?.status))
        .find((s) => s !== null) ?? null
    let state: NonNullable<IssuePart>['state']
    if (o['state'] === 'CLOSED') {
      state = o['stateReason'] === 'NOT_PLANNED' || o['stateReason'] === 'DUPLICATE' ? 'not_planned' : 'closed'
    } else {
      const blocked = asList(o['blockedBy']).some((b) => (b as { state?: unknown } | null)?.state === 'OPEN')
      state = blocked ? 'blocked' : 'open'
    }
    return { title: o['title'], state, projectStatus }
  } catch {
    return null
  }
}

export function createGitInfoReader(
  deps: {
    gh?: GhExec
    readLocal?: typeof readLocalGit
    now?: () => number
  } = {},
) {
  const gh = deps.gh ?? defaultGh
  const readLocal = deps.readLocal ?? readLocalGit
  const now = deps.now ?? Date.now
  const cache = new Map<string, { at: number; part: GithubPart }>()
  const issueCache = new Map<string, { at: number; issue: IssuePart }>()

  async function readGithub(cwd: string, branch: string): Promise<GithubPart> {
    try {
      const pr = parseGhPr(await gh(['pr', 'view', branch, '--json', GH_FIELDS], cwd))
      return pr
        ? { pr, github: { available: true, reason: null } }
        : { pr: null, github: { available: false, reason: 'resposta do gh ilegível' } }
    } catch (error) {
      if (/no pull requests found/i.test(String((error as { stderr?: unknown }).stderr ?? ''))) {
        return { pr: null, github: { available: true, reason: null } }
      }
      return { pr: null, github: { available: false, reason: ghReason(error) } }
    }
  }

  async function readIssue(cwd: string, ref: string): Promise<IssuePart> {
    const [repo = '', n = ''] = ref.split('#')
    const url = issueUrl(ref)
    try {
      const issue = parseGhIssue(
        await gh(['issue', 'view', n, '--repo', repo, '--json', ISSUE_FIELDS], cwd),
      )
      if (issue) return { ref, url, ...issue }
    } catch {
      // gh falhou: a issue fica 'unknown' e nao muda a PR nem github.available
    }
    return { ref, url, title: null, state: 'unknown', projectStatus: null }
  }

  /** Issue com o mesmo cache de 20 s; a chave inclui o ref. */
  async function issueFor(req: GitInfoRequest, refresh: boolean | undefined): Promise<IssuePart> {
    if (!req.issueRef) return null
    const key = `${req.taskId}\0${req.issueRef}`
    const hit = issueCache.get(key)
    if (!refresh && hit && now() - hit.at < CACHE_MS) return hit.issue
    const issue = await readIssue(req.cwd, req.issueRef)
    issueCache.set(key, { at: now(), issue })
    return issue
  }

  return {
    async read(req: GitInfoRequest, opts: { refresh?: boolean } = {}): Promise<TaskGitInfo> {
      const local = await readLocal(req)
      const issuePromise = issueFor(req, opts.refresh)
      if (!local.branch) {
        const issue = await issuePromise
        return { ...local, pr: null, issue, github: { available: true, reason: null } }
      }
      const key = `${req.taskId}\0${local.branch}`
      const hit = cache.get(key)
      if (!opts.refresh && hit && now() - hit.at < CACHE_MS) {
        return { ...local, ...hit.part, issue: await issuePromise }
      }
      // Issue e PR em paralelo; a falha de uma nao toca a outra.
      const [part, issue] = await Promise.all([readGithub(req.cwd, local.branch), issuePromise])
      cache.set(key, { at: now(), part })
      return { ...local, ...part, issue }
    },
  }
}
