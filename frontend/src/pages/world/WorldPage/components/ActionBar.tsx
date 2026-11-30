import { useEffect, useRef, useState } from "react";
import type { TabRole } from "@/infrastructure/contract";
import { setChat, useChat } from "@/shared/stores/chatStore";
import type { Nearby } from "../functions/social";
import { AcquaintPicker } from "./AcquaintPicker";

type Props = {
  onOpenBigMap: () => void;
  signedIn: boolean;
  role: TabRole | null;
  nearby: readonly Nearby[];
  refresh: () => void;
};

const later = "将在后续里程碑接入";

export function ActionBar({ onOpenBigMap, signedIn, role, nearby, refresh }: Props) {
  const { expanded } = useChat();
  const [open, setOpen] = useState(false);
  const pickerAnchor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const canInteract = signedIn && role === "Pilot";
  const disabledReason = role === "Occupied" || role === "Monitor" ? "已在另一个窗口游玩"
    : !canInteract ? "未连接" : nearby.length === 0 ? "附近 4 格内没有人" : undefined;

  useEffect(() => {
    if (!canInteract) setOpen(false);
  }, [canInteract]);

  function closePicker() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !pickerAnchor.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closePicker();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);

  return (
    <nav data-testid="action-bar" aria-label="世界动作" className="pixel-panel absolute bottom-3 left-3 z-10 p-2"
      onKeyDown={event => {
        if (event.key === " " && event.target instanceof HTMLButtonElement) event.stopPropagation();
      }}
    >
      <div className="flex gap-1.5">
        <button type="button" data-testid="chat-toggle" className="pixel-button" disabled={!signedIn}
          aria-expanded={signedIn && expanded} onClick={() => setChat(state => ({ ...state, expanded: !state.expanded }))}>
          聊天
        </button>
        <button type="button" className="pixel-button" disabled title={later}>画圈</button>
        <div ref={pickerAnchor}>
          <button ref={trigger} type="button" data-testid="acquaint-button" className="pixel-button" title={disabledReason}
            disabled={disabledReason !== undefined} aria-haspopup="dialog" aria-expanded={canInteract && open}
            onClick={() => setOpen(current => !current)}>
            搭话
          </button>
          {canInteract && <AcquaintPicker open={open} nearby={nearby} onClose={closePicker} refresh={refresh} />}
        </div>
        <button type="button" className="pixel-button" onClick={onOpenBigMap}>穿越 ␣</button>
        <button type="button" className="pixel-button" disabled title={later}>驱赶</button>
        <button type="button" className="pixel-button" disabled title={later}>托管</button>
      </div>
      <p className="mt-1 text-[11px] opacity-70">WASD 移动 · 空格 大地图 · Esc 关闭</p>
    </nav>
  );
}
