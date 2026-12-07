// 用户列表搜索（D-069）：后端接受 1–20 字的 q（去掉首尾空白后），超出就不发请求，只提示。
export const SEARCH_MAX = 20;

export type SearchTerm = { kind: "none" } | { kind: "ok"; q: string } | { kind: "tooLong" };

export function searchTerm(raw: string): SearchTerm {
  const q = raw.trim();
  if (!q) return { kind: "none" };
  return Array.from(q).length > SEARCH_MAX ? { kind: "tooLong" } : { kind: "ok", q };
}

/** 请求地址的查询串：翻页游标 + 搜索词（带搜索词翻页时保持同一个 q）。 */
export function directoryQuery(after: string | undefined, q: string | undefined): string {
  const params = new URLSearchParams();
  if (after) params.set("after", after);
  if (q) params.set("q", q);
  const text = params.toString();
  return text ? `?${text}` : "";
}
