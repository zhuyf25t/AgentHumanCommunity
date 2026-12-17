import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { generateKeyPairSync, sign } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createServer as createSecureServer } from 'node:https'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { chooseRoute, discoverProxy, exchange, NetworkError, requestOnce, serverUrl } from '../network.mjs'
import { withFakeServer } from './fake-server.mjs'

const signal = new AbortController().signal

/** @import { Server } from 'node:http' */
/** @import { TestContext } from 'node:test' */

/** @param {Server} server @param {TestContext} t */
async function listen(server, t) {
  /** @type {Set<import('node:net').Socket>} */
  const sockets = new Set()
  server.on('connection', socket => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    // Upgraded CONNECT sockets are not covered by closeAllConnections.
    for (const socket of sockets) socket.destroy()
    server.closeAllConnections()
    const done = once(server, 'close')
    server.close()
    await done
  })
  const address = server.address()
  if (!address || typeof address === 'string') assert.fail()
  return address.port
}

// Create a temporary self-signed localhost certificate entirely in memory. The
// child running the TLS checks trusts this certificate for its lifetime only.
/** @param {number} tag @param {...Buffer} parts */
function der(tag, ...parts) {
  const bytes = Buffer.concat(parts)
  const n = bytes.byteLength
  const length = n < 128 ? [n] : n < 256 ? [129, n] : [130, n >> 8, n & 255]
  return Buffer.concat([Buffer.from([tag, ...length]), bytes])
}

/** @param {...Buffer} fields */
function sequence(...fields) { return der(48, ...fields) }

function certificate() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const localhost = Buffer.from('localhost')
  const algorithm = sequence(der(6, Buffer.from('2a864886f70d01010b', 'hex')), der(5))
  const name = sequence(der(49, sequence(der(6, Buffer.from('550403', 'hex')), der(12, localhost))))
  const validity = sequence(der(23, Buffer.from('200101000000Z')), der(23, Buffer.from('491231235959Z')))
  const altName = sequence(der(6, Buffer.from('551d11', 'hex')), der(4, sequence(der(130, localhost))))
  const data = sequence(der(160, der(2, Buffer.of(2))), der(2, Buffer.of(1)), algorithm,
    name, validity, name, publicKey.export({ type: 'spki', format: 'der' }), der(163, sequence(altName)))
  const signature = sign('sha256', data, privateKey)
  const x509 = sequence(data, algorithm, der(3, Buffer.of(0), signature))
  return {
    key: privateKey.export({ format: 'pem', type: 'pkcs8' }),
    cert: '-----BEGIN CERTIFICATE-----\n' + x509.toString('base64').match(/.{1,64}/g)?.join('\n') + '\n-----END CERTIFICATE-----\n'
  }
}

test('基址拒绝认证信息、明文公网、点段、转义分隔符和非规范地址', () => {
  for (const uri of [
    'ftp://example.invalid', 'http://example.invalid', 'http://127.1', 'http://2130706433',
    'https://x:test@example.invalid', 'https://example.invalid:0', 'https://example.invalid:65536',
    'https://example.invalid/a//b', 'https://example.invalid/a/..', 'https://example.invalid/%2e%2e',
    'https://example.invalid/%2f', 'https://example.invalid/a\\b', 'https://example.invalid/\n',
    'https://example.invalid/?token=x', 'https://example.invalid/#', 'http://169.254.169.254'
  ]) assert.throws(() => serverUrl(uri))
  for (const uri of ['https://example.invalid:3443/campus', 'http://localhost:8080',
    'http://192.168.8.10', 'http://10.0.0.1', 'http://172.31.255.1', 'http://[::1]']) {
    assert.equal(serverUrl(uri).href.replace(/\/$/, ''), uri)
  }
})

test('回环直连，302 不重发，取消与超时可区分且各发一次', async t => {
  const home = await mkdtemp(join(tmpdir(), 'ahc-transport-'))
  t.after(async () => { await rm(home, { recursive: true, force: true }) })
  let forwarded = 0
  let posted = 0
  await withFakeServer(() => { forwarded++; return Response.json({}) }, async other => {
    await withFakeServer(async request => {
      if (new URL(request.url).pathname === '/go') return Response.redirect(other, 302)
      posted++
      if (!request.signal.aborted) await new Promise(resolve => request.signal.addEventListener('abort', resolve, { once: true }))
      return Response.json({})
    }, async server => {
      assert.equal(await chooseRoute(home, new URL(server), true, signal), null)
      await assert.rejects(exchange(home, new Request(server + '/go', { headers: { Authorization: 'Bearer isolated' } }), 3000, signal),
        err => err instanceof NetworkError && err.stage === 'redirect')
      await assert.rejects(exchange(home, new Request(server, { method: 'POST', body: 'one' }), 1500, signal),
        err => err instanceof NetworkError && err.stage === 'timeout')
      const cancelled = new AbortController()
      const waiting = exchange(home, new Request(server, { method: 'POST', body: 'two' }), 5000, cancelled.signal)
      const timer = setTimeout(() => cancelled.abort(), 1500)
      try { await assert.rejects(waiting, err => err instanceof NetworkError && err.stage === 'cancelled') }
      finally { clearTimeout(timer) }
      assert.equal(posted, 2)
      assert.equal(forwarded, 0)
    })
  })
})

test('NO_PROXY 按域名边界和端口匹配，HTTP 代理收到完整地址', async t => {
  let target
  let auth
  const proxy = createServer((req, res) => {
    target = req.url
    auth = req.headers['proxy-authorization']
    res.end('proxy')
  })
  const port = await listen(proxy, t)
  const via = new URL('http://tester:fixture@127.0.0.1:' + port)
  process.env.HTTPS_PROXY = via.href
  process.env.NO_PROXY = '.example.invalid:443,localhost'
  assert.equal(await discoverProxy(new URL('https://sub.example.invalid')), null)
  assert.equal((await discoverProxy(new URL('https://aexample.invalid')))?.port, String(port))
  assert.equal((await discoverProxy(new URL('https://sub.example.invalid:1443')))?.port, String(port))
  assert.equal(await discoverProxy(new URL('http://127.0.0.1')), null)
  const url = 'http://127.0.0.1:1234/value?x=a%20b'
  const reply = await requestOnce(new Request(url), via, AbortSignal.timeout(5000))
  assert.equal(await reply.text(), 'proxy')
  assert.equal(target, url)
  assert.equal(auth, 'Basic ' + Buffer.from('tester:fixture').toString('base64'))
})

test('拒绝 CONNECT 时错误不包含代理秘密', async t => {
  const proxy = createServer()
  proxy.on('connect', (_request, socket) => {
    socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n')
  })
  const port = await listen(proxy, t)
  const via = new URL('http://user:isolatedpassword@127.0.0.1:' + port)
  await assert.rejects(requestOnce(new Request('https://localhost'), via, AbortSignal.timeout(3000)),
    err => err instanceof NetworkError && err.stage === 'proxy' && !String(err).includes('isolatedpassword'))
})

test('在 CONNECT 等待或 TLS 握手中取消，代理端连接随之关闭', async t => {
  for (const handshake of [false, true]) {
    const controller = new AbortController()
    const proxy = createServer()
    const stopped = new Promise(resolve => {
      proxy.on('connect', (_request, socket) => {
        socket.once('end', () => { socket.end(); resolve(true) })
        socket.once('error', () => resolve(true))
        socket.resume()
        if (handshake) {
          socket.once('data', () => controller.abort())
          socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        } else controller.abort()
      })
    })
    const port = await listen(proxy, t)
    const timeout = setTimeout(() => controller.abort(), 5000)
    try {
      await assert.rejects(requestOnce(new Request('https://localhost'), new URL('http://127.0.0.1:' + port), controller.signal),
        err => err instanceof NetworkError && err.stage === 'cancelled')
      const guard = AbortSignal.timeout(5000)
      const late = once(guard, 'abort').then(() => false)
      assert.equal(await Promise.race([stopped, late]), true)
    } finally { clearTimeout(timeout) }
  }
})

test('HTTPS 经 CONNECT 校验可信证书和目标主机名，隧道内请求不带代理认证', async t => {
  const root = await mkdtemp(join(tmpdir(), 'ahc-tls-'))
  t.after(async () => { await rm(root, { recursive: true, force: true }) })
  const fixture = certificate()
  const file = join(root, 'localhost.pem')
  await writeFile(file, fixture.cert)
  /** @type {Array<[string | undefined, string | undefined]>} */
  const received = []
  /** @type {Array<string | undefined>} */
  const targets = []
  const destination = createSecureServer(fixture, (req, res) => {
    received.push([req.headers.authorization, req.headers['proxy-authorization']])
    res.end('secured')
  })
  const remote = await listen(destination, t)
  const proxy = createServer()
  proxy.on('connect', (request, socket) => {
    targets.push(request.url)
    const upstream = connect(remote, '127.0.0.1')
    socket.on('error', () => upstream.destroy())
    socket.once('close', () => upstream.destroy())
    upstream.on('error', () => socket.destroy())
    upstream.once('close', () => socket.destroy())
    upstream.once('connect', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      socket.pipe(upstream).pipe(socket)
    })
  })
  const port = await listen(proxy, t)
  const child = [
    "import assert from 'node:assert/strict'",
    "import { NetworkError, requestOnce } from './network.mjs'",
    "const proxy = new URL('http://tester:fixture@127.0.0.1:' + process.argv[1])",
    "const run = host => requestOnce(new Request('https://' + host + ':' + process.argv[2],",
    "  { headers: { Authorization: 'Bearer isolated' } }), proxy, AbortSignal.timeout(5000))",
    "assert.equal(await (await run('localhost')).text(), 'secured')",
    "await assert.rejects(run('127.0.0.1'), e => e instanceof NetworkError && e.stage === 'tls')"
  ].join('\n')
  await promisify(execFile)(process.execPath, ['--input-type=module', '-e', child, String(port), String(remote)], {
    cwd: fileURLToPath(new URL('../', import.meta.url)), timeout: 20000, windowsHide: true,
    env: { NODE_EXTRA_CA_CERTS: file, SystemRoot: process.env.SystemRoot }
  })
  assert.deepEqual(targets, ['localhost:' + remote, '127.0.0.1:' + remote])
  assert.deepEqual(received, [['Bearer isolated', undefined]])
})
