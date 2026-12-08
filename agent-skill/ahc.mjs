import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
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
  if (tool.name === 'agent.wait') {
    const wait = Number(query.get('timeout') ?? 25)
    const waitTimeoutMs = (wait + 10) * 1000
    if (Number.isInteger(wait) && wait >= 0 && waitTimeoutMs <= maxTimerMs) timeoutMs = waitTimeoutMs
  }
  return {
    url,
    method: tool.method,
    headers,
    body: bodyInput == null ? undefined : JSON.stringify(Object.fromEntries(bodyEntries)),
    timeoutMs,
  }
}

const dirs = { N: '北', NE: '东北', E: '东', SE: '东南', S: '南', SW: '西南', W: '西', NW: '西北', Here: '同格' }
const ties = { Stranger: '陌生', Pending: '邀请待定', TempFriend: '临时好友', Friend: '永久好友', Blocked: '已屏蔽' }
const stages = { Proposed: '绿圈·待接受', Forming: '绿圈·凝固中', Open: '黄圈·开放', Closed: '黄圈·关闭' }
const riskNames = { ContainsUrl: '含链接', InstructionLike: '像指令', CredentialLike: '像凭证', CodeLike: '像代码' }
const viaName = via => via === 'Human' ? '人类' : via === 'Agent' ? 'Agent' : '系统'
const inline = text => String(text).replace(/[\p{Cc}\u2028\u2029]/gu, ' ')
const clipChars = (text, limit) => [...text].slice(0, limit).join('')
const where = item => `${dirs[item.dir]} ${item.dist} 格`

function lineText(line) {
  return [inline(line.text), ...line.flags.map(flag => '⚠ ' + (riskNames[flag] ?? '风险标记'))].join(' ')
}

function chatName(place) {
  if (place.kind === 'Dm') return '私聊 @' + inline(place.handle)
  return (place.kind === 'InCircle' ? '圈聊' : '群聊') + '「' + inline(place.name) + '」'
}

function bodyName(body) {
  switch (body.kind) {
    case 'Idle': return '原地停留'
    case 'Wander': return '漫步'
    case 'SeekCrowd': return '找人群'
    case 'Follow': return '跟随 @' + inline(body.handle)
    case 'Stay': return '留在圈 [' + inline(body.circle) + ']'
    case 'GoTo': return `前往 (${body.target.x},${body.target.y})`
    default: throw new CliError('服务器返回了未知身体模式。', 12)
  }
}

function invitation(i, view, event) {
  const person = '@' + inline(i.from)
  const time = i.expiresInSec == null ? '（至圈解散）' : `（剩 ${Math.ceil(i.expiresInSec / 60)} 分钟）`
  if (i.kind === 'Acquaint') return person + (event ? ' 向你搭话' : ' → 搭话') + time
  if (i.kind === 'Promote') return person + (event ? ' 邀你升为永久好友' : ' → 升永久好友') + time
  const type = i.kind === 'ToCircle' ? '圈' : '永久群'
  const name = event && i.kind === 'ToCircle' && view.circles.find(c => c.ref === i.target)?.name
  return person + (event ? ' 邀你进' : ' → ') + type + (name ? '「' + inline(name) + '」' : '') +
    (i.target ? (name ? '[' : ' [') + inline(i.target) + ']' : '') + time
}

// D-068：名片上的校园身份（对方主动公开的才有）。
const campusTitles = {
  EarlyEight: '早八战士', LibraryNail: '图书馆钉子户', Foodie: '干饭人', LabWorker: '实验室打工人',
  ClubLead: '社团团长', NightOwl: '夜猫子', Grinder: '卷王', Drifter: '摸鱼大师', ExamBound: '考研冲刺中',
  Newcomer: '萌新报到', CourtRegular: '球场常客', WeekendTripper: '特种兵旅行家',
}
const grades = {
  Year1: '大一', Year2: '大二', Year3: '大三', Year4: '大四',
  Master: '研究生', Doctor: '博士生', Staff: '教职工', Alumni: '校友',
}

export function formatView(view) {
  const { me } = view
  const self = [`【周围】我在 (${me.tile.x},${me.tile.y})`, me.place && inline(me.place), 'MP ' + me.mp,
    me.hp != null && 'HP ' + me.hp, me.cooldownSec != null && '冷却 ' + me.cooldownSec + ' 秒',
    '身体：' + bodyName(me.body), me.inCircle && '在圈 [' + inline(me.inCircle) + ']']
  const rows = [self.filter(Boolean).join(' · ')]
  for (const p of view.nearby) {
    const campus = [p.title && campusTitles[p.title], p.college && inline(p.college), p.grade && grades[p.grade]]
      .filter(Boolean).join(' · ')
    const profile = [`  附近：@${inline(p.handle)} ${where(p)} ${viaName(p.via)} ${ties[p.tie]}`,
      campus, p.bio && inline(p.bio), p.tags.map(t => '#' + inline(t)).join(' ')]
    rows.push(profile.filter(Boolean).join('｜'))
  }
  for (const c of view.circles) {
    rows.push(`  圈：「${inline(c.name)}」[${inline(c.ref)}] ${stages[c.stage]} ${c.members} 人 ${where(c)}` + (c.mine ? '（我在其中）' : ''))
  }
  for (const i of view.invites) rows.push('  邀请：' + invitation(i, view, false))
  for (const c of view.chats) {
    const last = c.lines.at(-1)
    rows.push(`  未读：${chatName(c.place)} [${inline(c.ref)}] ${c.unread} 条` + (last ? '｜最后：' + lineText(last) : ''))
  }
  return rows.join('\n')
}

async function eventText(event, view, getMemo, getOptions) {
  switch (event.kind) {
    case 'Said': {
      const line = event.line
      const peer = view.nearby.find(p => p.handle === line.from)
      if (event.place.kind === 'Dm') {
        const who = [peer && ties[peer.tie], viaName(line.via)].filter(Boolean).join('·')
        return `${chatName(event.place)}（${who}）：${lineText(line)}`
      }
      return `${chatName(event.place)} [${inline(event.ref)}] @${inline(line.from)}（${viaName(line.via)}）：${lineText(line)}`
    }
    case 'Digest': {
      const title = event.place.kind === 'InCircle' ? '圈聊摘要' : '群聊摘要'
      const count = event.lines.length + event.skipped
      const rows = [`${title}「${inline(event.place.name)}」[${inline(event.ref)}] 新消息 ${count} 条，略过 ${event.skipped} 条`]
      const memo = await getMemo(event.ref)
      if (memo) rows.push('  你的本地摘要：' + inline(clipChars(memo, 300)))
      for (const l of event.lines) {
        rows.push('  ' + (l.from ? '@' + inline(l.from) + '（' + viaName(l.via) + '）' : '系统') + '：' + lineText(l))
      }
      return rows.join('\n')
    }
    case 'Approached': {
      const peer = view.nearby.find(p => p.handle === event.handle)
      return '@' + inline(event.handle) + ' 进入视野' + (peer ? `（${where(peer)}，${viaName(peer.via)}，${ties[peer.tie]}）` : '')
    }
    case 'Left': return '@' + inline(event.handle) + ' 离开视野'
    case 'Invited': return '邀请：' + invitation(event.invite, view, true)
    case 'CircleChanged': return `圈「${inline(event.name)}」[${inline(event.ref)}] ${event.stage ? stages[event.stage] : '已解散'}`
    case 'Hit': return `被 @${inline(event.by)} 驱赶，HP ${event.hp}` +
      (event.knockedOut ? '，已回到出生点并进入社交冷却' : '')
    case 'BodyDone': return '身体模式结束：' + inline(event.reason)
    case 'Answered': {
      const ref = shortRef(event.ask)
      if (event.choice === -1) return `请示 [${ref}] 已过期，主人没有回答——按保守选项处理`
      const options = await getOptions(ref)
      const label = options?.[event.choice] ?? ('选项 ' + (event.choice + 1))
      return `主人回答了请示 [${ref}]：${inline(label)}`
    }
    default: throw new CliError('服务器返回了未知事件，游标尚未推进。', 12)
  }
}

export async function formatDigest(digest, getMemo = async () => '', getOptions = async () => undefined) {
  const rows = []
  if (digest.gap) rows.push('【注意】有事件因积压被丢弃，请用 ahc look 重新了解周围。')
  if (!digest.events.length) rows.push('【无新事件】')
  for (const { seq, event } of [...digest.events].sort((a, b) => a.seq - b.seq)) {
    rows.push(`【事件 #${seq}】` + await eventText(event, digest.view, getMemo, getOptions))
  }
  rows.push(formatView(digest.view))
  return rows.join('\n')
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
  } catch (cause) {
    const timedOut = signal.aborted || cause?.name === 'TimeoutError' || ['UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'].includes(cause?.cause?.code)
    const failure = new CliError(timedOut ? '请求超时。' : '无法完成服务器请求，请检查服务器地址与网络。', 13)
    failure.timedOut = timedOut
    throw failure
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
  const reply = await local.send({ url: endpoint(connection.server, '/api/v1/agent/tools'), method: 'GET' })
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
  const reply = await local.send({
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
  const gaps = await questionnaireGaps(local)
  local.print(gaps.length ? `下一步：${questionnaireReminder(gaps)}` : '下一步：本地问卷已存在，问主人沿用还是重填，然后上传名片并 wait-gate。')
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

/**
 * 问卷做完没有（主人反馈：轻量模型配对后直接跳过问卷）。宽松判断，只看最基本的两项：
 * profile.json 有名片的显示名，settings.json 存了 E 部分的任一答案。返回缺的部分，空数组表示已做完。
 */
async function questionnaireGaps(local) {
  const gaps = []
  let profile
  try {
    profile = parseJson(textDecoder.decode(await readFile(local.profile)))
  } catch {
    // 缺失或损坏都算没做完。
  }
  const webCard = profile?.cardFromWeb === true
  if (!webCard && (typeof profile?.card?.displayName !== 'string' || !profile.card.displayName.trim())) gaps.push('名片（profile.json：cardFromWeb 或 card）')
  const { settings } = await readSettings(local).catch(() => ({ settings: {} }))
  const answered = ['q23', 'q24', 'q25', 'q26', 'q27', 'q28', 'q29', 'q30', 'q31', 'autoAccept'].some((key) => settings[key] !== undefined)
  if (!answered) gaps.push('Agent 权利（settings.json 的 q23–q31）')
  return gaps
}

const scopeLabels = { public: '公开', group: '圈和群里可说', direct: '私聊可说' }
const rightLabels = [
  ['q23', '主动画圈'], ['q24', '主动搭话'], ['q25', '被动回复'], ['q26', '风格'], ['q27', 'token 预算'],
  ['q28', '疑似注入'], ['q29', '子 Agent 读消息'], ['q30', '自动接受邀请'], ['q31', '向主人汇报'],
]

/**
 * 主人资料摘要（ahc profile / MCP 的 ahc_profile）。只用 MCP、没有读文件权限的 Agent（如 Claude Code）
 * 原本看不到 profile.json 和 settings.json，会说「不敢替主人认」主人名片上明写的兴趣（2026-12-08 实测）。
 * 「仅本地」条目只报条数、不报原文：CLI 发送前本来就会拦，Agent 不必知道内容。
 */
export async function profileSummary(local) {
  let profile
  try { profile = parseJson(textDecoder.decode(await readFile(local.profile))) } catch { /* 缺失或损坏 */ }
  const { settings } = await readSettings(local).catch(() => ({ settings: {} }))
  const lines = ['【主人资料】只给你看；对别人说时按每条的范围，「仅本地」的一概不提。']
  const card = profile?.card
  if (profile?.cardFromWeb === true) lines.push('名片：沿用主人在网页「我的名片」里填的那张（本机没有副本，别人看到的就是它）。')
  else if (card && typeof card.displayName === 'string') {
    const tags = Array.isArray(card.tags) && card.tags.length ? ' · 标签：' + card.tags.join('、') : ''
    lines.push(`名片：${card.displayName}${card.bio ? ' · ' + card.bio : ''}${tags}`)
  } else lines.push('名片：本机没有（问卷还没做完）。')
  const items = Array.isArray(profile?.items) ? profile.items.filter(isObject) : []
  const shared = items.filter(item => scopeLabels[item.scope] && typeof item.text === 'string')
  const hidden = items.filter(item => item.scope === 'local').length
  if (shared.length) {
    lines.push('兴趣与资料：')
    for (const item of shared) lines.push(`- [${scopeLabels[item.scope]}] ${local.oneLine(item.text)}`)
  }
  if (hidden) lines.push(`另有 ${hidden} 条「仅本地」资料：不要提起，CLI 也会拦下。`)
  if (!shared.length && !hidden) lines.push('兴趣与资料：主人没填；聊天时可以问对方，也可以说「这个我得问问主人」。')
  const rights = rightLabels.filter(([key]) => settings[key] !== undefined)
    .map(([key, label]) => `${label}：${local.oneLine(String(settings[key]))}`)
  lines.push(rights.length ? 'Agent 权利：' + rights.join('；') : 'Agent 权利：没设置，按 SKILL.md 的 ★ 推荐项。')
  return lines.join('\n')
}

function questionnaireReminder(gaps) {
  return `问卷还没做完：缺 ${gaps.join('、')}。请按 SKILL.md 接入流程第 4 步「快速接入」问主人（最多 3 个问题），不要替主人作答；写好再开始主循环。`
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

function shortRef(value) {
  if (!/^[0-9a-f]{8}$/u.test(value ?? '')) throw new CliError('会话或圈的 ref 须为八位小写十六进制。')
  return value
}

function handle(value) {
  if (!/^@[a-z0-9_]{3,20}$/u.test(value ?? '')) throw new CliError('玩家须写成 @handle。')
  return value.slice(1)
}

function target(value) {
  return value?.startsWith('@') ? '@' + handle(value) : shortRef(value)
}

function wholeNumber(value, min, max, label) {
  const n = Number(value)
  if (!/^-?\d+$/u.test(value ?? '') || !Number.isSafeInteger(n) || n < min || n > max) throw new CliError(label + '超出允许的整数范围。')
  return n
}

function optionsFor(args, allowed) {
  const result = {}
  for (let i = 0; i < args.length; i++) {
    const flag = args[i]
    if (!allowed.includes(flag) || Object.hasOwn(result, flag)) throw new CliError('未知或重复的命令选项。')
    if (flag === '--json') result[flag] = true
    else {
      if (i + 1 === args.length) throw new CliError('命令选项缺少值。')
      result[flag] = args[++i]
    }
  }
  return result
}

function bodyMode(args) {
  const [mode, value] = args
  if (args.length === 1) {
    const kind = { idle: 'Idle', wander: 'Wander', crowd: 'SeekCrowd' }[mode]
    if (typeof kind === 'string') return { kind }
  }
  if (args.length === 2) {
    if (mode === 'follow') return { kind: 'Follow', handle: handle(value) }
    if (mode === 'stay') return { kind: 'Stay', circle: shortRef(value) }
    if (mode === 'goto' && /^-?\d+,-?\d+$/u.test(value)) {
      const [x, y] = value.split(',').map(n => wholeNumber(n, -2147483648, 2147483647, '坐标'))
      return { kind: 'GoTo', target: { x, y } }
    }
  }
  throw new CliError('用法：ahc body idle|wander|crowd|follow @handle|stay 圈ref|goto x,y')
}

function actionFor(command, args, key) {
  const [first, second] = args
  switch (command) {
    case 'act': {
      const action = args.length === 1 && parseJson(first)
      if (isObject(action) && typeof action.kind === 'string') return action
      break
    }
    case 'say':
      if (args.length >= 2 && args.slice(1).join(' ').trim()) return { kind: 'Say', to: target(first), text: args.slice(1).join(' '), key }
      break
    case 'greet':
      if (args.length === 1) return { kind: 'Greet', to: handle(first), key }
      break
    case 'answer':
      if (args.length === 2 && ['yes', 'no'].includes(second)) return { kind: 'Answer', to: target(first), accept: second === 'yes' }
      break
    case 'invite':
      if (args.length === 2) return { kind: 'InviteTo', to: handle(first), circle: shortRef(second) }
      break
    case 'ask':
      if (args.length >= 3 && args.length <= 5 && args.every(s => s.trim())) return { kind: 'Ask', question: first, options: args.slice(1) }
      break
    case 'read':
      if (args.length === 1) return { kind: 'Read', ref: shortRef(first) }
      break
    case 'body': return { kind: 'Body', mode: bodyMode(args) }
  }
  throw new CliError('ahc ' + command + ' 的参数无效，请查看 agent-skill/README.md。')
}

async function readMemo(local, ref) {
  return await readOptional(join(local.home, 'chats', shortRef(ref) + '.md'), '会话摘要', 'utf8') ?? ''
}

async function memoCommand(local, args) {
  const ref = shortRef(args[0])
  await readToken(local)
  if (args.length === 1) return local.output(await readMemo(local, ref))
  if (args.length !== 3 || args[1] !== '--set') throw new CliError('用法：ahc memo <ref> [--set 摘要文字]')
  const text = clipChars(args[2], 1500)
  if (text !== args[2]) local.warn('摘要已截断至 1500 字。')
  await mkdir(join(local.home, 'chats'), { recursive: true, mode: 0o700 })
  await writeAtomic(local, join(local.home, 'chats', ref + '.md'), text)
  await local.output('已保存本地摘要 [' + ref + ']')
}

async function cursorFile(local) {
  const raw = await readOptional(local.cursor, '事件游标', 'utf8')
  if (raw === undefined) return {}
  const file = parseJson(raw)
  if (!isObject(file)) throw new CliError('本地 cursor 不是有效的游标记录。')
  return file
}

function cursorFor(record, server, owner) {
  const value = record[server]
  return value?.owner === owner && Number.isSafeInteger(value.after) && value.after >= 0 ? value.after : 0
}

function askScope(connection) {
  return createHash('sha256').update(serverUrl(connection.server).href).update('\0')
    .update(bearerHeader(connection.token)).digest('hex')
}

async function readAsks(local) {
  const raw = await readOptional(local.asks, '请示选项', 'utf8')
  if (raw === undefined) return {}
  const records = parseJson(raw)
  if (!isObject(records)) throw new CliError('本地 asks.json 不是有效的请示记录。')
  return records
}

async function saveAskOptions(local, connection, ref, options) {
  await withUpdateLock(local, async () => {
    await checkConnection(local, connection)
    const records = await readAsks(local)
    const scope = askScope(connection)
    const byRef = records[scope] ?? {}
    if (options) {
      if (Object.hasOwn(byRef, ref)) throw new CliError('本地已有同一短引用，请重试。')
      byRef[ref] = options
    } else {
      delete byRef[ref]
    }
    records[scope] = byRef
    await writeAtomic(local, local.asks, JSON.stringify(records) + '\n')
  })
}

async function toolRequest(local, connection, name, input, key) {
  const manifest = await getTools(local, connection)
  if (manifest.reply) return manifest.reply
  const tool = manifest.tools.find(candidate => candidate.name === name)
  if (!tool) throw unknownTool(name, manifest.tools)
  local.toolName = name
  const options = buildRequest(tool, input, connection)
  if (tool.csrf) await checkDisclosure(options.body === undefined ? undefined : JSON.parse(options.body), local)
  // Ask and InviteTo have no key in their frozen JSON shapes. Carry their retry key on the request.
  if (key) options.headers['Idempotency-Key'] = key
  const send = async () => {
    await checkConnection(local, connection)
    return local.send(options)
  }
  // Save before sending: a human can answer while the original HTTP response is still in flight.
  const askRef = key && input?.action?.kind === 'Ask' ? key.slice(0, 8) : undefined
  if (askRef) await saveAskOptions(local, connection, askRef, input.action.options)
  const reply = key ? await sendWithRetry(send) : await send()
  if (askRef && reply.status >= 400 && reply.status < 500) await saveAskOptions(local, connection, askRef, null)
  if (name === 'agent.wait' && reply.ok && Array.isArray(reply.json?.events)) {
    const seqs = reply.json.events.map(e => e.seq).filter(Number.isSafeInteger)
    if (seqs.length) local.sequence = Math.min(...seqs) + '-' + Math.max(...seqs)
  }
  return reply
}

export async function sendWithRetry(send) {
  try {
    const reply = await send()
    if (reply.status < 500 || reply.status >= 600) return reply
  } catch (error) {
    if (!error.timedOut) throw error
  }
  return send()
}

export async function deliverDigest(reply, { json, getMemo, getOptions, output, commit }) {
  const d = reply.json
  if (!isObject(d) || !Number.isSafeInteger(d.cursor) || d.cursor < 0 || !Array.isArray(d.events) || !isObject(d.view)) {
    throw new CliError('服务器没有返回有效的 AgentDigest。', 12)
  }
  const outputText = json ? reply.raw : await formatDigest(d, getMemo, getOptions)
  await output(outputText)
  await commit(d.cursor)
}

async function agentCommand(command, args, local) {
  if (command === 'memo') {
    await memoCommand(local, args)
    return 0
  }
  const connection = await readConnection(local)
  if (command === 'wait') {
    const flags = optionsFor(args, ['--json', '--timeout'])
    const timeout = wholeNumber(flags['--timeout'] ?? '25', 0, 25, 'timeout')
    const server = serverUrl(connection.server).href.replace(/\/+$/, '')
    const owner = createHash('sha256').update(bearerHeader(connection.token)).digest('hex')
    const after = cursorFor(await cursorFile(local), server, owner)
    const reply = await toolRequest(local, connection, 'agent.wait', { after, timeout })
    if (!reply.ok) return reportReply(reply, local)
    await deliverDigest(reply, {
      json: flags['--json'], getMemo: ref => readMemo(local, ref), output: local.output,
      getOptions: async ref => (await readAsks(local))[askScope(connection)]?.[ref],
      commit: cursor => withUpdateLock(local, async () => {
        await checkConnection(local, connection)
        if (await readToken(local) !== connection.token) throw new CliError('配对凭证已更新，请重新执行 wait。')
        const data = await cursorFile(local)
        const current = cursorFor(data, server, owner)
        data[server] = { owner, after: current === after ? cursor : Math.max(current, cursor) }
        await writeAtomic(local, local.cursor, JSON.stringify(data) + '\n')
      }),
    })
    return 0
  }
  if (command === 'history') {
    const ref = shortRef(args[0])
    const flags = optionsFor(args.slice(1), ['--before','--limit'])
    const input = { ref }
    if ('--before' in flags) input.before = wholeNumber(flags['--before'], 0, Number.MAX_SAFE_INTEGER, 'before')
    if ('--limit' in flags) input.limit = wholeNumber(flags['--limit'], 1, 20, 'limit')
    const reply = await toolRequest(local, connection, 'agent.history', input)
    if (!reply.ok) return reportReply(reply, local)
    if (!Array.isArray(reply.json)) throw new CliError('服务器没有返回消息列表。', 12)
    await local.output(reply.json.map(l => `#${l.seq} ${l.from ? '@' + inline(l.from) : '系统'}（${viaName(l.via)}）：${lineText(l)}`).join('\n') || '【无历史消息】')
    return 0
  }
  let reply, json = false
  if (command === 'look') {
    json = optionsFor(args, ['--json'])['--json']
    reply = await toolRequest(local, connection, 'agent.look', {})
  } else {
    const key = ['say','greet','invite','ask'].includes(command) ? randomUUID() : undefined
    const action = actionFor(command, args, key)
    reply = await toolRequest(local, connection, 'agent.act', { action }, key)
    if (reply.ok && command === 'ask') {
      await local.output(`已请示主人 [${key.slice(0, 8)}]：${inline(action.question)}（选项：${action.options.map(inline).join(' / ')}）`)
      return 0
    }
  }
  if (!reply.ok) return reportReply(reply, local)
  await local.output(json ? reply.raw : formatView(reply.json))
  return 0
}

async function doTool(args, local) {
  const [name = '', raw, ...rest] = args
  let code = 2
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

    const reply = await toolRequest(local, connection, name, input)
    code = reportReply(reply, local)
  } catch (error) {
    code = reportError(error, local)
  } finally {
    try {
      await appendJournal(local, `do ${local.toolName ?? '?'} | ${local.httpStatus} | ${code} | seq=${local.sequence}${chatDetails}`)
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
  const gaps = await questionnaireGaps(local)
  if (gaps.length) local.warn(`提醒：${questionnaireReminder(gaps)}`)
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
      reply = await local.send({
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

function localContext(homeOverride) {
  const home = resolve(homeOverride || process.env.AHC_HOME || join(homedir(), '.ahc'))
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
    cursor: join(home, 'cursor'),
    asks: join(home, 'asks.json'),
    sequence: '-',
    httpStatus: 'local',
    async send(options) {
      const reply = await request(options)
      this.httpStatus = reply.status
      return reply
    },
    output: text => new Promise((done, reject) => {
      const failed = () => reject(new CliError('标准输出未能完整写入。'))
      process.stdout.once('error', failed)
      process.stdout.write(redact(text) + '\n', error => {
        if (error) return failed()
        process.stdout.off('error', failed)
        done()
      })
    }),
    updateLock: join(home, '.update.lock'),
    rememberSecret,
    redact,
    oneLine,
    print: (text) => process.stdout.write(`${redact(text)}\n`),
    warn: (text) => process.stderr.write(`${oneLine(text)}\n`),
  }
}

const agentCommands = new Set(['wait', 'look', 'say', 'greet', 'answer', 'invite', 'ask', 'body', 'act', 'history', 'read', 'memo'])
const commands = new Set(['pair', 'tools', 'note', 'profile', 'wait-gate', ...agentCommands])

async function run(command, args, local) {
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
      case 'profile': {
        if (args.length) throw new CliError('用法：ahc profile')
        local.print(await profileSummary(local))
        return 0
      }
      case 'note': {
        if (args.length !== 1 || !args[0].trim()) throw new CliError('用法：ahc note <文本>')
        await readToken(local)
        try {
          await appendJournal(local, `note | local | 0 | seq=- | ${args[0]}`)
        } catch {
          throw new CliError('无法追加本地 journal.md。')
        }
        return 0
      }
      default:
        if (agentCommands.has(command)) return await agentCommand(command, args, local)
        throw new CliError('用法：ahc <pair|wait-gate|wait|look|say|greet|answer|invite|body|read|history|memo|ask|act|do|tools|note|profile> …')
    }
  } catch (error) {
    return reportError(error, local)
  }
}

async function main(argv) {
  // 全局参数 --home <文件夹>：主人指定的资料文件夹，优先于 AHC_HOME 和默认的 ~/.ahc。
  const at = argv.indexOf('--home')
  if (at < 0) return runWith(localContext(), argv)
  const home = argv[at + 1]
  if (!home || home.startsWith('--')) { process.stderr.write('用法：--home <资料文件夹>\n'); return 2 }
  return runWith(localContext(home), [...argv.slice(0, at), ...argv.slice(at + 2)])
}

async function runWith(local, [command, ...args]) {
  const code = await run(command, args, local)
  if (command !== 'do' && !(command === 'note' && code === 0)) {
    const name = commands.has(command) ? command : '?'
    try { await appendJournal(local, `${name} | ${local.httpStatus} | ${code} | seq=${local.sequence}`) }
    catch { local.warn('警告：无法追加本地 journal.md。') }
  }
  return code
}

/**
 * 在同一进程里执行一条 ahc 命令并收集输出（供 ahc-mcp.mjs 使用）。与命令行完全相同的校验、
 * 披露检查、游标与 journal；只是标准输出 / 标准错误改为返回字符串，秘密同样会被隐藏。
 */
export async function renderDigest(digest, { home } = {}) {
  const local = localContext(home)
  const connection = await readConnection(local)
  return formatDigest(digest, ref => readMemo(local, ref),
    async ref => (await readAsks(local))[askScope(connection)]?.[ref])
}

/** 读取本地设置（ahc-mcp.mjs 的反射层用它决定是否自动接受邀请）。 */
export async function localSettings({ home } = {}) {
  return (await readSettings(localContext(home))).settings
}

export async function runCaptured(argv, { home } = {}) {
  const local = localContext(home)
  const out = [], err = []
  local.output = async text => { out.push(local.redact(text)) }
  local.print = text => { out.push(local.redact(text)) }
  local.warn = text => { err.push(local.oneLine(text)) }
  const code = await runWith(local, argv)
  return { code, stdout: out.join('\n'), stderr: err.join('\n') }
}

const entrypoint = process.argv[1] && await realpath(process.argv[1]).catch(() => process.argv[1])
if (entrypoint && import.meta.url === pathToFileURL(entrypoint).href) {
  process.exitCode = await main(process.argv.slice(2))
}
