import { createHash } from 'node:crypto'
import { InputError, parseJson } from './validation.mjs'
import { exchange, isDevelopmentServer, serverUrl } from './network.mjs'
import { existingSettings, readBytes, readOptional, record, removeFile, safePath, withLock, writeAtomic } from './storage.mjs'

const files = Object.freeze(['SKILL.md', 'ahc.mjs', 'ahc-mcp.mjs', 'tools.json'])

/** @param {Uint8Array} data */
function digest(data) {
  return createHash('sha256').update(data).digest('hex')
}

/** @param {unknown} raw @returns {Map<string, string>} */
function manifest(raw) {
  const invalid = new InputError('发布清单格式或摘要不正确，请确认发布版本')
  if (!record(raw) || raw.format !== 'ahc-skill/1' || !record(raw.files) ||
    Object.keys(raw).length !== 2 || Object.keys(raw.files).length !== files.length) throw invalid
  const hashes = new Map()
  for (const name of files) {
    const value = raw.files[name]
    if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) throw invalid
    hashes.set(name, value)
  }
  return hashes
}

/** @param {string} home @param {string} server */
export async function checkServer(home, server) {
  let base
  try { base = serverUrl(server).href.replace(/\/$/, '') }
  catch { throw new InputError('请核对服务器基址。公网须用 HTTPS，地址不能带凭据、查询、片段或不明确的路径。') }
  const existing = await existingSettings(home)
  if (existing && existing.server !== base) throw new InputError('本目录已绑定其他服务器，请使用独立资料目录')
  const pending = await readOptional(await safePath(home, 'pending.json'))
  if (pending !== null) {
    /** @type {unknown} */
    let value
    try { value = parseJson(pending) } catch { throw new InputError('待核对凭证损坏，请在网页撤销后重新接入') }
    if (!record(value) || value.server !== base) throw new InputError('只能在原服务器继续核对待定凭证')
  }
  return base
}

/** @param {string} home @param {string} server @param {AbortSignal} signal */
async function planRelease(home, server, signal) {
  const base = await checkServer(home, server)
  const response = await exchange(home, new Request(base + '/skill/version.json'), 30000, signal)
  if (response.status === 404 && isDevelopmentServer(serverUrl(base))) {
    for (const name of files) {
      if (!(await readBytes(await safePath(home, name)))?.length) {
        throw new InputError('开发服务器没有版本清单且本地工具包不完整，请先安装完整发行包')
      }
    }
    return null
  }
  if (response.status !== 200) throw new InputError('发布清单读取失败（HTTP ' + response.status + '），请检查服务器地址')
  /** @type {unknown} */
  let parsed
  try { parsed = parseJson(await response.text()) } catch { throw new InputError('发布清单不是合法 JSON') }
  const expected = manifest(parsed)
  /** @type {Map<string, { path: string, old: Buffer | null, hash: string }>} */
  const changes = new Map()
  for (const [name, hash] of expected) {
    const path = await safePath(home, name)
    const old = await readBytes(path)
    if (old === null || digest(old) !== hash) changes.set(name, { path, old, hash })
  }
  return { base, expected, changes }
}

/**
 * Return just the files in need of installation. Inspection never changes the package.
 * @param {string} home @param {string} server @param {AbortSignal} signal
 * @returns {Promise<Record<string, string> | null>}
 */
export async function inspectRelease(home, server, signal) {
  const plan = await planRelease(home, server, signal)
  if (!plan || !plan.changes.size) return null
  return Object.fromEntries(Array.from(plan.changes, ([name, item]) => [name, item.hash]))
}

/** @param {string} home @param {string} server @param {AbortSignal} signal */
export async function update(home, server, signal) {
  const plan = await planRelease(home, server, signal)
  if (!plan) return '开发服务器没有发布清单，沿用完整本地包，未核验远端版本。'
  if (!plan.changes.size) return '四个发布文件均已通过校验，无需更新。'

  /** @type {Array<{ path: string, old: Buffer | null, bytes: Uint8Array }>} */
  const replacements = []
  for (const [name, item] of plan.changes) {
    const response = await exchange(home, new Request(plan.base + '/skill/' + name), 30000, signal)
    if (response.status !== 200) throw new InputError(name + ' 下载失败，原有工具包未变动')
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!bytes.length || digest(bytes) !== item.hash) throw new InputError(name + ' 摘要不符，原有工具包未变动')
    replacements.push({ ...item, bytes })
  }

  await withLock(home, 'update', async () => {
    signal.throwIfAborted()
    await checkServer(home, plan.base)
    // Recheck the original bytes under the lock. A second updater may have
    // committed a newer version while this one was still downloading.
    for (const [name, hash] of plan.expected) {
      const item = plan.changes.get(name)
      const current = await readBytes(await safePath(home, name))
      const before = item ? item.old && digest(item.old) : hash
      if ((current && digest(current)) !== before) throw new InputError('下载期间工具包已变更，请重新执行 update')
    }
    const committed = []
    try {
      for (const item of replacements) {
        signal.throwIfAborted()
        await writeAtomic(item.path, item.bytes)
        committed.push(item)
      }
    } catch {
      let restored = true
      for (const { path, old } of committed.reverse()) {
        try {
          if (old === null) await removeFile(path)
          else await writeAtomic(path, old)
        } catch { restored = false }
      }
      throw new InputError(restored ? '更新失败，已恢复原工具包' : '恢复部分文件失败，请先修复磁盘或目录权限再重新执行 update')
    }
  })
  return '已校验并更新 ' + replacements.length + ' 个文件，请重启常驻进程和工具宿主。'
}
