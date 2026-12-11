#!/usr/bin/env node
/* global process, setTimeout */
// Agente ACP FALSO para os testes do MemberRuntime. Nunca chama modelo real.
//
// Modo por FAKE_ACP_MODE:
//   normal         raciocinio, chamada de ferramenta "entregar", texto em pedacos, end_turn
//   sem-entregar   so texto com linha STATUS, end_turn, sem ferramenta
//   morre-no-meio  manda um pedaco de texto e sai com codigo 3 no meio do turno
//   calado         nunca responde ao session/prompt nem manda evento; ignora session/cancel
//   gotejando      manda um pedaco a cada 30 ms ate receber session/cancel (responde cancelled)
//   permissao      pede permissao para um arquivo dentro do cwd e outro fora; conta o resultado
//   segura         responde ao prompt so quando o arquivo FAKE_ACP_RELEASE existir (ou ao cancelar)
//   mcp            chama de verdade a ferramenta `entregar` no servidor MCP recebido em
//                  session/new (mcpServers), como o claude-agent-acp faria, e termina com end_turn
//
// FAKE_ACP_TOOL=<ferramenta> (modo Lider): o turno chama essa ferramenta MCP com os argumentos
// JSON de FAKE_ACP_TOOL_ARGS, em qualquer modo, e termina com end_turn. Com FAKE_ACP_TOOL_ONCE=1
// so o primeiro turno chama; os seguintes seguem o modo.
//
// Depois de session/new e session/load o agente anuncia available_commands_update (/compact, /review).
//
// FAKE_ACP_GRANDCHILD=<arquivo>: abre um neto no mesmo grupo de processos que ignora
// SIGTERM (como um `pnpm test` aberto pelo Bash do membro) e grava o pid dele no arquivo.
//
// FAKE_ACP_NO_LOAD=1: anuncia loadSession false (agente que nao sabe retomar conversa).
//
// FAKE_ACP_HISTORY=<arquivo>: JSON com uma lista de session/update que o session/load reenvia
// (no lugar do "historico antigo"), no formato do replaySessionHistory do claude-agent-acp:
// user_message_chunk / agent_message_chunk / agent_thought_chunk com messageId, tool_call
// (pending) e tool_call_update (completed). O teste reescreve o arquivo entre as partidas para
// simular o que o terminal acrescentou a conversa.
//
// FAKE_ACP_ASYNC=1: so se o cliente anunciou _meta.jetbrains.air.capabilities com 'asyncTasks'
// (como o claude-agent-acp), o prompt abre um processo em segundo plano (shell, comando
// "pnpm dev", saida em FAKE_ACP_ASYNC_OUT) e manda async_task_spawned + async_task_progress,
// fora da uniao oficial de session/update. Prompt com "termina" manda state_update completed;
// com "falha", failed. `_session/async_task/stop` grava 'async-stop', manda state_update stopped
// e responde { stopped: true } (ou false se FAKE_ACP_ASYNC_STOP_REFUSES=1).
//
// Todo session/prompt grava 'prompt-blocks' com a lista de blocos recebida (imagem sem o base64).
//
// FAKE_ACP_RECORD=<arquivo>: grava uma linha JSON por chamada de partida (initialize,
// session/new, session/load) com cwd e algumas variaveis de ambiente.
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Readable, Writable } from 'node:stream'
import { AgentSideConnection, PROTOCOL_VERSION, ndJsonStream } from '@agentclientprotocol/sdk'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const mode = process.env.FAKE_ACP_MODE ?? 'normal'
const recordFile = process.env.FAKE_ACP_RECORD

function record(method, params) {
  if (!recordFile) return
  const env = {}
  for (const key of ['ANTHROPIC_MODEL', 'CODEX_CONFIG', 'ECLIPSE_NEXT_ENV', 'FAKE_EXTRA']) {
    if (process.env[key] !== undefined) env[key] = process.env[key]
  }
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('ECLIPSE_CODE_')) env[key] = process.env[key]
  }
  appendFileSync(recordFile, `${JSON.stringify({ method, params, cwd: process.cwd(), env })}\n`)
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

class FakeAgent {
  constructor(connection) {
    this.connection = connection
    this.turn = 0
    this.cancelled = new Set()
    this.sessionCounter = 0
    /** sessionId -> mcpServers do session/new */
    this.mcpServers = new Map()
  }

  /** Chama uma ferramenta no servidor MCP do app, como o adaptador ACP real faria. */
  async callAppTool(sessionId, name, args) {
    const server = (this.mcpServers.get(sessionId) ?? [])[0]
    if (!server) throw new Error('sessao sem servidor MCP')
    const env = { ...process.env }
    for (const { name: key, value } of server.env ?? []) env[key] = value
    const transport = new StdioClientTransport({ command: server.command, args: server.args, env })
    const client = new Client({ name: 'fake-acp-agent', version: '0.0.0' })
    await client.connect(transport)
    try {
      return await client.callTool({ name, arguments: args })
    } finally {
      await client.close()
    }
  }

  async initialize(params) {
    record('initialize', params)
    this.asyncTasks = (params.clientCapabilities?._meta?.jetbrains?.air?.capabilities ?? []).includes(
      'asyncTasks',
    )
    return {
      protocolVersion: PROTOCOL_VERSION,
      agentCapabilities: { loadSession: process.env.FAKE_ACP_NO_LOAD !== '1' },
      authMethods: [],
    }
  }

  async newSession(params) {
    record('session/new', params)
    this.sessionCounter += 1
    const sessionId = `fake-${process.pid}-${this.sessionCounter}`
    this.mcpServers.set(sessionId, params.mcpServers ?? [])
    this.announceCommands(sessionId)
    return { sessionId }
  }

  async loadSession(params) {
    record('session/load', params)
    if (process.env.FAKE_ACP_HISTORY) {
      const history = JSON.parse(readFileSync(process.env.FAKE_ACP_HISTORY, 'utf8'))
      for (const update of history)
        await this.connection.sessionUpdate({ sessionId: params.sessionId, update })
    } else {
      // Historico repetido: o runtime de membro nao deve transformar isto em atividade.
      await this.say(params.sessionId, 'historico antigo')
    }
    this.mcpServers.set(params.sessionId, params.mcpServers ?? [])
    this.announceCommands(params.sessionId)
    return {}
  }

  /** Depois da resposta (setTimeout 0), como o adaptador real: a lista chega sem turno aberto. */
  announceCommands(sessionId) {
    setTimeout(() => {
      this.connection
        .sessionUpdate({
          sessionId,
          update: {
            sessionUpdate: 'available_commands_update',
            availableCommands: [
              { name: 'compact', description: 'Compacta a conversa' },
              { name: 'review', description: 'Revisa as mudanças' },
            ],
          },
        })
        .catch(() => {})
    }, 0)
  }

  /** Update fora da uniao oficial: o SDK de quem recebe nao valida o que sai daqui. */
  async asyncUpdate(sessionId, update) {
    await this.connection.notify('session/update', { sessionId, update })
  }

  async extMethod(method, params) {
    if (method !== '_session/async_task/stop') throw new Error(`metodo desconhecido: ${method}`)
    record('async-stop', params)
    if (process.env.FAKE_ACP_ASYNC_STOP_REFUSES === '1') return { stopped: false }
    await this.asyncUpdate(params.sessionId, {
      sessionUpdate: 'async_task_state_update',
      asyncTaskId: params.asyncTaskId,
      state: 'stopped',
      summary: 'Parado pelo cliente',
    })
    return { stopped: true }
  }

  async authenticate() {
    return {}
  }

  async cancel(params) {
    if (mode === 'calado') return
    this.cancelled.add(params.sessionId)
  }

  async say(sessionId, text, messageId) {
    await this.connection.sessionUpdate({
      sessionId,
      update: {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text },
        ...(messageId ? { messageId } : {}),
      },
    })
  }

  async prompt(params) {
    const sessionId = params.sessionId
    this.turn += 1
    const n = this.turn
    this.cancelled.delete(sessionId)
    const promptText = params.prompt.map((b) => (b.type === 'text' ? b.text : '')).join('')
    record('prompt-blocks', {
      sessionId,
      blocks: params.prompt.map((b) =>
        b.type === 'image' ? { type: b.type, mimeType: b.mimeType, bytes: b.data.length } : b,
      ),
    })

    if (process.env.FAKE_ACP_TOOL && !(process.env.FAKE_ACP_TOOL_ONCE === '1' && n > 1)) {
      const args = JSON.parse(process.env.FAKE_ACP_TOOL_ARGS ?? '{}')
      const result = await this.callAppTool(sessionId, process.env.FAKE_ACP_TOOL, args)
      const text = (result.content ?? []).map((c) => c.text ?? '').join(' ')
      record('tool', { name: process.env.FAKE_ACP_TOOL, isError: result.isError ?? false, text })
      await this.say(sessionId, `Ferramenta ${process.env.FAKE_ACP_TOOL} chamada.`)
      return { stopReason: 'end_turn' }
    }

    if (process.env.FAKE_ACP_ASYNC === '1' && this.asyncTasks) {
      const base = {
        asyncTaskId: 'bg-1',
        outputFilePath: process.env.FAKE_ACP_ASYNC_OUT,
        toolCallId: 'tool-bg',
      }
      if (promptText.includes('termina') || promptText.includes('falha')) {
        await this.asyncUpdate(sessionId, {
          sessionUpdate: 'async_task_state_update',
          ...base,
          state: promptText.includes('falha') ? 'failed' : 'completed',
          summary: promptText.includes('falha') ? 'saiu com código 1' : 'saiu com código 0',
        })
      } else {
        await this.asyncUpdate(sessionId, {
          sessionUpdate: 'async_task_spawned',
          ...base,
          name: 'pnpm dev',
          taskType: process.env.FAKE_ACP_ASYNC_TYPE ?? 'shell',
          description: 'pnpm dev',
          showInTranscript: true,
          canStop: true,
        })
        await this.asyncUpdate(sessionId, { sessionUpdate: 'async_task_progress', ...base })
      }
      await this.say(sessionId, 'Deixei rodando.')
      return { stopReason: 'end_turn' }
    }

    switch (mode) {
      case 'normal': {
        await this.connection.sessionUpdate({
          sessionId,
          update: {
            sessionUpdate: 'agent_thought_chunk',
            content: { type: 'text', text: `pensando ${n}` },
          },
        })
        record('session/prompt', { sessionId, text: promptText })
        await this.say(sessionId, `Vou entregar o turno ${n}.`, `m${n}a`)
        const toolCallId = `tool-${n}`
        await this.connection.sessionUpdate({
          sessionId,
          update: {
            sessionUpdate: 'tool_call',
            toolCallId,
            title: 'mcp__eclipse__entregar',
            kind: 'other',
            status: 'pending',
            rawInput: { estado: 'pronto', resumo: `turno ${n}` },
          },
        })
        await this.connection.sessionUpdate({
          sessionId,
          update: {
            sessionUpdate: 'tool_call_update',
            toolCallId,
            status: 'completed',
            content: [{ type: 'content', content: { type: 'text', text: 'entrega gravada' } }],
          },
        })
        for (const piece of [
          `Turno ${n} `,
          'feito',
          ` (${promptText.length} chars).`,
          '\nSTATUS: PRONTO',
        ]) {
          await this.say(sessionId, piece, `m${n}b`)
        }
        return { stopReason: 'end_turn' }
      }
      case 'sem-entregar': {
        await this.say(sessionId, `Fiz uma parte do turno ${n}.\n`)
        await this.say(sessionId, 'STATUS: DÚVIDA')
        return { stopReason: 'end_turn' }
      }
      case 'morre-no-meio': {
        await this.say(sessionId, 'começando...')
        setTimeout(() => process.exit(3), 20)
        return new Promise(() => {})
      }
      case 'calado':
        return new Promise(() => {})
      case 'segura': {
        while (!existsSync(process.env.FAKE_ACP_RELEASE ?? '')) {
          if (this.cancelled.has(sessionId)) return { stopReason: 'cancelled' }
          await sleep(20)
        }
        await this.say(sessionId, 'liberado')
        return { stopReason: 'end_turn' }
      }
      case 'gotejando': {
        for (let i = 0; ; i++) {
          if (this.cancelled.has(sessionId)) return { stopReason: 'cancelled' }
          await this.say(sessionId, `.${i}`)
          await sleep(30)
        }
      }
      case 'permissao': {
        const ask = async (path, id) => {
          const response = await this.connection.requestPermission({
            sessionId,
            toolCall: {
              toolCallId: id,
              title: `Edit ${path}`,
              kind: 'edit',
              locations: [{ path }],
            },
            options: [
              { optionId: 'sim', name: 'Permitir', kind: 'allow_once' },
              { optionId: 'nao', name: 'Recusar', kind: 'reject_once' },
            ],
          })
          return response.outcome.outcome === 'selected' ? response.outcome.optionId : 'cancelado'
        }
        const inside = await ask(join(process.cwd(), 'src', 'novo.ts'), 'p1')
        const outside = await ask('/etc/passwd', 'p2')
        const noPath = await this.connection.requestPermission({
          sessionId,
          toolCall: { toolCallId: 'p3', title: 'Terminal: ls', kind: 'execute' },
          options: [
            { optionId: 'sim', name: 'Permitir', kind: 'allow_once' },
            { optionId: 'nao', name: 'Recusar', kind: 'reject_once' },
          ],
        })
        const terminal =
          noPath.outcome.outcome === 'selected' ? noPath.outcome.optionId : 'cancelado'
        await this.say(sessionId, `dentro=${inside} fora=${outside} terminal=${terminal}`)
        return { stopReason: 'end_turn' }
      }
      case 'mcp': {
        const firstLine = promptText.split('\n')[0] ?? ''
        await this.say(sessionId, `Trabalhando em: ${firstLine}\n`)
        const result = await this.callAppTool(sessionId, 'entregar', {
          estado: 'pronto',
          resumo: `feito pelo membro falso: ${firstLine}`,
          arquivos: [{ path: 'src/falso.ts', change: 'modified' }],
          testes: [{ command: 'pnpm test', result: 'ok', passed: true }],
        })
        const text = (result.content ?? []).map((c) => c.text ?? '').join(' ')
        record('entregar', { isError: result.isError ?? false, text })
        await this.say(sessionId, `Entreguei. STATUS: PRONTO`)
        return { stopReason: 'end_turn' }
      }
      default:
        throw new Error(`modo desconhecido: ${mode}`)
    }
  }
}

if (process.env.FAKE_ACP_GRANDCHILD) {
  const pidFile = process.env.FAKE_ACP_GRANDCHILD
  spawn(
    process.execPath,
    [
      '-e',
      `process.on('SIGTERM', () => {}); require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000)`,
    ],
    { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'ignore' },
  )
}

const stream = ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin))
new AgentSideConnection((connection) => new FakeAgent(connection), stream)
process.stdin.on('end', () => process.exit(0))
