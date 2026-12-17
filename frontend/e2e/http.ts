import { expect, type BrowserContext, type Page } from '@playwright/test'
import { randomBytes, randomUUID } from 'node:crypto'
import { RegisterRequestSchema } from '../src/apis/identity/objects/apiTypes/RegisterRequest'
import { responseFor, routeFor, type BrowserRequest, type SuccessFor } from '../src/platform/http/BrowserRequest'
import { parseStrictJson } from '../src/platform/http/parseStrictJson'
import { base } from './local'

export function credentials() {
  const handle = 'tp' + randomBytes(6).toString('hex')
  return RegisterRequestSchema.parse({ email: handle + '@example.invalid', handle, password: randomUUID() })
}

// 走与网页相同的来源和 Cookie。Playwright 请求不跟随重定向，也不把令牌带去其他站点。
async function issue(context: BrowserContext, input: BrowserRequest) {
  const { method, path } = routeFor(input.operation)
  const headers: Record<string, string> = { Origin: base.origin, Accept: 'application/json' }
  if (method !== 'GET') headers['X-AHC-CSRF'] = '1'
  if (input.lease) headers['X-AHC-Pilot'] = input.lease
  const url = new URL(path, base)
  if (input.operation === 'GetCard') {
    url.pathname = path.replace('{accountId}', input.input.accountId)
  } else if (method === 'GET' && input.input) {
    for (const [key, value] of Object.entries(input.input)) {
      if (value !== undefined) url.searchParams.set(key, String(value))
    }
  }
  return context.request.fetch(url.href, {
    method, headers, maxRedirects: 0, timeout: 15_000,
    ...(method === 'GET' || !input.input ? {} : { data: input.input })
  })
}

export function api<R extends BrowserRequest>(context: BrowserContext, input: R): Promise<SuccessFor<R['operation']>>
export async function api(context: BrowserContext, input: BrowserRequest): Promise<unknown> {
  const response = await issue(context, input)
  try {
    const schema = responseFor(input)
    expect(response.status(), input.operation).toBe(schema ? 200 : 204)
    if (!schema) return
    const result = schema.safeParse(parseStrictJson(await response.text()))
    if (!result.success) throw new Error(input.operation + ' 响应格式错误')
    return result.data
  } finally {
    await response.dispose()
  }
}

export async function status(context: BrowserContext, input: BrowserRequest): Promise<number> {
  const response = await issue(context, input)
  try {
    return response.status()
  } finally {
    await response.dispose()
  }
}

export async function submit(page: Page, op: BrowserRequest['operation'], action: () => Promise<void>, code = 200) {
  const { method, path } = routeFor(op)
  const [response] = await Promise.all([
    page.waitForResponse(res => new URL(res.url()).pathname === path && res.request().method() === method),
    action()
  ])
  expect(response.status(), op).toBe(code)
  return response
}
