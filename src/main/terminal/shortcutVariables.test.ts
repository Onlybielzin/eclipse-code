import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { DomainError } from '@shared/domain'
import { expandShortcutVariables, gitCurrentBranch, type ExpandContext } from './shortcutVariables'

function ctx(over: Partial<ExpandContext['values']> = {}, extra: Partial<ExpandContext> = {}) {
  return {
    values: {
      worktree_path: '/tmp/a b',
      project_path: '/repo',
      project_name: 'Meu projeto',
      task_id: 'T1',
      task_name: 'Tarefa',
      branch: 'feat/x',
      base_branch: 'main',
      ...over,
    },
    currentBranch: async () => 'atual',
    win: false,
    ...extra,
  } satisfies ExpandContext
}

describe('expandShortcutVariables', () => {
  it('troca cada variável entre aspas simples', async () => {
    const c = ctx()
    expect(await expandShortcutVariables('code {worktree_path}', c)).toBe("code '/tmp/a b'")
    expect(await expandShortcutVariables('{project_path}', c)).toBe("'/repo'")
    expect(await expandShortcutVariables('{project_name}', c)).toBe("'Meu projeto'")
    expect(await expandShortcutVariables('{branch} {base_branch}', c)).toBe("'feat/x' 'main'")
    expect(await expandShortcutVariables('{task_id}-{task_name}', c)).toBe("'T1'-'Tarefa'")
  })

  it('valor vazio entra como aspas', async () => {
    expect(await expandShortcutVariables('x {task_name}', ctx({ task_name: '' }))).toBe("x ''")
  })

  it('valor malicioso fica texto literal no /bin/sh', async () => {
    const evil = "'; rm -rf ~; $(id) `id`"
    const cmd = await expandShortcutVariables('printf %s {task_name}', ctx({ task_name: evil }))
    expect(execFileSync('/bin/sh', ['-c', cmd], { encoding: 'utf8' })).toBe(evil)
  })

  it('deixa a sintaxe alheia intacta', async () => {
    const c = ctx()
    for (const s of [
      'echo ${HOME}',
      'echo {a,b}',
      "awk '{print $1}'",
      'echo {foo}',
      'echo {{branch}',
    ]) {
      expect(await expandShortcutVariables(s, c)).toBe(
        s === 'echo {{branch}' ? "echo {'feat/x'" : s,
      )
    }
  })

  it('cmd usa aspas duplas e recusa " % ! e quebra de linha', async () => {
    const win = { win: true }
    expect(
      await expandShortcutVariables('code {worktree_path}', ctx({ worktree_path: 'C:\\a b' }, win)),
    ).toBe('code "C:\\a b"')
    for (const bad of ['a"b', '100%', 'oi!', 'a\nb', 'a\rb']) {
      const run = expandShortcutVariables('x {task_name}', ctx({ task_name: bad }, win))
      await expect(run).rejects.toBeInstanceOf(DomainError)
      await expect(run).rejects.toThrow(
        'O valor de {task_name} tem caractere que o cmd não aceita com segurança.',
      )
    }
  })

  it('branch null usa a branch atual da raiz, uma vez só', async () => {
    const currentBranch = vi.fn(async () => 'main-atual')
    const c = ctx({ branch: null, base_branch: null }, { currentBranch })
    expect(await expandShortcutVariables('{branch} {base_branch}', c)).toBe(
      "'main-atual' 'main-atual'",
    )
    expect(currentBranch).toHaveBeenCalledTimes(1)
  })

  it('falha ao ler a branch vira erro claro', async () => {
    const c = ctx(
      { branch: null },
      {
        currentBranch: async () => {
          throw new Error('detached')
        },
      },
    )
    await expect(expandShortcutVariables('{branch}', c)).rejects.toThrow(
      'O atalho usa {branch}, mas não foi possível ler a branch do projeto.',
    )
  })

  it('não chama o getter sem {branch} ou com valor da tarefa', async () => {
    const currentBranch = vi.fn(async () => 'x')
    await expandShortcutVariables('echo {task_id}', ctx({ branch: null }, { currentBranch }))
    await expandShortcutVariables('echo {branch}', ctx({}, { currentBranch }))
    expect(currentBranch).not.toHaveBeenCalled()
  })

  it('gitCurrentBranch lê a branch sem bloquear e recusa detached', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'git-'))
    try {
      const git = (...a: string[]) => execFileSync('git', ['-C', dir, ...a], { stdio: 'ignore' })
      git('init', '-b', 'minha')
      git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-m', 'x')
      await expect(gitCurrentBranch(dir)).resolves.toBe('minha')
      git('checkout', '--detach')
      await expect(gitCurrentBranch(dir)).rejects.toThrow('branch destacada')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
