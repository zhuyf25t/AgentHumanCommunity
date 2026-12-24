import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { emitApi, emitOperations, readOperations } from './emitApi'
import { emitSchemas } from './emitSchemas'
import { callerPath, marker, operationsPath, validatePaths } from './outputPaths'

export function generateApis(http: unknown, frames: unknown): ReadonlyMap<string, string> {
  const operations = readOperations(http)
  const entries: [string, string][] = [...emitSchemas(http, frames, operations)]
  for (const operation of operations) entries.push([callerPath(operation), emitApi(operation)])
  entries.push([operationsPath, emitOperations(operations)])
  validatePaths(entries.map(([path]) => path))
  entries.sort(([a], [b]) => a < b ? -1 : a === b ? 0 : 1)
  return new Map(entries)
}

function missing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

async function readExisting(root: string): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  async function inspect(path: string): Promise<void> {
    const file = join(root, path)
    const stat = await lstat(file).catch(error => {
      if (!missing(error)) throw error
      return undefined
    })
    if (!stat) return
    if (stat.isSymbolicLink()) throw new Error(`拒绝跟随符号链接 ${path}`)
    if (stat.isDirectory()) {
      if (path === 'src') {
        await inspect('src/apis')
        await inspect('src/objects')
        await inspect('src/system')
      } else if (path === 'src/system') {
        await inspect('src/system/api')
      } else if (path === 'src/system/api') {
        await inspect(operationsPath)
      } else {
        await Promise.all((await readdir(file)).map(child => inspect(path + '/' + child)))
      }
    } else if (stat.isFile() && path.endsWith('.ts')) found.set(path, await readFile(file, 'utf8'))
  }
  await inspect('src')
  return found
}

export async function syncGenerated(
  root: string, expected: ReadonlyMap<string, string>, check: boolean
): Promise<readonly string[]> {
  validatePaths([...expected.keys()])
  const existing = await readExisting(root)
  const names = new Map([...existing.keys()].map(name => [name.toLowerCase(), name]))
  const changes = new Map<string, string | undefined>()
  const differences: string[] = []
  const owned = (source: string) => source.startsWith(marker + '\n') || source.startsWith(marker + '\r\n')
  for (const [name, text] of expected) {
    if (!owned(text)) throw new Error(`生成标志缺失 ${name}`)
    const alias = names.get(name.toLowerCase())
    if (alias && alias !== name) throw new Error(`大小写冲突 ${alias} 与 ${name}`)
    const previous = existing.get(name)
    if (text === previous) continue
    if (!check && previous !== undefined && !owned(previous)) throw new Error(`拒绝覆盖手写代码 ${name}`)
    changes.set(name, text)
    differences.push(`${previous === undefined ? '缺失' : '变动'} ${name}`)
  }
  for (const [name, text] of [...existing].sort(([a], [b]) => a < b ? -1 : a === b ? 0 : 1)) {
    if (!expected.has(name) && owned(text)) {
      changes.set(name, undefined)
      differences.push('残留 ' + name)
    }
  }
  if (check || !changes.size) return differences
  // 先将整批新文件落至同卷临时目录。中途失败时按相反次序复原已替换的文件。
  const staging = await mkdtemp(join(root, '.generate-'))
  const completed: string[] = []
  try {
    for (const [name, text] of changes) {
      if (text === undefined) continue
      await mkdir(dirname(join(staging, name)), {recursive: true})
      await writeFile(join(staging, name), text, 'utf8')
    }
    for (const [name, text] of changes) {
      const target = join(root, name)
      if (text === undefined) await unlink(target)
      else {
        await mkdir(dirname(target), {recursive: true})
        await rename(join(staging, name), target)
      }
      completed.push(name)
    }
  } catch (error) {
    for (const name of completed.reverse()) {
      const previous = existing.get(name)
      if (previous === undefined) await unlink(join(root, name))
      else await writeFile(join(root, name), previous, 'utf8')
    }
    throw error
  } finally {
    await rm(staging, {recursive: true, force: true})
  }
  return differences
}

const script = fileURLToPath(import.meta.url)

async function main(args: readonly string[]): Promise<void> {
  if (args.length > 1 || (args.length && args[0] !== '--check')) {
    throw new Error('用法 tsx scripts/generateApis.ts [--check]')
  }
  const root = resolve(dirname(script), '..')
  const check = args[0] === '--check'
  async function document(name: string): Promise<unknown> {
    const text = await readFile(join(root, '..', 'contract', name), 'utf8')
    const decoded: unknown = JSON.parse(text)
    return decoded
  }
  const http = await document('openapi.json')
  const frames = await document('ws-frames.schema.json')
  const generated = generateApis(http, frames)
  const changes = await syncGenerated(root, generated, check)
  if (check && changes.length) {
    console.error(changes.join('\n'))
    process.exitCode = 1
  } else {
    const count = [...generated.keys()].filter(path => path.endsWith('API.ts')).length
    console.log(`${check ? '校验' : '生成'} ${generated.size} 个文件，含 ${count} 个网页调用类，${changes.length} 处变动。`)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === script) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
