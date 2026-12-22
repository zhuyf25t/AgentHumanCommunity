import type { Outcome } from './Outcome'

/** 限流只是请我们慢一点，不说明手里的数据已经失效。后台刷新碰上它时应保留原样，稍后再问。 */
export function isThrottled(outcome: Outcome<unknown>): boolean {
  return outcome.kind === 'failed' && outcome.failure.kind === 'command' && outcome.failure.error.kind === 'RateLimited'
}
