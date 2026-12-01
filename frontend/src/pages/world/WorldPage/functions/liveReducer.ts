import type { ServerFrame } from "@/infrastructure/contract";
import type { LiveWorld } from "@/shared/stores/liveWorldStore";

export function applyServerFrame(state: LiveWorld, frame: ServerFrame): LiveWorld {
  switch (frame.kind) {
    case "Welcome":
      // The following Status establishes the position even when this is a reconnect.
      return { connection: { kind: "live", role: frame.role }, self: null, localPos: null, others: new Map(), gate: frame.gate };
    case "Status": {
      const pilot = state.connection.kind === "live" && state.connection.role === "Pilot";
      const pos = frame.self.avatar.pos;
      return { ...state, self: frame.self, localPos: pilot ? state.localPos ?? pos : pos };
    }
    case "Roster":
      return { ...state, others: new Map(frame.avatars.map((avatar) => [avatar.accountId, avatar])) };
    case "Gone": {
      if (!state.others.has(frame.account)) return state;
      const others = new Map(state.others);
      others.delete(frame.account);
      return { ...state, others };
    }
    case "Correction":
      return { ...state, localPos: frame.pos };
    case "RoleChanged": {
      const returningPilot = frame.role === "Pilot" && state.connection.kind === "live" && state.connection.role === "Monitor";
      // 闸门关闭时可能仍保有离场前的快照，等重新入场的 Status 再初始化。
      const waitingForEntry = state.gate?.presence.delegation === "Agent" && state.gate.blockers.length > 0;
      const localPos = returningPilot ? (waitingForEntry ? null : state.self?.avatar.pos ?? null) : state.localPos;
      return { ...state, connection: { kind: "live", role: frame.role }, localPos };
    }
    case "GateChanged":
      return { ...state, gate: frame.gate };
    case "Relay":
      return state;
  }
}
