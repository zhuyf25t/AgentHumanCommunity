import { expect, it } from "vitest";
import { BURST_WINDOW_MS, promptMode } from "./promptBurst";

it("shows a single prompt for one request", () => {
  expect(promptMode(new Map(), ["a"], 1000)).toEqual({ kind: "single" });
});

it("merges requests that arrive within five seconds", () => {
  const seen = new Map<string, number>();
  promptMode(seen, ["a"], 1000);
  expect(promptMode(seen, ["a", "b", "c"], 3000)).toEqual({ kind: "burst", count: 3 });
});

it("25 requests in a burst become one merged prompt", () => {
  const keys = Array.from({ length: 25 }, (_, i) => `k${i}`);
  expect(promptMode(new Map(), keys, 0)).toEqual({ kind: "burst", count: 25 });
});

it("falls back to a single prompt once the window has passed", () => {
  const seen = new Map<string, number>();
  promptMode(seen, ["a", "b"], 0);
  expect(promptMode(seen, ["a", "b"], BURST_WINDOW_MS + 1)).toEqual({ kind: "single" });
});

it("forgets handled requests and reports none when empty", () => {
  const seen = new Map<string, number>();
  promptMode(seen, ["a", "b"], 0);
  expect(promptMode(seen, [], 10)).toEqual({ kind: "none" });
  expect(seen.size).toBe(0);
});
