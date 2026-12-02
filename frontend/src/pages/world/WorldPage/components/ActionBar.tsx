import { useEffect, useRef, useState } from "react";
import type { AgentGate, TabRole } from "@/infrastructure/contract";
import type { CommandState } from "@/shared/commandState";
import { setChat, useChat } from "@/shared/stores/chatStore";
import { delegationErrorText, toggleLabel, type DelegationView } from "../functions/delegation";
import type { Nearby } from "../functions/social";
import { AcquaintPicker } from "./AcquaintPicker";
import { CircleDrawDialog } from "./CircleDrawDialog";
import { newKey } from "@/shared/uuid";

type Props = {
  onOpenBigMap: () => void;
  signedIn: boolean;
  inWorld: boolean;
  role: TabRole | null;
  nearby: readonly Nearby[];
  refresh: () => void;
  delegation: DelegationView | null;
  delegationCommand: CommandState<AgentGate>;
  onToggleDelegation: () => void;
};

const later = "将在后续里程碑接入";

export function ActionBar({
  onOpenBigMap, signedIn, inWorld, role, nearby, refresh, delegation, delegationCommand, onToggleDelegation,
}: Props) {
  const { expanded } = useChat();
  const [open, setOpen] = useState(false);
  const [drawKey, setDrawKey] = useState<string | null>(null);
  const pickerAnchor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const canInteract = signedIn && role === "Pilot";
  const monitor = role === "Monitor";
  const monitorReason = monitor ? "角色由 Agent 托管" : undefined;
  const connectionReason = monitorReason ?? (role === "Occupied" ? "已在另一个窗口游玩" : !canInteract ? "未连接" : undefined);
  const label = toggleLabel(delegation);
  const switching = delegationCommand.kind === "submitting";
  const disabledReason = connectionReason ?? (nearby.length === 0 ? "附近 4 格内没有人" : undefined);
  const drawDisabled = connectionReason ?? (!inWorld ? "未连接" : undefined);
  useEffect(() => {
    if (drawDisabled) setDrawKey(null);
  }, [drawDisabled]);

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
        <button type="button" data-testid="circle-draw" className="pixel-button" disabled={!!drawDisabled}
          title={drawDisabled} aria-haspopup="dialog" aria-expanded={!!drawKey}
          onClick={() => { setOpen(false); setDrawKey(newKey()); }}>画圈</button>
        {drawKey && !drawDisabled && <CircleDrawDialog key={drawKey} requestKey={drawKey} refresh={refresh}
          onClose={() => setDrawKey(current => current === drawKey ? null : current)} />}
        <div ref={pickerAnchor}>
          <button ref={trigger} type="button" data-testid="acquaint-button" className="pixel-button" title={disabledReason}
            disabled={disabledReason !== undefined} aria-haspopup="dialog" aria-expanded={canInteract && open}
            onClick={() => setOpen(current => !current)}>
            搭话
          </button>
          {canInteract && <AcquaintPicker open={open} nearby={nearby} onClose={closePicker} refresh={refresh} />}
        </div>
        <button type="button" className="pixel-button" disabled={monitor} title={monitorReason} onClick={onOpenBigMap}>穿越 ␣</button>
        <button type="button" className="pixel-button" disabled title={later}>驱赶</button>
        <button type="button" data-testid="delegation-toggle" className="pixel-button"
          disabled={!signedIn || role === null || label === null || switching} onClick={onToggleDelegation}>
          {label ?? "托管"}
        </button>
        {delegationCommand.kind === "failed" && (
          <span data-testid="delegation-error" role="alert" className="self-center text-xs">
            {delegationErrorText(delegationCommand.failure)}
          </span>
        )}
      </div>
      <p className="mt-1 text-[11px] opacity-70">{!monitor && "WASD 移动 · "}M 大地图 · Esc 关闭</p>
    </nav>
  );
}
