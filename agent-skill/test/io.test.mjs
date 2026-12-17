import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import filesApi, { link, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { parse as parseToml } from 'smol-toml'
import { inspectRelease, update } from '../distribution.mjs'
import { manifest } from '../manifest.mjs'
import { doctor, pair, registerHost, setup, SetupError, syncSettings } from '../setup.mjs'
import {
  assertCurrent, journal, readBinding, readOptional, readSettings, resolveHome, safePath,
  saveBinding, withLock, writeAtomic
} from '../storage.mjs'
import { decode } from '../validation.mjs'
import { withFakeServer } from './fake-server.mjs'

/** @import { TestContext } from 'node:test' */
/** @import { LocalSettings } from '../objects/LocalSettings.js' */

const signal = new AbortController().signal
const code = 'ABCDEF23'
const token = 'T'.repeat(43)
const account = { id: randomUUID(), email: 'person@example.invalid', handle: 'person' }
const settings = {
  settings: { circles: 2, greets: 5, replies: 'FriendsAndCircles', budget: 'Standard',
    injection: 'PauseAndAsk', lightReader: true, autoAccept: 'Never', reports: 'EachSession' },
  updatedAt: '2026-03-10T10:00:00.000Z'
}
const gate = {
  presence: { delegation: 'Human', worldPages: 0, revision: '1'.repeat(32), agentLastSeen: settings.updatedAt },
  blockers: ['HumanControl']
}

/** @param {TestContext} t */
async function sandbox(t) {
  const root = await mkdtemp(join(tmpdir(), 'ahc-isolated-'))
  const home = join(root, '资料')
  t.after(async () => { await rm(root, { recursive: true, force: true }) })
  return { root, home }
}

/** @param {string} server @returns {LocalSettings} */
function binding(server) {
  return { server, generation: randomUUID(), accountId: decode('AccountId', account.id), autoBody: 'off' }
}

test('隔离目录拒绝联接、硬链接及跨界文件，独占锁不能被另一进程移除', async t => {
  const { home, root } = await sandbox(t)
  const folder = join(root, 'outside')
  await mkdir(folder)
  const source = join(folder, 'external')
  await writeFile(source, 'unchanged')
  const inside = await safePath(home, 'inside')
  assert.equal(resolveHome(home), home)
  await symlink(folder, inside, process.platform === 'win32' ? 'junction' : 'dir')
  await assert.rejects(safePath(home, 'inside', 'external'))
  await assert.rejects(safePath(home, '..', 'outside', 'external'))
  await assert.rejects(writeAtomic(join(inside, 'external'), 'bad'))
  const linked = join(home, 'linked')
  await link(source, linked)
  await assert.rejects(readOptional(linked))
  await assert.rejects(writeAtomic(linked, 'bad'))
  assert.equal(await readFile(source, 'utf8'), 'unchanged')
  await withLock(home, 'wait', async () => {
    await assert.rejects(withLock(home, 'wait', async () => false), /已有进程/)
    assert.equal(await readOptional(join(home, '.wait.lock')), process.pid + '\n')
    await withLock(home, 'update', async () => {})
  })
  await assert.rejects(withLock(home, 'npc', async () => { throw new Error('结束测试') }))
  assert.equal(await readOptional(join(home, '.npc.lock')), null)
  assert.equal(await readOptional(join(home, '.wait.lock')), null)
})

test('换绑后持有旧代次的请求无法提交，账号、服务器和秘密文件彼此隔离', async t => {
  const { home } = await sandbox(t)
  const initial = binding('http://127.0.0.1:3001')
  await saveBinding(home, initial, 'first')
  const first = await readBinding(home)
  assert.notEqual(first.settings.generation, initial.generation)
  await saveBinding(home, first.settings, 'second')
  await assert.rejects(assertCurrent(home, first.settings.generation))
  const second = await readBinding(home)
  assert.equal(second.token, 'second')
  assert.notEqual(second.settings.generation, first.settings.generation)
  await assert.rejects(saveBinding(home, binding('http://127.0.0.1:3002'), 'wrong'))
  await assert.rejects(saveBinding(home, { ...initial, accountId: decode('AccountId', randomUUID()) }, 'wrong'))
  assert.deepEqual(await readBinding(home), second)
  await journal(home, 'agent.wait', 200, 0, [2, 6])
  await journal(home, token + '\n' + code, 400, 12)
  const log = await readFile(join(home, 'journal.md'), 'utf8')
  assert.match(log, /agent.wait 200 0 2 6\n$/)
  assert.ok(!log.includes(token) && !log.includes(code))
  if (process.platform !== 'win32') {
    assert.equal((await stat(home)).mode & 0o777, 0o700)
    assert.equal((await stat(join(home, 'token'))).mode & 0o777, 0o600)
  } else {
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User",
      "$file = Get-Item -LiteralPath $env:AHC_TEST_FILE -Force",
      "$rules = $file.GetAccessControl().GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])",
      "if ($rules.Count -ne 1 -or $rules[0].IdentityReference -ne $sid) { throw 'unexpected file ACL' }"
    ].join('\n')
    const shell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    await promisify(execFile)(shell, ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 60000, env: { ...process.env, AHC_TEST_FILE: join(home, 'token') } })
  }
  assert.deepEqual((await readdir(home)).filter(name => name.startsWith('.')), [])
})

/** @param {string} tag */
function release(tag) {
  const files = new Map(['ahc.mjs', 'ahc-mcp.mjs', 'SKILL.md', 'tools.json'].map(name => [name, tag + '-' + name]))
  const hashes = Object.fromEntries(Array.from(files, ([name, content]) => [name, createHash('sha256').update(content).digest('hex')]))
  return { files, hashes }
}

test('只取缺少或有变动的发布文件，第二次下载损坏时第一份也不安装', async t => {
  const { home } = await sandbox(t)
  const { files, hashes } = release('new')
  let broken = true
  let missing = false
  let extra = false
  /** @type {string[]} */
  const fetched = []
  let leaked = false
  await withFakeServer(request => {
    if (request.headers.has('authorization') || request.headers.has('cookie')) leaked = true
    const name = new URL(request.url).pathname.split('/').pop() ?? ''
    if (name === 'version.json') return missing ? new Response(null, { status: 404 })
      : Response.json({ format: 'ahc-skill/1', files: extra ? { ...hashes, '../token': 'a'.repeat(64) } : hashes })
    fetched.push(name)
    return new Response(broken && fetched.length === 2 ? 'truncated' : files.get(name))
  }, async server => {
    await saveBinding(home, binding(server), token)
    const snapshot = await readBinding(home)
    await writeAtomic(join(home, 'profile.json'), '主人保留的原文')
    await writeAtomic(join(home, 'ahc.mjs'), files.get('ahc.mjs') ?? '')
    await writeAtomic(join(home, 'SKILL.md'), 'old')
    assert.equal(Object.keys(await inspectRelease(home, server, signal) ?? {}).length, 3)
    await assert.rejects(update(home, server, signal), /摘要/)
    assert.equal(await readOptional(join(home, 'SKILL.md')), 'old')
    assert.equal(await readOptional(join(home, 'ahc-mcp.mjs')), null)
    extra = true
    await assert.rejects(update(home, server, signal), /清单/)
    extra = false
    missing = true
    await assert.rejects(update(home, server, signal), /不完整/)
    missing = broken = false
    // Interrupt the second atomic replacement after the first was committed.
    // The original file must be restored by a distinct rename.
    let skillRenames = 0
    const rename = filesApi.rename
    /** @type {typeof filesApi.rename} */
    const failSecond = async (source, destination) => {
      if (destination === join(home, 'SKILL.md')) skillRenames++
      if (destination === join(home, 'ahc-mcp.mjs')) throw new Error('测试磁盘故障')
      return rename(source, destination)
    }
    t.mock.method(filesApi, 'rename', failSecond)
    syncBuiltinESMExports()
    try {
      await assert.rejects(update(home, server, signal), /已恢复/)
      assert.equal(skillRenames, 2)
      assert.equal(await readOptional(join(home, 'SKILL.md')), 'old')
      assert.equal(await readOptional(join(home, 'ahc-mcp.mjs')), null)
      assert.deepEqual((await readdir(home)).filter(name => name.endsWith('.tmp')), [])
    } finally {
      t.mock.restoreAll()
      syncBuiltinESMExports()
    }
    fetched.length = 0
    assert.match(await update(home, server, signal), /重启/)
    assert.deepEqual(fetched, ['SKILL.md', 'ahc-mcp.mjs', 'tools.json'])
    assert.equal(await inspectRelease(home, server, signal), null)
    missing = true
    assert.match(await update(home, server, signal), /沿用/)
    assert.deepEqual(await readBinding(home), snapshot)
    assert.equal(await readOptional(join(home, 'profile.json')), '主人保留的原文')
    assert.equal(leaked, false)
  })
})

test('一次兑换后核对中断、问卷失败、继续 setup，旧凭证不会混入配对请求', async t => {
  const { home } = await sandbox(t)
  const { files, hashes } = release('isolated')
  let exchanges = 0
  let unavailable = true
  let invalidSettings = true
  let deny = false
  let otherAccount = false
  let absent = false
  let limited = false
  /** @type {Array<[string, string | null, string | null, string]>} */
  const received = []
  await withFakeServer(async request => {
    const path = new URL(request.url).pathname
    const auth = request.headers.get('authorization')
    if (path.startsWith('/skill/')) {
      if (path.endsWith('/version.json')) return Response.json({ format: 'ahc-skill/1', files: hashes })
      return new Response(files.get(path.slice('/skill/'.length)))
    }
    if (path === '/api/v1/identity/agent/pair') {
      exchanges++
      received.push([request.method, request.headers.get('x-ahc-csrf'), auth, await request.text()])
      return deny ? Response.json({ kind: 'NotFound', what: 'pairingCode' }, { status: 404 }) : Response.json({ token })
    }
    if (path === '/api/v1/agent/tools' && auth === null) return Response.json(manifest)
    if (auth !== 'Bearer ' + token) return Response.json({ kind: 'Unauthenticated' }, { status: 401 })
    if (path === '/api/v1/identity/me') {
      if (unavailable) throw new Error('模拟连接中断')
      return Response.json({ via: 'Agent', account: otherAccount ? { ...account, id: randomUUID() } : account })
    }
    if (path === '/api/v1/agent/settings') {
      if (limited) return Response.json({ kind: 'RateLimited', retryAfterMs: 5000 }, { status: 429 })
      if (invalidSettings) return Response.json({ settings: { circles: '2' } })
      if (absent) return Response.json({ kind: 'NotFound', what: 'agentSettings' }, { status: 404 })
      return Response.json(settings)
    }
    if (path === '/api/v1/agent/gate') return Response.json(gate)
    return new Response(null, { status: 404 })
  }, async server => {
    await assert.rejects(pair(home, server, '123', signal))
    assert.equal(exchanges, 0)
    deny = true
    await assert.rejects(pair(home, server, code, signal), err => err instanceof SetupError && err.status === 404)
    assert.equal(await readOptional(join(home, 'token')), null)
    deny = false
    await assert.rejects(setup(home, server, '  abcdef23 ', 'none', signal), /暂存/)
    assert.ok(await readOptional(join(home, 'pending.json')))
    assert.equal(await readOptional(join(home, 'token')), null)
    await assert.rejects(setup(home, 'http://127.0.0.1:1', undefined, 'none', signal), /原服务器/)
    unavailable = false
    await assert.rejects(setup(home, server, undefined, 'none', signal), /问卷同步失败[\s\S]*凭证已保存/)
    const before = await readBinding(home)
    assert.equal(before.settings.accountId, account.id)
    assert.equal(before.settings.rights, undefined)
    assert.equal(await readOptional(join(home, 'pending.json')), null)
    assert.deepEqual(JSON.parse(await readFile(join(home, 'profile.json'), 'utf8')), { version: 1, cardFromWeb: true, items: [] })
    assert.match(await readFile(join(home, 'README.md'), 'utf8'), /SKILL\.md/)
    await writeAtomic(join(home, 'README.md'), '手写索引')
    invalidSettings = false
    absent = true
    assert.equal((await syncSettings(home, signal)).source, 'recommended')
    absent = false
    const report = await setup(home, server, undefined, 'none', signal)
    const confirmed = await readSettings(home)
    assert.equal(confirmed.generation, before.settings.generation)
    assert.equal(confirmed.updatedAt, settings.updatedAt)
    assert.equal(confirmed.source, 'web')
    assert.equal(await readOptional(join(home, 'README.md')), '手写索引')
    assert.deepEqual(confirmed.rights, settings.settings)
    assert.equal(exchanges, 2)
    assert.match(report, /主人正在控制/)
    const diagnosis = await doctor(home, signal)
    assert.match(diagnosis, /本人身份/)
    const profile = '{"version":1,"cardFromWeb":true,"items":[]}\n'
    await writeAtomic(join(home, 'profile.json'), profile)
    absent = true
    assert.deepEqual(await syncSettings(home, signal), confirmed)
    limited = true
    await assert.rejects(syncSettings(home, signal), err =>
      err instanceof SetupError && err.status === 429 && err.retryAfterMs === 5000)
    limited = false
    invalidSettings = true
    await assert.rejects(syncSettings(home, signal))
    assert.deepEqual(await readSettings(home), confirmed)
    otherAccount = true
    await assert.rejects(pair(home, server, code, signal), /另一主人/)
    assert.deepEqual(await readSettings(home), confirmed)
    assert.equal(await readOptional(join(home, 'profile.json')), profile)
    assert.equal(await readOptional(join(home, 'pending.json')), null)
    assert.equal(exchanges, 3)
    for (const message of received) assert.deepEqual(message, ['POST', '1', null, JSON.stringify({ code })])
    for (const text of [report, diagnosis, await readFile(join(home, 'journal.md'), 'utf8'),
      await readFile(join(home, 'cache', 'tools.json'), 'utf8'), await readFile(join(home, 'settings.json'), 'utf8')]) {
      assert.ok(!text.includes(code) && !text.includes(token) && !text.includes(account.email))
    }
  })
})

test('宿主替身只增加 ahc 配置，备份原字节，重复注册不重复写', async t => {
  const { home, root } = await sandbox(t)
  await writeAtomic(await safePath(home, 'ahc-mcp.mjs'), 'isolated executable')
  const codex = join(root, 'codex')
  const claude = join(root, 'claude')
  await mkdir(codex)
  await mkdir(claude)
  const toml = '# preserve\napproval_policy = "untrusted"\n[mcp_servers.existing]\ncommand = "other"\n'
  const json = '{"mcpServers":{"existing":{"command":"other"}},"preferences":{"check":true}}'
  await writeFile(join(codex, 'config.toml'), toml)
  await writeFile(join(claude, '.claude.json'), json)
  // These overrides are confined to this isolated test process.
  process.env.CODEX_HOME = codex
  process.env.CLAUDE_CONFIG_DIR = claude
  await registerHost(home, 'codex')
  await registerHost(home, 'claude')
  await registerHost(home, 'codex')
  await registerHost(home, 'claude')
  for (const [folder, original] of [[codex, toml], [claude, json]]) {
    if (!folder || !original) assert.fail()
    const backups = (await readdir(folder)).filter(name => name.endsWith('.bak'))
    assert.equal(backups.length, 1)
    assert.equal(await readFile(join(folder, backups[0] ?? ''), 'utf8'), original)
  }
  const text = await readFile(join(codex, 'config.toml'), 'utf8')
  assert.ok(text.startsWith(toml))
  const expected = { command: process.execPath, args: [join(home, 'ahc-mcp.mjs')], env: { AHC_HOME: home } }
  assert.deepEqual(structuredClone(parseToml(text).mcp_servers), { existing: { command: 'other' }, ahc: expected })
  const updated = JSON.parse(await readFile(join(claude, '.claude.json'), 'utf8'))
  assert.deepEqual(updated, { mcpServers: { existing: { command: 'other' }, ahc: { type: 'stdio', ...expected } }, preferences: { check: true } })
})
