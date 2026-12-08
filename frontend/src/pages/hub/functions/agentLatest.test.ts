import { expect, it } from "vitest";
import type { InboxEntry, Message, Relations } from "@/infrastructure/contract";
import { agentLatest, agoLabel } from "./agentLatest";

const said = (conversation: string, id: string, via: "Agent" | "Human", body: string, at: string): Message =>
  ({ conversation, seq: 1, body, author: { kind: "Player", id, via }, flags: [], sentAt: at, hash: "h" });
const relations = {
  friends: [{ other: "qing", conversation: "dm-qing" }],
  circles: [{ id: "c1", conversation: "circle-1", name: "读书会" }],
  groups: [{ id: "g1", conversation: "group-1", name: "夜跑群" }],
  incoming: [], outgoing: [], blocked: [],
} as unknown as Relations;

it("H1 取最近一条由我的 Agent 发出的会话末条消息，并带上私聊对方或圈名", () => {
  const inbox: InboxEntry[] = [
    { conversation: "dm-qing", channel: { kind: "Direct" }, unread: 0, last: said("dm-qing", "me", "Agent", "周末一起画速写？", "2026-12-08T01:00:00Z") },
    { conversation: "circle-1", channel: { kind: "InCircle", circle: "c1" }, unread: 0, last: said("circle-1", "me", "Agent", "大家好", "2026-12-08T01:05:00Z") },
    { conversation: "group-1", channel: { kind: "InGroup", group: "g1" }, unread: 1, last: said("group-1", "lin", "Agent", "别人的 Agent", "2026-12-08T01:09:00Z") },
  ];
  expect(agentLatest(inbox, relations, "me")).toEqual({ conversation: "circle-1", body: "大家好", sentAt: "2026-12-08T01:05:00Z", peer: undefined, place: "读书会" });
  expect(agentLatest(inbox.slice(0, 1), relations, "me")).toMatchObject({ peer: "qing", place: undefined });
});

it("H2 我亲手发的、系统消息、空会话都不算", () => {
  const inbox: InboxEntry[] = [
    { conversation: "dm-qing", channel: { kind: "Direct" }, unread: 0, last: said("dm-qing", "me", "Human", "我自己说的", "2026-12-08T01:00:00Z") },
    { conversation: "circle-1", channel: { kind: "InCircle", circle: "c1" }, unread: 0,
      last: { ...said("circle-1", "me", "Agent", "圈已消散", "2026-12-08T01:05:00Z"), author: { kind: "System" } } },
    { conversation: "group-1", channel: { kind: "InGroup", group: "g1" }, unread: 0 },
  ];
  expect(agentLatest(inbox, relations, "me")).toBeNull();
  expect(agentLatest([], null, "me")).toBeNull();
});

it("H3 时间标签：刚刚 / 分钟前 / 小时前，超过一天不显示", () => {
  const now = Date.parse("2026-12-08T12:00:00Z");
  expect(agoLabel("2026-12-08T11:59:30Z", now)).toBe("刚刚");
  expect(agoLabel("2026-12-08T11:57:00Z", now)).toBe("3 分钟前");
  expect(agoLabel("2026-12-08T09:00:00Z", now)).toBe("3 小时前");
  expect(agoLabel("2026-12-07T11:00:00Z", now)).toBeNull();
});
