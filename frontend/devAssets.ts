import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import { join, resolve } from 'node:path'
import type { Plugin } from 'vite'
import { z } from 'zod/v3'
import { ReleaseIdSchema } from './src/apis/system/objects/ReleaseId'
import { MapMetaSchema } from './src/apis/world/objects/campus/MapMeta'
import { SceneIdSchema } from './src/apis/world/objects/campus/SceneId'
import { ZoneIdSchema } from './src/apis/world/objects/campus/ZoneId'
import { parseStrictJson } from './src/platform/http/parseStrictJson'

const manifestSchema = z.object({
  campus: z.string().min(1),
  release: ReleaseIdSchema,
  files: z.array(z.object({
    path: z.string(),
    length: z.number().int().safe().nonnegative(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/)
  }).strict()).min(1)
}).strict().refine(value => new Set(value.files.map(file => file.path)).size === value.files.length)
type Manifest = z.output<typeof manifestSchema>

// The release covers length-delimited fields, not the formatting of manifest.json.
function verifyRelease(manifest: Manifest): void {
  const hash = createHash('sha256')
  function append(value: string) {
    const bytes = Buffer.from(value, 'utf8')
    const length = Buffer.alloc(4)
    length.writeUInt32BE(bytes.length)
    hash.update(length).update(bytes)
  }
  append(manifest.campus)
  for (const entry of [...manifest.files].sort((a, b) => a.path < b.path ? -1 : 1)) {
    append(entry.path)
    append(String(entry.length))
    append(entry.sha256)
  }
  if ('rel-' + hash.digest('hex') !== manifest.release) throw new Error('发行标识错误')
}

const campusSchema = z.object({
  scenes: z.array(z.object({ id: SceneIdSchema, zoneId: ZoneIdSchema })).min(1)
}).refine(value => new Set(value.scenes.map(scene => scene.id)).size === value.scenes.length)
const gridSchema = z.object({
  width: z.number(),
  height: z.number(),
  tilewidth: z.number(),
  properties: z.array(z.object({ name: z.string(), value: z.unknown() }))
})

// Only internal constants and allow-listed path segments can reach disk.
// The browser never receives the manifest, private terrain or portal anchors.
async function readLocal(root: string, file: string): Promise<Buffer> {
  let directory = root
  const segments = ['assets', 'staging', ...file.split('/')]
  for (const [index, segment] of segments.entries()) {
    directory = join(directory, segment)
    const info = await lstat(directory)
    const valid = index === segments.length - 1 ? info.isFile() : info.isDirectory()
    if (info.isSymbolicLink() || !valid) throw new Error('资源路径无效')
  }
  return readFile(directory)
}

async function verified(root: string, manifest: Manifest, file: string): Promise<Buffer> {
  const entry = manifest.files.find(item => item.path === file)
  if (!entry) throw new Error('资源未列入发行包')
  const bytes = await readLocal(root, file)
  if (entry.length !== bytes.length || createHash('sha256').update(bytes).digest('hex') !== entry.sha256)
    throw new Error('资源与发行包不匹配')
  return bytes
}

async function sceneIndex(root: string, manifest: Manifest) {
  const campus = await verified(root, manifest, 'campus.json')
  const { scenes } = campusSchema.parse(parseStrictJson(campus.toString('utf8')))
  const maps = await Promise.all(scenes.map(async ({ id, zoneId }) => {
    const grid = await verified(root, manifest, 'public/scenes/' + id + '/map.tmj')
    const meta = gridSchema.parse(parseStrictJson(grid.toString('utf8')))
    return MapMetaSchema.parse({
      scene: id, zoneId, width: meta.width, height: meta.height, tileSizePx: meta.tilewidth,
      attribution: meta.properties.find(p => p.name === 'attribution')?.value
    })
  }))
  return { release: manifest.release, maps }
}

const prefix = '/__dev-assets/'
const publicPath = /^(rel-[0-9a-f]{64})\/(characters\/characters\.(?:json|png)|scenes\/[a-z0-9]+(?:-[a-z0-9]+)*\/(?:map\.tmj|ground\.png|foreground\.png|inspect\.json|portals\.json))$/

async function serve(root: string, path: string, head: boolean, res: ServerResponse) {
  function respond(status: number, bytes: Buffer, type = 'application/json') {
    res.writeHead(status, {
      'Cache-Control': 'no-store', 'Content-Type': type, 'Content-Length': bytes.length,
      'X-Content-Type-Options': 'nosniff'
    })
    res.end(head ? undefined : bytes)
  }

  const match = publicPath.exec(path)
  if (path !== 'current.json' && path !== 'scenes.json' && !match)
    return respond(404, Buffer.from('{}'))

  const bytes = await readLocal(root, 'manifest.json')
  const manifest = manifestSchema.parse(parseStrictJson(bytes.toString('utf8')))
  verifyRelease(manifest)
  if (!match) {
    const value = path === 'scenes.json' ? await sceneIndex(root, manifest) : { release: manifest.release }
    return respond(200, Buffer.from(JSON.stringify(value)))
  }
  if (match[1] !== manifest.release) return respond(410, Buffer.from('{}'))
  const file = 'public/' + match[2]
  if (!manifest.files.some(f => f.path === file)) return respond(404, Buffer.from('{}'))
  const data = await verified(root, manifest, file)
  return respond(200, data, file.endsWith('.png') ? 'image/png' : 'application/json')
}

export function devAssets(): Plugin {
  return {
    name: 'local-campus-preview',
    apply: 'serve',
    configureServer(server) {
      const root = resolve(server.config.root, '..')
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? ''
        if (!url.startsWith(prefix)) return next()
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.writeHead(405, { Allow: 'GET, HEAD' }).end()
          return
        }
        void serve(root, url.slice(prefix.length), req.method === 'HEAD', res).catch(() => {
          res.writeHead(503, { 'Cache-Control': 'no-store' }).end()
        })
      })
    }
  }
}
