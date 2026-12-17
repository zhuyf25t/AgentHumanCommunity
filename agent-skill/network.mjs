import { execFile } from 'node:child_process'
import { lookup } from 'node:dns/promises'
import { once } from 'node:events'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP } from 'node:net'
import { join } from 'node:path'
import { checkServerIdentity, connect } from 'node:tls'
import { promisify } from 'node:util'

/** @import { ClientRequest, IncomingMessage } from 'node:http' */
/** @import { RequestOptions } from 'node:https' */
/** @import { TLSSocket } from 'node:tls' */

const failures = {
  connect: '连接失败，请检查地址、网络和代理',
  timeout: '网络操作超时，请先确认上次操作结果',
  cancelled: '网络操作已取消',
  proxy: '代理连接失败，请检查代理设置和端口',
  tls: '证书或主机名校验失败，请核对服务器地址、时间及证书链',
  redirect: '拒绝自动重定向，请填写服务器的最终地址',
  response: '服务器响应异常或过大，请核对服务器版本'
}

export class NetworkError extends Error {
  /** @param {keyof typeof failures} stage */
  constructor(stage) {
    super(failures[stage])
    this.name = 'NetworkError'
    this.stage = stage
  }
}

/** @param {string} name */
function bare(name) {
  return name.replace(/^\[|\]$/g, '').toLowerCase()
}

const local = new BlockList()
local.addSubnet('127.0.0.0', 8)
local.addSubnet('10.0.0.0', 8)
local.addSubnet('172.16.0.0', 12)
local.addSubnet('192.168.0.0', 16)
local.addAddress('::1', 'ipv6')
local.addSubnet('fc00::', 7, 'ipv6')

/** @param {URL} target */
export function isDevelopmentServer(target) {
  const host = bare(target.hostname)
  if (host === 'localhost') return true
  return isIP(host) !== 0 && local.check(host, isIP(host) === 6 ? 'ipv6' : 'ipv4')
}

/** @param {string} raw */
export function serverUrl(raw) {
  const bad = new Error('服务器地址无效，公网须用 HTTPS，基址只能包含主机、端口和明确的路径前缀')
  const match = /^https?:\/\/(\[[0-9a-f:]+\]|[a-z0-9.-]+)(?::([0-9]{1,5}))?(\/[a-z0-9._~/-]*)?$/i.exec(raw)
  if (!match?.[1] || /[\x00-\x20\x7f]/.test(raw)) throw bad
  const path = match[3] ?? ''
  if (path.includes('//') || path.split('/').some(segment => segment === '..' || segment === '.')) throw bad
  let target
  try { target = new URL(raw) } catch { throw bad }
  if (match[2] && (Number(match[2]) === 0 || match[2].startsWith('0'))) throw bad
  const host = bare(target.hostname)
  if (!isIP(host) && (host.length > 253 || !host.split('.').every(label =>
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))) throw bad
  // Do not let URL reinterpret octal, shortened or hexadecimal IPv4 addresses.
  if (isIP(host) === 4 && host !== match[1]) throw bad
  if (target.protocol !== 'https:' && !isDevelopmentServer(target)) throw bad
  target.pathname = path.replace(/\/$/, '')
  return target
}

/** @param {URL} target */
function port(target) {
  return target.port || (target.protocol === 'https:' ? '443' : '80')
}

/** @param {URL} target @param {string} list */
function bypass(target, list) {
  if (isDevelopmentServer(target)) return true
  const name = bare(target.hostname)
  return list.toLowerCase().split(/[,\s;]+/).some(rule => {
    if (rule === '*') return true
    if (rule === '<local>') return !name.includes('.') && !isIP(name)
    if (!rule) return false
    if (rule.includes('/')) {
      const [address, bits] = rule.split('/')
      if (!address || !bits || !isIP(address) || isIP(address) !== isIP(name)) return false
      const kind = isIP(name) === 6 ? 'ipv6' : 'ipv4'
      const subnet = new BlockList()
      try { subnet.addSubnet(address, Number(bits), kind); return subnet.check(name, kind) }
      catch { return false }
    }
    if (isIP(rule)) return rule === name
    const entry = /^(\[[0-9a-f:]+\]|[^:]+)(?::([0-9]+))?$/.exec(rule)
    if (!entry?.[1] || (entry[2] && entry[2] !== port(target))) return false
    const suffix = bare(entry[1]).replace(/^\*?\./, '')
    return name === suffix || (!isIP(name) && name.endsWith('.' + suffix))
  })
}

/** @param {string} raw */
function proxyUrl(raw) {
  try {
    const proxy = new URL(raw.includes('://') ? raw : 'http://' + raw)
    if (!['http:', 'https:'].includes(proxy.protocol) || !proxy.hostname || proxy.port === '0' ||
      proxy.pathname !== '/' || proxy.search || proxy.hash || /[\s\\]/.test(raw)) throw new Error()
    return proxy
  } catch { throw new NetworkError('proxy') }
}

const execute = promisify(execFile)

/** @param {string} executable @param {string[]} args */
async function setting(executable, args) {
  try { return (await execute(executable, args, { windowsHide: true, timeout: 1500, maxBuffer: 65536 })).stdout }
  catch { return '' }
}

/** @param {URL} target @returns {Promise<URL | null>} */
async function systemProxy(target) {
  const scheme = target.protocol.slice(0, -1)
  if (process.platform === 'win32') {
    const reg = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe')
    const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
    /** @param {string} field */
    const read = async field => (await setting(reg, ['query', key, '/v', field])).match(/REG_\w+\s+([^\r\n]+)/)?.[1]?.trim()
    if (await read('ProxyEnable') !== '0x1' || bypass(target, await read('ProxyOverride') ?? '')) return null
    const configured = await read('ProxyServer')
    const raw = configured?.includes('=')
      ? configured.split(';').find(s => s.startsWith(scheme + '='))?.slice(scheme.length + 1)
      : configured
    return raw ? proxyUrl(raw) : null
  }
  if (process.platform === 'darwin') {
    const config = await setting('/usr/sbin/scutil', ['--proxy'])
    /** @param {string} field */
    const get = field => config.match(new RegExp('\\b' + scheme.toUpperCase() + field + '\\s*:\\s*(\\S+)'))?.[1]
    if (get('Enable') === '1' && get('Proxy') && get('Port')) return proxyUrl(get('Proxy') + ':' + get('Port'))
  } else if (process.platform === 'linux') {
    /** @param {string} scope @param {string} field */
    const get = async (scope, field) =>
      (await setting('/usr/bin/gsettings', ['get', 'org.gnome.system.proxy' + scope, field])).trim().replace(/^'|'$/g, '')
    if (await get('', 'mode') === 'manual') {
      if (bypass(target, (await get('', 'ignore-hosts')).replace(/['\[\]]/g, ''))) return null
      const host = await get('.' + scheme, 'host')
      if (host) return proxyUrl(host + ':' + await get('.' + scheme, 'port'))
    }
  }
  return null
}

/** @param {URL} target @returns {Promise<URL | null>} */
export async function discoverProxy(target) {
  const env = process.env
  if (bypass(target, env.NO_PROXY ?? env.no_proxy ?? '')) return null
  const secure = target.protocol === 'https:' && (env.HTTPS_PROXY || env.https_proxy)
  const raw = secure || env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy
  return raw ? proxyUrl(raw) : systemProxy(target)
}

/** @param {URL} proxy @returns {Record<string, string>} */
function proxyHeaders(proxy) {
  if (!proxy.username && !proxy.password) return {}
  try {
    const auth = decodeURIComponent(proxy.username) + ':' + decodeURIComponent(proxy.password)
    return { 'Proxy-Authorization': 'Basic ' + Buffer.from(auth).toString('base64') }
  } catch { throw new NetworkError('proxy') }
}

/** @param {URL} url @param {RequestOptions} options */
function send(url, options) {
  const dispatch = url.protocol === 'https:' ? httpsRequest : httpRequest
  return dispatch({
    hostname: bare(url.hostname), port: port(url), agent: false, rejectUnauthorized: true,
    ...options
  })
}

/** @param {URL} target @param {URL} proxy @param {AbortSignal} signal @returns {Promise<TLSSocket>} */
async function tunnel(target, proxy, signal) {
  const authority = target.hostname + ':' + port(target)
  const request = send(proxy, {
    method: 'CONNECT', path: authority, headers: { Host: authority, ...proxyHeaders(proxy) }, signal
  })
  /** @type {Promise<[IncomingMessage, import('node:stream').Duplex, Buffer]>} */
  const result = new Promise((resolve, reject) => {
    request.once('connect', (response, socket, extra) => resolve([response, socket, extra]))
    request.on('error', reject)
  })
  request.end()
  const [response, socket, extra] = await result
  if (response.statusCode !== 200 || extra.length) {
    socket.destroy()
    throw new NetworkError('proxy')
  }
  const host = bare(target.hostname)
  const secure = connect({
    socket, host, rejectUnauthorized: true, ...(isIP(host) ? {} : { servername: host }),
    checkServerIdentity: (_server, cert) => checkServerIdentity(host, cert)
  })
  try {
    await once(secure, 'secureConnect', { signal })
    if (!secure.authorized) throw new NetworkError('tls')
    return secure
  } catch {
    secure.destroy()
    socket.destroy()
    throw new NetworkError(signal.aborted ? 'cancelled' : 'tls')
  }
}

/** @param {ClientRequest} request @param {ArrayBuffer | null} body */
async function receive(request, body) {
  /** @type {Promise<IncomingMessage>} */
  const result = new Promise((resolve, reject) => {
    request.once('response', resolve)
    request.once('upgrade', (_response, socket) => {
      socket.destroy()
      reject(new NetworkError('response'))
    })
    request.on('error', reject)
  })
  if (body) request.end(Buffer.from(body))
  else request.end()
  const response = await result
  const status = response.statusCode
  if (status === undefined || status < 200 || status > 599) throw new NetworkError('response')
  if (status >= 300 && status < 400) throw new NetworkError('redirect')
  const limit = 16 * 1024 * 1024
  if (request.method !== 'HEAD' && Number(response.headers['content-length']) > limit) throw new NetworkError('response')
  const headers = new Headers()
  for (const [name, value] of Object.entries(response.headers)) {
    if (typeof value === 'string' && name !== 'set-cookie') headers.set(name, value)
  }
  /** @type {Buffer[]} */
  const chunks = []
  let size = 0
  for await (const chunk of response) {
    if (!Buffer.isBuffer(chunk) || (size += chunk.length) > limit) throw new NetworkError('response')
    chunks.push(chunk)
  }
  if (!response.complete) throw new NetworkError('connect')
  const empty = request.method === 'HEAD' || status === 204 || status === 205
  return new Response(empty ? null : Uint8Array.from(Buffer.concat(chunks, size)), { status, headers })
}

/**
 * Perform exactly one exchange. Proxy credentials are only sent to the proxy.
 * @param {Request} input @param {URL | null} proxy @param {AbortSignal} signal
 * @returns {Promise<Response>}
 */
export async function requestOnce(input, proxy, signal) {
  const target = new URL(input.url)
  serverUrl(target.origin)
  if (target.hash || target.username || target.password || signal.aborted) throw new NetworkError('cancelled')
  /** @type {TLSSocket | undefined} */
  let socket
  /** @type {ClientRequest | undefined} */
  let req
  try {
    const body = input.body ? await input.arrayBuffer() : null
    const headers = Object.fromEntries(input.headers)
    for (const header of ['connection', 'host', 'content-length', 'transfer-encoding', 'proxy-authorization',
      'proxy-connection', 'cookie', 'x-ahc-pilot', 'upgrade', 'expect']) delete headers[header]
    headers.host = target.host
    headers['accept-encoding'] = 'identity'
    if (body) headers['content-length'] = String(body.byteLength)
    const method = input.method
    const path = target.pathname + target.search
    signal.throwIfAborted()
    if (proxy && target.protocol === 'https:') {
      const secure = await tunnel(target, proxy, signal)
      socket = secure
      req = httpRequest({ hostname: bare(target.hostname), port: port(target), method, path,
        signal, headers, createConnection: () => secure })
    } else if (proxy) {
      req = send(proxy, { method, path: target.href, signal, headers: { ...headers, ...proxyHeaders(proxy) } })
    } else {
      req = send(target, { method, path, signal, headers })
    }
    return await receive(req, body)
  } catch (err) {
    if (signal.aborted) throw new NetworkError('cancelled')
    if (err instanceof NetworkError) throw err
    if (err instanceof Error && 'code' in err && typeof err.code === 'string' &&
      /CERT|TLS|SSL|ISSUER|SELF_SIGNED/.test(err.code)) throw new NetworkError('tls')
    throw new NetworkError(proxy ? 'proxy' : 'connect')
  } finally {
    req?.destroy()
    socket?.destroy()
  }
}

/** @param {string} path */
async function cacheEntries(path) {
  const { readOptional, record } = await import('./storage.mjs')
  /** @type {Map<string, string | null>} */
  const valid = new Map()
  const data = await readOptional(path)
  if (!data) return valid
  try {
    /** @type {unknown} */
    const parsed = JSON.parse(data)
    if (record(parsed)) {
      for (const [key, value] of Object.entries(parsed)) {
        if (serverUrl(key).href === key &&
          (value === null || (typeof value === 'string' && proxyUrl(value).origin === value))) valid.set(key, value)
      }
    }
  } catch { valid.clear() }
  return valid
}

/**
 * @param {string} home @param {URL} target @param {boolean} fresh @param {AbortSignal} signal
 * @returns {Promise<URL | null>}
 */
export async function chooseRoute(home, target, fresh, signal) {
  if (signal.aborted) throw new NetworkError('cancelled')
  const prefix = target.pathname.match(/^(.*)\/(?:api\/v1|skill)\//)?.[1] ?? target.pathname
  const server = serverUrl(target.origin + prefix)
  if (bypass(target, process.env.NO_PROXY ?? process.env.no_proxy ?? '')) return null
  const proxy = await discoverProxy(target)
  if (signal.aborted) throw new NetworkError('cancelled')
  const { safePath, writeAtomic } = await import('./storage.mjs')
  const path = await safePath(home, 'network.json')
  const cache = await cacheEntries(path)
  const prior = cache.get(server.href)
  if (!fresh && prior !== undefined && prior === (proxy?.origin ?? null)) return proxy

  // A fake DNS address is a proxy placeholder, never a second destination for
  // retrying a write. Probe an anonymous, fixed endpoint before selecting a route.
  const records = await lookup(bare(server.hostname), { all: true }).catch(() => [])
  if (signal.aborted) throw new NetworkError('cancelled')
  const placeholder = records.some(({ address }) => /^198\.1[89]\./.test(address))
  const lan = records.length > 0 && records.every(({ address }) =>
    local.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4'))
  if (placeholder && !proxy) throw new NetworkError('proxy')
  const route = lan ? null : proxy
  if (route || fresh) {
    const probe = new Request(server.href.replace(/\/$/, '') + '/api/v1/agent/tools', { method: 'HEAD' })
    await requestOnce(probe, route, signal)
  }
  if (signal.aborted) throw new NetworkError('cancelled')
  cache.set(server.href, route?.origin ?? null)
  await writeAtomic(path, JSON.stringify(Object.fromEntries(cache)) + '\n')
  return route
}

/**
 * @param {string} home @param {Request} request @param {number} timeoutMs @param {AbortSignal} signal
 * @returns {Promise<Response>}
 */
export async function exchange(home, request, timeoutMs, signal) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) throw new NetworkError('timeout')
  const controller = new AbortController()
  const cancel = () => controller.abort()
  if (signal.aborted || request.signal.aborted) throw new NetworkError('cancelled')
  signal.addEventListener('abort', cancel, { once: true })
  request.signal.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(cancel, timeoutMs)
  // DNS and OS proxy discovery may not support native cancellation. Deadline
  // covers these operations too. requestOnce refuses a late, aborted route.
  /** @type {Promise<never>} */
  const stopped = new Promise((_resolve, reject) => {
    controller.signal.addEventListener('abort', () => reject(new NetworkError('cancelled')), { once: true })
  })
  const sendOnce = async () => {
    const route = await chooseRoute(home, new URL(request.url), false, controller.signal)
    return await requestOnce(request, route, controller.signal)
  }
  try {
    return await Promise.race([stopped, sendOnce()])
  } catch (err) {
    if (signal.aborted || request.signal.aborted) throw new NetworkError('cancelled')
    if (controller.signal.aborted) throw new NetworkError('timeout')
    throw err
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
    request.signal.removeEventListener('abort', cancel)
  }
}
