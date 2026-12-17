import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { readOperations } from '../../scripts/emitApi'
import { generateApis, syncGenerated } from '../../scripts/generateApis'
import { modelPath } from '../../scripts/outputPaths'
import { object, uniqueStrings } from '../../scripts/readSchema'

const load = (filename: string): Record<string, unknown> => {
  const data: unknown = JSON.parse(readFileSync(new URL('../../../contract/' + filename, import.meta.url), 'utf8'))
  return object(data, filename)
}
const http = load('openapi.json')
const frames = load('ws-frames.schema.json')
const frontend = fileURLToPath(new URL('../../', import.meta.url))

function at(value: unknown, ...path: string[]) {
  let branch = object(value, '#')
  for (const key of path) branch = object(branch[key], key)
  return branch
}

it('同一导出在两次离线生成及磁盘内容间保持一致', {timeout: 60_000}, async () => {
  const files = generateApis(http, frames)
  expect([...generateApis(http, frames)]).toEqual([...files])
  expect(await syncGenerated(frontend, files, true)).toEqual([])
  expect(Object.keys(at(http, 'paths'))).toHaveLength(67)
  expect(Object.values(at(http, 'paths')).flatMap(group => Object.keys(object(group, 'path')))).toHaveLength(69)
  expect([...files.keys()].filter(name => name.endsWith('API.ts'))).toHaveLength(62)
  expect([...files.keys()].filter(name => name.includes('/objects/'))).toHaveLength(148)
  const pilot = readOperations(http).filter(op => op.pilot === 'human').map(op => op.operationId)
  expect(pilot).toEqual(['EnterWorld', 'LeaveWorld', 'MoveTo', 'Repel', 'Teleport', 'UsePortal'])
  expect(files.has(modelPath('ArtIndex'))).toBe(true)
  expect(files.has(modelPath('PortalBrief'))).toBe(true)
  expect(files.has(modelPath('PilotLeaseId'))).toBe(true)
  expect([...files.keys()].some(name => name.includes('sendRequest'))).toBe(false)
})

it('仅调整网页公开范围时检查可以定位已有调用和索引的差异', {timeout: 60_000}, async () => {
  const changed = structuredClone(http)
  at(changed, 'paths', '/api/v1/lan/info', 'get')['x-web'] = false
  const diffs = await syncGenerated(frontend, generateApis(changed, frames), true)
  expect(diffs).toContain('残留 src/apis/system/GetLanInfoAPI.ts')
  expect(diffs).toContain('变动 src/platform/http/operations.ts')
  expect(diffs.some(path => path.includes('sendRequest'))).toBe(false)
})

it('共用模型、品牌、分支和错误映射被篡改时在写入前拒绝', () => {
  const optional = structuredClone(frames)
  const message = at(optional, '$defs', 'Message')
  message.required = uniqueStrings(message.required, 'Message').filter(key => key !== 'flags')
  expect(() => generateApis(http, optional)).toThrow(/Message/)
  const wrongRoot = structuredClone(http)
  at(wrongRoot, 'components', 'schemas', 'ArtIndex', 'properties', 'release').$ref = '#/components/schemas/WorldRevision'
  expect(() => generateApis(wrongRoot, frames)).toThrow(/ArtIndex/)
  const wrongType = structuredClone(http)
  at(wrongType, 'components', 'schemas', 'PilotLeaseId')['x-brand'] = 'AccountId'
  expect(() => generateApis(wrongType, frames)).toThrow(/PilotLeaseId/)
  const missingBrand = structuredClone(http)
  delete at(missingBrand, 'components', 'schemas', 'Password')['x-brand']
  expect(() => generateApis(missingBrand, frames)).toThrow(/Password\/x-brand/)
  const wrongStatus = structuredClone(http)
  delete at(wrongStatus, 'components', 'schemas', 'CommandError', 'x-http-status').Conflict
  expect(() => generateApis(wrongStatus, frames)).toThrow(/CommandError/)
  const wrongField = structuredClone(http)
  at(wrongField, 'components', 'schemas', 'FieldChangeListInterestTag', 'properties', 'before', 'items').$ref =
    '#/components/schemas/DisplayName'
  expect(() => generateApis(wrongField, frames)).toThrow(/FieldChangeListInterestTag/)
})
