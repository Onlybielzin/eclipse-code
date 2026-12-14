// Hooks das skills do fluxo de front. Uso: node skills.mjs <prompt|edit|build|deliver>
// prompt: pedido com cara de bug ou de mudanca grande lembra causa raiz/teste ou plano.
// edit: lembra a skill certa na primeira edicao de cada tipo de arquivo (pula se ja foi usada).
// build: comando de build/tipos/testes que falhou lembra a correcao minima.
// build tambem grava o estado do front (hash de src) de cada check pnpm que deu certo.
// deliver: nega mcp__eclipse__entregar com front alterado sem as skills de revisao e sem os 4 checks no estado atual de src.
// Qualquer falha do proprio hook (ou transcript ilegivel) sai 0 sem saida: o hook nunca trava o agente.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'

const FRONT = /^src\/renderer\/.*\.(tsx|css)$/
const isBrain = (f) => f.startsWith('src/renderer/src/brain/')
export const DELIVER_SKILLS = ['web-design-guidelines', 'accessibility', 'emil-design-eng']
export const DELIVER_COMMANDS = ['typecheck', 'lint', 'test', 'build']

// Regras do edit por caminho relativo ao projeto (barras normais).
export function editRules(file) {
  if (file.startsWith('.claude/') || file.startsWith('..') || isBrain(file)) return []
  const rules = []
  if (file.startsWith('src/renderer/src/')) {
    rules.push({ key: 'tela', skills: ['frontend-design'], text: 'Tela ou componente do renderer: use frontend-design.' })
  }
  if (/^src\/renderer\/.*\.tsx$/.test(file)) {
    rules.push({ key: 'tsx', skills: ['vercel-react-best-practices'], text: 'Arquivo .tsx: use vercel-react-best-practices.' })
  }
  if (/\.css$/.test(file)) rules.push({ key: 'css', skills: ['emil-design-eng'], text: 'Arquivo .css: use emil-design-eng.' })
  if (/^src\/(preload|shared)\//.test(file) || /^src\/main\/(.*\/)?ipc[^/]*$/.test(file) || /schema/i.test(file.split('/').pop())) {
    rules.push({ key: 'seguranca', skills: ['security-review'], text: 'IPC, contrato ou schema: use security-review.' })
  }
  return rules
}

export function parseTranscript(text) {
  const entries = []
  for (const line of String(text).split('\n')) {
    if (!line.startsWith('{')) continue
    try { entries.push(JSON.parse(line)) } catch { /* linha parcial */ }
  }
  return entries
}

// Skills chamadas de fato pela ferramenta Skill depois de sinceMs.
export function skillsUsed(entries, sinceMs = 0) {
  const used = new Set()
  for (const e of entries) {
    if (e.type !== 'assistant' || !Array.isArray(e.message?.content) || !(Date.parse(e.timestamp) > sinceMs)) continue
    for (const b of e.message.content) {
      if (b.type === 'tool_use' && b.name === 'Skill' && b.input?.skill) used.add(String(b.input.skill).split(':').pop())
    }
  }
  return used
}

// Checks pnpm que um comando executa: so segmento que COMECA com pnpm conta (echo pnpm test nao).
// shortcut: ramo nao executado (a || pnpm test) conta; o PostToolUse so sabe que o comando todo deu certo.
const CHECK = new RegExp(`^pnpm(\\s+-\\S+)*\\s+(run\\s+)?(${DELIVER_COMMANDS.join('|')})(\\s|$)`)
export function checksIn(command) {
  const found = new Set()
  for (const seg of String(command).split(/&&|\|\||;|\||\n/)) {
    const m = CHECK.exec(seg.trim())
    if (m) found.add(m[3])
  }
  return found
}

// Lista o que falta para entregar. Vazia = libera.
// checks = {check: hash gravado}; current = hash atual de src.
export function deliverMissing({ entries, changed, estado, checks = {}, current }) {
  if (estado === 'duvida' || estado === 'bloqueado') return []
  if (!changed.some((f) => FRONT.test(f) && !isBrain(f))) return []
  const skills = skillsUsed(entries)
  const missing = DELIVER_SKILLS.filter((s) => !skills.has(s)).map((s) => `skill ${s}`)
  for (const c of DELIVER_COMMANDS) {
    if (!checks[c]) missing.push(`pnpm ${c} (nao rodou)`)
    else if (checks[c] !== current) missing.push(`pnpm ${c} (velho: src mudou depois do check)`)
  }
  return missing
}

export function promptNotes(prompt) {
  const notes = []
  if (/\b(bug|erro|quebr\w*|falh\w*|n[aã]o (funciona|carrega|aparece|abre|salva))\b/i.test(prompt)) {
    notes.push('Parece bug: ache a causa raiz antes de mexer e escreva o teste que reproduz antes do conserto.')
  }
  if (/\b(refaz\w*|refa[cç]\w*|reorganiz\w*|nova (tela|funcionalidade|p[aá]gina)|migr\w*)\b/i.test(prompt)) {
    notes.push('Mudanca grande: proponha o plano e espere o ok antes de tocar no codigo.')
  }
  return notes
}

export function buildNote(command, output) {
  if (!/\b(pnpm\s+(run\s+)?(typecheck|lint|test|build)|tsc|vitest|eslint)\b/.test(command)) return ''
  if (/error TS\d+|error during build|Build failed|\d+ problems? \(\d+ errors?/i.test(output)) {
    return 'Falha de tipo, lint ou build: faca a correcao minima, sem refatorar em volta.'
  }
  if (/Tests?\s+\d+ failed|\bFAIL\b/.test(output)) {
    return 'Teste falhando: ache a causa raiz e corrija a implementacao, nao o teste.'
  }
  return ''
}

// ---- parte fina: stdin, git, estado em tmpdir, stdout ----
function emit(event, extra) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, ...extra } }))
}

// null = transcript ausente, ilegivel ou sem nenhuma linha JSON valida: quem chama falha aberto.
function readEntries(input) {
  try {
    const entries = parseTranscript(readFileSync(input.transcript_path, 'utf8'))
    return entries.length ? entries : null
  } catch { return null }
}

// Arquivo da sessao: skills ja lembradas (shown) e hash de src por check (checks).
function sessionState(input) {
  const dir = join(tmpdir(), 'eclipse-hooks')
  const file = join(dir, `${String(input.session_id || 'sem-sessao').replace(/[^\w-]/g, '_')}.json`)
  let data = {}
  try { data = JSON.parse(readFileSync(file, 'utf8')) } catch { /* primeira vez */ }
  const shown = Array.isArray(data.shown) ? data.shown : []
  const checks = data.checks && typeof data.checks === 'object' ? data.checks : {}
  const write = () => { mkdirSync(dir, { recursive: true }); writeFileSync(file, JSON.stringify({ shown, checks })) }
  return {
    has: (k) => shown.includes(k),
    checks,
    save: (keys) => { shown.push(...keys); write() },
    setChecks: (names, hash) => { for (const n of names) { if (hash) checks[n] = hash; else delete checks[n] } write() },
  }
}

const gitOut = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 })
const gitZ = (cwd, ...args) => gitOut(cwd, ...args).toString('utf8').split('\0').filter(Boolean)

// Impressao do front: diff de src contra HEAD mais o conteudo dos arquivos novos de src.
export function fingerprint(cwd) {
  const h = createHash('sha256').update(gitOut(cwd, 'diff', 'HEAD', '--', 'src'))
  for (const f of gitZ(cwd, 'ls-files', '-z', '--others', '--exclude-standard', '--', 'src').sort()) {
    h.update(`\0${f}\0`)
    try { h.update(readFileSync(join(cwd, f))) } catch { /* sumiu no meio */ }
  }
  return h.digest('hex')
}

function run(mode, input) {
  const projectDir = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd()
  if (mode === 'prompt') {
    const notes = promptNotes(String(input.prompt || ''))
    if (notes.length) emit('UserPromptSubmit', { additionalContext: notes.join(' ') })
  } else if (mode === 'edit') {
    const abs = input.tool_input?.file_path
    if (!abs) return
    const entries = readEntries(input)
    if (!entries) return
    const state = sessionState(input)
    const used = skillsUsed(entries)
    const pending = editRules(relative(projectDir, abs).split('\\').join('/')).filter((r) => !state.has(r.key) && !r.skills.every((s) => used.has(s)))
    if (!pending.length) return
    state.save(pending.map((r) => r.key))
    emit('PreToolUse', { additionalContext: `Skills do momento (invoque pela ferramenta Skill antes de seguir): ${pending.map((r) => r.text).join(' ')}` })
  } else if (mode === 'build') {
    const command = String(input.tool_input?.command || '')
    const event = input.hook_event_name || 'PostToolUse'
    const ran = checksIn(command)
    if (ran.size) sessionState(input).setChecks(ran, event === 'PostToolUse' ? fingerprint(projectDir) : null)
    const note = buildNote(command, JSON.stringify(input.tool_response ?? input.error ?? ''))
    if (note) emit(event, { additionalContext: note })
  } else if (mode === 'deliver') {
    const estado = input.tool_input?.estado
    if (estado === 'duvida' || estado === 'bloqueado') return
    const entries = readEntries(input)
    if (!entries) return
    const changed = [...gitZ(projectDir, 'diff', '--name-only', '-z', 'HEAD'), ...gitZ(projectDir, 'ls-files', '-z', '--others', '--exclude-standard')]
    const missing = deliverMissing({ entries, changed, estado, checks: sessionState(input).checks, current: fingerprint(projectDir) })
    if (!missing.length) return
    emit('PreToolUse', {
      permissionDecision: 'deny',
      permissionDecisionReason: `Entrega travada: o diff tem tela (.tsx ou .css) e falta: ${missing.join('; ')}. `
        + 'Chame as skills pela ferramenta Skill, rode os comandos pelo Bash (so vale se src nao mudar depois), corrija o que apontarem e entregue de novo.',
    })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    run(process.argv[2], JSON.parse(readFileSync(0, 'utf8') || '{}'))
  } catch { /* falha do hook nunca trava o agente */ }
}
