import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { chmod, lstat, mkdir, open, realpath, rename, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { serverUrl } from './network.mjs'
import { decode, InputError, parseJson } from './validation.mjs'

/** @import { LocalSettings } from './objects/LocalSettings.js' */
/** @import { Stats } from 'node:fs' */

const windows = process.platform === 'win32'
const execute = promisify(execFile)

/** @param {unknown} value @returns {value is Record<string, unknown>} */
export function record(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** @param {unknown} err @param {string} code */
function hasCode(err, code) {
  return record(err) && err.code === code
}

/** @param {string} path */
function absolute(path) {
  if (!isAbsolute(path) || /[\x00-\x1f]/.test(path) ||
    (windows && (!/^[A-Za-z]:[\\/]/.test(path) || /[:*?"<>|]|[ .](?:[\\/]|$)/.test(path.slice(2)) ||
      path.split(/[\\/]/).some(part => /^(?:aux|con|nul|prn|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))))) {
    throw new InputError('需要无歧义的本地绝对路径')
  }
  return resolve(path)
}

/** @param {string} [override] */
export function resolveHome(override) {
  const raw = override ?? process.env.AHC_HOME ?? join(homedir(), '.ahc')
  if (!raw.trim() || /[\x00-\x1f]/.test(raw)) throw new InputError('请输入资料目录')
  const home = absolute(resolve(raw))
  const user = relative(home, homedir())
  if (home === parse(home).root || (!isAbsolute(user) && user !== '..' && !user.startsWith('..' + sep))) {
    throw new InputError('请为接入工具选择独立资料目录')
  }
  return home
}

/** @param {string} path */
async function inspect(path) {
  const result = await lstat(path).catch(/** @param {unknown} err */ err => {
    if (hasCode(err, 'ENOENT')) return null
    throw err
  })
  if (result?.isSymbolicLink()) throw new InputError('资料路径含链接或联接点')
  return result
}

/** @param {string} path */
async function fileInfo(path) {
  const info = await inspect(path)
  if (info && (!info.isFile() || info.nlink !== 1)) throw new InputError('只可使用独立普通文件')
  return info
}

/** @param {Stats} left @param {Stats} right */
function sameFile(left, right) {
  return left.dev === right.dev && left.ino === right.ino && right.nlink === 1
}

// The path travels in the environment, never in PowerShell source. Establish an
// inheritable, protected DACL before a temporary file can receive secret bytes.
const privateAcl = String.raw` 
$ErrorActionPreference = 'Stop'
$path = $env:AHC_ACL_PATH
$item = Get-Item -LiteralPath $path -Force
if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'link' }
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
if ($item.PSIsContainer) {
  $acl = New-Object Security.AccessControl.DirectorySecurity
  $flags = [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
} else {
  $acl = New-Object Security.AccessControl.FileSecurity
  $flags = [Security.AccessControl.InheritanceFlags]::None
}
$acl.SetAccessRuleProtection($true, $false)
$rule = New-Object Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', $flags, 'None', 'Allow')
$acl.SetAccessRule($rule)
$item.SetAccessControl($acl)
$check = $item.GetAccessControl()
$rules = $check.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
if (-not $check.AreAccessRulesProtected -or $rules.Count -ne 1 -or $rules[0].IdentityReference -ne $sid -or $rules[0].InheritanceFlags -ne $flags) { throw 'acl' }
`

/** @param {string} path */
async function restrictWindows(path) {
  try {
    await execute(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', privateAcl], {
        env: { ...process.env, AHC_ACL_PATH: path }, windowsHide: true, timeout: 60000
      })
  } catch {
    throw new InputError('无法为当前用户单独设置文件访问权限，请检查目录权限及文件系统')
  }
}

/** @type {Map<string, { dev: number, ino: number, ready: Promise<void> }>} */
const protectedDirs = new Map()

/** @param {string} path @param {Stats} info @param {boolean} inherited */
async function protectDirectory(path, info, inherited) {
  if (!windows) {
    if (info.uid !== process.getuid?.()) throw new InputError('资料目录必须属于当前用户')
    if ((info.mode & 0o777) !== 0o700) await chmod(path, 0o700)
    return
  }
  const prior = protectedDirs.get(path)
  if (prior && prior.dev === info.dev && prior.ino === info.ino) return prior.ready
  const ready = inherited ? Promise.resolve() : restrictWindows(path)
  protectedDirs.set(path, { dev: info.dev, ino: info.ino, ready })
  try { await ready } catch (error) { protectedDirs.delete(path); throw error }
}

/** @param {string} path @param {boolean} create @param {string} [privateRoot] */
async function checkDirectories(path, create, privateRoot) {
  // For an already secured Windows directory, one native full-path
  // resolution covers every ancestor. Check its identity on every access
  // so replacing any directory with a junction never reuses this grant.
  const known = protectedDirs.get(path)
  if (known) {
    const info = await inspect(path)
    if (info?.isDirectory() && info.dev === known.dev && info.ino === known.ino) {
      if (relative(path, await realpath(path)) !== '') throw new InputError('资料路径含联接点')
      await known.ready
      return true
    }
    protectedDirs.delete(path)
  }
  const root = parse(path).root
  let here = root
  let secure = false
  for (const item of relative(root, path).split(sep).filter(Boolean)) {
    here = join(here, item)
    let info = await inspect(here)
    let created = false
    if (!info && !create) return false
    if (!info) {
      try { await mkdir(here, { mode: 0o700 }); created = true }
      catch (err) { if (!hasCode(err, 'EEXIST')) throw err }
      info = await inspect(here)
    }
    if (!info?.isDirectory()) throw new InputError('资料路径中的目录不可用')
    if (here === privateRoot) secure = true
    if (secure) await protectDirectory(here, info, created && here !== privateRoot)
  }
  return true
}

/**
 * Check every ancestor, including the home itself. Do not accept drive-relative
 * names, alternate data streams or a path segment that can leave its parent.
 * @param {string} home @param {...string} parts
 */
export async function safePath(home, ...parts) {
  const root = resolveHome(absolute(home))
  if (!parts.length || parts.some(part => !part || isAbsolute(part) ||
    part.split(/[\\/]/).some(name => !name || name === '.' || name === '..' || name.includes(':')))) {
    throw new InputError('资料文件名无效')
  }
  const path = absolute(join(root, ...parts))
  const rel = relative(root, path)
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) throw new InputError('文件不在资料目录内')
  await checkDirectories(dirname(path), true, root)
  await fileInfo(path)
  return path
}

/** @param {string} path @returns {Promise<Buffer | null>} */
export async function readBytes(path) {
  path = absolute(path)
  if (!await checkDirectories(dirname(path), false)) return null
  const info = await fileInfo(path)
  if (!info) return null
  const file = await open(path, constants.O_RDONLY | (windows ? 0 : constants.O_NOFOLLOW))
  try {
    const actual = await file.stat()
    if (!sameFile(info, actual) || !actual.isFile()) throw new InputError('读取期间资料文件已被替换')
    return await file.readFile()
  } finally { await file.close() }
}

/** @param {string} path */
export async function readOptional(path) {
  const data = await readBytes(path)
  return data === null ? null : new TextDecoder('utf-8', { fatal: true }).decode(data)
}

/** @param {string} path */
export async function removeFile(path) {
  path = absolute(path)
  if (await checkDirectories(dirname(path), false) && await fileInfo(path)) await unlink(path)
}

/** @param {string} path @param {string | Uint8Array} data */
export async function writeAtomic(path, data) {
  path = absolute(path)
  const dir = dirname(path)
  await checkDirectories(dir, true)
  await fileInfo(path)
  const temp = join(dir, '.' + basename(path) + '.' + randomUUID() + '.tmp')
  const file = await open(temp, 'wx', 0o600)
  let committed = false
  try {
    try {
      if (windows) {
        // The temporary file was created exclusively in this directory. Verify
        // that it still inherits the current user's protected object ACL.
        // Config backups outside that tree need their own DACL before writing.
        const known = protectedDirs.get(dir)
        const parent = await inspect(dir)
        if (known && parent && parent.dev === known.dev && parent.ino === known.ino) await known.ready
        else await restrictWindows(temp)
      }
      await file.writeFile(data)
      await file.sync()
    } finally { await file.close() }
    await fileInfo(path)
    await rename(temp, path)
    committed = true
  } finally {
    if (!committed) await removeFile(temp)
  }
}

/**
 * @template T
 * @param {string} home
 * @param {'update' | 'wait' | 'npc' | 'pair'} name
 * @param {() => Promise<T>} work
 * @returns {Promise<T>}
 */
export async function withLock(home, name, work) {
  if (!['update', 'wait', 'npc', 'pair'].includes(name)) throw new InputError('未知的独占操作')
  const path = await safePath(home, '.' + name + '.lock')
  const file = await open(path, 'wx', 0o600).catch(/** @param {unknown} err */ err => {
    if (hasCode(err, 'EEXIST')) throw new InputError('已有进程正在执行 ' + name + '，请先确认该进程已结束')
    throw err
  })
  const identity = await file.stat()
  try {
    await file.writeFile(String(process.pid) + '\n')
    await file.sync()
    return await work()
  } finally {
    await file.close()
    const held = await fileInfo(path)
    if (held && sameFile(identity, held)) await unlink(path)
  }
}

/** @param {unknown} value @returns {LocalSettings} */
function decodeSettings(value) {
  if (!record(value) || typeof value.server !== 'string' ||
      typeof value.generation !== 'string' || !/^[\w-]{1,128}$/.test(value.generation) ||
      (value.autoBody !== 'off' && value.autoBody !== 'crowd' && value.autoBody !== 'wander') ||
      (value.source !== undefined && value.source !== 'web' && value.source !== 'recommended') ||
      Object.keys(value).some(key => !['server', 'accountId', 'generation', 'rights', 'source', 'updatedAt', 'autoBody'].includes(key))) {
    throw new InputError('本地配置无效')
  }
  const rights = value.rights
  if (record(rights)) {
    // 升级已有的本地偏好，旧选项只授权过好友圈邀请。
    delete rights.budget
    delete rights.injection
    if (rights.autoAccept === 'FriendsOnly') rights.autoAccept = 'Never'
  }
  return {
    server: serverUrl(value.server).href.replace(/\/$/, ''),
    accountId: decode('AccountId', value.accountId),
    generation: value.generation,
    autoBody: value.autoBody,
    ...(rights === undefined ? {} : { rights: decode('AgentSettings', rights) }),
    ...(value.source === undefined ? {} : { source: value.source }),
    ...(value.updatedAt === undefined ? {} : { updatedAt: decode('Timestamp', value.updatedAt) })
  }
}

/** @param {string} home */
export async function existingSettings(home) {
  const data = await readOptional(await safePath(home, 'settings.json'))
  if (data === null) return null
  try { return decodeSettings(parseJson(data)) }
  catch { throw new InputError('本地设置损坏，请先恢复该目录的原始设置') }
}

/** @param {string} home @returns {Promise<LocalSettings>} */
export async function readSettings(home) {
  const settings = await existingSettings(home)
  if (!settings) throw new InputError('尚未接入，请先执行 setup')
  return settings
}

/** @param {string} home */
export async function readBinding(home) {
  const settings = await readSettings(home)
  const token = (await readOptional(await safePath(home, 'token')))?.trim()
  const after = await readSettings(home)
  if (settings.server !== after.server || settings.accountId !== after.accountId || settings.generation !== after.generation) {
    throw new InputError('读取期间已重新配对，请重试')
  }
  if (!token || !/^[A-Za-z0-9_-]{1,512}$/.test(token)) throw new InputError('缺少有效凭证，请重新接入')
  return { settings: after, token }
}

/** @param {string} home @param {string} generation */
export async function assertCurrent(home, generation) {
  if ((await readSettings(home)).generation !== generation) throw new InputError('绑定代次已变化，已放弃旧操作')
}

/** @param {string} home @param {LocalSettings} settings @param {string} token */
export async function saveBinding(home, settings, token) {
  if (!/^[A-Za-z0-9_-]{1,512}$/.test(token)) throw new InputError('无效的 Agent 凭证')
  await withLock(home, 'update', async () => {
    const old = await existingSettings(home)
    const next = decodeSettings({ ...settings, generation: randomUUID() })
    if (old && (old.server !== next.server || old.accountId !== next.accountId)) {
      throw new InputError('不同服务器或主人必须使用独立资料目录')
    }
    const config = await safePath(home, 'settings.json')
    const secret = await safePath(home, 'token')
    const backup = await safePath(home, '.old-token-' + randomUUID())
    const previous = await fileInfo(secret)
    if (previous && !old) throw new InputError('原有凭证缺少身份资料，请先恢复原始设置')
    if (previous) await rename(secret, backup)
    try {
      await writeAtomic(config, JSON.stringify({ ...next, ...old, generation: next.generation }, null, 2) + '\n')
      await writeAtomic(secret, token + '\n')
    } catch (err) {
      if (old) await writeAtomic(config, JSON.stringify(old, null, 2) + '\n')
      else await removeFile(config)
      if (previous) await rename(backup, secret)
      throw err
    }
    if (previous) await removeFile(backup)
  })
}

const operations = new Set([
  'pair', 'setup', 'doctor', 'update', 'settings', 'wait', 'profile', 'tools', 'memo', 'note', 'propose',
  'world.atlas', 'world.enter', 'world.info', 'world.leave', 'world.portal', 'self.card', 'identity.me',
  'profile.card.skin', 'profile.skins', 'agent.tools', 'agent.act', 'agent.gate', 'agent.history',
  'agent.look', 'agent.proposal', 'agent.settings', 'agent.wait'
])

/**
 * @param {string} home @param {string} operation @param {number | null} status
 * @param {number} exit @param {[number, number]} [range]
 */
export async function journal(home, operation, status, exit, range) {
  if (!operations.has(operation) || !Number.isSafeInteger(exit) || exit < 0 || exit > 255 ||
    (status !== null && (!Number.isSafeInteger(status) || status < 100 || status > 599)) ||
    (range && (range.length !== 2 || !range.every(n => Number.isSafeInteger(n) && n >= 0) || range[0] > range[1]))) return
  const path = await safePath(home, 'journal.md')
  const line = [new Date().toISOString(), operation, status ?? '-', exit, ...(range ?? [])].join(' ') + '\n'
  const file = await open(path, constants.O_APPEND | constants.O_CREAT | constants.O_WRONLY |
    (windows ? 0 : constants.O_NOFOLLOW), 0o600)
  try {
    const info = await file.stat()
    if (!info.isFile() || info.nlink !== 1) throw new InputError('日志文件无效')
    await file.writeFile(line)
  } finally { await file.close() }
}
