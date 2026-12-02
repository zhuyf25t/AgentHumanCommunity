import { expect, it } from "vitest";
import type { Circle, Event, InboxEntry, Invitation, Message, Relations, SocialEvent } from "@/infrastructure/contract";
import { applyRelay, movedEnough, type RelayInput, type RelayOutcome } from "./relay";

const firstTime = "2026-12-01T12:00:00.000Z";
const laterTime = "2026-12-01T12:01:00.000Z";

function relations(overrides: Partial<Relations> = {}): Relations {
  return { friends: [], circles: [], groups: [], incoming: [], outgoing: [], blocked: [], ...overrides };
}

function state(overrides: Partial<RelayInput> = {}): RelayInput {
  return Object.freeze({ relations: relations(), inbox: [], messages: new Map(), nearby: [], ...overrides });
}

function circle(id: string, members: string[] = ["peer"]): Circle {
  return {
    id, conversation: "chat-" + id, creator: "peer", name: id, center: { x: 1, y: 2 },
    phase: { kind: "Settled", openness: "Open" }, members,
  };
}

function message(seq: number, conversation = "chat", sentAt = firstTime): Message {
  return { conversation, seq, sentAt, author: { kind: "System" }, body: "消息", flags: [], hash: "hash-" + seq };
}

function inbox(conversation: string, unread: number, last?: Message): InboxEntry {
  return { conversation, unread, channel: { kind: "Direct" }, last };
}

function social(input: RelayInput, event: SocialEvent): RelayOutcome {
  return applyRelay(input, { kind: "Social", event }, "me");
}

function posted(input: RelayInput, value: Message, audience = ["me", "peer"]): RelayOutcome {
  return applyRelay(input, { kind: "Chat", event: { kind: "Posted", message: value, audience } }, "me");
}

function expectUnchanged(input: RelayInput, outcome: RelayOutcome): void {
  expect(outcome.relations).toBe(input.relations);
  expect(outcome.inbox).toBe(input.inbox);
  expect(outcome.messages).toBe(input.messages);
  expect(outcome.nearby).toBe(input.nearby);
  expect(outcome.refresh).toEqual({ social: false, nearby: false });
  expect(outcome.touchedConversation).toBeNull();
}

it("U1 按邀请方向追加，按双方与完整主题替换，从旁观者处忽略", () => {
  const toMe: Invitation = {
    from: "peer", to: "me", subject: { kind: "ToCircle", circle: "one" }, expiresAt: firstTime,
  };
  const fromMe: Invitation = { ...toMe, from: "me", to: "peer" };
  const otherCircle: Invitation = { ...toMe, subject: { kind: "ToCircle", circle: "two" } };
  const input = state({ relations: relations({ incoming: [otherCircle] }) });
  Object.freeze(input.relations?.incoming);
  const received = social(input, { kind: "InvitationSent", invitation: toMe });
  expect(received).not.toBe(input);
  expect(received.relations?.incoming).toEqual([otherCircle, toMe]);
  expect(received.relations?.outgoing).toBe(input.relations?.outgoing);
  expect(input.relations?.incoming).toEqual([otherCircle]);
  expect(received.inbox).toBe(input.inbox);
  expect(received.messages).toBe(input.messages);
  expect(received.nearby).toBe(input.nearby);

  const sent = social(received, { kind: "InvitationSent", invitation: fromMe });
  expect(sent.relations?.outgoing).toEqual([fromMe]);
  expect(sent.relations?.incoming).toBe(received.relations?.incoming);

  const renewed = { ...toMe, expiresAt: laterTime };
  const replaced = social(sent, { kind: "InvitationSent", invitation: renewed });
  expect(replaced.relations?.incoming).toEqual([otherCircle, renewed]);
  expect(replaced.relations?.incoming[1]).toBe(renewed);
  expect(replaced.relations?.outgoing).toBe(sent.relations?.outgoing);
  const unrelated = { ...toMe, to: "another-peer" };
  expectUnchanged(replaced, social(replaced, { kind: "InvitationSent", invitation: unrelated }));
});

it("U2 按邀请键关闭来信或去信，接受后才补取", () => {
  const toMe: Invitation = { from: "peer", to: "me", subject: { kind: "Acquaint" }, expiresAt: firstTime };
  const fromMe: Invitation = { ...toMe, from: "me", to: "peer" };
  const promote: Invitation = { ...toMe, subject: { kind: "Promote" } };
  const input = state({ relations: relations({ incoming: [toMe, promote], outgoing: [fromMe] }) });
  const accepted = social(input, { kind: "InvitationClosed", invitation: toMe, accepted: true });
  expect(accepted.relations?.incoming).toEqual([promote]);
  expect(accepted.relations?.outgoing).toBe(input.relations?.outgoing);
  expect(accepted.refresh).toEqual({ social: true, nearby: false });

  const declined = social(accepted, { kind: "InvitationClosed", invitation: fromMe, accepted: false });
  expect(declined.relations?.outgoing).toEqual([]);
  expect(declined.relations?.incoming).toBe(accepted.relations?.incoming);
  expect(declined.refresh).toEqual({ social: false, nearby: false });
  expect(input.relations?.incoming).toEqual([toMe, promote]);
  expect(input.relations?.outgoing).toEqual([fromMe]);

  const unrelated = { ...toMe, to: "another-peer" };
  expectUnchanged(input, social(input, { kind: "InvitationClosed", invitation: unrelated, accepted: true }));
});

it("U3 仅为涉及我的好友变化补取已加载的关系和收件箱", () => {
  const input = state();
  const change: SocialEvent = { kind: "FriendshipChanged", a: "me", b: "peer" };
  const first = social(input, change);
  expect(first.refresh).toEqual({ social: true, nearby: false });
  expect(first.relations).toBe(input.relations);
  expect(first.inbox).toBe(input.inbox);
  expect(social(input, { ...change, a: "peer", b: "me" }).refresh.social).toBe(true);
  expectUnchanged(input, social(input, { ...change, a: "another-peer" }));
});

it("U4 nearby 按 id 追加、替换和删除，关系只保留我所在的未消散圈", () => {
  const existing = circle("existing", ["me"]);
  const changed = circle("changed");
  const initialNearby = Object.freeze([existing]);
  const input = state({ nearby: initialNearby, relations: relations({ circles: [existing] }) });
  const added = social(input, { kind: "CircleChanged", circle: changed });
  expect(added.nearby).toEqual([existing, changed]);
  expect(added.relations).toBe(input.relations);

  const joined = { ...changed, name: "新圈名", members: ["peer", "me"] };
  const member = social(added, { kind: "CircleChanged", circle: joined });
  expect(member.nearby).toEqual([existing, joined]);
  expect(member.relations?.circles).toEqual([existing, joined]);
  expect(member.relations?.incoming).toBe(input.relations?.incoming);

  const left = social(member, { kind: "CircleChanged", circle: changed });
  expect(left.nearby).toEqual([existing, changed]);
  expect(left.relations?.circles).toEqual([existing]);

  const ended: Circle = { ...joined, phase: { kind: "Dissolved" } };
  const dissolved = social(member, { kind: "CircleChanged", circle: ended });
  expect(dissolved.nearby).toEqual([existing]);
  expect(dissolved.relations?.circles).toEqual([existing]);
  expect(dissolved.refresh).toEqual({ social: false, nearby: false });
  expectUnchanged(input, social(input, { kind: "CircleChanged", circle: ended }));
  expect(input.nearby).toBe(initialNearby);
  expect(input.relations?.circles).toEqual([existing]);
});

it("U5 已加载会话按 seq 合并、去重和升序排列，保留其他会话引用", () => {
  const third = message(3);
  const first = message(1);
  const oldSecond = message(2);
  const second = { ...oldSecond, body: "新消息" };
  const cached = Object.freeze([oldSecond, third]);
  const other = [message(1, "other")];
  const input = state({ messages: new Map([["chat", cached], ["other", other]]) });

  const merged = posted(input, first);
  expect(merged.touchedConversation).toBe("chat");
  expect(merged.messages.get("chat")).toEqual([first, oldSecond, third]);
  const replaced = posted(merged, second);
  expect(posted(replaced, second).messages.get("chat")).toEqual([first, second, third]);
  expect(replaced.messages.get("other")).toBe(other);
  expect(input.messages.get("chat")).toBe(cached);
  expect(cached).toEqual([oldSecond, third]);

  const loadedEmpty = state({ messages: new Map([["chat", []]]) });
  expect(posted(loadedEmpty, first).touchedConversation).toBe("chat");
});

it("U6 收件箱按 seq 差增加未读并按发送时间重排，缺失会话时补取", () => {
  const other = inbox("other", 1, message(1, "other", "2026-12-01T12:00:30.000Z"));
  const entry = inbox("chat", 2, message(3));
  const empty = inbox("empty", 0);
  const input = state({ inbox: Object.freeze([other, entry, empty]) });
  const fifth = { ...message(5, "chat", laterTime), author: { kind: "Player", id: "me", via: "Human" } } satisfies Message;
  const updated = posted(input, fifth);
  expect(updated.inbox).toEqual([{ ...entry, unread: 4, last: fifth }, other, empty]);
  expect(updated.inbox[1]).toBe(other);
  expect(updated.messages).toBe(input.messages);
  expect(updated.touchedConversation).toBeNull();
  expect(updated.refresh.social).toBe(false);
  expect(input.inbox).toEqual([other, entry, empty]);

  const emptyFirst = message(1, "empty", laterTime);
  expect(posted(input, emptyFirst).inbox[0]).toEqual({ ...empty, unread: 1, last: emptyFirst });
  const missing = posted(input, message(1, "missing"));
  expect(missing.inbox).toBe(input.inbox);
  expect(missing.refresh.social).toBe(true);
  expectUnchanged(input, posted(input, fifth, ["peer"]));
});

it("U7 迟到 seq 可以补齐历史，收件箱最新消息与未读不会倒退", () => {
  const input = state({ inbox: [inbox("chat", 0)], messages: new Map([["chat", []]]) });
  const fifth = message(5, "chat", laterTime);
  const fourth = message(4);
  const latest = posted(input, fifth);
  const late = posted(latest, fourth);
  expect(late.inbox).toBe(latest.inbox);
  expect(late.inbox[0]).toMatchObject({ last: fifth, unread: 5 });
  expect(late.messages.get("chat")).toEqual([fourth, fifth]);
  expect(posted(late, fifth).inbox[0]?.unread).toBe(5);
});

it("U8b GroupChanged：与我有关时重新读取关系，无关时不动", () => {
  const mine = { id: "group", conversation: "chat-group", name: "组", owner: "me", members: ["me"], phase: { kind: "Active" as const } };
  const other = { ...mine, id: "other", owner: "peer", members: ["peer"] };
  const input = state();
  expect(applyRelay(input, { kind: "Social", event: { kind: "GroupChanged", group: mine } }, "me").refresh.social).toBe(true);
  expect(applyRelay(state({ relations: null }), { kind: "Social", event: { kind: "GroupChanged", group: other } }, "me").refresh.social).toBe(true);
  expectUnchanged(input, applyRelay(input, { kind: "Social", event: { kind: "GroupChanged", group: other } }, "me"));
});

it("U8 忽略未知事件和全部 World 事件", () => {
  const events: Event[] = [
    { kind: "Unknown" } as unknown as Event,
    { kind: "Social", event: { kind: "Unknown" } } as unknown as Event,
    { kind: "Chat", event: { kind: "Unknown" } } as unknown as Event,
    { kind: "World", event: { kind: "ControlChanged", account: "me", controller: { kind: "Human" } } },
    {
      kind: "World",
      event: { kind: "GateChanged", account: "me", gate: { presence: { delegation: "Human", worldPages: 1 }, blockers: [] } },
    },
    { kind: "World", event: { kind: "Repelled", target: "me", by: "peer", controller: { kind: "Human" } } },
  ];
  const input = state();
  const unloaded = state({ relations: null });
  for (const event of events) {
    expectUnchanged(input, applyRelay(input, event, "me"));
    expectUnchanged(unloaded, applyRelay(unloaded, event, "me"));
  }
});

it("U9 未加载关系时为邀请、好友和圈事件补取，仍即时更新 nearby", () => {
  const input = state({ relations: null });
  const invitation: Invitation = { from: "peer", to: "me", subject: { kind: "Acquaint" }, expiresAt: firstTime };
  const joining = circle("new", ["peer", "me"]);
  const events: SocialEvent[] = [
    { kind: "InvitationSent", invitation },
    { kind: "InvitationClosed", invitation, accepted: false },
    { kind: "FriendshipChanged", a: "me", b: "peer" },
    { kind: "CircleChanged", circle: joining },
  ];
  for (const event of events) {
    const outcome = social(input, event);
    expect(outcome.relations).toBeNull();
    expect(outcome.refresh).toEqual({ social: true, nearby: false });
    expect(outcome.nearby).toEqual(event.kind === "CircleChanged" ? [joining] : []);
  }
});

it("U10 初次取数以及欧氏距离至少四格时触发移动刷新", () => {
  const last = { x: 10, y: 10 };
  expect(movedEnough(null, last, 4)).toBe(true);
  expect(movedEnough(last, { x: 13.9, y: 10 }, 4)).toBe(false);
  expect(movedEnough(last, { x: 14, y: 10 }, 4)).toBe(true);
  expect(movedEnough(last, { x: 13, y: 13 }, 4)).toBe(true);
});
