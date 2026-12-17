import { isDeepStrictEqual } from 'node:util'
import type { BrowserOperation } from './BrowserOperation'
import type { SchemaNode } from './SchemaNode'
import { objectPath } from './outputPaths'
import { ensure, identifier, list, literalTag, object, readSchema, readWebSchemaRoots, refName } from './readSchema'

export type Model = {
  readonly name: string
  readonly service: string
  readonly node: SchemaNode
  readonly metadata: Record<string, unknown>
}

export function references(node: SchemaNode): string[] {
  switch (node.kind) {
    case 'ref': return [node.name]
    case 'array': return references(node.item)
    case 'object': return [...node.fields.values()].flatMap(references)
    case 'oneOf': return node.cases.flatMap(references)
    default: return []
  }
}

const fieldChanges = new Map([
  ['FieldChangeDisplayName', 'DisplayName'],
  ['FieldChangeCardBio', 'CardBio'],
  ['FieldChangeListInterestTag', 'InterestTag'],
  ['FieldChangeOptionCardAbout', 'CardAbout'],
  ['CardFaceChange', 'CardFace']
])

function checkEdit(node: SchemaNode, name: string, pointer: string): void {
  const target = fieldChanges.get(name)
  if (!target) return
  ensure(node.kind === 'object' && node.fields.size === 2, pointer, '字段变更必须具有两端')
  for (const key of ['before', 'after']) {
    const field = node.fields.get(key)
    const value = field?.kind === 'array' ? field.item : field
    ensure(value?.kind === 'ref' && value.name === target &&
      (field?.kind === 'array') === (target === 'InterestTag') &&
      node.required.has(key) === (target !== 'CardAbout'), pointer + '/properties/' + key, '变更类型与字段不匹配')
  }
}

function checkReferences(raw: unknown, pointer: string, definitions: Record<string, unknown>): void {
  if (Array.isArray(raw)) {
    raw.forEach((value, i) => checkReferences(value, pointer + '/' + i, definitions))
  } else if (typeof raw === 'object' && raw !== null) {
    for (const [key, value] of Object.entries(object(raw, pointer))) {
      const at = pointer + '/' + key
      if (key === '$ref') {
        const name = refName(value, at)
        ensure(Object.hasOwn(definitions, name), at, `找不到组件 ${name}`)
      } else if (key !== 'examples' && key !== 'example' && key !== 'default') {
        checkReferences(value, at, definitions)
      }
    }
  }
}

function checkFrame(name: string, node: SchemaNode, at: string): void {
  const expected = name === 'ClientFrame' ? ['Walk', 'StopWalk', 'TakeOver']
    : ['Welcome', 'Roster', 'Status', 'GateChanged', 'RoleChanged', 'CampusChanged', 'Relay']
  ensure(node.kind === 'oneOf' && node.tag === 'kind' && node.cases.length === expected.length, at, '双向帧分支不完整')
  for (const branch of node.cases) {
    const tag = literalTag(branch, 'kind')
    ensure(typeof tag === 'string' && expected.includes(tag), at, '未知帧类型')
    if (tag === 'Welcome' || tag === 'RoleChanged') {
      ensure(branch.kind === 'oneOf' && branch.tag === 'role', at + '/' + tag, '应按角色区分授权')
    } else if (tag === 'Status') {
      ensure(branch.kind === 'object', at + '/Status', '状态帧结构无效')
      const seq = branch.fields.get('resolvedThrough')
      ensure(!branch.required.has('resolvedThrough') && seq?.kind === 'ref' && seq.name === 'WalkSeq', at + '/Status/resolvedThrough', '必须为可省略的 WalkSeq')
    }
  }
}

function definitionReader(definitions: Record<string, unknown>, prefix: string) {
  const active = new Set<string>()
  const cache = new Map<string, Model>()
  function read(name: string, source: string): Model {
    const found = cache.get(name)
    if (found) return found
    const at = prefix + name
    ensure(Object.hasOwn(definitions, name), source, `找不到组件 ${name}`)
    ensure(!active.has(name), source, `循环引用 ${name}`)
    active.add(name)
    const metadata = object(definitions[name], at)
    const service = identifier(metadata['x-service'], at + '/x-service')
    const node = readSchema(metadata, at, (branch, pointer) => read(branch, pointer).node)
    if (node.kind === 'number' || node.kind === 'string') {
      ensure(node.brand === name, at + '/x-brand', '命名标量必须保留本身的品牌')
    }
    ensure(!node.brand || node.brand === name, at + '/x-brand', '命名组件与品牌不一致')
    checkEdit(node, name, at)
    if (name === 'ArtIndex') {
      const release = node.kind === 'object' && node.fields.get('release')
      ensure(release && release.kind === 'ref' && release.name === 'ReleaseId', at + '/properties/release', '必须引用 ReleaseId')
    }
    if (name === 'ClientFrame' || name === 'ServerFrame') checkFrame(name, node, at)
    if (name === 'Message') {
      const seq = node.kind === 'object' && node.fields.get('seq')
      ensure(seq && seq.kind === 'number' && seq.brand === 'MessageSeq' && seq.format === 'int64' &&
        seq.minimum === 1 && seq.maximum === Number.MAX_SAFE_INTEGER, at + '/properties/seq', '已发布消息必须使用正安全序号')
    }
    if (name === 'MessageSeq' || name === 'WalkSeq') {
      ensure(node.kind === 'number' && node.brand === name && node.format === 'int64' &&
        node.minimum === (name === 'MessageSeq' ? 0 : 1) && node.maximum === Number.MAX_SAFE_INTEGER, at, '序号约束缺失')
    }
    const model = {name, service, metadata, node}
    cache.set(name, model)
    active.delete(name)
    return model
  }
  return read
}

function checkBrands(node: SchemaNode, models: ReadonlyMap<string, Model>, at: string): void {
  if (node.brand) {
    const definition = models.get(node.brand)
    ensure(definition?.node.brand === node.brand && definition.node.kind === node.kind, at, `未知或错误品牌 ${node.brand}`)
  }
  if (node.kind === 'array') checkBrands(node.item, models, at + '/items')
  if (node.kind === 'object') for (const [key, field] of node.fields) checkBrands(field, models, at + '/properties/' + key)
  if (node.kind === 'oneOf') node.cases.forEach((item, i) => checkBrands(item, models, at + '/oneOf/' + i))
}

export function reachableModels(http: unknown, frames: unknown, operations: readonly BrowserOperation[]): ReadonlyMap<string, Model> {
  const openapi = object(http, '#')
  const ws = object(frames, '#')
  const schemas = object(object(openapi.components, '#/components').schemas, '#/components/schemas')
  const defs = object(ws.$defs, '#/$defs')
  const extra = readWebSchemaRoots(http)
  checkReferences(schemas, '#/components/schemas', schemas)
  checkReferences(openapi.paths, '#/paths', schemas)
  checkReferences(defs, '#/$defs', defs)
  const rootFrames = list(ws.oneOf, '#/oneOf').map((item, index) => {
    const at = '#/oneOf/' + index
    const ref = object(item, at).$ref
    ensure(typeof ref === 'string' && ref.startsWith('#/$defs/'), at, '双向帧根必须是本地引用')
    return refName(ref, at)
  })
  ensure(rootFrames.sort().join(',') === 'ClientFrame,ServerFrame', '#/oneOf', '缺少双向帧根')
  const httpModel = definitionReader(schemas, '#/components/schemas/')
  const frameModel = definitionReader(defs, '#/$defs/')
  for (const name of Object.keys(defs)) {
    if (!Object.hasOwn(schemas, name)) continue
    const at = '#/$defs/' + name
    const a = httpModel(name, at)
    const b = frameModel(name, at)
    ensure(a.service === b.service && isDeepStrictEqual(a.node, b.node), at, 'HTTP 与实时帧的定义不一致')
  }

  const models = new Map<string, Model>()
  const pending = new Set<string>()
  function collect(name: string, source: string, read: typeof httpModel): void {
    if (models.has(name)) return
    ensure(!pending.has(name), source, `循环引用 ${name}`)
    pending.add(name)
    const model = read(name, source)
    objectPath(model.service, name)
    for (const dep of references(model.node)) collect(dep, name, read)
    models.set(name, model)
    pending.delete(name)
  }
  for (const op of operations) {
    const roots = op.parameters.map(param => param.schema)
    if (op.body) roots.push(op.body)
    if (op.success.status === 200) roots.push(op.success.schema)
    if (op.pilot === 'human') collect('PilotLeaseId', op.operationId, httpModel)
    for (const dep of roots.flatMap(references)) collect(dep, op.operationId, httpModel)
  }
  collect('CommandError', '#/paths', httpModel)
  for (const name of extra) collect(name, '#/x-web-schema-roots', httpModel)
  for (const name of rootFrames) collect(name, '#/oneOf', frameModel)
  for (const [name, model] of models) checkBrands(model.node, models, name)
  return models
}
