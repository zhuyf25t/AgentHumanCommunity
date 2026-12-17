function ipv4(host: string): number[] | null {
  const parts = host.split('.')
  if (parts.length !== 4 || parts.some(part => !/^(?:0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255)) return null
  return parts.map(Number)
}

export function isPrivateHost(hostname: string): boolean {
  const address = ipv4(hostname)
  if (!address) return false
  const [a, b = 0] = address
  return a === 10 || a === 192 && b === 168 || a === 172 && b >= 16 && b <= 31
}

function publicHost(host: string): boolean {
  if (host.startsWith('[')) {
    // 浏览器已规范化 IPv6。只用全球单播地址，排除回环、内网及文档前缀。
    return /^\[[23][0-9a-f]{3}:/.test(host) && !host.startsWith('[2001:db8:')
  }
  const address = ipv4(host)
  if (address) {
    const [a = 0, b = 0, c] = address
    return !isPrivateHost(host) && a > 0 && a < 224 && a !== 127 &&
      !(a === 100 && b >= 64 && b <= 127) && !(a === 169 && b === 254) &&
      !(a === 192 && b === 0 && (c === 0 || c === 2)) &&
      !(a === 198 && (b === 18 || b === 19 || b === 51 && c === 100)) &&
      !(a === 203 && b === 0 && c === 113)
  }
  const name = host.replace(/\.$/, '')
  return name.length <= 253 && name.includes('.') && !/\.(localhost|local|internal|invalid)$/.test(name) &&
    name.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
}

function addressOf(text: string): { origin: string; online: boolean } | null {
  if (!/^https?:\/\/[^/\\\s]/i.test(text.trim())) return null
  try {
    const { hostname, origin, protocol, port } = new URL(text)
    if (port === '0') return null
    if (isPrivateHost(hostname)) return { origin, online: false }
    return protocol === 'https:' && publicHost(hostname) ? { origin, online: true } : null
  } catch {
    return null
  }
}

export function inviteUrls(reported: readonly string[], origin: string): readonly string[] {
  const urls = new Set<string>()
  for (const item of reported) {
    const address = addressOf(item)
    if (address) urls.add(address.origin)
  }
  if (urls.size > 0) return [...urls]
  const fallback = addressOf(origin)
  return fallback ? [fallback.origin] : []
}

export function isPublicInvite(urls: readonly string[]): boolean {
  return urls.length > 0 && urls.every(text => addressOf(text)?.online === true)
}
