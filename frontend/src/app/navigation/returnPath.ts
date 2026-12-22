// 登录前停在哪一页，登录后就回哪一页。只认站内路径，其余一律回世界。
export function returnState(pathname: string): { from: string } {
  return { from: pathname }
}

export function returnPath(state: unknown): string {
  const from = typeof state === 'object' && state !== null && 'from' in state ? state.from : null
  return typeof from === 'string' && /^\/(?![/\\])/.test(from) && !/^\/(login|register)\b/.test(from) ? from : '/'
}
