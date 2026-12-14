import { describe, expect, it } from 'vitest'
// @ts-expect-error o hook é .mjs sem tipos
import * as hook from '../../.claude/hooks/skills.mjs'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const { editRules, parseTranscript, skillsUsed, checksIn, deliverMissing, promptNotes, buildNote } = hook

const keys = (f: string): string[] => editRules(f).map((r: { key: string }) => r.key)

describe('hook skills: regra do edit por caminho', () => {
  it('tela do renderer pede frontend-design; .tsx pede react; .css pede emil', () => {
    expect(keys('src/renderer/src/components/Foo.tsx')).toEqual(['tela', 'tsx'])
    expect(keys('src/renderer/src/styles.css')).toEqual(['tela', 'css'])
  })
  it('brain e .claude não lembram nada', () => {
    expect(keys('src/renderer/src/brain/x.tsx')).toEqual([])
    expect(keys('.claude/hooks/skills.mjs')).toEqual([])
  })
  it('preload, shared, ipc e schema pedem security-review', () => {
    for (const f of ['src/preload/index.ts', 'src/shared/ipc.ts', 'src/main/app/ipcTasks.ts', 'src/main/mcp/toolSchema.ts']) {
      expect(keys(f)).toContain('seguranca')
    }
    expect(keys('src/main/tasks/db.ts')).toEqual([])
  })
})

const line = (ts: string, block: object): string =>
  JSON.stringify({ type: 'assistant', timestamp: ts, message: { content: [{ type: 'tool_use', ...block }] } })
const skill = (ts: string, s: string): string => line(ts, { name: 'Skill', input: { skill: s } })

describe('hook skills: transcript', () => {
  const t = parseTranscript(
    [skill('2026-01-01T00:00:01Z', 'plugin:accessibility'), 'lixo', '{quebrado', skill('2026-01-01T00:00:09Z', 'emil-design-eng')].join('\n'),
  )
  it('lê Skill e ignora linha inválida', () => {
    expect([...skillsUsed(t)].sort()).toEqual(['accessibility', 'emil-design-eng'])
  })
  it('só conta Skill depois do timestamp', () => {
    expect([...skillsUsed(t, Date.parse('2026-01-01T00:00:05Z'))]).toEqual(['emil-design-eng'])
  })
})

describe('hook skills: quais checks um comando conta', () => {
  const ran = (c: string): string[] => [...checksIn(c)].sort()
  it('conta cada segmento que começa com pnpm e o check', () => {
    expect(ran('pnpm typecheck && pnpm lint; pnpm test | cat\npnpm build')).toEqual(['build', 'lint', 'test', 'typecheck'])
  })
  it('recusa echo e texto que só cita o comando', () => {
    expect(ran('echo pnpm typecheck pnpm lint pnpm test pnpm build')).toEqual([])
    expect(ran('git commit -m "pnpm lint"')).toEqual([])
  })
  it('aceita flags e run', () => {
    expect(ran('pnpm -s lint')).toEqual(['lint'])
    expect(ran('pnpm --silent run test')).toEqual(['test'])
    expect(ran('pnpm lintfoo')).toEqual([])
  })
})

describe('hook skills: trava do deliver', () => {
  const skills = ['web-design-guidelines', 'accessibility', 'emil-design-eng'].map((n, i) => skill(`2026-01-01T00:00:0${i}Z`, n))
  const front = ['src/renderer/src/App.tsx']
  const fresh = { typecheck: 'h1', lint: 'h1', test: 'h1', build: 'h1' }
  const run = (lines: string[], changed: string[], estado = 'pronto', checks: Record<string, string> = {}, current = 'h1'): string[] =>
    deliverMissing({ entries: parseTranscript(lines.join('\n')), changed, estado, checks, current })

  it('nega sem skills e sem checks, listando o que falta', () => {
    const m = run([], front)
    expect(m).toHaveLength(7)
    expect(m).toContain('skill accessibility')
  })
  it('libera com as 3 skills e os 4 checks com o hash atual', () => {
    expect(run(skills, front, 'pronto', fresh)).toEqual([])
  })
  it('check com hash velho vale como faltando e a mensagem diz qual', () => {
    const m = run(skills, front, 'pronto', { ...fresh, lint: 'h0' })
    expect(m).toHaveLength(1)
    expect(m[0]).toMatch(/lint/)
    expect(m[0]).toMatch(/velho/)
  })
  it('check que nunca rodou aparece como nao rodou', () => {
    const rest: Record<string, string> = { ...fresh }
    delete rest.build
    expect(run(skills, front, 'pronto', rest)[0]).toMatch(/build.*nao rodou/)
  })
  it('passa em duvida e bloqueado', () => {
    expect(run([], front, 'duvida')).toEqual([])
    expect(run([], front, 'bloqueado')).toEqual([])
  })
  it('passa com diff sem front (e com front só em brain)', () => {
    expect(run([], ['src/main/tasks/db.ts', 'README.md'])).toEqual([])
    expect(run([], ['src/renderer/src/brain/x.tsx'])).toEqual([])
  })
})

describe('hook skills: prompt e build', () => {
  it('lembra bug e mudança grande', () => {
    expect(promptNotes('o botão não funciona')[0]).toMatch(/causa raiz/)
    expect(promptNotes('refazer a tela de tarefas')[0]).toMatch(/plano/)
    expect(promptNotes('oi')).toEqual([])
  })
  it('lembra só em comando que falhou', () => {
    expect(buildNote('pnpm test', 'Tests 2 failed')).toMatch(/implementacao/)
    expect(buildNote('pnpm typecheck', 'error TS2322')).toMatch(/minima/)
    expect(buildNote('pnpm test', 'tudo ok')).toBe('')
    expect(buildNote('ls', 'error TS1')).toBe('')
  })
})

describe('hook skills: processo', () => {
  const script = resolve(__dirname, '../../.claude/hooks/skills.mjs')
  const sh = (mode: string, stdin: string): string =>
    execFileSync(process.execPath, [script, mode], { input: stdin, encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
  it('JSON inválido sai 0 sem saída', () => {
    expect(sh('deliver', 'não é json')).toBe('')
  })
  it('modo prompt emite o contexto', () => {
    expect(JSON.parse(sh('prompt', JSON.stringify({ prompt: 'deu erro' }))).hookSpecificOutput.additionalContext).toMatch(/causa raiz/)
  })
})

describe('hook skills: estado gravado, de ponta a ponta (repo git real)', () => {
  const script = resolve(__dirname, '../../.claude/hooks/skills.mjs')
  const git = (cwd: string, ...a: string[]): string => execFileSync('git', a, { cwd, encoding: 'utf8' })
  let n = 0
  function setup(): { repo: string; tmp: string; transcript: string; call: (mode: string, input: object) => string; app: string } {
    const root = mkdtempSync(join(tmpdir(), 'hook-e2e-'))
    const repo = join(root, 'repo')
    const tmp = join(root, 'tmp')
    mkdirSync(join(repo, 'src/renderer/src'), { recursive: true })
    mkdirSync(tmp)
    git(repo, 'init', '-q')
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'i')
    const app = join(repo, 'src/renderer/src/App.tsx')
    writeFileSync(app, 'a\n')
    const transcript = join(root, 't.jsonl')
    writeFileSync(transcript, ['web-design-guidelines', 'accessibility', 'emil-design-eng'].map((s) => skill('2026-01-01T00:00:01Z', s)).join('\n'))
    const session_id = `s${n++}`
    const call = (mode: string, input: object): string =>
      execFileSync(process.execPath, [script, mode], {
        input: JSON.stringify({ session_id, transcript_path: transcript, cwd: repo, ...input }),
        encoding: 'utf8',
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', TMPDIR: tmp, CLAUDE_PROJECT_DIR: repo },
      })
    return { repo, tmp, transcript, call, app }
  }
  const ok = (command: string, event = 'PostToolUse'): object => ({ hook_event_name: event, tool_input: { command }, tool_response: 'ok' })
  const deliver = { tool_input: { estado: 'pronto' } }
  const ALL = 'pnpm typecheck && pnpm -s lint ; pnpm run test | cat\npnpm build'

  it('check gravado e nada mudou depois: entrega liberada', () => {
    const { call } = setup()
    call('build', ok(ALL))
    expect(call('deliver', deliver)).toBe('')
  })
  it('arquivo mudado depois do check (pelo Bash, sem Edit): entrega negada com o motivo', () => {
    const { call, app } = setup()
    call('build', ok(ALL))
    writeFileSync(app, 'mudou por sed\n')
    const out = JSON.parse(call('deliver', deliver)).hookSpecificOutput
    expect(out.permissionDecision).toBe('deny')
    expect(out.permissionDecisionReason).toMatch(/typecheck.*velho/)
  })
  it('echo com os nomes dos comandos não grava nada', () => {
    const { call } = setup()
    call('build', ok('echo pnpm typecheck pnpm lint pnpm test pnpm build'))
    expect(JSON.parse(call('deliver', deliver)).hookSpecificOutput.permissionDecisionReason).toMatch(/typecheck.*nao rodou/)
  })
  it('falha de um comando apaga o check dele', () => {
    const { call } = setup()
    call('build', ok(ALL))
    call('build', ok('pnpm lint', 'PostToolUseFailure'))
    const reason = JSON.parse(call('deliver', deliver)).hookSpecificOutput.permissionDecisionReason
    expect(reason).toMatch(/lint.*nao rodou/)
    expect(reason).not.toMatch(/typecheck/)
  })
  it('transcript ausente ou sem nenhuma linha JSON válida: falha aberto', () => {
    const { call, transcript } = setup()
    expect(call('deliver', { ...deliver, transcript_path: '/nao/existe.jsonl' })).toBe('')
    writeFileSync(transcript, 'lixo\n{quebrado\n')
    expect(call('deliver', deliver)).toBe('')
  })
  it('linha quebrada no meio de linhas boas só é pulada', () => {
    const { call, transcript } = setup()
    writeFileSync(transcript, [skill('2026-01-01T00:00:01Z', 'accessibility'), '{quebrado'].join('\n'))
    expect(JSON.parse(call('deliver', deliver)).hookSpecificOutput.permissionDecisionReason).toMatch(/skill web-design-guidelines/)
  })
  it('nome com acento (core.quotePath ligado) ainda é visto como tela', () => {
    const { call, repo, app } = setup()
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '-A')
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'app')
    writeFileSync(app, 'sem tela agora\n')
    git(repo, 'checkout', '-q', '--', app)
    writeFileSync(join(repo, 'src/renderer/src/Configuração.tsx'), 'x\n')
    expect(JSON.parse(call('deliver', deliver)).hookSpecificOutput.permissionDecision).toBe('deny')
  })
})
