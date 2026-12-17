function localURL(value: string | undefined, host: 'localhost' | '127.0.0.1'): URL {
  if (!value) throw new Error('缺少本机测试地址')
  const url = new URL(value)
  if (url.protocol !== 'http:' || url.hostname !== host || !url.port ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('仅可使用指定的本机 HTTP 服务和端口')
  }
  return url
}

export function frontend(value: string | undefined): URL {
  return localURL(value, 'localhost')
}

export const base = frontend(process.env.AHC_E2E_BASE_URL ?? 'http://localhost:5173')
export const backend = localURL(process.env.AHC_E2E_BACKEND_URL ?? 'http://127.0.0.1:8080', '127.0.0.1')
