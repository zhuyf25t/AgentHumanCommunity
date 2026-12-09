import { describe, expect, it } from "vitest";
import type { GlobalLine } from "@/infrastructure/contract";
import { landingNear, nearestCrowd } from "@/shared/stores/crowdStore";
import { mergeLines, speakNote } from "./GlobalChat";

const now = Date.parse("2026-12-09T10:00:00Z");
const line = (seq: number, minutesAgo: number): GlobalLine => ({
  seq, from: "a", handle: "lin", text: `第 ${seq} 条`, at: new Date(now - minutesAgo * 60_000).toISOString(),
});

describe("M6.3 global chat", () => {
  it("G1 merges new lines once, in order, dropping anything older than 30 minutes and keeping 200", () => {
    const merged = mergeLines([line(1, 40), line(3, 5)], [line(2, 10), line(3, 5), line(4, 0)], now);
    expect(merged.map((l) => l.seq)).toEqual([2, 3, 4]);
    const many = Array.from({ length: 250 }, (_, i) => line(i + 1, 1));
    expect(mergeLines([], many, now)).toHaveLength(200);
  });

  it("G2 explains why the composer is closed", () => {
    expect(speakNote(undefined, false, now)).toBeNull();
    expect(speakNote(new Date(now - 1000).toISOString(), false, now)).toBeNull();
    expect(speakNote(new Date(now + 4 * 60_000 + 1).toISOString(), false, now)).toMatch(/10 分钟.*约 5 分钟/u);
    expect(speakNote(new Date(now + 3600_000).toISOString(), true, now)).toMatch(/禁言到/u);
  });
});

describe("M6.3 crowds", () => {
  it("C1 the arrow points at the nearest crowd more than 8 tiles away", () => {
    const crowds = [{ center: { x: 12, y: 10 }, count: 3 }, { center: { x: 10, y: 45 }, count: 9 }, { center: { x: 40, y: 10 }, count: 1 }];
    const nearest = nearestCrowd(crowds, { x: 10, y: 10 });
    expect(nearest?.crowd.count).toBe(1);
    expect(nearest?.distance).toBe(30);
    expect(nearest?.angle).toBe(0);
    expect(nearestCrowd(crowds, null)).toBeNull();
    expect(nearestCrowd([crowds[0]!], { x: 10, y: 10 })).toBeNull();
  });

  it("C2 lands two to four tiles from the crowd centre on a walkable tile", () => {
    const walkable = (t: { x: number; y: number }) => t.y >= 22;
    const tile = landingNear({ x: 20, y: 20 }, walkable);
    expect(tile).not.toBeNull();
    expect(Math.max(Math.abs(tile!.x - 20), Math.abs(tile!.y - 20))).toBe(2);
    expect(walkable(tile!)).toBe(true);
    expect(landingNear({ x: 0, y: 0 }, () => false)).toBeNull();
  });
});
