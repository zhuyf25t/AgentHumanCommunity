import type { BrowserOperation } from './BrowserOperation'
import type { SchemaNode } from './SchemaNode'
import { extraExports, nominalRecords, normalizeGlobalDraft, normalizeString, refineField, refineRecord, trimJvm } from './domainRules'
import { marker, modelPath, relativeImport } from './outputPaths'
import { ensure, literalTag } from './readSchema'
import { reachableModels, references, type Model } from './schemaGraph'

const frozen = new Set(['AvatarView', 'SelfStatus', 'Controller', 'AgentGate', 'Presence', 'Route', 'RepelResult', 'Tile'])

function stringSchema(node: Extract<SchemaNode, {kind: 'string'}>, key: string): string {
  let schema = 'z.string()'
  if (node.format === 'uuid') schema += '.uuid()'
  if (node.format === 'date-time') schema += '.datetime({ precision: 3 })'
  if (node.format !== 'password') schema += String.raw`.refine(s => !/[\u0000\ud800-\udfff]/u.test(s))`
  if (node.format === 'uuid') {
    schema += node.brand === 'PilotLeaseId'
      ? '.refine(s => s === s.toLowerCase())' : '.transform(s => s.toLowerCase())'
  }
  schema = normalizeString(key, schema)
  if (node.pattern !== undefined) schema += `.refine(s => new RegExp(${JSON.stringify(node.pattern)}, 'u').test(s))`
  if (node.utf16Min !== undefined) schema += `.refine(s => s.length >= ${node.utf16Min})`
  if (node.utf16Max !== undefined) schema += `.refine(s => s.length <= ${node.utf16Max})`
  const length: string[] = []
  if (node.minLength !== undefined) length.push(`n >= ${node.minLength}`)
  if (node.maxLength !== undefined) length.push(`n <= ${node.maxLength}`)
  if (length.length) {
    const source = key === 'OwnerAsk.question' || key === 'OwnerAsk.options' ? trimJvm : 's'
    schema += `.refine(s => { const n = Array.from(${source}).length; return ${length.join(' && ')} })`
  }
  return schema
}

function numberSchema(node: Extract<SchemaNode, {kind: 'number'}>): string {
  const {minimum, maximum, exclusiveMinimum} = node
  let schema = 'z.number().finite()'
  if (node.format === 'double') {
    if (minimum !== undefined) schema += `.min(${minimum})`
    if (maximum !== undefined) schema += `.max(${maximum})`
  } else {
    const min = minimum ?? (node.format === 'int32' ? -2147483648 : Number.MIN_SAFE_INTEGER)
    const max = maximum ?? (node.format === 'int32' ? 2147483647 : Number.MAX_SAFE_INTEGER)
    schema += `.int().min(${min}).max(${max})`
  }
  if (exclusiveMinimum !== undefined) schema += `.gt(${exclusiveMinimum})`
  return schema
}

function strictFields(node: Extract<SchemaNode, {kind: 'object'}>, owner: string, indent: string): string {
  const fields: string[] = []
  for (const [key, child] of node.fields) {
    const schema = expression(child, owner, owner + '.' + key, indent + '  ')
    const value = refineField(owner, key, schema)
    fields.push(`${indent}  ${key}: ${value}${node.required.has(key) ? '' : '.optional()'}`)
  }
  let result = `z.object({\n${fields.join(',\n')}\n${indent}}).strict()`
  if (node.fields.size !== node.required.size) {
    // z.optional 也接收显式 undefined。对传输对象只允许省略键，并同步收窄输出。
    result += `.refine((v): v is {
${indent}  [K in keyof typeof v]: Exclude<(typeof v)[K], undefined>
${indent}} => Object.values(v).every(value => value !== undefined))`
  }
  result += refineRecord(owner, node)
  if (owner === 'ReportRequest' && node.fields.has('account')) {
    result += '.transform((v): typeof v & { epoch?: never; seq?: never } => v)'
  } else if (owner === 'ReportRequest') {
    result += '.transform((v): typeof v & { account?: never } => v)'
  } else if (owner === 'ServerFrame' && node.fields.has('role') && !node.fields.has('lease')) {
    result += '.transform((v): typeof v & { lease?: never } => v)'
  } else if (owner === 'AgentLink' && literalTag(node, 'paired') === false) {
    result += '.transform((v): typeof v & { pairedAt?: never } => v)'
  }
  return result
}

function expression(node: SchemaNode, owner: string, key: string, indent: string): string {
  let schema: string
  switch (node.kind) {
    case 'ref': return node.name + 'Schema'
    case 'literal': return `z.literal(${JSON.stringify(node.value)})`
    case 'boolean': return 'z.boolean()'
    case 'enum': return `z.enum(${JSON.stringify(node.values)})`
    case 'string': schema = stringSchema(node, key); break
    case 'number': schema = numberSchema(node); break
    case 'object': {
      if (owner === 'FriendInvitationSubject' && node.fields.get('kind')?.kind === 'enum') {
        const kind = node.fields.get('kind')
        ensure(kind?.kind === 'enum' && kind.values.length === 2 && node.fields.size === 1 && node.required.has('kind') &&
          kind.values.includes('Acquaint') && kind.values.includes('Promote'), owner, '好友邀请主题无效')
        schema = `z.union([${kind.values.map(value => `z.object({ kind: z.literal(${JSON.stringify(value)}) }).strict()`).join(', ')}])`
      } else schema = strictFields(node, owner, indent)
      break
    }
    case 'array': {
      schema = `z.array(${expression(node.item, owner, key, indent)})`
      if (node.minItems !== undefined) schema += `.min(${node.minItems})`
      if (node.maxItems !== undefined) schema += `.max(${node.maxItems})`
      return schema + '.readonly()'
    }
    case 'oneOf': {
      const [first] = node.cases
      ensure(first, owner, '联合不能为空')
      if (node.cases.length === 1) return expression(first, owner, key, indent)
      const lines = node.cases.map(branch => indent + '  ' + expression(branch, owner, key, indent + '  '))
      schema = `z.union([\n${lines.join(',\n')}\n${indent}])`
      break
    }
  }
  if (indent === '' && frozen.has(owner)) schema += '.readonly()'
  const brand = node.brand ?? (indent === '' && nominalRecords.has(owner) ? owner : undefined)
  if (brand) schema += `.brand<${JSON.stringify(brand)}>()`
  return schema
}

export function renderSchema(node: SchemaNode, owner: string): string {
  return expression(node, owner, owner, '')
}

function emitModel(model: Model, local: readonly Model[] = []): string {
  const {name, node} = model
  const from = modelPath(name)
  const localNames = new Set(local.map(child => child.name))
  const deps = [...new Set([node, ...local.map(child => child.node)].flatMap(references))]
    .filter(dep => !localNames.has(dep)).sort()
  const imports = deps.map(dep => {
    const extra = dep === 'Invitation' && (name === 'Requests' || name === 'Relations') ? ', deliveredInvitations' : ''
    return `import { ${dep}Schema${extra} } from '${relativeImport(from, modelPath(dep))}'`
  })
  if (name === 'ReportRequest') imports.push(
    `import { GlobalSeqSchema } from '${relativeImport(from, modelPath('GlobalLine'))}'`)
  if (name === 'CardFaceChange') imports.push(
    `import { FieldChangeSchema } from '${relativeImport(from, modelPath('FieldChange'))}'`)
  const sections = [[marker, "import { z } from 'zod/v3'", ...imports].join('\n')]
  for (const child of local) {
    sections.push(`const ${child.name}Schema = ${renderSchema(child.node, child.name)}`)
  }
  if (name === 'GlobalText') {
    ensure(node.kind === 'string' && node.brand === name && node.minLength !== undefined &&
      node.maxLength !== undefined, name, '全服消息缺少品牌或码点边界')
    sections.push(normalizeGlobalDraft)
  }
  if (name === 'GlobalLine') {
    const seq = node.kind === 'object' && node.fields.get('seq')
    ensure(seq && seq.kind === 'number' && seq.minimum === 1 && seq.maximum === Number.MAX_SAFE_INTEGER &&
      seq.format === 'int64', name, '全服序号必须是正安全整数')
    sections.push(`export const GlobalSeqSchema = ${numberSchema(seq)}.brand<'GlobalSeq'>()
export type GlobalSeq = z.output<typeof GlobalSeqSchema>`)
  }
  const schema = name === 'CardFaceChange' ? 'FieldChangeSchema(CardFaceSchema)' : renderSchema(node, name)
  sections.push(`export const ${name}Schema = ${schema}
export type ${name} = z.output<typeof ${name}Schema>`)
  const extra = extraExports(model)
  if (extra) sections.push(extra)
  return sections.join('\n\n') + '\n'
}

export function emitSchemas(
  http: unknown, frames: unknown, operations: readonly BrowserOperation[]
): ReadonlyMap<string, string> {
  const result = new Map<string, string>()
  const models = reachableModels(http, frames, operations)
  // 四种补丁变更只在 CardPatch 内使用。保留五个具体定义的各自校验器，整卡复用泛型。
  const edits = [...models.values()].filter(model => model.name.startsWith('FieldChange'))
  for (const [name, model] of models) {
    if (edits.includes(model)) continue
    result.set(modelPath(name), emitModel(model, name === 'CardPatch' ? edits : []))
  }
  if (models.has('CardFaceChange')) {
    result.set(modelPath('FieldChange'), `${marker}
import { z } from 'zod/v3'

export type FieldChange<T> = { before: T; after: T }

export function FieldChangeSchema<T, I>(item: z.ZodType<T, z.ZodTypeDef, I>) {
  return z.object({ before: item, after: item }).strict()
}
`)
  }
  // 角色在帧里由常量表达。从有效角色分支提取与站点共用的枚举。
  const server = models.get('ServerFrame')?.node
  if (server?.kind === 'oneOf') {
    const role = server.cases.find(branch => literalTag(branch, 'kind') === 'RoleChanged')
    ensure(role?.kind === 'oneOf', 'ServerFrame', '缺少角色变化分支')
    const values = role.cases.map(branch => String(literalTag(branch, 'role')))
    const name = 'TabRole'
    const node: SchemaNode = {kind: 'enum', values}
    result.set(modelPath(name), emitModel({name, node, service: 'realtime', metadata: {}}))
  }
  return result
}
