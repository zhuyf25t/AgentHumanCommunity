import { routeFor, type BrowserRequest } from './BrowserRequest'
import { PilotLeaseIdSchema } from '../../apis/realtime/objects/PilotLeaseId'

// 只读取操作编号及本次输入。请求方法、路径与头由协议定义。
export function createRequest(input: BrowserRequest, signal: AbortSignal): Request {
  const { operation } = input
  const route = routeFor(operation)
  if (!Object.hasOwn(input, 'operation') ||
      Object.keys(input).some(key => !['operation', 'input', 'lease'].includes(key)) ||
      Object.hasOwn(input, 'lease') !== route.pilot ||
      Object.hasOwn(input, 'input') !== (route.input !== null)) {
    throw new TypeError('请求字段不符合操作约定')
  }

  const headers = new Headers({ Accept: 'application/json' })
  const { method } = route
  if (method !== 'GET') headers.set('X-AHC-CSRF', '1')
  if (route.pilot) headers.set('X-AHC-Pilot', PilotLeaseIdSchema.parse(input.lease))
  let path = route.path
  const query = new URLSearchParams()
  let body: string | undefined
  if (route.input !== null) {
    const business = route.input.parse(input.input)
    if (method !== 'GET') {
      headers.set('Content-Type', 'application/json')
      body = JSON.stringify(business)
    } else if (operation === 'GetCard') {
      if (!('accountId' in business)) throw new TypeError('缺少目标账号')
      path = path.replace('{accountId}', encodeURIComponent(business.accountId))
    } else {
      for (const [key, value] of Object.entries(business)) {
        if (value === undefined) continue
        if (typeof value !== 'number' && typeof value !== 'string') {
          throw new TypeError('查询字段必须是数字或字符串')
        }
        query.set(key, String(value))
      }
    }
  }

  const url = new URL(path, location.origin)
  if (url.origin !== location.origin || !path.startsWith('/api/v1/') ||
      url.pathname !== path || url.search || url.hash) {
    throw new TypeError('接口路径无效')
  }
  url.search = query.toString()
  return new Request(url, {
    method, headers, signal, mode: 'same-origin', credentials: 'same-origin',
    redirect: 'error', cache: 'no-store',
    ...(body === undefined ? {} : { body })
  })
}
