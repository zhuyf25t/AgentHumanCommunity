import type { BrowserOperation } from './BrowserOperation'
import type { SchemaNode } from './SchemaNode'
import { callerPath, marker, modelPath, operationsPath, relativeImport } from './outputPaths'
import { ensure, identifier, list, object, readSchema, uniqueStrings } from './readSchema'
import { renderSchema } from './emitSchemas'

function apiPath(raw: string): raw is `/api/v1/${string}` {
  return /^\/api\/v1(?:\/(?:[a-z0-9-]+|\{[a-z][A-Za-z0-9]*\}))+$/.test(raw)
}

export function apiClassName(operationId: string): string {
  ensure(/^[A-Z][A-Za-z0-9]*$/.test(operationId) && !operationId.endsWith('Message'), operationId, '无效操作名')
  return operationId + 'API'
}

function jsonSchema(body: unknown, pointer: string): SchemaNode {
  const media = object(object(body, pointer).content, pointer + '/content')
  const at = pointer + '/content/application~1json'
  ensure(Object.keys(media).length === 1, at, '只接受单一 JSON 媒体类型')
  return readSchema(object(media['application/json'], at).schema, at + '/schema')
}

function readPilotPolicy(operation: unknown, pointer: string): BrowserOperation['pilot'] {
  const op = object(operation, pointer)
  const policy = op['x-pilot']
  ensure(policy === undefined || policy === 'human', pointer + '/x-pilot', '非法操控策略')
  const security = list(op.security === undefined ? [] : op.security, pointer + '/security').map((entry, i) => {
    const at = pointer + '/security/' + i
    const schemes = object(entry, at)
    const [name] = Object.keys(schemes)
    ensure(Object.keys(schemes).length === 1 && (name === 'sessionCookie' || name === 'agentBearer') &&
      list(schemes[name], at).length === 0, at, '非法身份选择')
    return name
  })
  ensure(new Set(security).size === security.length, pointer + '/security', '身份选项重复')
  ensure(op['x-web'] !== true || !security.length || security.includes('sessionCookie'), pointer + '/security', '网页调用缺少会话身份')
  const params = list(op.parameters === undefined ? [] : op.parameters, pointer + '/parameters')
  const pilots = params.map((entry, i) => object(entry, pointer + '/parameters/' + i))
    .filter(entry => entry.in === 'header' && entry.name === 'X-AHC-Pilot')
  const at = pointer + '/parameters/X-AHC-Pilot'
  if (policy !== 'human') {
    ensure(pilots.length === 0, at, '缺少 x-pilot 标记')
    return 'none'
  }
  const [header] = pilots
  ensure(header && pilots.length === 1 && security.includes('sessionCookie'), at, '操控头或人类身份不唯一')
  ensure(header.required === !security.includes('agentBearer'), at, '操控头必填性错误')
  const schema = readSchema(header.schema, at)
  ensure(schema.kind === 'ref' && schema.name === 'PilotLeaseId', at, '必须引用 PilotLeaseId')
  return 'human'
}

function readInputs(op: Record<string, unknown>, pointer: string, path: string, method: string) {
  const parameters: BrowserOperation['parameters'][number][] = []
  const seen = new Set<string>()
  const pathVariables = [...path.matchAll(/\{(\w+)\}/g)].map(match => match[1])
  let csrf = false
  for (const [i, value] of list(op.parameters === undefined ? [] : op.parameters, pointer + '/parameters').entries()) {
    const at = pointer + '/parameters/' + i
    const param = object(value, at)
    const location = param.in
    const name = param.name
    ensure(typeof name === 'string' && !seen.has(name), at, '参数缺名或重复')
    seen.add(name)
    const required = param.required === undefined ? false : param.required
    ensure(typeof required === 'boolean', at + '/required', '必填性必须是布尔值')
    if (location === 'header') {
      if (name === 'X-AHC-Pilot') continue
      const schema = object(param.schema, at + '/schema')
      ensure(name === 'X-AHC-CSRF' && required && schema.type === 'string' &&
        (schema.const === '1' || (Array.isArray(schema.enum) && schema.enum.length === 1 && schema.enum[0] === '1')), at, '防伪头应固定为 1')
      csrf = true
      continue
    }
    identifier(name, at + '/name')
    ensure(location === 'path' || location === 'query', at, '非法参数位置')
    ensure(location !== 'path' || (required && pathVariables.includes(name)), at, '路径参数必须存在且必填')
    const schema = readSchema(param.schema, at + '/schema')
    ensure(['ref', 'number', 'string', 'boolean', 'enum'].includes(schema.kind), at, '不支持复合查询参数')
    parameters.push({location, name, required, schema})
  }
  ensure(csrf === (method !== 'GET'), pointer, '写入请求必须声明固定的防伪头')
  ensure(pathVariables.length === parameters.filter(param => param.location === 'path').length, pointer, '路径参数不完整')
  if (op.requestBody === undefined) return { parameters }
  const at = pointer + '/requestBody'
  ensure(method !== 'GET' && parameters.length === 0 && object(op.requestBody, at).required === true, at, '正文与参数位置冲突')
  const body = jsonSchema(op.requestBody, at)
  ensure(body.kind === 'ref', at, '正文必须引用具名输入')
  return { parameters, body }
}

function readSuccess(value: unknown, pointer: string): BrowserOperation['success'] {
  const responses = object(value, pointer)
  const statuses = Object.keys(responses).filter(key => key !== 'default')
  ensure(statuses.length === 1 && (statuses[0] === '200' || statuses[0] === '204'), pointer, '只允许一个明确的成功状态')
  const error = jsonSchema(responses.default, pointer + '/default')
  ensure(error.kind === 'ref' && error.name === 'CommandError', pointer, '错误必须引用 CommandError')
  if (statuses[0] === '204') {
    ensure(!('content' in object(responses['204'], pointer)), pointer, '204 不允许正文')
    return {status: 204}
  }
  const schema = jsonSchema(responses['200'], pointer + '/200')
  ensure(schema.kind === 'ref' || schema.kind === 'array' && schema.item.kind === 'ref', pointer, '非法响应结构')
  return {status: 200, schema}
}

export function readOperations(http: unknown): readonly BrowserOperation[] {
  const paths = object(object(http, '#').paths, '#/paths')
  const operations: BrowserOperation[] = []
  const seen = new Set<string>()
  for (const [path, routes] of Object.entries(paths)) {
    const location = `#/paths/${path.replaceAll('/', '~1')}`
    ensure(apiPath(path), location, '非法路由')
    for (const [verb, value] of Object.entries(object(routes, location))) {
      const at = location + '/' + verb
      const method = verb.toUpperCase()
      ensure(verb === method.toLowerCase() && (method === 'GET' || method === 'POST' || method === 'PUT'), at, '不支持的 HTTP 方法')
      const op = object(value, at)
      const operationId = identifier(op.operationId, at + '/operationId')
      const className = apiClassName(operationId)
      ensure(!seen.has(className.toLowerCase()), at, '重复操作')
      seen.add(className.toLowerCase())
      const service = identifier(uniqueStrings(op.tags, at + '/tags')[0], at + '/tags/0')
      ensure(typeof op['x-web'] === 'boolean', at + '/x-web', '必须为布尔值')
      const pilot = readPilotPolicy(op, at)
      if (!op['x-web']) continue
      const input = readInputs(op, at, path, method)
      const success = readSuccess(op.responses, at + '/responses')
      const operation = {service, operationId, method, path, pilot, ...input, success} satisfies BrowserOperation
      callerPath(operation)
      operations.push(operation)
    }
  }
  return operations.sort((a, b) => a.operationId < b.operationId ? -1 : 1)
}

function valueType(node: SchemaNode, imports: Set<string>): string {
  if (node.kind === 'ref') {
    imports.add(node.name)
    return node.name
  }
  if (node.kind === 'array') return `readonly ${valueType(node.item, imports)}[]`
  if (node.kind === 'enum') return node.values.map(s => JSON.stringify(s)).join(' | ')
  if (node.brand) {
    imports.add(node.brand)
    return node.brand
  }
  ensure(node.kind === 'number' || node.kind === 'string' || node.kind === 'boolean', node.kind, '不支持匿名复合类型')
  return node.kind
}

export function emitApi(operation: BrowserOperation): string {
  const from = callerPath(operation)
  const refs = new Set<string>()
  const {operationId, pilot, parameters, body, success} = operation
  const response = success.status === 204 ? 'void' : valueType(success.schema, refs)
  const args: string[] = []
  const request = [`operation: '${operationId}'`]
  if (pilot === 'human') {
    refs.add('PilotLeaseId')
    args.push('private readonly lease: PilotLeaseId')
    request.push('lease: this.lease')
  }
  if (body || parameters.length) {
    const input = body ? valueType(body, refs) : '{ ' + parameters.map(({name, required, schema}) => {
      const type = operationId === 'GetGlobalChat' && name === 'after' ? '0 | GlobalSeq' : valueType(schema, refs)
      return `readonly ${name}${required ? '' : '?'}: ${type}`
    }).join('; ') + ' }'
    args.push(`private readonly input: ${input}`)
    request.push('input: this.input')
  }
  const imports = [
    `import type { Outcome } from '${relativeImport(from, 'src/platform/http/Outcome')}'`,
    `import { sendRequest } from '${relativeImport(from, 'src/platform/http/sendRequest')}'`,
    ...[...refs].sort().map(name => `import type { ${name} } from '${relativeImport(from, modelPath(name))}'`)
  ]
  if (operationId === 'GetGlobalChat') imports.push(`import type { GlobalSeq } from '${relativeImport(from, modelPath('GlobalLine'))}'`)
  const constructor = args.length ? `  constructor(\n    ${args.join(',\n    ')}\n  ) {}\n\n` : ''
  return `${marker}
${imports.join('\n')}

// ${operation.method} ${operation.path}
export class ${apiClassName(operationId)} {
${constructor}  send(signal?: AbortSignal): Promise<Outcome<${response}>> {
    return sendRequest({ ${request.join(', ')} }, signal)
  }
}
`
}

function outputSchema(id: string, node: SchemaNode): string {
  if (node.kind !== 'array') return renderSchema(node, id)
  const base = renderSchema(node, id)
  switch (id) {
    case 'GetInbox': return base + '.refine(rows => unique(rows, row => row.conversation))'
    case 'GetNearbyCircles': return base + `.refine(rows => unique(rows, row => row.id) &&
      rows.every(row => row.scene === rows[0]?.scene && row.phase.kind !== 'Dissolved'))`
    case 'GetAsks': return base + `.refine(rows => unique(rows, row => row.id) &&
      rows.every((row, i) => i === 0 || (rows[i - 1]?.askedAt ?? '') <= row.askedAt))`
    case 'GetProposals': return base + '.refine(rows => unique(rows, row => row.id))'
    case 'ListSkins': return base + ".refine(rows => unique(rows, row => row.id) && rows.some(row => row.id === 'default'))"
    default: return base
  }
}

export function emitOperations(operations: readonly BrowserOperation[]): string {
  const imports = new Set<string>()
  function collect(node: SchemaNode): void {
    if (node.kind === 'ref') imports.add(node.name)
    if (node.kind === 'array') collect(node.item)
  }
  const rows = operations.map(({operationId, body, parameters, success, path, method, pilot}) => {
    let input = 'null'
    let output = 'null'
    if (body) {
      collect(body)
      input = renderSchema(body, operationId)
    } else if (parameters.length) {
      const fields = new Map<string, SchemaNode>()
      const required = new Set<string>()
      for (const parameter of parameters) {
        collect(parameter.schema)
        fields.set(parameter.name, parameter.schema)
        if (parameter.required) required.add(parameter.name)
      }
      input = renderSchema({kind: 'object', fields, required}, operationId)
    }
    if (success.status === 200) {
      collect(success.schema)
      output = outputSchema(operationId, success.schema)
    }
    return `  ${operationId}: endpoint('${method}', '${path}', ${input}, ${output}, ${pilot === 'human'})`
  })
  const modules = [...imports].sort().map(name =>
    `import { ${name}Schema } from '${relativeImport(operationsPath, modelPath(name))}'`)
  if (operations.some(op => op.operationId === 'GetGlobalChat')) modules.push(
    `import { GlobalSeqSchema } from '${relativeImport(operationsPath, modelPath('GlobalLine'))}'`)
  return `${marker}
import { z } from 'zod/v3'
${modules.join('\n')}

function unique<T>(rows: readonly T[], key: (row: T) => string): boolean {
  return new Set(rows.map(key)).size === rows.length
}

export type Validator = z.ZodType<unknown, z.ZodTypeDef, unknown>
function endpoint<I extends Validator | null, O extends Validator | null, P extends boolean>(
  method: 'GET' | 'POST' | 'PUT', path: string, input: I, output: O, pilot: P
) {
  return Object.freeze({ method, path, input, output, pilot })
}

// null 分别表示无业务输入和无正文的 204 响应。
export const routes = Object.freeze({
${rows.join(',\n')}
})
`
}
