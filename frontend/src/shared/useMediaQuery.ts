// 订阅一个 CSS 媒体查询（M5.2 手机布局）：例如宽屏时世界区给聊天面板让位，窄屏时聊天面板盖在世界上。
import { useSyncExternalStore } from "react";

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", notify);
      return () => list.removeEventListener("change", notify);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** 与 Tailwind 的 md 断点一致（≥ 768 px）。 */
export const WIDE = "(min-width: 768px)";
