import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFile, mkdir, open, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const requestTimeoutMs = 30_000
const maxTimerMs = 2_147_483_647
const gateIntervalMs = 30_000
const blockerReasons = new Map([
  ['NoWorldPage', '人类没有打开世界页面且宽限期已过'],
  ['AgentOffline', '你的凭证超过 60 秒没有发起请求'],
  ['HumanControl', '人类接管'],
])
const statusHints = new Map([
  ['Invalid', '服务器拒绝了请求参数。'],
  ['Forbidden', '当前凭证没有权限执行该操作。'],
  ['NotFound', '服务器找不到所请求的资源。'],
  ['NotEnoughMp', 'MP 不足，请等待恢复。'],
  ['OutOfRange', '目标超出操作范围。'],
  ['Conflict', '请求与当前状态冲突。'],
])
const toolName = /^[a-z][a-z0-9.-]*$/i
const bearerToken = /^[A-Za-z0-9._~+/-]+=*$/
const conversationId = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
const textDecoder = new TextDecoder()

class CliError extends Error {
  constructor(message, code = 2) {
    super(message)
    this.code = code
  }
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function parseJson(text) {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function serverUrl(server) {
  if (typeof server !== 'string' || !server.trim()) {
    throw new CliError('尚未配置服务器，请运行 ahc pair <配对码> --server <URL>。')
  }
  let url
  try {
    url = new URL(server)
  } catch {
    throw new CliError('服务器基址必须是有效的 HTTP 或 HTTPS URL。')
  }
  if (!/^https?:\/\//iu.test(server) || url.username || url.password || /[\\?#\p{Cc}]/u.test(server)) {
    throw new CliError('服务器基址须使用 HTTP 或 HTTPS，且不能包含凭证、查询参数或片段。')
  }
  return url
}

function endpoint(server, path) {
  if (typeof path !== 'string' || !path.startsWith('/api/v1/') || /[\\?#\u0000-\u0020\u007f]/u.test(path)) {
    throw new CliError('工具路径必须位于服务器的 /api/v1/ 下。')
  }
  const url = serverUrl(server)
  const intendedPath = url.pathname.replace(/\/+$/, '') + path
  url.pathname = intendedPath
  if (url.pathname !== intendedPath) {
    throw new CliError('工具路径或路径参数不能改变请求路径的层级。')
  }
  return url
}

function bearerHeader(token) {
  if (!token) throw new CliError('未找到 Agent 凭证，请先运行 ahc pair。')
  if (!bearerToken.test(token)) throw new CliError('本地 Agent 凭证格式无效，请重新配对。')
  return `Bearer ${token}`
}

export function buildRequest(tool, args = {}, { server, token } = {}) {
  if (!isObject(args)) throw new CliError('工具参数必须是 JSON 对象。')

  const { path: pathInput, query: queryInput, body: bodyInput } = tool.input ?? {}
  const pathProperties = pathInput?.properties ?? {}
  const queryProperties = queryInput?.properties ?? {}
  const hasPathValue = (key) => Object.hasOwn(args, key) && args[key] != null
  for (const key of pathInput?.required ?? []) {
    if (!hasPathValue(key)) throw new CliError(`缺少必填路径参数 ${key}。`)
  }

  const query = new URLSearchParams()
  const bodyEntries = []
  for (const [key, value] of Object.entries(args)) {
    if (Object.hasOwn(pathProperties, key)) continue
    if (Object.hasOwn(queryProperties, key)) {
      query.append(key, String(value))
    } else {
      bodyEntries.push([key, value])
    }
  }
  if (bodyInput == null && bodyEntries.length) throw new CliError('这个工具没有请求体，请去掉多余参数。')

  const headers = {}
  if (tool.auth === 'bearer') headers.Authorization = bearerHeader(token)
  if (tool.csrf === true) headers['X-AHC-CSRF'] = '1'
  if (bodyInput != null) headers['Content-Type'] = 'application/json'

  // Only placeholders can introduce URL escapes, and the resulting URL must retain its path.
  if (typeof tool.path !== 'string' || tool.path.includes('%')) throw new CliError('工具路径格式无效。')
  const path = tool.path.replace(/\{([^{}]+)\}/g, (_, key) => {
    if (!Object.hasOwn(pathProperties, key) || !hasPathValue(key)) {
      throw new CliError(`缺少路径参数 ${key}。`)
    }
    try {
      return encodeURIComponent(String(args[key]))
    } catch {
      throw new CliError(`路径参数 ${key} 无法进行 URL 编码。`)
    }
  })
  const url = endpoint(server, path)
  url.search = query.toString()

  let timeoutMs = requestTimeoutMs
  if (tool.name === 'agent.observe') {
    const wait = Number(query.get('wait') ?? 0)
    const observeTimeoutMs = (wait + 10) * 1000
    if (Number.isInteger(wait) && wait >= 0 && observeTimeoutMs <= maxTimerMs) timeoutMs = observeTimeoutMs
  }
  return {
    url,
    method: tool.method,
    headers,
    body: bodyInput == null ? undefined : JSON.stringify(Object.fromEntries(bodyEntries)),
    timeoutMs,
  }
}

function normalizeDisclosure(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[\s\p{White_Space}]/gu, '')
}

export function findDisclosureMatch(body, profile) {
  const strings = []
  function collect(value) {
    if (typeof value === 'string') strings.push(value)
    else if (value !== null && typeof value === 'object') Object.values(value).forEach(collect)
  }
  collect(body)
  const normalizedBody = normalizeDisclosure(strings.join(''))
  for (const item of profile.items) {
    if (item.scope !== 'local') continue
    for (const value of [item.text, ...item.keywords]) {
      const needle = normalizeDisclosure(value)
      if ([...needle].length >= 2 && normalizedBody.includes(needle)) return item.id
    }
  }
  return null
}

async function readOptional(path, description, encoding) {
  try {
    return await readFile(path, encoding)
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw new CliError(`无法读取本地${description}。`)
  }
}

async function readSettings(local) {
  let file
  try {
    file = await open(local.settings, 'r')
  } catch (error) {
    if (error.code === 'ENOENT') return { settings: {}, generation: null }
    throw new CliError('无法读取本地设置。')
  }
  try {
    const { dev, ino, ctimeNs, mtimeNs, size } = await file.stat({ bigint: true })
    const generation = [dev, ino, ctimeNs, mtimeNs, size].join(':')
    const settings = parseJson(textDecoder.decode(await file.readFile()))
    if (!isObject(settings)) throw new CliError('本地 settings.json 不是有效的 JSON 对象。')
    return { settings, generation }
  } finally {
    await file.close()
  }
}

async function readConnection(local) {
  // Pairing removes the old token before replacing settings, then writes the new token.
  // A stable settings generation before and after reading the token binds it to that server.
  const { settings, generation } = await readSettings(local)
  const token = await readToken(local)
  const connection = { server: settings.server, generation, token }
  await checkConnection(local, connection)
  return connection
}

async function checkConnection(local, { server, generation }) {
  const current = await readSettings(local)
  if (current.generation !== generation || current.settings.server !== server) {
    throw new CliError('本地服务器设置已变更，请重新运行命令。')
  }
}

async function withUpdateLock(local, update) {
  let file
  try {
    await mkdir(local.home, { recursive: true, mode: 0o700 })
    file = await open(local.updateLock, 'wx', 0o600)
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw new CliError('本地配置或缓存正在更新。如上次命令异常退出，请确认更新进程已停止，再删除 .update.lock。')
    }
    throw new CliError('无法锁定本地配置，请检查本地目录权限。')
  }
  try {
    await file.writeFile(String(process.pid))
    return await update()
  } finally {
    try {
      await file.close()
      await rm(local.updateLock)
    } catch {
      local.warn('警告：无法清理本地 .update.lock。')
    }
  }
}

async function readToken(local) {
  const value = (await readOptional(local.token, '凭证', 'utf8'))?.trim()
  local.rememberSecret(value)
  return value
}

async function writeAtomic(local, path, data, beforeRename) {
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    await mkdir(local.home, { recursive: true, mode: 0o700 })
    await writeFile(temporary, data, { flag: 'wx', mode: 0o600 })
    if (beforeRename) await beforeRename()
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true }).catch(() => {})
  }
}

async function restrictWindowsToken(local) {
  try {
    const systemRoot = process.env.SystemRoot ?? 'C:\\Windows'
    const execute = promisify(execFile)
    const options = { windowsHide: true, timeout: 5000 }
    const { stdout } = await execute(join(systemRoot, 'System32', 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], options)
    const sid = stdout.match(/\bS-1-(?:\d+-)+\d+\b/u)?.[0]
    if (!sid) throw new Error()
    await execute(join(systemRoot, 'System32', 'icacls.exe'), [
      local.token, '/inheritance:r', '/grant:r', `*${sid}:(F)`,
    ], options)
  } catch {
    local.warn('警告：无法收紧 Windows 凭证文件权限，请检查 token 的访问控制。')
  }
}

async function saveToken(local, token) {
  const file = await open(local.token, 'wx', 0o600)
  let saved = false
  try {
    if (process.platform === 'win32') await restrictWindowsToken(local)
    else await file.chmod(0o600)
    await file.writeFile(token, 'utf8')
    saved = true
  } finally {
    await file.close()
    if (!saved) await rm(local.token, { force: true }).catch(() => {})
  }
}

async function request({ url, method, headers, body, timeoutMs = requestTimeoutMs }) {
  const signal = AbortSignal.timeout(timeoutMs)
  try {
    const response = await fetch(url, { method, headers, body, signal, redirect: 'error' })
    const bytes = Buffer.from(await response.arrayBuffer())
    const raw = textDecoder.decode(bytes)
    return { ok: response.ok, status: response.status, bytes, raw, json: parseJson(raw) }
  } catch {
    throw new CliError(signal.aborted ? '请求超时。' : '无法完成服务器请求，请检查服务器地址与网络。', 13)
  }
}

function gateReasons(blockers) {
  if (!Array.isArray(blockers) || !blockers.length) return '服务器未提供阻断原因'
  return blockers.map((blocker) => blockerReasons.get(blocker) ?? '未知闸门阻断原因').join('、')
}

function retryDelay(json) {
  if (json?.kind === 'Cooldown') {
    const until = Date.parse(json.until)
    if (Number.isFinite(until)) return Math.max(0, until - Date.now())
  }
  const delay = json?.retryAfterMs
  return Number.isFinite(delay) && delay >= 0 ? delay : null
}

function printJson(local, value) {
  local.print(JSON.stringify(value, (_key, item) => (
    typeof item === 'string' ? local.redact(item) : item
  ), 2))
}

function reportReply(reply, local) {
  const { ok, status, raw, json } = reply
  if (status === 204) printJson(local, {})
  else if (json !== undefined) printJson(local, json)
  else if (ok) local.print(raw)
  else {
    const previewBytes = Buffer.from(local.redact(raw)).subarray(0, 200)
    const preview = new TextDecoder().decode(previewBytes, { stream: true })
    local.print(`HTTP ${status}${preview ? ` ${preview}` : ''}`)
  }

  if (ok) return 0
  if (status === 423) {
    local.warn(`闸门关闭：${gateReasons(json?.blockers)}。请运行 ahc wait-gate。`)
    return 10
  }
  if (status === 429) {
    const milliseconds = retryDelay(json)
    local.warn(milliseconds === null ? '请求过快：请稍后重试。' : `请求过快：请在 ${milliseconds} 毫秒后重试。`)
    return 11
  }
  const kind = typeof json?.kind === 'string' && /^[A-Z][a-zA-Z0-9]{0,63}$/u.test(json.kind) ? json.kind : null
  const hint = status === 401
    ? 'Agent 凭证失效，请重新配对。'
    : (statusHints.get(kind) ?? '服务器未能完成请求。')
  local.warn(`${kind ? `${kind}：` : `HTTP ${status}：`}${hint}`)
  return 12
}

function parseManifest(bytes) {
  const manifest = parseJson(textDecoder.decode(bytes))
  if (manifest?.format !== 'ahc-tools/1' || !Array.isArray(manifest.tools)) return null
  const names = new Set()
  for (const tool of manifest.tools) {
    if (!isObject(tool) || typeof tool.name !== 'string' || !toolName.test(tool.name) ||
        names.has(tool.name) || typeof tool.summary !== 'string' || typeof tool.path !== 'string' ||
        typeof tool.method !== 'string' || !/^[A-Z]+$/u.test(tool.method) ||
        !['none', 'bearer'].includes(tool.auth) || typeof tool.csrf !== 'boolean' ||
        (tool.input !== null && !isObject(tool.input))) return null
    names.add(tool.name)
  }
  return manifest.tools
}

async function getTools(local, connection, { refresh = false, updating = false } = {}) {
  if (!refresh) {
    const cached = await readOptional(local.tools, '工具清单缓存')
    const tools = cached && parseManifest(cached)
    if (tools) return { tools }
  }
  const reply = await request({ url: endpoint(connection.server, '/api/v1/agent/tools'), method: 'GET' })
  if (!reply.ok) return { reply }
  const tools = parseManifest(reply.bytes)
  if (!tools) throw new CliError('服务器没有返回有效的 ahc-tools/1 工具清单。', 12)
  const manifestText = JSON.stringify(reply.json)
  if (local.redact(reply.raw) !== reply.raw || local.redact(manifestText) !== manifestText) {
    throw new CliError('工具清单包含本地秘密，已拒绝缓存。', 12)
  }
  const save = async () => {
    await checkConnection(local, connection)
    try {
      await writeAtomic(local, local.tools, reply.bytes)
    } catch {
      throw new CliError('无法保存本地工具清单缓存。')
    }
  }
  if (updating) await save()
  else await withUpdateLock(local, save)
  return { tools }
}

async function pair(args, local) {
  const [codeArg, option, override, ...rest] = args
  if (!codeArg || rest.length || (option !== undefined && (option !== '--server' || !override))) {
    throw new CliError('用法：ahc pair <配对码> [--server <URL>]')
  }
  const code = codeArg.trim().toUpperCase()
  if (!/^[A-Z2-9]{8}$/u.test(code)) throw new CliError('配对码须为 8 位字母或数字 2–9。')
  local.rememberSecret(code, true)

  return withUpdateLock(local, () => exchangePairingCode(code, override, local))
}

async function exchangePairingCode(code, override, local) {
  const { settings } = await readSettings(local)
  const configuredServer = override ?? settings.server
  const server = typeof configuredServer === 'string' ? configuredServer.trim() : undefined
  const url = endpoint(server, '/api/v1/identity/agent/pair')
  const reply = await request({
    url,
    method: 'POST',
    headers: { 'X-AHC-CSRF': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  })
  const token = reply.json?.token
  if (typeof token === 'string') local.rememberSecret(token)
  if (!reply.ok) return reportReply(reply, local)
  if (typeof token !== 'string' || !bearerToken.test(token)) {
    throw new CliError('服务器没有返回有效的 Agent 凭证。', 12)
  }

  try {
    if (settings.server !== server) {
      const data = `${JSON.stringify({ ...settings, server }, null, 2)}\n`
      await writeAtomic(local, local.settings, data, async () => {
        await rm(local.tools, { force: true })
        await rm(local.token, { force: true })
      })
    } else {
      await rm(local.token, { force: true })
    }
    await saveToken(local, token)
  } catch {
    throw new CliError('无法保存配对凭证或服务器设置。请检查本地目录并重新配对。')
  }

  try {
    const { generation } = await readSettings(local)
    const manifest = await getTools(local, { server, generation }, { refresh: true, updating: true })
    if (manifest.reply) {
      local.warn('凭证已保存。工具清单更新失败，可运行 ahc tools --refresh 重试。')
      return reportReply(manifest.reply, local)
    }
  } catch (error) {
    local.warn('凭证已保存。工具清单更新失败，可运行 ahc tools --refresh 重试。')
    throw error
  }
  local.print(`已配对（凭证已保存到 ${local.home}）`)
  return 0
}

function editDistance(left, right) {
  let row = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let i = 1; i <= left.length; i++) {
    const next = [i]
    for (let j = 1; j <= right.length; j++) {
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + Number(left[i - 1] !== right[j - 1]))
    }
    row = next
  }
  return row[right.length]
}

function unknownTool(name, tools) {
  const nearby = tools.map((tool) => [tool.name, editDistance(name.slice(0, 200), tool.name)])
    .sort((left, right) => left[1] - right[1])
    .slice(0, 3)
    .map(([candidate]) => candidate)
  return new CliError(`未知工具 ${toolName.test(name) ? name : '（名称无效）'}。${nearby.length ? `相近工具：${nearby.join('、')}。` : ''}`)
}

async function checkDisclosure(body, local) {
  let profile
  try {
    profile = parseJson(textDecoder.decode(await readFile(local.profile)))
  } catch {
    // Missing and unreadable profiles both use the same warning.
  }
  if (profile?.version !== 1 || !Array.isArray(profile.items) || !profile.items.every((item) => (
    isObject(item) && typeof item.id === 'string' && typeof item.text === 'string' &&
    ['public', 'group', 'direct', 'local'].includes(item.scope) &&
    Array.isArray(item.keywords) && item.keywords.every((keyword) => typeof keyword === 'string')
  ))) {
    local.warn('警告：缺少可读取的 profile.json，本次无法检查仅本地披露范围。')
    return
  }
  const matched = findDisclosureMatch(body, profile)
  if (matched !== null) {
    throw new CliError(`拒绝发送：内容包含你标为'仅本地'的资料（${matched}）。`, 14)
  }
}

function reportError(error, local) {
  local.warn(error instanceof CliError ? error.message : '无法完成命令，请检查本地配置与输入。')
  return error instanceof CliError ? error.code : 2
}

async function appendJournal(local, entry) {
  await mkdir(local.home, { recursive: true, mode: 0o700 })
  await appendFile(local.journal, `${new Date().toISOString()} | ${local.oneLine(entry)}\n`, { mode: 0o600 })
}

async function doTool(args, local) {
  const [name = '', raw, ...rest] = args
  let status = 'local'
  let code = 2
  let loggedName = '?'
  let chatDetails = ''
  try {
    const connection = await readConnection(local)
    if (!name || rest.length) throw new CliError('用法：ahc do <工具名> [<JSON 对象>]')
    const input = raw === undefined ? {} : parseJson(raw)
    if (!isObject(input)) throw new CliError('工具参数必须是 JSON 对象。')
    if (name === 'chat.send') {
      const conversation = typeof input.conversation === 'string' && conversationId.test(input.conversation)
        ? input.conversation : '-'
      const length = typeof input.body === 'string' ? [...input.body].length : 0
      chatDetails = ` | conversation=${conversation} | length=${length}`
    }

    const manifest = await getTools(local, connection)
    if (manifest.reply) {
      status = manifest.reply.status
      code = reportReply(manifest.reply, local)
      return code
    }
    const tool = manifest.tools.find((candidate) => candidate.name === name)
    if (!tool) throw unknownTool(name, manifest.tools)
    loggedName = tool.name
    const options = buildRequest(tool, input, connection)
    if (tool.csrf) await checkDisclosure(options.body === undefined ? undefined : JSON.parse(options.body), local)
    await checkConnection(local, connection)
    const reply = await request(options)
    status = reply.status
    code = reportReply(reply, local)
  } catch (error) {
    code = reportError(error, local)
  } finally {
    try {
      await appendJournal(local, `do ${loggedName} | ${status} | ${code}${chatDetails}`)
    } catch {
      local.warn('警告：无法追加本地 journal.md。')
    }
  }
  return code
}

async function waitGate(args, local) {
  const [option, value, ...rest] = args
  const seconds = Number(value)
  if (args.length && (option !== '--timeout' || !value?.trim() || !Number.isFinite(seconds) || seconds < 0 || rest.length)) {
    throw new CliError('用法：ahc wait-gate [--timeout <秒>]')
  }
  const connection = await readConnection(local)
  const headers = { Authorization: bearerHeader(connection.token) }
  const url = endpoint(connection.server, '/api/v1/agent/gate')
  const deadline = args.length ? performance.now() + seconds * 1000 : Infinity
  const configured = Number(process.env.AHC_GATE_INTERVAL_MS)
  const interval = Number.isInteger(configured) && configured > 0 && configured <= maxTimerMs ? configured : gateIntervalMs

  while (true) {
    await checkConnection(local, connection)
    const remaining = deadline - performance.now()
    if (remaining <= 0) break
    let reply
    try {
      reply = await request({
        url,
        method: 'GET',
        headers,
        timeoutMs: Math.ceil(Math.min(requestTimeoutMs, remaining)),
      })
    } catch (error) {
      if (performance.now() >= deadline && error.code === 13) break
      throw error
    }
    if (!reply.ok) return reportReply(reply, local)
    const blockers = reply.json?.blockers
    if (!Array.isArray(blockers)) {
      throw new CliError('服务器闸门响应缺少有效的 blockers 数组。', 12)
    }
    if (!blockers.length) {
      printJson(local, reply.json)
      return 0
    }
    local.warn(`闸门关闭：${gateReasons(blockers)}。`)
    const untilTimeout = deadline - performance.now()
    if (untilTimeout > 0) await delay(Math.min(interval, Math.ceil(untilTimeout)))
  }
  local.warn('等待闸门超时。')
  return 10
}

function localContext() {
  const home = resolve(process.env.AHC_HOME || join(homedir(), '.ahc'))
  const secrets = []
  const rememberSecret = (value, ignoreCase = false) => {
    if (!value) return
    const escaped = value.replace(/[.*+?^$()|[\]{}\\]/gu, '\\$&')
    secrets.push(new RegExp(escaped, ignoreCase ? 'giu' : 'gu'))
  }
  const redact = (text) => secrets.reduce((result, secret) => result.replace(secret, '[已隐藏]'), text)
  const oneLine = (text) => redact(text).replace(/[\p{Cc}\u2028\u2029]/gu, ' ')
  return {
    home,
    token: join(home, 'token'),
    tools: join(home, 'tools.json'),
    profile: join(home, 'profile.json'),
    settings: join(home, 'settings.json'),
    journal: join(home, 'journal.md'),
    updateLock: join(home, '.update.lock'),
    rememberSecret,
    redact,
    oneLine,
    print: (text) => process.stdout.write(`${redact(text)}\n`),
    warn: (text) => process.stderr.write(`${oneLine(text)}\n`),
  }
}

async function main([command, ...args]) {
  const local = localContext()
  if (command === 'pair') local.rememberSecret(args[0]?.trim(), true)
  if (command === 'do') return doTool(args, local)
  try {
    switch (command) {
      case 'pair':
        await readToken(local)
        return await pair(args, local)
      case 'wait-gate': return await waitGate(args, local)
      case 'tools': {
        if (args.length && (args.length !== 1 || args[0] !== '--refresh')) {
          throw new CliError('用法：ahc tools [--refresh]')
        }
        const connection = await readConnection(local)
        const manifest = await getTools(local, connection, { refresh: args[0] === '--refresh' })
        if (manifest.reply) return reportReply(manifest.reply, local)
        await checkConnection(local, connection)
        for (const tool of manifest.tools) local.print(`${tool.name}\t${local.oneLine(tool.summary)}`)
        return 0
      }
      case 'note': {
        if (args.length !== 1 || !args[0].trim()) throw new CliError('用法：ahc note <文本>')
        await readToken(local)
        try {
          await appendJournal(local, `note | ${args[0]}`)
        } catch {
          throw new CliError('无法追加本地 journal.md。')
        }
        return 0
      }
      default: throw new CliError('用法：ahc <pair|do|wait-gate|tools|note> …')
    }
  } catch (error) {
    return reportError(error, local)
  }
}

const entrypoint = process.argv[1] && await realpath(process.argv[1]).catch(() => process.argv[1])
if (entrypoint && import.meta.url === pathToFileURL(entrypoint).href) {
  process.exitCode = await main(process.argv.slice(2))
}
