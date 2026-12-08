// 局域网同玩（M5.1，工单 062 / D-065）：「邀请朋友」要显示的地址。
// 接口（D-065 冻结，062 实现）：GET /api/v1/lan/info → { urls: string[] }；非局域网模式返回空数组。
export { LanInfoSchema, type LanInfo } from "@/infrastructure/contract";

const privateHost = /^(10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/;

/** 私有网段的 IPv4（10/8、172.16/12、192.168/16）。 */
export function isPrivateHost(hostname: string): boolean {
  return privateHost.test(hostname);
}

/**
 * 发给朋友的地址：优先用服务器报告的局域网地址；服务器没报告但本页就是用私有 IPv4 打开的，用当前地址。
 * 公网部署（M6，本页是 https 打开的）用当前地址。本机开发（localhost）返回空数组，界面不显示「邀请朋友」。
 */
export function inviteUrls(reported: readonly string[], origin: string): string[] {
  if (reported.length > 0) return [...new Set(reported)];
  const url = new URL(origin);
  if (isPrivateHost(url.hostname)) return [url.origin];
  return url.protocol === "https:" && url.hostname !== "localhost" ? [url.origin] : [];
}

/** 公网地址（https）：朋友在任何网络下都能打开，不必连同一个 Wi-Fi。 */
export function isPublicInvite(urls: readonly string[]): boolean {
  return urls.length > 0 && urls.every((url) => url.startsWith("https://"));
}
