// 副作用：键盘监听。空格切换大地图，Esc 关闭；焦点在输入框时不拦截（README §11.1 键位表）。
import { useEffect } from "react";
import { keys } from "@/shared/theme";

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

export function useBigMapHotkey(onToggle: () => void, onClose: () => void, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === keys.close) {
        onClose();
        return;
      }
      if (event.key === keys.bigMap && !event.repeat && !isTyping(event.target)) {
        event.preventDefault();
        onToggle();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onToggle, onClose, enabled]);
}
