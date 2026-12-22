// 浏览器自己抛的错误是英文，玩家看不懂。我们写的中文原因照实显示，其余换成能照着做的话。
export function describeArtFailure(cause: unknown, fallback = '地图资源加载失败，请重试'): string {
  if (!(cause instanceof Error)) return fallback
  if (/\p{Script=Han}/u.test(cause.message)) return cause.message
  if (cause.name === 'TimeoutError') return '地图下载得太慢，请检查网络后重试'
  if (cause instanceof TypeError && /fetch|network|load failed/i.test(cause.message)) return '网络不通，地图没能下载，请稍后重试'
  return fallback
}
