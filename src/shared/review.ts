/** Contratos da aba Revisao (so leitura): arquivos mudados, diff e conteudo de arquivo. */

export type ReviewStatus = 'A' | 'M' | 'D' | 'R'

export interface ReviewFile {
  path: string
  /** Caminho antigo quando status = 'R'. */
  oldPath: string | null
  status: ReviewStatus
  added: number
  removed: number
  binary: boolean
}

export interface ReviewChanges {
  /** Nome da base mostrada na tela (ex: main). */
  base: string
  /** false: tarefa sem worktree, a raiz do projeto mistura o trabalho de outras tarefas. */
  hasWorktree: boolean
  files: ReviewFile[]
}

export interface DiffLine {
  kind: 'hunk' | 'add' | 'del' | 'ctx'
  oldNo: number | null
  newNo: number | null
  text: string
}

export interface ReviewDiff {
  path: string
  binary: boolean
  truncated: boolean
  lines: DiffLine[]
}

export interface ReviewTree {
  paths: string[]
  truncated: boolean
}

export interface ReviewFileContent {
  path: string
  content: string
  truncated: boolean
  binary: boolean
}
