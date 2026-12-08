import { tileCenter } from "@/shared/map/camera";
import { describe, expect, it } from "vitest";
import vectors from "../../../../../../contract/test-vectors/ws-frames.json";
import { ServerFrameSchema, type ServerFrame } from "@/infrastructure/contract";
import type { LiveWorld } from "@/shared/stores/liveWorldStore";
import { applyServerFrame } from "./liveReducer";

const frames: ServerFrame[] = vectors.server.map((input) => ServerFrameSchema.parse(input));

function fixture<K extends ServerFrame["kind"]>(kind: K): Extract<ServerFrame, { kind: K }> {
  const frame = frames.find((f): f is Extract<ServerFrame, { kind: K }> => f.kind === kind);
  if (!frame) throw new Error("Missing test vector for " + kind);
  return frame;
}

const idle: LiveWorld = { connection: { kind: "idle" }, self: null, localPos: null, others: new Map(), gate: null };
const welcome = fixture("Welcome");
const status = fixture("Status");
const avatar = status.self.avatar;

describe("applyServerFrame", () => {
  it("accepts Welcome role and gate and drops stale positions on reconnect", () => {
    const previous: LiveWorld = {
      connection: { kind: "lost", retryInMs: 1000 },
      self: status.self,
      localPos: { x: 1, y: 2 },
      others: new Map([[avatar.accountId, avatar]]),
      gate: null,
    };
    expect(applyServerFrame(previous, welcome)).toEqual({
      ...idle, connection: { kind: "live", role: welcome.role }, gate: welcome.gate,
    });
  });

  it("U5 initializes Pilot position from the first Status and preserves local movement on later Status", () => {
    const first = applyServerFrame(applyServerFrame(idle, welcome), status);
    expect(first.self).toEqual(status.self);
    expect(first.localPos).toEqual(tileCenter(avatar.tile));

    const moving = { ...first, localPos: { x: 59, y: 62 } };
    const updated = { ...status.self, mp: status.self.mp - 1 };
    const next = applyServerFrame(moving, { kind: "Status", self: updated });
    expect(next.self).toEqual(updated);
    expect(next.localPos).toEqual(moving.localPos);
  });

  it("U5 follows consecutive server positions in Monitor and resumes Pilot from the last Status", () => {
    const start = applyServerFrame(applyServerFrame(idle, welcome), status);
    const monitor = applyServerFrame(start, { kind: "RoleChanged", role: "Monitor" });
    const firstPos = { x: avatar.tile.x + 1, y: avatar.tile.y };
    const secondPos = { x: firstPos.x + 1, y: firstPos.y };
    const first = applyServerFrame(monitor, { kind: "Status", self: { ...status.self, avatar: { ...avatar, tile: firstPos } } });
    expect(first.localPos).toEqual(tileCenter(firstPos));
    const second = applyServerFrame(first, { kind: "Status", self: { ...first.self!, avatar: { ...avatar, tile: secondPos } } });
    expect(second.localPos).toEqual(tileCenter(secondPos));
    const pilot = applyServerFrame({ ...second, localPos: firstPos }, { kind: "RoleChanged", role: "Pilot" });
    expect(pilot.connection).toEqual({ kind: "live", role: "Pilot" });
    expect(pilot.localPos).toEqual(tileCenter(secondPos));
  });

  it("initializes Pilot from the re-entering Status when the Monitor's avatar was away", () => {
    const monitor: LiveWorld = {
      ...idle,
      connection: { kind: "live", role: "Monitor" },
      gate: { presence: { delegation: "Agent", worldPages: 1 }, blockers: ["AgentOffline"] },
      localPos: { x: 5, y: 6 },
      self: status.self,
    };
    const pilot = applyServerFrame(monitor, { kind: "RoleChanged", role: "Pilot" });
    expect(pilot.localPos).toBeNull();
    expect(applyServerFrame(pilot, status).localPos).toEqual(tileCenter(avatar.tile));
  });

  it("replaces the entire roster and removes Gone accounts immediately", () => {
    const other = { ...avatar, accountId: "00000000-0000-0000-0000-000000000003" };
    const first = applyServerFrame(idle, { kind: "Roster", avatars: [avatar, other] });
    expect(applyServerFrame(first, { kind: "Roster", avatars: [{ ...avatar }, { ...other }] })).toBe(first);
    const second = applyServerFrame(first, { kind: "Roster", avatars: [other] });
    expect(second.others).toEqual(new Map([[other.accountId, other]]));
    const third = applyServerFrame(second, { kind: "Gone", account: other.accountId });
    expect(third.others.size).toBe(0);
    expect(second.others.has(other.accountId)).toBe(true);
    expect(first.others.size).toBe(2);
  });

  it("applies Correction to the local position immediately", () => {
    const previous = applyServerFrame(idle, status);
    const pos = { x: 3, y: 4 };
    expect(applyServerFrame(previous, { kind: "Correction", tile: pos }))
      .toEqual({ ...previous, localPos: tileCenter(pos), rewind: { tile: pos, seq: null } });
  });

  it("066 records the Walk ack from Status and the rewind seq from Correction", () => {
    const acked = applyServerFrame(idle, { ...status, ack: 42 });
    expect(acked.ack).toBe(42);
    // A periodic Status without ack keeps the last acknowledgement.
    expect(applyServerFrame(acked, status).ack).toBe(42);
    const rewound = applyServerFrame(acked, { kind: "Correction", tile: { x: 1, y: 2 }, seq: 43 });
    expect(rewound.rewind).toEqual({ tile: { x: 1, y: 2 }, seq: 43 });
    const again = applyServerFrame(rewound, { kind: "Correction", tile: { x: 1, y: 2 }, seq: 43 });
    expect(again.rewind).not.toBe(rewound.rewind);
  });

  it("updates the role on RoleChanged and the gate on GateChanged", () => {
    const previous = applyServerFrame(idle, welcome);
    const role = fixture("RoleChanged");
    const monitor = applyServerFrame(previous, role);
    expect(monitor).toEqual({ ...previous, connection: { kind: "live", role: role.role } });
    const changed = fixture("GateChanged");
    expect(applyServerFrame(monitor, changed)).toEqual({ ...monitor, gate: changed.gate });
  });

  it("ignores Relay without replacing the world snapshot", () => {
    const previous = applyServerFrame(idle, status);
    expect(applyServerFrame(previous, fixture("Relay"))).toBe(previous);
  });
});
