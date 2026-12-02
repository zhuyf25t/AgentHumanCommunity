// 底部动作栏（M5.2 重排）：居中的快捷栏，图标 + 文字 + 按键提示；不可用时写明原因。
// 驱赶不在这里：点角色打开名片，在名片上驱赶（059）。
import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import type { AgentGate, TabRole } from "@/infrastructure/contract";
import type { CommandState } from "@/shared/commandState";
import { setChat, useChat } from "@/shared/stores/chatStore";
import { newKey } from "@/shared/uuid";
import { PixelIcon, type PixelIconName } from "@/ui/PixelIcon";
import { delegationErrorText, toggleLabel, type DelegationView } from "../functions/delegation";
import type { Nearby } from "../functions/social";
import { AcquaintPicker } from "./AcquaintPicker";
import { CircleDrawDialog } from "./CircleDrawDialog";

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

const slot = "pixel-button !min-h-[52px] !flex-col !gap-0.5 !px-3 !py-1.5 !text-xs max-[640px]:!min-h-11 max-[640px]:!px-2";

function Slot({ icon, label, hint }: { icon: PixelIconName; label: ReactNode; hint?: string }) {
  return (
    <>
      <PixelIcon name={icon} className="h-4 w-4" />
      <span className="flex items-center gap-1">
        {label}
        {hint && <kbd className="rounded-[4px] bg-ground px-1 font-[family-name:var(--font-hud)] text-[10px] leading-4 text-muted max-[640px]:hidden">{hint}</kbd>}
      </span>
    </>
  );
}

export const ActionBar = memo(ActionBarView);

function ActionBarView({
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
  const connectionReason = monitorReason ?? (role === "Occupied" ? "已在另一个窗口游玩" : !canInteract ? (signedIn ? "未连接" : "登录后才能互动") : undefined);
  const label = toggleLabel(delegation);
  const switching = delegationCommand.kind === "submitting";
  const disabledReason = connectionReason ?? (nearby.length === 0 ? "附近 4 格内没有人" : undefined);
  const drawDisabled = connectionReason ?? (!inWorld ? "未连接" : undefined);
  const agentMode = delegation?.delegation === "Agent";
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
    <nav data-testid="action-bar" aria-label="世界动作"
      className="absolute bottom-3 left-1/2 z-10 grid -translate-x-1/2 justify-items-center gap-1"
      onKeyDown={event => {
        if (event.key === " " && event.target instanceof HTMLButtonElement) event.stopPropagation();
      }}
    >
      {delegationCommand.kind === "failed" && (
        <span data-testid="delegation-error" role="alert" className="pixel-panel px-2.5 py-1 text-xs text-danger">
          {delegationErrorText(delegationCommand.failure)}
        </span>
      )}
      <div className="pixel-panel flex items-stretch gap-1 p-1.5">
        <button type="button" data-testid="chat-toggle" className={`${slot} aria-expanded:!border-mp-new/60 aria-expanded:!bg-raise-2`} disabled={!signedIn}
          title={signedIn ? undefined : "登录后才能聊天"}
          aria-expanded={signedIn && expanded} onClick={() => setChat(state => ({ ...state, expanded: !state.expanded }))}>
          <Slot icon="chat" label="聊天" />
        </button>
        <button type="button" data-testid="circle-draw" className={slot} disabled={!!drawDisabled}
          title={drawDisabled ?? "在原地画一个圈，附近的人可以加入"} aria-haspopup="dialog" aria-expanded={!!drawKey}
          onClick={() => { setOpen(false); setDrawKey(newKey()); }}>
          <Slot icon="circle" label="画圈" />
        </button>
        {drawKey && !drawDisabled && <CircleDrawDialog key={drawKey} requestKey={drawKey} refresh={refresh}
          onClose={() => setDrawKey(current => current === drawKey ? null : current)} />}
        <div ref={pickerAnchor} className="relative flex">
          <button ref={trigger} type="button" data-testid="acquaint-button" className={slot} title={disabledReason ?? "向附近的人搭话"}
            disabled={disabledReason !== undefined} aria-haspopup="dialog" aria-expanded={canInteract && open}
            onClick={() => setOpen(current => !current)}>
            <Slot icon="wave" label={<>搭话{nearby.length > 0 && <span className="rounded-full bg-human px-1 text-[10px] font-bold leading-4 text-[#1d1206]">{nearby.length}</span>}</>} />
          </button>
          {canInteract && <AcquaintPicker open={open} nearby={nearby} onClose={closePicker} refresh={refresh} />}
        </div>
        <button type="button" className={slot} disabled={monitor} title={monitorReason ?? "打开大地图，穿越到别处"} onClick={onOpenBigMap}>
          <Slot icon="map" label="穿越" hint="M" />
        </button>
        <span className="mx-0.5 w-px self-stretch bg-line" aria-hidden="true" />
        <button type="button" data-testid="delegation-toggle"
          className={`${slot} ${agentMode ? "!border-agent/50 !bg-agent/20" : ""}`}
          title={agentMode ? "收回控制，自己操作角色" : "把角色交给你配对的 Agent"}
          disabled={!signedIn || role === null || label === null || switching} onClick={onToggleDelegation}>
          <Slot icon="agent" label={label ?? "托管"} />
        </button>
      </div>
      <p className="m-0 rounded-full bg-[rgb(14_21_28/0.7)] px-2.5 text-[11px] leading-5 text-muted max-[640px]:hidden">
        {monitor ? "Agent 正在替你行动 · M 大地图" : "WASD 移动 · 点地面走过去 · 点人看名片 · M 大地图 · Esc 关闭"}
      </p>
    </nav>
  );
}
