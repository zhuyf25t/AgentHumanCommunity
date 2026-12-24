import type { Outcome } from './Outcome'

const SHORT_WAIT_MS = 2000

/**
 * 服务端常只要求缓上几十毫秒。这点时间由界面等，不让人再按一次；等不起的照实返回。
 * 被限流的请求没有执行过，再发一次不会重复生效。
 */
export async function retryThrottled<T>(send: () => Promise<Outcome<T>>, wanted: () => boolean): Promise<Outcome<T>> {
  let outcome = await send()
  for (let tries = 0; tries < 2; tries++) {
    if (outcome.kind !== 'failed' || outcome.failure.kind !== 'command' || outcome.failure.error.kind !== 'RateLimited') break
    const wait = outcome.failure.error.retryAfterMs
    if (wait > SHORT_WAIT_MS) break
    await new Promise(resolve => setTimeout(resolve, wait + 50))
    if (!wanted()) break
    outcome = await send()
  }
  return outcome
}
