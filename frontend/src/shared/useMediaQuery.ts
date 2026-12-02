// 订阅一个 CSS 媒体查询（M5.2 手机布局）：例如宽屏时世界区给聊天面板让位，窄屏时聊天面板盖在世界上。
// MediaQueryList 按查询缓存：页面逐帧重渲染时，getSnapshot 只读一个布尔值（065 r3）。
import { useSyncExternalStore } from "react";

const lists = new Map<string, MediaQueryList>();
function listOf(query: string): MediaQueryList {
  let list = lists.get(query);
  if (!list) { list = window.matchMedia(query); lists.set(query, list); }
  return list;
}

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const list = listOf(query);
      list.addEventListener("change", notify);
      return () => list.removeEventListener("change", notify);
    },
    () => listOf(query).matches,
    () => false,
  );
}

/** 与 Tailwind 的 md 断点一致（≥ 768 px）。 */
export const WIDE = "(min-width: 768px)";
/** 手机：浏览器 CSS 视口窄于 640 px（大地图默认放大、隐藏小地图等）。 */
export const PHONE = "(max-width: 639.98px)";
export const isPhone = (): boolean => listOf(PHONE).matches;
