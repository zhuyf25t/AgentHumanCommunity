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
export const getLiveWorldSnap = (): LiveWorld => store.getState();
export const setLiveWorld = (next: LiveWorld | ((state: LiveWorld) => LiveWorld) | null): void => {
  store.setState(next ?? idleWorld(), true);
};
