import { create } from "zustand";
import type { AgentGate, AvatarView, SelfStatus, TabRole } from "@/infrastructure/contract";
import type { Pos } from "@/shared/map/camera";

export type ConnectionState =
  | { kind: "idle" }
  | { kind: "connecting"; attempt: number }
  | { kind: "live"; role: TabRole }
  | { kind: "lost"; retryInMs: number };

export type LiveWorld = {
  connection: ConnectionState;
  self: SelfStatus | null;
  localPos: Pos | null;
  others: ReadonlyMap<string, AvatarView>;
  gate: AgentGate | null;
};

function idleWorld(): LiveWorld {
  return { connection: { kind: "idle" }, self: null, localPos: null, others: new Map(), gate: null };
}

const store = create<LiveWorld>(idleWorld);

export const useLiveWorld = (): LiveWorld => store();
/** 只订阅需要的部分（065 r3）：localPos 逐帧变化，只读 gate / self 的组件不必跟着逐帧重渲染。
 *  选择器须返回已有的引用或原始值。 */
export const useLiveWorldSelect = <T,>(selector: (state: LiveWorld) => T): T => store(selector);
export const getLiveWorldSnap = (): LiveWorld => store.getState();
export const setLiveWorld = (next: LiveWorld | ((state: LiveWorld) => LiveWorld) | null): void => {
  store.setState(next ?? idleWorld(), true);
};
