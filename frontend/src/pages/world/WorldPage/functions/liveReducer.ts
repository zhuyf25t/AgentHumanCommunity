import { tileCenter } from "@/shared/map/camera";
import type { ServerFrame } from "@/infrastructure/contract";
import type { LiveWorld } from "@/shared/stores/liveWorldStore";

export function applyServerFrame(state: LiveWorld, frame: ServerFrame): LiveWorld {
  switch (frame.kind) {
    case "Welcome":
      // The following Status establishes the position even when this is a reconnect.
      return { connection: { kind: "live", role: frame.role }, self: null, localPos: null, others: new Map(), gate: frame.gate };
    case "Status": {
      const pilot = state.connection.kind === "live" && state.connection.role === "Pilot";
      const pos = tileCenter(frame.self.avatar.tile);
      const next = { ...state, self: frame.self, localPos: pilot ? state.localPos ?? pos : pos };
      return frame.ack === undefined ? next : { ...next, ack: frame.ack };
    }
    case "Roster": {
      // A stationary world still receives ten rosters per second. Reuse the scene until a visible avatar changes.
      if (state.others.size === frame.avatars.length && frame.avatars.every(avatar => {
        const old = state.others.get(avatar.accountId);
        return old && old.tile.x === avatar.tile.x && old.tile.y === avatar.tile.y &&
          old.facing === avatar.facing && old.controller.kind === avatar.controller.kind &&
          (old.controller.kind !== "Agent" || (avatar.controller.kind === "Agent" && old.controller.hp === avatar.controller.hp));
      })) return state;
      return { ...state, others: new Map(frame.avatars.map(avatar => [avatar.accountId, avatar])) };
    }
    case "Gone": {
      if (!state.others.has(frame.account)) return state;
      const others = new Map(state.others);
      others.delete(frame.account);
      return { ...state, others };
    }
    case "Correction":
      // Pilot 的移动钩子按 rewind.seq 重放还没确认的输入（066）；其他视图只需要回到这一格。
      return { ...state, localPos: tileCenter(frame.tile), rewind: { tile: frame.tile, seq: frame.seq ?? null } };
    case "RoleChanged": {
      const returningPilot = frame.role === "Pilot" && state.connection.kind === "live" && state.connection.role === "Monitor";
      // 闸门关闭时可能仍保有离场前的快照，等重新入场的 Status 再初始化。
      const waitingForEntry = state.gate?.presence.delegation === "Agent" && state.gate.blockers.length > 0;
      const localPos = returningPilot ? (waitingForEntry ? null : state.self ? tileCenter(state.self.avatar.tile) : null) : state.localPos;
      return { ...state, connection: { kind: "live", role: frame.role }, localPos };
    }
    case "GateChanged":
      return { ...state, gate: frame.gate };
    case "Relay":
      return state;
  }
}
