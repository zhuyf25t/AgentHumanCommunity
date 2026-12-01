// M 切换大地图，Esc 关闭；在输入框中保留文字输入。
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
      if (event.key.toLowerCase() === keys.bigMap && !event.repeat && !event.ctrlKey && !event.altKey &&
          !event.metaKey && !event.isComposing && !isTyping(event.target)) {
        event.preventDefault();
        onToggle();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onToggle, onClose, enabled]);
}
