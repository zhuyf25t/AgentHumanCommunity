import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { emitApi, readOperations } from '../../scripts/emitApi'
import { renderSchema } from '../../scripts/emitSchemas'
import { syncGenerated } from '../../scripts/generateApis'
import { marker, modelPath, operationsPath, validatePaths } from '../../scripts/outputPaths'
import { readSchema, readWebSchemaRoots } from '../../scripts/readSchema'

const ref = (name: string) => ({$ref: '#/components/schemas/' + name})
const literal = (value: string) => ({type: 'string', const: value})
const shape = (properties: Record<string, unknown>, required = Object.keys(properties)) =>
  ({type: 'object', properties, required, additionalProperties: false})
const json = (name: string) => ({content: {'application/json': {schema: ref(name)}}})
const csrf = {name: 'X-AHC-CSRF', in: 'header', required: true, schema: literal('1')}
const pilot = {name: 'X-AHC-Pilot', in: 'header', required: false, schema: ref('PilotLeaseId')}
const portal = {
  operationId: 'UsePortal', tags: ['world'], 'x-web': true, 'x-pilot': 'human',
  security: [{sessionCookie: []}, {agentBearer: []}], parameters: [csrf, pilot],
  requestBody: {...json('UsePortalRequest'), required: true},
  responses: {'200': json('SelfStatus'), default: json('CommandError')}
}
const document = (post: unknown) => ({paths: {'/api/v1/world/portal': {post}}})

describe('读取面向浏览器的契约', () => {
  it('同时检查操控标记、凭证类型和身份，不允许凭证变成业务属性', () => {
    const [operation] = readOperations(document(portal))
    if (!operation) throw new Error('缺少过门接口')
    const source = emitApi(operation)
    expect(source).toContain('private readonly lease: PilotLeaseId,')
    expect(source).toContain('private readonly input: UsePortalRequest')
    expect(source).toContain("operation: 'UsePortal', lease: this.lease, input: this.input")
    for (const parameters of [
      [csrf], [csrf, pilot, pilot], [csrf, {...pilot, required: true}],
      [csrf, {...pilot, schema: {type: 'string'}}], [pilot]
    ]) expect(() => readOperations(document({...portal, parameters}))).toThrow()
    expect(() => readOperations(document({...portal, 'x-web': 'false'}))).toThrow(/x-web/)
    expect(() => readOperations(document({...portal, security: [{agentBearer: []}]}))).toThrow(/security/)
    expect(readOperations(document({...portal, 'x-web': false}))).toHaveLength(0)
  })

  it('按服务标签确定输出，不从 URL 或构造器名取值', () => {
    const get = {
      operationId: 'GetLanInfo', tags: ['system'], 'x-web': true,
      responses: {'200': json('LanInfo'), default: json('CommandError')}
    }
    const [operation] = readOperations({paths: {'/api/v1/lan/info': {get}}})
    if (!operation) throw new Error('缺少局域网接口')
    const source = emitApi(operation)
    expect(source).toContain("from '../../objects/system/apiTypes/LanInfo'")
    expect(source).not.toContain('constructor')
    expect(source).not.toContain('lease')
  })

  it('严格拒绝无法无损实现的字段约束并标明位置', () => {
    for (const value of [
      {type: 'integer', format: 'int32', minimum: '1'},
      {type: 'number', format: 'double', exclusiveMinimum: Infinity},
      {type: 'string', 'x-utf16-min': 4, 'x-utf16-max': 2},
      {type: 'array'}, {type: 'string', pattern: '['},
      {type: 'string', nullable: true}, {type: 'string', enum: ['x', 'x']},
      {$ref: 'https://example.invalid/model'}, {$ref: '#/$defs/WalkSeq'},
      {...ref('Tile'), maxLength: 10}
    ]) expect(() => readSchema(shape({x: value}), '#/components/schemas/Tile')).toThrow(/Tile\/properties\/x/)
    expect(() => readSchema(shape({}, ['x']), 'Tile')).toThrow(/required\/x/)
    const seq = readSchema({type: 'integer', format: 'int64', minimum: 0, 'x-brand': 'MessageSeq'}, 'MessageSeq')
    expect(renderSchema(seq, 'MessageSeq')).toContain('.int().min(0).max(9007199254740991)')
  })

  it('保留额外入口的依赖路径，拒绝重复、空列表以及悬空引用', () => {
    const components = {schemas: {ArtIndex: shape({release: ref('ReleaseId')}), ReleaseId: {type: 'string'}}}
    const doc = (names: string[]) => ({components, 'x-web-schema-roots': names})
    expect(readWebSchemaRoots(doc(['ArtIndex', 'ReleaseId']))).toEqual(['ArtIndex', 'ReleaseId'])
    expect(() => readWebSchemaRoots(doc(['ArtIndex', 'ArtIndex']))).toThrow(/roots\/1/)
    expect(() => readWebSchemaRoots(doc([]))).toThrow(/roots/)
    expect(() => readWebSchemaRoots({...doc(['ArtIndex']), components: {schemas: {ArtIndex: components.schemas.ArtIndex}}})).toThrow(/release/)
  })

  it('判别字段为同一个 kind 时仍逐一核对角色和 lease', () => {
    const role = (name: string) => ({kind: literal('RoleChanged'), role: literal(name)})
    const lease = ref('PilotLeaseId')
    const monitor = shape(role('Monitor'))
    const occupied = shape(role('Occupied'))
    const valid = shape({...role('Pilot'), lease})
    const read = (...oneOf: unknown[]) => readSchema({oneOf}, 'RoleChanged')
    expect(read(valid, monitor, occupied)).toMatchObject({kind: 'oneOf', tag: 'role'})
    expect(() => read(valid, monitor, monitor)).toThrow()
    expect(() => read(shape(role('Pilot')), monitor, occupied)).toThrow(/Pilot\/lease/)
    expect(() => read(valid, monitor, shape({...role('Occupied'), lease}))).toThrow(/Occupied\/lease/)
    expect(() => read(shape({x: literal('x')}), shape({x: literal('x'), y: literal('y')}, ['x']))).toThrow(/重叠/)
  })
})

it('检查只读，生成只更新所有权明确的文件，残留调用会被移除', {timeout: 60_000}, async () => {
  const root = await mkdtemp(join(tmpdir(), 'ahc-generator-'))
  const tile = modelPath('Tile')
  const caller = 'src/apis/world/UsePortalAPI.ts'
  const source = marker + '\nexport const version = 1\n'
  const files = new Map([[operationsPath, source], [caller, source], [tile, source]])
  try {
    await syncGenerated(root, files, false)
    expect(await syncGenerated(root, files, true)).toEqual([])
    const hand = join(root, 'src/system/api/sendRequest.ts')
    await writeFile(hand, 'export function sendRequest() {}')
    const changed = new Map([[operationsPath, source + '\n'], [modelPath('WalkSeq'), source], [tile, source]])
    expect(await syncGenerated(root, changed, true)).toEqual([
      '变动 ' + operationsPath, '缺失 ' + modelPath('WalkSeq'), '残留 ' + caller
    ])
    expect(await syncGenerated(root, files, true)).toEqual([])
    await syncGenerated(root, changed, false)
    expect(await syncGenerated(root, changed, true)).toEqual([])
    expect(await readFile(hand, 'utf8')).toBe('export function sendRequest() {}')
    await writeFile(join(root, tile), 'export const value = 2')
    await expect(syncGenerated(root, files, false)).rejects.toThrow(/手写/)
    expect(() => validatePaths([tile, tile.toLowerCase()])).toThrow(/冲突/)
    expect(() => validatePaths(['src/apis/world/../Tile.ts'])).toThrow()
  } finally {
    await rm(root, {recursive: true, force: true})
  }
})
