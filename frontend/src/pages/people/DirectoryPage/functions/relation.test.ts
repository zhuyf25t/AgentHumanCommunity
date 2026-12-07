import { expect, it } from "vitest";
import type { Relations } from "@/infrastructure/contract";
import { friendConversation, relationTo } from "./relation";

const base: Relations = { friends: [], circles: [], groups: [], incoming: [], outgoing: [], blocked: [] };
const later = "2026-12-08T00:00:00Z";

it("R1 没有关系数据或毫无关系时不标", () => {
  expect(relationTo(null, "a")).toBeNull();
  expect(relationTo(base, "a")).toBeNull();
});

it("R2 好友分永久 / 临时；屏蔽与待我处理优先", () => {
  const relations: Relations = {
    ...base,
    friends: [{ other: "p", conversation: "c1", tier: { kind: "Permanent" } },
      { other: "t", conversation: "c2", tier: { kind: "Temporary", expiresAt: later } }],
    incoming: [{ from: "t", to: "me", subject: { kind: "Promote" }, expiresAt: later }],
    blocked: ["p"],
  };
  expect(relationTo(relations, "p")).toEqual({ kind: "blocked" });
  expect(relationTo(relations, "t")).toEqual({ kind: "incoming" });
  expect(relationTo({ ...relations, blocked: [], incoming: [] }, "p")).toEqual({ kind: "permanent" });
  expect(relationTo({ ...relations, incoming: [] }, "t")).toEqual({ kind: "temporary" });
});

it("R3 我发出的搭话显示等待；圈邀请不算个人关系", () => {
  const relations: Relations = {
    ...base,
    outgoing: [{ from: "me", to: "x", subject: { kind: "Acquaint" }, expiresAt: later }],
    incoming: [{ from: "y", to: "me", subject: { kind: "ToCircle", circle: "c" } }],
  };
  expect(relationTo(relations, "x")).toEqual({ kind: "outgoing" });
  expect(relationTo(relations, "y")).toBeNull();
});

it("R4 好友名片能直达私聊；非好友、已屏蔽、没数据时没有入口", () => {
  const relations: Relations = {
    ...base,
    friends: [{ other: "p", conversation: "c1", tier: { kind: "Permanent" } },
      { other: "t", conversation: "c2", tier: { kind: "Temporary", expiresAt: later } }],
    blocked: ["t"],
  };
  expect(friendConversation(relations, "p")).toBe("c1");
  expect(friendConversation(relations, "t")).toBeNull();
  expect(friendConversation(relations, "x")).toBeNull();
  expect(friendConversation(null, "p")).toBeNull();
});
