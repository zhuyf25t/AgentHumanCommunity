import { expect, it } from "vitest";
import { AUTO_SNOOZE_MS, loadSnoozed, newPromptClock, saveSnoozed, visiblePrompts } from "./promptSnooze";

const key = (s: string) => s;

it("hides snoozed requests and keeps the rest in order", () => {
  const { shown } = visiblePrompts(["a", "b", "c"], key, new Set(["a"]), newPromptClock(), 0);
  expect(shown).toEqual(["b", "c"]);
});

it("a minute without reaction puts away the head and the backlog behind it, but not newcomers", () => {
  const clock = newPromptClock();
  expect(visiblePrompts(["a", "b", "c"], key, new Set(), clock, 1_000).expired).toEqual([]);
  visiblePrompts(["a", "b", "c", "d"], key, new Set(), clock, 30_000);   // d 在 a 露面之后才到
  const later = visiblePrompts(["a", "b", "c", "d"], key, new Set(), clock, 1_000 + AUTO_SNOOZE_MS);
  expect(later.expired).toEqual(["a", "b", "c"]);
  expect(later.shown).toEqual(["d"]);
});

it("handling the head restarts the minute for the next one", () => {
  const clock = newPromptClock();
  visiblePrompts(["a", "b"], key, new Set(), clock, 0);
  const next = visiblePrompts(["b"], key, new Set(), clock, 50_000);           // a 被处理掉，b 顶上来
  expect(next.expired).toEqual([]);
  expect(visiblePrompts(["b"], key, new Set(), clock, 50_000 + AUTO_SNOOZE_MS - 1).expired).toEqual([]);
  expect(visiblePrompts(["b"], key, new Set(), clock, 50_000 + AUTO_SNOOZE_MS).expired).toEqual(["b"]);
});

it("persists only keys that are still pending", () => {
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
  const kept = saveSnoozed(new Set(["old", "x"]), ["x", "y"], storage);
  expect([...kept]).toEqual(["x"]);
  expect([...loadSnoozed(storage)]).toEqual(["x"]);
});
