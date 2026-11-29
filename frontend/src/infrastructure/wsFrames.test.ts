import { expect, expectTypeOf, it } from "vitest";
import type { z } from "zod";
import vectors from "../../../contract/test-vectors/ws-frames.json";
import { ClientFrameSchema, ServerFrameSchema } from "./contract";
import type { ClientFrame, ServerFrame } from "./contract";
import type { Roster } from "../generated/ws/models/roster";

function serverKind(frame: ServerFrame): string {
  switch (frame.kind) {
    case "Welcome":
    case "Roster":
    case "Gone":
    case "Correction":
    case "Status":
    case "GateChanged":
    case "RoleChanged":
    case "Relay":
      return frame.kind;
    default:
      return frame satisfies never;
  }
}

it("generates mutually assignable frame types", () => {
  expectTypeOf<z.infer<typeof ClientFrameSchema>>().toMatchTypeOf<ClientFrame>();
  expectTypeOf<ClientFrame>().toMatchTypeOf<z.infer<typeof ClientFrameSchema>>();
  expectTypeOf<z.infer<typeof ServerFrameSchema>>().toMatchTypeOf<ServerFrame>();
  expectTypeOf<ServerFrame>().toMatchTypeOf<z.infer<typeof ServerFrameSchema>>();
});

it.each(vectors.client)("client $kind matches its fixture", (input) => {
  expect(ClientFrameSchema.safeParse(input)).toEqual({ success: true, data: input });
});

it.each(vectors.server)("server $kind matches its fixture", (input) => {
  const result = ServerFrameSchema.safeParse(input);
  if (!result.success) throw result.error;
  expect(serverKind(result.data)).toBe(input.kind);
  expect(result.data).toEqual(input);
});

it.each(vectors.invalid)("both decoders reject $kind", (input) => {
  expect(ClientFrameSchema.safeParse(input).success).toBe(false);
  expect(ServerFrameSchema.safeParse(input).success).toBe(false);
});

it("strips hp from a human-controlled avatar", () => {
  expect(vectors.humanWithHp).toHaveLength(1);
  const frame = ServerFrameSchema.parse(vectors.humanWithHp[0]);
  if (frame.kind !== "Status") throw new Error("expected a Status frame");
  expect(frame.self.avatar.controller).toEqual({ kind: "Human" });
});

it("requires Roster.avatars and accepts an empty roster", () => {
  // @ts-expect-error Roster requires avatars even if no avatars are visible.
  const missing: Roster = { kind: "Roster" };
  const empty: Roster = { kind: "Roster", avatars: [] };
  expect(ServerFrameSchema.safeParse(missing).success).toBe(false);
  expect(ServerFrameSchema.parse(empty)).toEqual(empty);
});
