import type { ServerFrame } from "@/infrastructure/contract";
import type { LiveWorld } from "@/shared/stores/liveWorldStore";

export function applyServerFrame(state: LiveWorld, frame: ServerFrame): LiveWorld {
  switch (frame.kind) {
    case "Welcome":
      // The following Status establishes the position even when this is a reconnect.
      return { connection: { kind: "live", role: frame.role }, self: null, localPos: null, others: new Map(), gate: frame.gate };
    case "Status":
      return { ...state, self: frame.self, localPos: state.localPos ?? frame.self.avatar.pos };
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
    case "RoleChanged":
      return { ...state, connection: { kind: "live", role: frame.role } };
    case "GateChanged":
      return { ...state, gate: frame.gate };
    case "Relay":
      return state;
  }
}
