import { beforeEach, expect, it } from "vitest";
import type { OwnerAsk } from "@/infrastructure/contract";
import { addAsk, getAsksSnap, removeAsk, setAsks } from "./askStore";

const ask = (id: string, minute: number): OwnerAsk => ({
  id, question: "要不要接受永久好友？", options: ["接受", "再等等"],
  askedAt: new Date(Date.UTC(2026, 11, 1, 12, minute)).toISOString(), expiresAt: new Date(Date.UTC(2026, 11, 1, 12, minute + 30)).toISOString(),
});

beforeEach(() => setAsks([]));

it("keeps asks ordered by time and de-duplicates by id", () => {
  addAsk(ask("b", 5));
  addAsk(ask("a", 1));
  addAsk(ask("b", 5));
  expect(getAsksSnap().map((a) => a.id)).toEqual(["a", "b"]);
});

it("removes a closed ask and ignores unknown ids", () => {
  addAsk(ask("a", 1));
  removeAsk("missing");
  removeAsk("a");
  expect(getAsksSnap()).toEqual([]);
});
