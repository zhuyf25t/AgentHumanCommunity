import type { Failure } from './Failure'

export function describeFailure(failure: Failure): string {
  if (failure.kind === 'transport') return failure.message
  const e = failure.error
  switch (e.kind) {
    case 'Invalid': return '请检查输入'
    case 'Unauthenticated': return '请重新登录'
    case 'Forbidden': return '没有操作权限'
    case 'NotFound': return '目标已不存在'
    case 'Conflict': return '状态已变化，请刷新'
    case 'OutOfRange': return '请靠近目标，允许距离为 ' + e.maxDistance
    case 'NotEnoughMp': return '需要 ' + e.required + ' MP，当前 ' + e.current + ' MP'
    case 'Paused': return 'Agent 已暂停'
    case 'Cooldown': return '操作冷却中'
    case 'RateLimited': return '请在 ' + Math.ceil(e.retryAfterMs / 1000) + ' 秒后重试'
  }
  const exhausted: never = e
  return exhausted
}
