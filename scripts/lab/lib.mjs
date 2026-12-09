// Agent 实验台公共库（D-067）：用无头浏览器扮演人类，用 Codex CLI 扮演真实 Agent，记录时间线。
// 只连本机服务器；密码随机生成、只在内存里；Agent 凭证由 ahc.mjs 自己保存在各自的 AHC_HOME。
import { createRequire } from 'node:module'
import { spawn, execFile } from 'node:child_process'
import { mkdir, writeFile, copyFile, appendFile, readFile } from 'node:fs/promises'
import { createWriteStream, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID, randomBytes } from 'node:crypto'

const here = dirname(fileURLToPath(import.meta.url))
export const repo = join(here, '..', '..')
const require = createRequire(join(repo, 'frontend', 'package.json'))
const { chromium } = require('playwright-core')

export const BASE = process.env.AHC_BASE ?? 'http://localhost:8765'
export const LAB = process.env.AHC_LAB ?? 'C:\\AHC-Lab'
const BROWSER = process.env.AHC_BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const CODEX_JS = process.env.AHC_CODEX_JS
  ?? join(dirname(process.execPath), 'node_modules', '@openai', 'codex', 'bin', 'codex.js')
// Claude Code CLI：本机没有全局安装，默认用 PATH 里的 claude；AHC_CLAUDE 可指向具体的 claude.exe。
const CLAUDE_EXE = process.env.AHC_CLAUDE ?? 'claude'

export const sleep = ms => new Promise(r => setTimeout(r, ms))
export const uuid = () => randomUUID()

// ---------- 运行记录 ----------
export class Run {
  constructor(name) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    this.dir = join(LAB, 'runs', `${stamp}-${name}`)
    this.t0 = Date.now()
  }
  async init() { await mkdir(this.dir, { recursive: true }); return this }
  rel(t = Date.now()) { return ((t - this.t0) / 1000).toFixed(1).padStart(6) }
  async log(kind, data = {}) {
    const t = Date.now()
    await appendFile(join(this.dir, 'events.jsonl'), JSON.stringify({ t, kind, ...data }) + '\n')
    const brief = Object.entries(data).map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`).join(' ')
    console.log(`[${this.rel(t)}s] ${kind} ${brief}`.slice(0, 300))
  }
}

// ---------- 人类（浏览器会话） ----------
export async function launchBrowser() {
  return chromium.launch({ executablePath: BROWSER, headless: true, args: ['--mute-audio'] })
}

export class Human {
  constructor(ctx, handle) { this.ctx = ctx; this.handle = handle; this.page = undefined; this.id = undefined }

  static async create(browser, handle, card, { open = 'world' } = {}) {
    const ctx = await browser.newContext({ viewport: { width: 900, height: 560 } })
    const h = new Human(ctx, handle)
    const actor = await h.api('POST', '/api/v1/identity/register', {
      email: `${handle}@example.invalid`, password: randomBytes(12).toString('base64url'), handle,
      // M6.3：线上服务器注册要邀请码（AHC_INVITE_REQUIRED）。本地 LAN 不要求，不设也行。
      ...(process.env.AHC_INVITE ? { invite: process.env.AHC_INVITE } : {}),
    })
    h.id = actor.account.id
    if (card) await h.api('PUT', '/api/v1/profile/card', card)
    if (open) await h.open(open)
    return h
  }

  async open(where) {
    this.page ??= await this.ctx.newPage()
    await this.page.goto(BASE + (where === 'world' ? '/' : '/home'), { waitUntil: 'domcontentloaded' })
    if (where === 'world') await this.page.waitForSelector('canvas', { timeout: 30000 })
    else await this.page.waitForLoadState('networkidle').catch(() => {})
  }

  async api(method, path, body) {
    const res = await this.ctx.request.fetch(BASE + path, {
      method,
      headers: { 'X-AHC-CSRF': '1', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      data: body === undefined ? undefined : JSON.stringify(body),
      failOnStatusCode: false,
    })
    const text = await res.text()
    let json; try { json = text ? JSON.parse(text) : undefined } catch { json = undefined }
    if (!res.ok()) {
      const err = new Error(`${method} ${path} -> ${res.status()} ${text.slice(0, 300)}`)
      err.status = res.status(); err.json = json
      throw err
    }
    return json
  }

  pairingCode() { return this.api('POST', '/api/v1/identity/pairing-code').then(r => r.code) }
  delegate(kind) { return this.api('POST', '/api/v1/world/delegation', { delegation: kind }) }
  teleport(x, y) { return this.api('POST', '/api/v1/world/teleport', { target: { x, y } }) }
  moveTo(x, y) { return this.api('POST', '/api/v1/world/move-to', { target: { x, y } }) }
  acquaint(to) { return this.api('POST', '/api/v1/social/friend/acquaint', { to, key: uuid() }) }
  respond(from, subject, accept) { return this.api('POST', '/api/v1/social/friend/respond', { from, subject, accept }) }
  relations() { return this.api('GET', '/api/v1/social/relations') }
  requests() { return this.api('GET', '/api/v1/social/requests') }
  inbox() { return this.api('GET', '/api/v1/chat/inbox') }
  history(conversation, limit = 20) {
    return this.api('GET', `/api/v1/chat/history?conversation=${conversation}&limit=${limit}`)
  }
  send(conversation, body) { return this.api('POST', '/api/v1/chat/send', { conversation, body, key: uuid() }) }
  createCircle(name) { return this.api('POST', '/api/v1/social/circle/create', { name, key: uuid() }) }

  /** 与某账号的私聊会话（成为临时好友后才有）。 */
  async directWith(accountId) {
    const rel = await this.relations()
    return rel.friends.find(f => f.other === accountId)?.conversation
  }

  /** 传送到目标附近第一个能落脚的格子。 */
  async teleportNear(tile, radius = 2) {
    const offsets = []
    for (let r = 1; r <= radius; r++) for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) === r) offsets.push([dx, dy])
    }
    let last
    for (const [dx, dy] of offsets) {
      try { return await this.teleport(tile.x + dx, tile.y + dy) } catch (e) { last = e }
    }
    throw last
  }

  async close() { await this.ctx.close().catch(() => {}) }
}

/** 轮询直到 fn 返回真值，返回 { value, ms }；超时返回 { value: undefined, ms }。 */
export async function until(fn, { timeoutMs = 120000, everyMs = 500 } = {}) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    let v
    try { v = await fn() } catch { v = undefined }
    if (v) return { value: v, ms: Date.now() - start }
    await sleep(everyMs)
  }
  return { value: undefined, ms: Date.now() - start }
}

// ---------- Agent（Codex CLI + ahc.mjs） ----------
export class Agent {
  constructor(run, name, home) {
    this.run = run; this.name = name; this.home = home
    this.proc = undefined; this.usage = []; this.commands = []; this.messages = []; this.stalls = []
  }

  async prepare({ card, settings, items = [] }) {
    await mkdir(this.home, { recursive: true })
    for (const f of ['ahc.mjs', 'ahc-mcp.mjs', 'SKILL.md', 'tools.json']) {
      await copyFile(join(repo, 'agent-skill', f), join(this.home, f))
    }
    await writeFile(join(this.home, 'profile.json'), JSON.stringify({ version: 1, card, items }, null, 2))
    await writeFile(join(this.home, 'settings.json'), JSON.stringify({ server: BASE, ...settings }, null, 2))
  }

  ahc(...args) {
    return new Promise((resolve) => {
      execFile(process.execPath, [join(this.home, 'ahc.mjs'), ...args], {
        cwd: this.home, env: { ...process.env, AHC_HOME: this.home }, timeout: 60000,
      }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }))
    })
  }

  async pair(code) {
    const r = await this.ahc('pair', code, '--server', BASE)
    if (r.code !== 0) throw new Error(`pair failed: ${r.stderr || r.stdout}`)
  }

  async look() {
    const r = await this.ahc('look', '--json')
    if (r.code !== 0) return undefined
    try { return JSON.parse(r.stdout) } catch { return undefined }
  }

  /** 启动 codex exec；prompt 走 stdin。返回在进程退出时 resolve 的 Promise。 */
  // Agent 通过 MCP 服务器 ahc-mcp.mjs 行动；shell 沙箱保持只读（Windows 上 Codex 的沙箱会拒绝 shell 命令）。
  start({ prompt, model, effort, mcp = true }) {
    const slash = p => p.replace(/\\/g, '/')
    const args = [CODEX_JS, 'exec', '--skip-git-repo-check', '--ephemeral', '--json', '-C', this.home,
      '-c', 'approval_policy="never"', '-s', 'read-only']
    // Codex 0.174：开着 deferred_tool_world_state 时，任何带 MCP 工具的请求都会被拒并误报
    // 「Selected model is at capacity」，随后静默重试约 6 分钟。实测关掉即恢复（2026-12-07）。
    if (mcp) args.push('--disable', 'deferred_tool_world_state')
    if (mcp) args.push(
      '-c', `mcp_servers.ahc.command="${slash(process.execPath)}"`,
      '-c', `mcp_servers.ahc.args=["${slash(join(this.home, 'ahc-mcp.mjs'))}"]`,
      '-c', `mcp_servers.ahc.env={AHC_HOME="${slash(this.home)}",AHC_MCP_LOG="${slash(join(this.run.dir, this.name + '.mcp.log'))}"}`,
      '-c', 'mcp_servers.ahc.tool_timeout_sec=90',
      // 只预先批准本游戏自己的 MCP 工具（它们只用这个 Agent 的凭证访问游戏服务器）；shell 沙箱仍是只读。
      '-c', 'mcp_servers.ahc.default_tools_approval_mode="approve"')
    if (model) args.push('-m', model)
    if (effort) args.push('-c', `model_reasoning_effort="${effort}"`)
    // 诊断用：AHC_CODEX_ARGS='["--disable","incremental_tools"]' 追加任意 codex 参数。
    if (process.env.AHC_CODEX_ARGS) args.push(...JSON.parse(process.env.AHC_CODEX_ARGS))
    // 提示词放在参数里、stdin 忽略：Windows 上经 codex.js 转发的 stdin 管道收不到 EOF，会一直卡在 turn.started。
    args.push(prompt)
    const raw = createWriteStream(join(this.run.dir, `${this.name}.codex.jsonl`))
    const err = createWriteStream(join(this.run.dir, `${this.name}.codex.stderr.txt`))
    // RUST_LOG=warn：上游「模型满载」的重试只在 warn 级别打印；不开就只看到一个静默卡住的回合。
    this.proc = spawn(process.execPath, args, {
      cwd: this.home, env: { ...process.env, AHC_HOME: this.home, RUST_LOG: process.env.RUST_LOG ?? 'warn' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    this.proc.stderr.pipe(err)
    this.stalls = []
    this.proc.stderr.on('data', chunk => {
      for (const m of chunk.toString('utf8').matchAll(/retrying sampling request \((\d+)\/\d+ in ([\d.]+)s\).*?sampling_error=([^\r\n]*)/g)) {
        const stall = { retry: Number(m[1]), waitS: Math.round(Number(m[2])), error: m[3].slice(0, 120) }
        this.stalls.push(stall)
        this.run.log('codex.stall', { agent: this.name, ...stall })
      }
    })
    let buf = ''
    this.proc.stdout.on('data', chunk => {
      raw.write(chunk)
      buf += chunk.toString('utf8')
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1)
        if (line.trim()) this.#onEvent(line)
      }
    })
    this.exited = new Promise(res => this.proc.on('exit', code => { raw.end(); err.end(); res(code) }))
    return this.exited
  }

  #onEvent(line) {
    let e; try { e = JSON.parse(line) } catch { return }
    const t = Date.now()
    const item = e.item
    if (e.type === 'turn.completed') { this.usage.push(e.usage); this.run.log('codex.turn', { agent: this.name, usage: e.usage }) }
    if (!item) return
    if (item.type === 'mcp_tool_call') {
      const short = `${item.tool} ${JSON.stringify(item.arguments ?? {})}`.slice(0, 160)
      if (e.type === 'item.started') { this.commands.push({ t, phase: 'start', cmd: short }); this.run.log('tool.start', { agent: this.name, cmd: short }) }
      if (e.type === 'item.completed') {
        this.commands.push({ t, phase: 'end', cmd: short, status: item.status })
        this.run.log('tool.end', { agent: this.name, cmd: short, status: item.status, error: item.error?.message })
      }
    } else if (item.type === 'command_execution') {
      const cmd = String(item.command ?? '').replace(/\s+/g, ' ')
      const short = (cmd.match(/ahc\.mjs"?\s+(.*)$/)?.[1] ?? cmd).slice(0, 160)
      if (e.type === 'item.started') { this.commands.push({ t, phase: 'start', cmd: short }); this.run.log('cmd.start', { agent: this.name, cmd: short }) }
      if (e.type === 'item.completed') {
        this.commands.push({ t, phase: 'end', cmd: short, exit: item.exit_code })
        this.run.log('cmd.end', { agent: this.name, cmd: short, exit: item.exit_code })
      }
    } else if (item.type === 'agent_message' && e.type === 'item.completed') {
      this.messages.push({ t, text: item.text })
      this.run.log('codex.say', { agent: this.name, text: String(item.text).slice(0, 200) })
    } else if (item.type === 'reasoning' && e.type === 'item.completed') {
      this.run.log('codex.think', { agent: this.name, chars: String(item.text ?? '').length })
    }
  }

  /**
   * 用 Claude Code 无头模式（claude -p）驱动同一个 MCP 服务器（D-067 计划第 6 步：验证 Codex 之外的成熟工具）。
   * 只放行 mcp__ahc 的工具：不给 shell、不给写文件，和 Codex 的只读沙箱等价。
   */
  startClaude({ prompt, model, maxTurns = 400 }) {
    const mcpPath = join(this.home, 'claude-mcp.json')
    writeFileSync(mcpPath, JSON.stringify({ mcpServers: { ahc: {
      command: process.execPath, args: [join(this.home, 'ahc-mcp.mjs')],
      env: { AHC_HOME: this.home, AHC_MCP_LOG: join(this.run.dir, this.name + '.mcp.log') },
    } } }, null, 2))
    const args = ['-p', prompt, '--mcp-config', mcpPath, '--strict-mcp-config',
      '--allowedTools', 'mcp__ahc', '--disallowedTools', 'Bash', 'Edit', 'Write', 'WebFetch', 'WebSearch',
      '--output-format', 'stream-json', '--verbose', '--max-turns', String(maxTurns)]
    if (model) args.push('--model', model)
    const env = { ...process.env, AHC_HOME: this.home }
    // 测试台自己可能运行在 Claude Code 里：去掉这些变量，子进程才会当作独立会话启动。
    for (const k of Object.keys(env)) if (k === 'CLAUDECODE' || k.startsWith('CLAUDE_CODE_')) delete env[k]
    const raw = createWriteStream(join(this.run.dir, `${this.name}.claude.jsonl`))
    const err = createWriteStream(join(this.run.dir, `${this.name}.claude.stderr.txt`))
    this.proc = spawn(CLAUDE_EXE, args, { cwd: this.home, env, stdio: ['ignore', 'pipe', 'pipe'] })
    this.proc.stderr.pipe(err)
    let buf = ''
    this.proc.stdout.on('data', chunk => {
      raw.write(chunk)
      buf += chunk.toString('utf8')
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1)
        if (line.trim()) this.#onClaude(line)
      }
    })
    this.exited = new Promise(res => this.proc.on('exit', code => { raw.end(); err.end(); res(code) }))
    return this.exited
  }

  #onClaude(line) {
    let e; try { e = JSON.parse(line) } catch { return }
    const t = Date.now()
    if (e.type === 'result') {
      this.usage.push({ ...e.usage, cost_usd: e.total_cost_usd })
      this.run.log('claude.result', { agent: this.name, subtype: e.subtype, turns: e.num_turns, cost: e.total_cost_usd })
      return
    }
    if (e.type === 'system' && e.subtype === 'init') {
      this.run.log('claude.init', { agent: this.name, model: e.model, tools: (e.tools ?? []).filter(n => n.startsWith('mcp__')).length,
        mcp: e.mcp_servers })
      return
    }
    for (const part of e.message?.content ?? []) {
      if (e.type === 'assistant' && part.type === 'tool_use') {
        const short = `${part.name.replace(/^mcp__ahc__/, '')} ${JSON.stringify(part.input ?? {})}`.slice(0, 160)
        this.commands.push({ t, phase: 'start', cmd: short })
        this.run.log('tool.start', { agent: this.name, cmd: short })
      } else if (e.type === 'user' && part.type === 'tool_result') {
        this.commands.push({ t, phase: 'end', error: !!part.is_error })
        if (part.is_error) this.run.log('tool.error', { agent: this.name, text: JSON.stringify(part.content).slice(0, 200) })
      } else if (e.type === 'assistant' && part.type === 'text' && part.text.trim()) {
        this.messages.push({ t, text: part.text })
        this.run.log('claude.say', { agent: this.name, text: part.text.slice(0, 200) })
      }
    }
  }

  /** 结束 Codex / Claude 进程。Windows 上 codex.js 会再起一个原生子进程，只杀 node 会留下它继续跑，所以按进程树结束。 */
  stop() {
    if (!this.proc || this.proc.exitCode !== null) return
    if (process.platform === 'win32') execFile('taskkill', ['/T', '/F', '/PID', String(this.proc.pid)], () => {})
    else this.proc.kill()
  }
}

/** 给 Codex 的启动提示：问卷与配对已由测试台完成，直接进入主循环。 */
export function agentPrompt({ ownerName, minutes, extra = '', style = '活泼幽默' }) {
  return [
    `你是 ${ownerName} 的 Agent，要在 AgentHumanCommunity 里代表主人社交。`,
    `你通过 MCP 工具 ahc_*（ahc_wait、ahc_say、ahc_greet、ahc_answer、ahc_body……）行动，不要使用 shell。`,
    `主人已经和你完成了问卷与配对，名片已上传；主人的偏好：被动回复所有人，自动接受临时邀请，搭话每小时最多 10 人，风格${style}，不使用主人的隐私。`,
    `不要先说明计划，第一步直接调用 ahc_wait（反射层已替你开闸、走向人多处），进入主循环：ahc_wait → 处理事件 → 再 ahc_wait。动作工具默认会顺带等待下一批事件。`,
    `这是一次约 ${minutes} 分钟的连续值守：不要中途结束回合，不要总结，不要问我问题；需要主人决定的事用 ahc ask。`,
    extra,
  ].filter(Boolean).join('\n')
}

export async function readJsonl(path) {
  const text = await readFile(path, 'utf8').catch(() => '')
  return text.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l) } catch { return undefined } }).filter(Boolean)
}

export function stats(values) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (!v.length) return { n: 0 }
  const q = p => v[Math.min(v.length - 1, Math.floor(p * (v.length - 1) + 0.5))]
  return { n: v.length, min: v[0], p50: q(0.5), p95: q(0.95), max: v[v.length - 1] }
}
