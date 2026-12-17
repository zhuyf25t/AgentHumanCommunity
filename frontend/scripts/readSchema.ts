import type { SchemaNode } from './SchemaNode'

export type Lookup = (name: string, pointer: string) => SchemaNode

export function ensure(ok: unknown, pointer: string, reason: string): asserts ok {
  if (!ok) throw new TypeError(`${pointer} — ${reason}`)
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function object(raw: unknown, pointer: string): Record<string, unknown> {
  ensure(record(raw), pointer, '预期对象')
  return raw
}

export function list(raw: unknown, pointer: string): readonly unknown[] {
  ensure(Array.isArray(raw), pointer, '预期数组')
  return raw
}

export function identifier(raw: unknown, pointer: string): string {
  ensure(typeof raw === 'string' && /^[A-Za-z][A-Za-z0-9_]*$/.test(raw) &&
    !['constructor', 'prototype', 'toString', 'valueOf'].includes(raw), pointer, '标识符无效')
  return raw
}

export function uniqueStrings(raw: unknown, pointer: string): string[] {
  const seen = new Set<string>()
  return list(raw, pointer).map((value, i) => {
    ensure(typeof value === 'string' && value.length > 0 && !seen.has(value), `${pointer}/${i}`, '预期非空且不重复的字符串')
    seen.add(value)
    return value
  })
}

export function refName(value: unknown, pointer: string): string {
  const prefix = pointer.startsWith('#/$defs/') ? '#/$defs/' :
    pointer.startsWith('#/components/') || pointer.startsWith('#/paths/') ? '#/components/schemas/' : '#/'
  ensure(typeof value === 'string' && value.startsWith(prefix), pointer, '只接受同一文档中的组件引用')
  const component = value.match(/^#\/(?:components\/schemas|\$defs)\/([^/]+)$/)?.[1]
  ensure(component !== undefined, pointer, '引用必须直接指向具名组件')
  let decoded: string
  try { decoded = decodeURIComponent(component) } catch { throw new TypeError(pointer + ' 非法的引用转义') }
  return identifier(decoded.replaceAll('~1', '/').replaceAll('~0', '~'), pointer)
}

function keys(item: Record<string, unknown>, pointer: string, supported: string): void {
  const allowed = new Set(['title', 'description', 'examples', 'example', 'deprecated', 'default', 'x-service', 'x-http-status', ...supported.split(' ')])
  for (const key of Object.keys(item)) {
    ensure(allowed.has(key), `${pointer}/${key}`, '不支持的约束')
  }
}

function bound(value: unknown, pointer: string, length = false): number {
  ensure(typeof value === 'number' && Number.isFinite(value), pointer, '预期有限数')
  if (length) ensure(Number.isSafeInteger(value) && value >= 0, pointer, '预期非负整数')
  return value
}

function range(min: number | undefined, max: number | undefined, pointer: string): void {
  ensure(min === undefined || max === undefined || min <= max, pointer, '上下界矛盾')
}

export function literalTag(node: SchemaNode, tag: string): string | boolean | undefined {
  if (node.kind === 'oneOf') {
    const first = node.cases[0]
    if (first === undefined) return undefined
    const value = literalTag(first, tag)
    return node.cases.every(branch => literalTag(branch, tag) === value) ? value : undefined
  }
  if (node.kind !== 'object' || !node.required.has(tag)) return undefined
  const field = node.fields.get(tag)
  return field?.kind === 'literal' ? field.value : undefined
}

function disjoint(a: SchemaNode, b: SchemaNode): boolean {
  if (a.kind === 'oneOf') return a.cases.every(node => disjoint(node, b))
  if (b.kind === 'oneOf') return b.cases.every(node => disjoint(a, node))
  if (a.kind !== 'object' || b.kind !== 'object') return false
  for (const field of a.required) {
    if (!b.fields.has(field)) return true
    const x = literalTag(a, field)
    const y = literalTag(b, field)
    if (x !== undefined && y !== undefined && x !== y) return true
  }
  return [...b.required].some(field => !a.fields.has(field))
}

function unionTag(cases: readonly SchemaNode[], pointer: string): 'kind' | 'role' | undefined {
  for (const tag of ['kind', 'role']) {
    const values = cases.map(node => literalTag(node, tag))
    if (values.every(value => typeof value === 'string') && new Set(values).size === cases.length) {
      return tag === 'kind' ? 'kind' : 'role'
    }
  }
  for (const [i, node] of cases.entries()) {
    for (const other of cases.slice(0, i)) {
      ensure(disjoint(node, other), `${pointer}/oneOf/${i}`, '分支可能重叠，不能安全生成联合')
    }
  }
  return undefined
}

function readUnion(item: Record<string, unknown>, pointer: string, lookup?: Lookup): SchemaNode {
  keys(item, pointer, 'oneOf discriminator')
  const raw = list(item.oneOf, pointer + '/oneOf')
  ensure(raw.length > 0, pointer + '/oneOf', '联合不能为空')
  const cases = raw.map((branch, i) => {
    const location = `${pointer}/oneOf/${i}`
    const node = readSchema(branch, location, lookup)
    if (node.kind !== 'ref') return node
    ensure(lookup, location, '联合分支引用需要提供定义')
    return lookup(node.name, location)
  })
  const tag = unionTag(cases, pointer)
  if (item.discriminator !== undefined) {
    const at = pointer + '/discriminator'
    const discriminator = object(item.discriminator, at)
    ensure(tag && tag === discriminator.propertyName, at, '判别字段不匹配')
    if (discriminator.mapping !== undefined) {
      const mapping = object(discriminator.mapping, at + '/mapping')
      ensure(Object.keys(mapping).length === cases.length, at, '判别映射数量不匹配')
      cases.forEach((node, index) => {
        const value = literalTag(node, tag)
        const ref = object(raw[index], at).$ref
        ensure(typeof value === 'string' && typeof ref === 'string' && mapping[value] === ref, at, '判别映射与分支常量不匹配')
      })
    }
  }
  if (tag === 'role') {
    const roles = cases.map(branch => literalTag(branch, tag))
    const [first] = cases
    ensure(first, pointer, '帧分支为空')
    const frame = literalTag(first, 'kind')
    ensure((frame === 'Welcome' || frame === 'RoleChanged') &&
      roles.length === 3 && ['Pilot', 'Monitor', 'Occupied'].every(value => roles.includes(value)), pointer, '帧角色不完整')
    for (const branch of cases) {
      const role = literalTag(branch, 'role')
      const at = `${pointer}/${frame}/${role}`
      ensure(branch.kind === 'object' && literalTag(branch, 'kind') === frame, at, '帧类型不匹配')
      const lease = branch.fields.get('lease')
      ensure(role === 'Pilot' ? lease?.kind === 'ref' && lease.name === 'PilotLeaseId' && branch.required.has('lease')
        : lease === undefined, at + '/lease', '仅 Pilot 必须持有凭证')
      ensure(!branch.fields.has('grant'), at, '禁止输出内部授权')
      const supported = new Set(['kind', 'role', ...(frame === 'Welcome' ? ['info', 'gate'] : []),
        ...(role === 'Pilot' ? ['lease'] : [])])
      ensure(branch.fields.size === supported.size && [...branch.fields.keys()].every(k => supported.has(k)), at, '角色存在未声明字段')
      if (frame === 'Welcome') {
        const info = branch.fields.get('info')
        const gate = branch.fields.get('gate')
        ensure(branch.required.has('info') && branch.required.has('gate') &&
          info?.kind === 'ref' && info.name === 'WorldInfo' && gate?.kind === 'ref' && gate.name === 'AgentGate', at, '欢迎消息字段错误')
      }
    }
  }
  return { kind: 'oneOf', ...(tag && {tag}), cases }
}

export function readSchema(raw: unknown, pointer: string, lookup?: Lookup): SchemaNode {
  const item = object(raw, pointer)
  if ('$ref' in item) {
    keys(item, pointer, '$ref')
    return { kind: 'ref', name: refName(item.$ref, pointer + '/$ref') }
  }
  if ('oneOf' in item) return readUnion(item, pointer, lookup)
  if ('const' in item) {
    keys(item, pointer, 'type const')
    const value = item.const
    ensure((typeof value === 'boolean' || typeof value === 'string') &&
      (!('type' in item) || item.type === typeof value), pointer, '常量类型不匹配')
    return {kind: 'literal', value}
  }
  if ('enum' in item) {
    keys(item, pointer, 'type enum')
    const values = uniqueStrings(item.enum, pointer + '/enum')
    ensure(item.type === 'string' && values.length > 0, pointer, '预期非空字符串枚举')
    return {kind: 'enum', values}
  }
  const brand = item['x-brand'] === undefined ? {} : {brand: identifier(item['x-brand'], pointer + '/x-brand')}
  const numberAt = (key: string, size = false) => bound(item[key], pointer + '/' + key, size)
  switch (item.type) {
    case 'string': {
      keys(item, pointer, 'type format x-brand minLength maxLength x-utf16-min x-utf16-max pattern')
      const format = item.format === undefined ? 'text' : item.format
      ensure(format === 'text' || format === 'password' || format === 'date-time' || format === 'uuid', pointer + '/format', '不支持的格式')
      const node: SchemaNode = {kind: 'string', format, ...brand}
      if ('minLength' in item) node.minLength = numberAt('minLength', true)
      if ('maxLength' in item) node.maxLength = numberAt('maxLength', true)
      if ('x-utf16-min' in item) node.utf16Min = numberAt('x-utf16-min', true)
      if ('x-utf16-max' in item) node.utf16Max = numberAt('x-utf16-max', true)
      range(node.minLength, node.maxLength, pointer)
      range(node.utf16Min, node.utf16Max, pointer)
      range(node.minLength, node.utf16Max, pointer)
      if (node.maxLength !== undefined) range(node.utf16Min, node.maxLength * 2, pointer)
      if ('pattern' in item) {
        ensure(typeof item.pattern === 'string', pointer + '/pattern', '预期正则表达式')
        try { new RegExp(item.pattern, 'u') } catch { throw new TypeError(pointer + '/pattern 正则表达式无效') }
        node.pattern = item.pattern
      }
      return node
    }
    case 'integer':
    case 'number': {
      keys(item, pointer, 'type format x-brand minimum maximum exclusiveMinimum')
      const format = item.format
      ensure(format === 'int32' || format === 'int64' || format === 'double', pointer + '/format', '数值必须标明精度')
      ensure((item.type === 'integer') === (format !== 'double'), pointer, '数值精度与类型不符')
      const node: SchemaNode = {kind: 'number', format, ...brand}
      if ('minimum' in item) node.minimum = numberAt('minimum')
      if ('maximum' in item) node.maximum = numberAt('maximum')
      if ('exclusiveMinimum' in item) node.exclusiveMinimum = numberAt('exclusiveMinimum')
      const upper = node.maximum ?? Number.MAX_VALUE
      range(node.minimum, upper, pointer)
      ensure(node.exclusiveMinimum === undefined || node.exclusiveMinimum < upper, pointer, '严格下界与上界冲突')
      if (format !== 'double') {
        const min = format === 'int32' ? -2147483648 : Number.MIN_SAFE_INTEGER
        const max = format === 'int32' ? 2147483647 : Number.MAX_SAFE_INTEGER
        for (const value of [node.minimum, node.maximum, node.exclusiveMinimum]) {
          ensure(value === undefined || (Number.isSafeInteger(value) && value >= min && value <= max), pointer, '整数边界超出可表示范围')
        }
        ensure(node.exclusiveMinimum === undefined || node.exclusiveMinimum < max, pointer, '整数区间为空')
      }
      return node
    }
    case 'boolean':
      keys(item, pointer, 'type')
      return {kind: 'boolean'}
    case 'array': {
      keys(item, pointer, 'type minItems maxItems items')
      const node: SchemaNode = {kind: 'array', item: readSchema(item.items, pointer + '/items', lookup)}
      if ('minItems' in item) node.minItems = numberAt('minItems', true)
      if ('maxItems' in item) node.maxItems = numberAt('maxItems', true)
      range(node.minItems, node.maxItems, pointer)
      return node
    }
    case 'object': {
      keys(item, pointer, 'type properties additionalProperties required x-brand')
      ensure(item.additionalProperties === false, pointer, '对象必须禁止额外字段')
      const fields = new Map<string, SchemaNode>()
      const props = object(item.properties, pointer + '/properties')
      for (const key of Object.keys(props).sort()) {
        const at = pointer + '/properties/' + key
        fields.set(identifier(key, at), readSchema(props[key], at, lookup))
      }
      const required = new Set(item.required === undefined ? [] : uniqueStrings(item.required, pointer + '/required'))
      for (const key of required) ensure(fields.has(key), pointer + '/required/' + key, '未定义的必填属性')
      return {kind: 'object', fields, required, ...brand}
    }
    default:
      throw new TypeError(pointer + '/type 未知的类型')
  }
}

export function readWebSchemaRoots(http: unknown): readonly string[] {
  const doc = object(http, '#')
  const at = '#/x-web-schema-roots'
  const names = uniqueStrings(doc['x-web-schema-roots'], at)
  ensure(names.length > 0, at, '额外模型列表为空')
  const prefix = '#/components/schemas/'
  const definitions = object(object(doc.components, '#/components').schemas, prefix)
  const visited = new Set<string>()
  function visit(value: unknown, pointer: string): void {
    if (Array.isArray(value)) value.forEach((entry, index) => visit(entry, pointer + '/' + index))
    else if (record(value)) {
      if ('$ref' in value) visitName(refName(value.$ref, pointer), pointer + '/$ref')
      for (const [key, child] of Object.entries(value)) visit(child, pointer + '/' + key)
    }
  }
  function visitName(name: string, pointer: string): void {
    ensure(Object.hasOwn(definitions, name), pointer, `找不到组件 ${name}`)
    if (visited.has(name)) return
    visited.add(name)
    visit(definitions[name], prefix + name)
  }
  names.forEach((name, i) => visitName(identifier(name, at + '/' + i), at + '/' + i))
  return names
}
