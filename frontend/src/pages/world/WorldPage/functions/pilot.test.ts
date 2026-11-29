import { expect, it } from "vitest";
import vectors from "../../../../../../contract/test-vectors/ws-frames.json";
import { WorldInfoSchema } from "@/infrastructure/contract";
import { advance, retryDelayMs, teleportCost, type Heading } from "./pilot";

const rules = WorldInfoSchema.parse(vectors.server.find((frame) => frame.kind === "Welcome")?.info).rules;
const rest: Heading = { up: false, down: false, left: false, right: false };
const east = { ...rest, right: true };
const southeast = { ...east, down: true };
const start = { x: 0.5, y: 0.5 };
const open = () => true;

it("U2 walks 2.5 tiles east in one second", () => {
  expect(advance(start, east, 1, rules, open)).toEqual({ x: 3, y: 0.5 });
});

it("U2 normalizes diagonals to the same total speed", () => {
  const end = advance(start, southeast, 1, rules, open);
  expect(end.x - start.x).toBeCloseTo(2.5 / Math.SQRT2);
  expect(end.y - start.y).toBeCloseTo(2.5 / Math.SQRT2);
});

it("U2 slides along a wall and cannot skip a blocked intermediate tile", () => {
  const end = advance(start, southeast, 1, rules, (tile) => tile.x !== 1);
  expect(end.x).toBe(start.x);
  expect(end.y - start.y).toBeCloseTo(2.5 / Math.SQRT2);
});

it("U2 holds position with zero elapsed time or opposing keys", () => {
  expect(advance(start, east, 0, rules, open)).toEqual(start);
  expect(advance(start, { ...east, left: true }, 1, rules, open)).toEqual(start);
});

it("U3 matches V6 destination-center distance and V7 maximum cost", () => {
  expect(teleportCost(start, { x: 30, y: 40 }, rules)).toBe(25);
  expect(teleportCost({ x: 0, y: 0 }, { x: 99, y: 74 }, { ...rules, teleportCostPerTile: 1 })).toBe(60);
});

it.each([[0, 1000], [1, 2000], [2, 4000], [3, 8000], [4, 10000], [9, 10000]])(
  "U4 retry %i waits %i ms", (attempt, expectedMs) => {
    expect(retryDelayMs(attempt)).toBe(expectedMs);
  },
);
