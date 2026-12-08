import { expect, it } from "vitest";
import vectors from "../../../../../../contract/test-vectors/ws-frames.json";
import { WorldInfoSchema } from "@/infrastructure/contract";
import { interpolate, nextTile, replayAfterRewind, retryDelayMs, teleportCost } from "./pilot";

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

it("066 a rewind drops confirmed inputs and replays later ones from the corrected tile", () => {
  const open = () => true;
  const pending = [{ seq: 11, dir: "E" as const }, { seq: 12, dir: "E" as const }, { seq: 13, dir: "S" as const }];
  // 11 hit a wall at (5,5); 12 and 13 were still in flight, so the server walks them from (5,5).
  const replay = replayAfterRewind({ x: 5, y: 5 }, pending, 11, open);
  expect(replay.remaining.map(step => step.seq)).toEqual([12, 13]);
  expect(replay.from).toEqual({ x: 6, y: 5 });
  expect(replay.to).toEqual({ x: 6, y: 6 });
});

it("066 a rewind covering every input holds the corrected tile; a blocked replayed step stays put", () => {
  const pending = [{ seq: 3, dir: "N" as const }, { seq: 4, dir: "N" as const }];
  expect(replayAfterRewind({ x: 1, y: 1 }, pending, 4, () => true)).toEqual({ remaining: [], from: { x: 1, y: 1 }, to: { x: 1, y: 1 } });
  const wall = (tile: { x: number; y: number }) => tile.y !== 0;
  const blocked = replayAfterRewind({ x: 1, y: 1 }, pending, 2, wall);
  expect(blocked.from).toEqual({ x: 1, y: 1 });
  expect(blocked.to).toEqual({ x: 1, y: 1 });
});

it("066 an old server without seq discards every prediction", () => {
  expect(replayAfterRewind({ x: 0, y: 0 }, [{ seq: 1, dir: "E" }], null, () => true).remaining).toEqual([]);
});