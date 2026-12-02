// 幂等键用的 UUID v4。浏览器只在安全上下文（https、localhost）里提供 crypto.randomUUID；
// 局域网同玩时朋友用 http://192.168.x.x 打开，没有它（062 r1 实测），所以退回 getRandomValues——它在任何上下文都可用。
export function newKey(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;   // 版本 4
  b[8] = (b[8]! & 0x3f) | 0x80;   // RFC 4122 变体
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
