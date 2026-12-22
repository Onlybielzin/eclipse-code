/**
 * Variaveis do comando dos Atalhos: troca `{nome}` (so nomes conhecidos) pelo valor ja
 * entre aspas do shell, nunca como codigo. `${VAR}`, `{a,b}`, `{print $1}` e `{outro}` ficam
 * intactos. Logica pura: o TaskTerminals so monta os valores.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { DomainError, SHORTCUT_VARIABLES, type ShortcutVariableName } from '@shared/domain'

export interface ShortcutVariableValues {
  worktree_path: string
  project_path: string
  project_name: string
  task_id: string
  task_name: string
  /** null = tarefa sem worktree: usa `currentBranch`. */
  branch: string | null
  base_branch: string | null
}

export interface ExpandContext {
  values: ShortcutVariableValues
  /** Branch atual da raiz do projeto. Lazy: so roda se o comando usa {branch}/{base_branch}. */
  currentBranch: () => Promise<string>
  win: boolean
}

const execFileAsync = promisify(execFile)

const PATTERN = new RegExp(`\\{(${SHORTCUT_VARIABLES.map((v) => v.name).join('|')})\\}`, 'g')

/** sh: aspas simples; `'` vira `'\''`. */
export function quoteSh(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/**
 * cmd (`cmd /d /s /c`): aspas duplas. Dentro delas `"`, `%` e `!` e quebra de linha nao tem
 * escape seguro (expansao de %VAR% e de !VAR!), entao o valor com eles e recusado.
 */
export function quoteCmd(value: string, name: string): string {
  if (/["%!\r\n]/.test(value)) {
    throw new DomainError(
      'invalid_input',
      `O valor de {${name}} tem caractere que o cmd não aceita com segurança.`,
    )
  }
  return `"${value}"`
}

/** Branch atual da raiz. `HEAD` (detached) ou falha do git viram erro: quem chama traduz. */
export async function gitCurrentBranch(root: string): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', root, 'rev-parse', '--abbrev-ref', 'HEAD'], {
    encoding: 'utf8',
    timeout: 5000,
  })
  const out = stdout.trim()
  if (!out || out === 'HEAD') throw new Error('branch destacada')
  return out
}

export async function expandShortcutVariables(
  command: string,
  ctx: ExpandContext,
): Promise<string> {
  const { values } = ctx
  // So le a branch da raiz (uma vez) se o comando usa a variavel e a tarefa nao tem valor.
  const needsRoot = Array.from(command.matchAll(PATTERN)).find(
    (m) =>
      (m[1] === 'branch' && values.branch === null) ||
      (m[1] === 'base_branch' && values.base_branch === null),
  )
  let current = ''
  if (needsRoot) {
    try {
      current = await ctx.currentBranch()
    } catch {
      throw new DomainError(
        'invalid_input',
        `O atalho usa {${needsRoot[1]}}, mas não foi possível ler a branch do projeto.`,
      )
    }
  }
  return command.replace(PATTERN, (_m, name: ShortcutVariableName) => {
    const raw =
      name === 'branch'
        ? (values.branch ?? current)
        : name === 'base_branch'
          ? (values.base_branch ?? current)
          : values[name]
    return ctx.win ? quoteCmd(raw, name) : quoteSh(raw)
  })
}
