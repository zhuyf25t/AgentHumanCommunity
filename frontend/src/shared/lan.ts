// 局域网同玩（M5.1，工单 062 / D-065）：「邀请朋友」要显示的地址。
// 接口已冻结：GET /api/v1/lan/info → { urls: string[] }；非局域网模式返回空数组。契约导出后改用生成的类型。
import { z } from "zod";

export const LanInfoSchema = z.object({ urls: z.array(z.string()) });
export type LanInfo = z.infer<typeof LanInfoSchema>;

const privateHost = /^(10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/;

/** 私有网段的 IPv4（10/8、172.16/12、192.168/16）。 */
export function isPrivateHost(hostname: string): boolean {
  return privateHost.test(hostname);
}

/**
 * 发给朋友的地址：优先用服务器报告的局域网地址；服务器没报告但本页就是用私有 IPv4 打开的，用当前地址。
 * 都没有（本机开发、将来的公网部署）时返回空数组，界面不显示「邀请朋友」。
 */
export function inviteUrls(reported: readonly string[], origin: string): string[] {
  if (reported.length > 0) return [...new Set(reported)];
  const url = new URL(origin);
  return isPrivateHost(url.hostname) ? [url.origin] : [];
}
