import { readFile, writeFile, mkdir, mkdtemp, rm, copyFile, readdir, realpath } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { join, dirname, resolve } from 'node:path'
import { strict as assert } from 'node:assert'
import ts from 'typescript'
import openapiTS, { astToString } from 'openapi-typescript'
import { Ajv2020 } from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import standaloneCode from 'ajv/dist/standalone/index.js'
import { build as bundle } from 'esbuild'
import { checkOperations, project, rewrite, closure } from './projection.mjs'
/** @import { SchemaObject } from 'ajv' */
/** @import { ExportDocument } from './objects/ExportDocument.js' */
/** @import { Manifest } from './objects/Manifest.js' */

const source = dirname(fileURLToPath(import.meta.url))
const root = dirname(source)
const json = JSON.stringify
/** @param {Uint8Array} bytes */
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
/** @template T,U @param {Record<string,T>} o @param {(value:T,key:string)=>U} f */
const pairs = (o, f) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v, k)]))
/** @param {string} n */
const symbol = n => n.replace(/[^a-zA-Z0-9_]/g, '_')
/** @param {string} name */
const field = name => ({ $ref: '#/$defs/' + name })
const empty = { type: 'object', properties: {}, additionalProperties: false }
/** @param {unknown} value */
const textJS = value => 'export default ' + json(value) + '\n'

/** @param {Record<string,SchemaObject>} schemas */
function compile(schemas) {
  const ajv = new Ajv2020({
    allErrors: true, strict: true, strictTypes: false, strictRequired: false,
    coerceTypes: false, removeAdditional: false, useDefaults: false,
    inlineRefs: false, ownProperties: true,
    code: { source: true, lines: false }
  })
  addFormats.default(ajv)
  for (const format of ['int32', 'int64', 'float', 'double']) {
    if (!ajv.formats[format]) ajv.addFormat(format, true)
  }
  for (const keyword of ['x-service', 'x-brand', 'x-http-status', 'x-utf16-min', 'x-utf16-max',
    'x-format', 'x-trim', 'discriminator', 'example', 'xml']) {
    if (!ajv.getKeyword(keyword)) ajv.addKeyword(keyword)
  }
  /** @param {string} r */
  const reference = r => {
    assert.match(r, /^#\/\$defs\/[^/]+$/)
    return 'urn:ahc:' + r.slice('#/$defs/'.length)
  }
  for (const [name, schema] of Object.entries(schemas)) {
    ajv.addSchema(rewrite(schema, reference), 'urn:ahc:' + name)
  }
  return standaloneCode.default(ajv, pairs(schemas, (_, key) => 'urn:ahc:' + key))
}

/** @param {SchemaObject} schema */
function asWire(schema) {
  const wire = rewrite(schema, ref => ref.replace('#/$defs/', '#/components/schemas/'))
  // The closed alternatives already contain a const kind. Never synthesize a second discriminator.
  delete wire.discriminator
  return wire
}

/** @param {import('openapi-typescript').SchemaObject} schema */
function branded(schema) {
  if (schema.type === 'string' && 'pattern' in schema &&
      typeof schema.pattern === 'string' && schema.pattern.startsWith('^@')) {
    const span = ts.factory.createTemplateLiteralTypeSpan(
      ts.factory.createKeywordTypeNode(ts.SyntaxKind.StringKeyword),ts.factory.createTemplateTail(''))
    return ts.factory.createTemplateLiteralType(ts.factory.createTemplateHead('@'),[span])
  }
  const name = schema['x-brand']
  if (typeof name !== 'string' || typeof schema.type !== 'string' ||
    !['integer','string','number','boolean'].includes(schema.type)) return
  const kind = schema.type === 'string' ? ts.SyntaxKind.StringKeyword :
    schema.type === 'boolean' ? ts.SyntaxKind.BooleanKeyword : ts.SyntaxKind.NumberKeyword
  return ts.factory.createIntersectionTypeNode([
    ts.factory.createKeywordTypeNode(kind),
    ts.factory.createTypeLiteralNode([
      ts.factory.createPropertySignature(
        [ts.factory.createModifier(ts.SyntaxKind.ReadonlyKeyword)],
        '__brand', undefined, ts.factory.createLiteralTypeNode(
          ts.factory.createStringLiteral([schema['x-service'], name].filter(Boolean).join('.'))))
    ])
  ])
}

/** @param {ExportDocument} api @param {Manifest} manifest @param {string} dir */
async function generateContracts(api, manifest, dir) {
  const defs = checkOperations(api, manifest)
  const { tools, projected, model } = project(manifest)
  /** @type {Record<string,string>} */
  const inputs = {}
  /** @type {Record<string,string>} */
  const outputs = {}
  /** @type {Record<string,SchemaObject>} */
  const entries = {}
  for (const t of manifest.tools) {
    const name = symbol(t.name)
    entries['Input_' + name] = t.input?.body ?? t.input?.query ?? empty
    entries['Output_' + name] = t.output ?? { type: 'null' }
    inputs[t.name] = 'Input_' + name
    outputs[t.name] = 'Output_' + name
  }
  const extra = ['AgentCredential','Actor','AccountId','Timestamp','PlayerCard','Relations',
    'IdempotencyKey','AskId','MessageSeq','GroupId','CircleId','ConversationId','SceneId','CommandError']
  const all = { ...defs, ...entries, ...projected, ...model }
  const keys = [...Object.keys(entries), ...Object.keys(projected), ...Object.keys(model), ...extra]
  const schemas = closure(keys.map(field), all)
  for (const name of Object.keys(schemas)) {
    assert.match(name, /^[a-zA-Z_][a-zA-Z0-9_]*$/, '无法声明 ' + name)
  }
  const ast = await openapiTS(json({
    openapi: '3.1.0', info: api.info, paths: {},
    components: { schemas: pairs(schemas, asWire) }
  }), { transform: branded, defaultNonNullable: false, alphabetize: true })
  const aliases = Object.keys(schemas).map(name =>
    'export type ' + name + ' = components["schemas"][' + json(name) + ']').join('\n')
  /** @param {Record<string,string>} values */
  const map = values => '{\n' + Object.entries(values).map(([k,v]) => '  ' + json(k) + ': ' + v).join('\n') + '\n}'
  /** @param {Record<string,SchemaObject>} keys */
  const named = keys => map(pairs(keys, (_, n) => n))
  const calls = Object.keys(model).map(n => '{ name: ' + json(n) + ', args: ' + n + ' }')
  const actionNames = ['say','greet','answer','invite','ask','body','read','block'].map(k => json('ahc_' + k))
  const types = [
    astToString(ast), aliases, 'export type Decoded = ' + named(schemas),
    'export type ToolInputs = ' + map(inputs), 'export type ToolOutputs = ' + map(outputs),
    'export type ModelInputs = ' + named(model), 'export type ModelCall =\n  | ' + calls.join('\n  | '),
    'export type ActionCall = Extract<ModelCall, {name: ' + actionNames.join(' | ') + '}>'
  ].join('\n')
  const code = compile(schemas)
  const info = { manifest, tools, status: defs.CommandError?.['x-http-status'] }
  const declaration = [
    "import type { Decoded } from './contracts.js'",
    'type Validator<T> = { (value: unknown): value is T, errors?: Array<{ instancePath: string, keyword: string, message: string, params: Record<string,unknown> }> | null }',
    'declare const validators: { [K in keyof Decoded]: Validator<Decoded[K]> }',
    'export = validators'
  ].join('\n')
  await mkdir(dir, { recursive: true })
  await Promise.all([
    writeFile(join(dir,'contracts.d.ts'), types + '\n'),
    writeFile(join(dir,'validators.cjs'), code),
    writeFile(join(dir,'validators.d.cts'), declaration + '\n'),
    writeFile(join(dir,'data.mjs'), textJS(info)),
    writeFile(join(dir,'data.d.mts'), "import type { Manifest, ModelDescription } from '../objects/Manifest.js'\n" +
      "declare const data: { manifest: Manifest, tools: ModelDescription[], status: Record<string, number> }\nexport default data\n")
  ])
}

export async function prepare(project = root) {
  const dir = join(project, 'agent-skill')
  const api = JSON.parse(await readFile(join(project,'contract/openapi.json'), 'utf8'))
  const bytes = await readFile(join(dir,'tools.json'), 'utf8')
  assert.ok(bytes.endsWith('\n') && !bytes.endsWith('\n\n') && !bytes.includes('\r'), 'tools.json 的换行不符合约定')
  const manifest = JSON.parse(bytes)
  const compact = json(manifest,null,2) + '\n'
  // Circe may use a space before the colon in its two-space printer.
  const circe = compact.replace(/^(\s*"(?:[^"\\]|\\.)*"):/gm, '$1 :')
  const normalized = bytes.replace(/\[\n *\]/g,'[]').replace(/\{\n *\}/g,'{}')
    .replace(/(: )(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?=,?\n)/g,(_,prefix,value) => prefix + json(Number(value)))
  assert.ok(normalized === circe, 'tools.json 不是规范的两空格格式')
  const temp = await mkdtemp(join(dir, '.generate-'))
  try {
    await generateContracts(api,manifest,temp)
    const target = join(dir,'generated')
    await mkdir(target, { recursive: true })
    for (const file of await readdir(temp)) await copyFile(join(temp,file),join(target,file))
  } finally {
    await rm(temp,{ recursive: true, force: true })
  }
}

export async function checkSources(project = root) {
  await prepare(project)
  const dir = join(project,'agent-skill')
  const config = ts.readConfigFile(join(dir,'tsconfig.json'), ts.sys.readFile)
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, dir)
  const program = ts.createProgram(parsed.fileNames, parsed.options)
  const diagnostics = [...parsed.errors, ...ts.getPreEmitDiagnostics(program)]
  if (diagnostics.length) throw new Error(ts.formatDiagnostics(diagnostics, {
    getCurrentDirectory: () => dir, getNewLine: () => '\n', getCanonicalFileName: s => s
  }))
}

export async function build(project = root, outDir = join(project,'dist/skill')) {
  await checkSources(project)
  const dir = join(project,'agent-skill')
  const assets = await bundle({
    absWorkingDir: dir, entryPoints: ['ahc.mjs','ahc-mcp.mjs'], bundle: true, platform: 'node',
    format: 'esm', target: 'node20', outdir: outDir, outExtension: { '.js': '.mjs' },
    splitting: false, metafile: true, write: false, legalComments: 'inline', charset: 'utf8'
  })
  for (const item of Object.values(assets.metafile.outputs))
    for (const dep of item.imports) assert.ok(dep.external && dep.path.startsWith('node:'), dep.path)
  await mkdir(outDir, { recursive: true })
  for (const file of assets.outputFiles) await writeFile(file.path, file.contents)
  for (const file of ['SKILL.md','tools.json']) await copyFile(join(dir,file),join(outDir,file))
  /** @type {Record<string,string>} */
  const files = {}
  for (const file of ['SKILL.md','ahc.mjs','ahc-mcp.mjs','tools.json'])
    files[file] = hash(await readFile(join(outDir,file)))
  await writeFile(join(outDir,'version.json'), json({ format: 'ahc-skill/1', files },null,2) + '\n')
  return files
}

/** @param {string[]} argv */
export async function main(argv) {
  if (argv.length === 1 && argv[0] === '--check') return checkSources()
  if (argv.length === 1 && argv[0] === '--generate') return prepare()
  if (argv.length > 1 || argv[0]?.startsWith('-')) throw new Error('node build.mjs [--check|--generate|输出目录]')
  await build(root, argv[0] ? resolve(argv[0]) : undefined)
}

if (process.argv[1] && await realpath(process.argv[1]) === await realpath(fileURLToPath(import.meta.url))) {
  await main(process.argv.slice(2))
}
