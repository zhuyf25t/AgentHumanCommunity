// agent 与 human 首尾相接，中间正好是 THU。
export const BRAND = 'agenTHUman'

const titles: Readonly<Record<string, string>> = {
  '/': '清华园',
  '/home': '消息',
  '/people': '用户列表',
  '/me/card': '我的名片',
  '/me/agent': '我的 Agent',
  '/login': '登录',
  '/register': '注册',
  '/welcome': '新手指南',
  '/privacy': '隐私说明',
  '/terms': '使用约定',
  '/dev/world': '本地预览',
  '/dev/ui': '美术预览'
}

export function pageTitle(page: string): string {
  return page + ' · ' + BRAND
}

// 与路由一样不分大小写，也不在意末尾的斜杠。
export function routeTitle(pathname: string): string {
  const path = pathname.toLowerCase().replace(/\/+$/, '') || '/'
  return pageTitle(Object.hasOwn(titles, path) ? titles[path] ?? '' : '找不到这个页面')
}
