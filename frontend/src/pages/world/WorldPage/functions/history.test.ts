import { expect, it } from "vitest";
import type { InboxEntry, Message } from "@/infrastructure/contract";
import { clearPoint, forgetUpTo, inboxAfterClear } from "./history";

const message = (seq: number): Message => ({
  conversation: "c1", seq, author: { kind: "System" }, body: "m" + seq, flags: [],
  sentAt: "2026-12-08T00:00:00Z", hash: "0".repeat(64),
});
const entry = (conversation: string, last?: number): InboxEntry => ({
  conversation, channel: { kind: "Direct" }, unread: 0, last: last === undefined ? undefined : { ...message(last), conversation },
});

it("H1 清空点取本机已加载与收件箱预览中较新的一条", () => {
  expect(clearPoint(undefined, undefined)).toBe(0);
  expect(clearPoint([message(3), message(5)], entry("c1", 4))).toBe(5);
  expect(clearPoint([message(2)], entry("c1", 7))).toBe(7);
});

it("H2 清空后只留更新的消息，收件箱移除没有新消息的会话", () => {
  expect(forgetUpTo([message(4), message(5), message(6)], 5).map((m) => m.seq)).toEqual([6]);
  const inbox = [entry("c1", 5), entry("c2", 9)];
  expect(inboxAfterClear(inbox, "c1", 5).map((e) => e.conversation)).toEqual(["c2"]);
  expect(inboxAfterClear([entry("c1", 6)], "c1", 5)).toHaveLength(1);
});
