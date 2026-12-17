import { responseFor, type BrowserRequest, type SuccessFor } from './BrowserRequest'
import { createRequest } from './createRequest'
import { decodeCommandFailure, decodeJson, invalidResponse } from './decodeJson'
import type { Outcome } from './Outcome'

export function invalidRequest(): Promise<Outcome<never>> {
  return Promise.resolve({
    kind: 'failed', failure: { kind: 'transport', reason: 'request', message: '请求参数无效' }
  })
}

type ExactRequest<R extends BrowserRequest> = R & Record<Exclude<keyof R, keyof BrowserRequest>, never>

// 外部只能传入已登记的操作及取消信号。成功值由该操作的解码器推导。
export function sendRequest<R extends BrowserRequest>(
  input: ExactRequest<R>, cancel?: AbortSignal
): Promise<Outcome<SuccessFor<R['operation']>>>
export async function sendRequest(
  input: BrowserRequest, cancel?: AbortSignal
): Promise<Outcome<unknown>> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  const stopped: Outcome<never> = {
    kind: 'failed', failure: { kind: 'transport', reason: 'aborted', message: '已取消请求' }
  }
  if (cancel?.aborted) return stopped
  let request: Request
  let responseSchema: ReturnType<typeof responseFor>
  try {
    request = createRequest(input, controller.signal)
    responseSchema = responseFor(input)
  } catch {
    return invalidRequest()
  }

  cancel?.addEventListener('abort', abort, { once: true })
  let expired = false
  const timer = setTimeout(() => {
    if (!controller.signal.aborted) {
      expired = true
      controller.abort()
    }
  }, 15_000)
  const interrupted = (): Outcome<never> => expired
    ? { kind: 'failed', failure: { kind: 'transport', reason: 'timeout', message: '请求超时' } }
    : stopped
  try {
    const response = await fetch(request)
    const text = await response.text()
    if (controller.signal.aborted) return interrupted()
    const contentType = response.headers.get('content-type')
    if (!response.ok) {
      return { kind: 'failed', failure: decodeCommandFailure(response.status, contentType, text) }
    }
    if (responseSchema === null) {
      if (response.status === 204 && text === '') return { kind: 'succeeded', result: undefined }
    } else if (response.status === 200) {
      return decodeJson(contentType, text, responseSchema)
    }
    return { kind: 'failed', failure: invalidResponse() }
  } catch {
    if (controller.signal.aborted) return interrupted()
    return { kind: 'failed', failure: { kind: 'transport', reason: 'network', message: '网络连接失败' } }
  } finally {
    clearTimeout(timer)
    cancel?.removeEventListener('abort', abort)
  }
}
