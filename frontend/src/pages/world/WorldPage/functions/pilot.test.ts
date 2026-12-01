import { expect, it } from "vitest";
import vectors from "../../../../../../contract/test-vectors/ws-frames.json";
import { WorldInfoSchema } from "@/infrastructure/contract";
import { interpolate, nextTile, retryDelayMs, teleportCost } from "./pilot";

const rules = WorldInfoSchema.parse(vectors.server.find((frame) => frame.kind === "Welcome")?.info).rules;
const start = { x: 0.5, y: 0.5 };

it.each([
  ["N", 2, 2], ["S", 2, 4], ["E", 3, 3], ["W", 1, 3],
] as const)("one %s command selects its orthogonal neighbor", (dir, x, y) => {
  expect(nextTile({ x: 2, y: 3 }, dir)).toEqual({ x, y });
});

it("a predicted step takes 250 ms and a late frame cannot overshoot it", () => {
  const to = { x: 1.5, y: 0.5 };
  const duration = 1000 / rules.walkSpeedTilesPerSec;
  expect(duration).toBe(250);
  expect(interpolate(start, to, 0)).toEqual(start);
  expect(interpolate(start, to, 125 / duration)).toEqual({ x: 1, y: 0.5 });
  expect(interpolate(start, to, 300 / duration)).toEqual(to);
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
