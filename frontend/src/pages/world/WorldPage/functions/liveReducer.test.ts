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

  it("initializes position from the first Status and preserves local movement on later Status", () => {
    const first = applyServerFrame(applyServerFrame(idle, welcome), status);
    expect(first.self).toEqual(status.self);
    expect(first.localPos).toEqual(avatar.pos);

    const moving = { ...first, localPos: { x: 59, y: 62 } };
    const updated = { ...status.self, mp: status.self.mp - 1 };
    const next = applyServerFrame(moving, { kind: "Status", self: updated });
    expect(next.self).toEqual(updated);
    expect(next.localPos).toEqual(moving.localPos);
  });

  it("replaces the entire roster and removes Gone accounts immediately", () => {
    const other = { ...avatar, accountId: "00000000-0000-0000-0000-000000000003" };
    const first = applyServerFrame(idle, { kind: "Roster", avatars: [avatar, other] });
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
    expect(applyServerFrame(previous, { kind: "Correction", pos })).toEqual({ ...previous, localPos: pos });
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
