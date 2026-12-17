import { createHash } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { directory, ensure, id, integer, label, list, readRegularFile, record, releasePattern, safePath, unique } from './files.mts'

export type Files = ReadonlyMap<string, Buffer>
type Entry = Readonly<{ path: string, length: number, sha256: string }>
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

// 每段先写 4 字节大端长度，再写 UTF-8。路径只接受 ASCII，排序与 JVM 相同。
export function releaseId(campus: string, entries: readonly Entry[]) {
  const digest = createHash('sha256')
  const add = (field: string) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(Buffer.byteLength(field))
    digest.update(len).update(field)
  }
  add(campus)
  for (const file of [...entries].sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) {
    add(file.path)
    add(String(file.length))
    add(file.sha256)
  }
  return 'rel-' + digest.digest('hex')
}

export function manifest(campus: string, bytes: Files) {
  const files = Array.from(bytes, ([path, value]) => ({
    path: safePath(path), length: value.length, sha256: sha256(value)
  })).sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  return { campus: id(campus, 'campus'), release: releaseId(campus, files), files }
}

export function verifyManifest(raw: unknown, bytes: Files, release: string) {
  const meta = record(raw, 'manifest.json', ['campus', 'release', 'files'])
  const campus = id(meta.campus, 'manifest.json.campus')
  ensure(label(meta.release, 'manifest.json.release', releasePattern) === release, 'manifest.json 发行标识不符')
  const paths = new Set<string>()
  const files = list(meta.files, 'manifest.json.files', 1, 4096).map((rawFile, index) => {
    const at = 'manifest.json.files[' + index + ']'
    const file = record(rawFile, at, ['path', 'length', 'sha256'])
    const path = safePath(label(file.path, at + '.path'))
    unique(paths, path, at)
    const length = integer(file.length, at + '.length', 1, 67_108_864)
    const checksum = label(file.sha256, at + '.sha256', /^[0-9a-f]{64}$/)
    const data = bytes.get(path)
    ensure(data, path + ' 在目录中缺失')
    ensure(data.length === length && sha256(data) === checksum, path + ' 长度或 SHA-256 不符')
    return { path, length, sha256: checksum }
  })
  for (const name of bytes.keys()) ensure(paths.has(name), name + ' 不在清单内')
  ensure(releaseId(campus, files) === release, 'manifest.json 内容计算的发行标识不符')
  return campus
}

// 先枚举实际文件，不使用清单提供的路径访问文件系统。
export async function enumerate(root: string) {
  const files = new Map<string, Buffer>()
  let size = 0
  async function visit(relative: string, depth: number) {
    const dir = await directory(join(root, relative))
    const entries = await readdir(dir, { withFileTypes: true })
    ensure(entries.length > 0 && depth <= 4, dir + ' 空目录或嵌套过深')
    for (const entry of entries) {
      const path = safePath(relative + entry.name)
      ensure(!entry.isSymbolicLink(), path + ' 禁止链接')
      if (entry.isDirectory()) await visit(path + '/', depth + 1)
      else {
        ensure(entry.isFile(), path + ' 非普通文件')
        const bytes = await readRegularFile(join(dir,entry.name))
        size += bytes.byteLength
        ensure(size <= 268435456 && files.size <= 4096, '资源包超过 256 MiB 或文件数上限')
        files.set(path, bytes)
      }
    }
  }
  await visit('', 0)
  return files
}
