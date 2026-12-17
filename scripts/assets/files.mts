import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const repo = fileURLToPath(new URL('../../', import.meta.url))
export const assets = join(repo, 'assets')
export const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'
export const utf8 = new TextDecoder('utf-8', { fatal: true })
export const idPattern = /^[a-z0-9]+(-[a-z0-9]+)*$/
export const skinPattern = /^[a-z0-9]+([._-][a-z0-9]+)*$/
export const releasePattern = /^rel-[0-9a-f]{64}$/

export function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}
export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
export function record(value: unknown, path: string, keys?: readonly string[]): Record<string, unknown> {
  ensure(isObject(value), path + ' 应为对象')
  if (keys) {
    for (const name of keys) ensure(Object.hasOwn(value, name), path + '.' + name + ' 缺少字段')
    for (const name of Object.keys(value)) ensure(keys.includes(name), path + '.' + name + ' 未声明字段')
  }
  return value
}
export function list(value: unknown, path: string, min = 0, max = 1_048_576): readonly unknown[] {
  ensure(Array.isArray(value) && value.length >= min && value.length <= max,
    path + ' 数组长度须为 ' + min + '–' + max)
  return value
}
export function integer(value: unknown, path: string, min = 0, max = 2_147_483_647): number {
  ensure(typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max,
    path + ' 应为 ' + min + '–' + max + ' 的整数')
  return value
}
export function label(value: unknown, path: string, pattern?: RegExp): string {
  ensure(typeof value === 'string' && value.trim() && !/[\u0000-\u001f\u007f\ud800-\udfff]/u.test(value)
    && (!pattern || pattern.test(value)), path + ' 非法字符串')
  return value
}
export function id(value: unknown, path: string): string {
  const result = label(value, path, idPattern)
  ensure(!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(result), path + ' 不能是设备名')
  return result
}
export function unique(keys: Set<string>, key: string, path: string) {
  ensure(!keys.has(key), path + ' 重复 ' + key)
  keys.add(key)
}

// JSON.parse 先验证语法。逐个读取对象键，比较转义解码后的值，避免同名字段被覆盖。
export function parseJson(text: string, path: string): unknown {
  try {
    const value: unknown = JSON.parse(text)
    const stack: Set<string>[] = []
    for (const token of text.matchAll(/"(?:[^"\\]|\\.)*"\s*:|"(?:[^"\\]|\\.)*"|[{}\[\]]/g)) {
      const part = token[0]
      if (part === '{' || part === '[') {
        ensure(stack.length < 64, 'JSON 嵌套过深')
        stack.push(new Set())
      } else if (part === '}' || part === ']') stack.pop()
      else if (part.endsWith(':')) {
        const scope = stack.at(-1)
        ensure(scope, '键缺少所属对象')
        const key: unknown = JSON.parse(part.slice(0, -1))
        ensure(typeof key === 'string', '非法键名')
        unique(scope, key, 'JSON 键')
      }
    }
    return value
  } catch (error) {
    throw new Error(path + ' ' + String(error), { cause: error })
  }
}

export const campusDirectory = (campus: unknown) => join(assets, 'campuses', id(campus, '--campus'))

export function missing(error: unknown): boolean {
  return isObject(error) && error.code === 'ENOENT'
}

export async function exists(path: string): Promise<boolean> {
  try {
    const stat = await lstat(path)
    ensure(!stat.isSymbolicLink(), path + ' 不接受符号链接')
    return true
  } catch (error) {
    if (missing(error)) return false
    throw error
  }
}

export async function directory(path: string): Promise<string> {
  const absolute = resolve(path)
  const stat = await lstat(absolute)
  ensure(stat.isDirectory() && !stat.isSymbolicLink(), absolute + ' 须为普通目录')
  return absolute
}

export function safePath(path: string) {
  ensure(path.split('/').every(part => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(part)
    && !part.endsWith('.') && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part)),
    path + ' 路径不合法')
  return path
}

// 只接受以验证过的根为起点、用正斜杠拼接的内部相对路径。
export async function readBytes(root: string, path: string): Promise<Buffer> {
  const parts = safePath(path).split('/')
  let parent = await directory(root)
  for (const part of parts.slice(0, -1)) parent = await directory(join(parent, part))
  return readRegularFile(join(root,path))
}

// 调用前所有父目录均须已逐级核实。lstat 和打开后的 fstat 同时确认实际文件。
export async function readRegularFile(file: string): Promise<Buffer> {
  const stat = await lstat(file)
  ensure(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1, file + ' 须为普通文件，不接受链接')
  const limit = file.endsWith('.png') ? 64 * 1024 * 1024 : 16 * 1024 * 1024
  ensure(stat.size > 0 && stat.size <= limit, file + ' 文件大小异常')
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const current = await handle.stat()
    ensure(current.isFile() && current.dev === stat.dev && current.ino === stat.ino
      && current.size === stat.size, file + ' 读取期间发生变化')
    const bytes = await handle.readFile()
    ensure(bytes.length === stat.size, file + ' 读取期间大小变化')
    return bytes
  } finally { await handle.close() }
}
export async function readJson(root: string, path: string) {
  return parseJson(utf8.decode(await readBytes(root, path)), join(root, path))
}

export async function syncDirectory(path: string) {
  // Windows 不允许 fs.open 打开目录，仍会在 rename 之前刷新普通文件。
  if (process.platform === 'win32') return
  const dir = await open(path, 'r')
  try { await dir.sync() } finally { await dir.close() }
}
export async function writeNew(path: string, data: string | Uint8Array) {
  const fd = await open(path, 'wx')
  try {
    await fd.writeFile(data)
    await fd.sync()
  } finally { await fd.close() }
}
export async function atomic(path: string, data: string | Uint8Array) {
  const parent = await directory(dirname(path))
  const temp = join(parent, '.write-' + randomUUID())
  try {
    await writeNew(temp, data)
    await rename(temp, path)
    await syncDirectory(parent)
  } finally { await rm(temp, { force: true }) }
}

export function cli(url: string, main: (args: readonly string[]) => Promise<void>) {
  if (process.argv[1] && pathToFileURL(process.argv[1]).href === url) {
    main(process.argv.slice(2)).catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
    })
  }
}
