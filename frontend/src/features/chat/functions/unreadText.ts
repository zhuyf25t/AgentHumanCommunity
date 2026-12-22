// 角标里的数字最多两位，再多就不必数清了。
export function unreadText(count: number): string {
  return count > 99 ? '99+' : String(count)
}
