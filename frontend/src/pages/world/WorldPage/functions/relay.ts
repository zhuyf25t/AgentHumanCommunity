import type { ChatEvent, Circle, Event, InboxEntry, Invitation, Message, Relations, SocialEvent } from "@/infrastructure/contract";
import type { Pos } from "@/shared/map/camera";
import { mergeMessages } from "./chat";

export type RelayInput = {
  relations: Relations | null;
  inbox: readonly InboxEntry[];
  messages: ReadonlyMap<string, readonly Message[]>;
  nearby: readonly Circle[];
};
export type RelayRefresh = { social: boolean; nearby: boolean };
export type RelayOutcome = RelayInput & {
  refresh: RelayRefresh;
  touchedConversation: string | null;
};

function sameInvitation(left: Invitation, right: Invitation): boolean {
  if (left.from !== right.from || left.to !== right.to) return false;
  const subject = left.subject;
  const other = right.subject;
  if (subject.kind === "ToCircle") return other.kind === "ToCircle" && subject.circle === other.circle;
  if (subject.kind === "ToGroup") return other.kind === "ToGroup" && subject.group === other.group;
  return subject.kind === other.kind;
}

function upsert<T>(items: readonly T[], item: T, matches: (existing: T) => boolean): T[] {
  const index = items.findIndex(matches);
  if (index === -1) return [...items, item];
  return [...items.slice(0, index), item, ...items.slice(index + 1).filter((existing) => !matches(existing))];
}

function removeMatching<T>(items: readonly T[], matches: (existing: T) => boolean): T[] | undefined {
  const remaining = items.filter((existing) => !matches(existing));
  return remaining.length === items.length ? undefined : remaining;
}

function applySocial(outcome: RelayOutcome, event: SocialEvent, me: string): void {
  const { relations } = outcome;
  switch (event.kind) {
    case "InvitationSent":
    case "InvitationClosed": {
      if (relations === null) {
        outcome.refresh.social = true;
        return;
      }
      const { invitation } = event;
      if (invitation.to !== me && invitation.from !== me) return;

      const matches = (existing: Invitation) => sameInvitation(existing, invitation);
      const { incoming, outgoing } = relations;
      if (event.kind === "InvitationSent") {
        outcome.relations = {
          ...relations,
          incoming: invitation.to === me ? upsert(incoming, invitation, matches) : incoming,
          outgoing: invitation.from === me ? upsert(outgoing, invitation, matches) : outgoing,
        };
      } else {
        const nextIncoming = removeMatching(incoming, matches) ?? incoming;
        const nextOutgoing = removeMatching(outgoing, matches) ?? outgoing;
        if (nextIncoming !== incoming || nextOutgoing !== outgoing) {
          outcome.relations = { ...relations, incoming: nextIncoming, outgoing: nextOutgoing };
        }
        outcome.refresh.social = event.accepted;
      }
      return;
    }
    case "FriendshipChanged":
      outcome.refresh.social = relations === null || event.a === me || event.b === me;
      return;
    case "GroupChanged": {
      // 永久群（058）：定案、作废、转让、成员变动都以服务端关系为准，与我有关就重新读取。
      const { group } = event;
      outcome.refresh.social = relations === null || group.owner === me || group.members.includes(me)
        || relations.groups.some((existing) => existing.id === group.id);
      return;
    }
    case "CircleChanged": {
      const { circle } = event;
      const matches = (existing: Circle) => existing.id === circle.id;
      const dissolved = circle.phase.kind === "Dissolved";
      outcome.nearby = dissolved
        ? removeMatching(outcome.nearby, matches) ?? outcome.nearby
        : upsert(outcome.nearby, circle, matches);

      if (relations === null) {
        outcome.refresh.social = true;
        return;
      }
      const circles = !dissolved && circle.members.includes(me)
        ? upsert(relations.circles, circle, matches)
        : removeMatching(relations.circles, matches) ?? relations.circles;
      if (circles !== relations.circles) outcome.relations = { ...relations, circles };
      return;
    }
  }
}

function inboxTime({ last }: InboxEntry): number {
  return last === undefined ? -Infinity : Date.parse(last.sentAt);
}

function applyPosted(outcome: RelayOutcome, event: ChatEvent, me: string): void {
  if (!event.audience.includes(me)) return;
  const { message } = event;
  const { conversation, seq } = message;
  const cached = outcome.messages.get(conversation);
  if (cached !== undefined) {
    const messages = new Map(outcome.messages);
    messages.set(conversation, mergeMessages(cached, [message]));
    outcome.messages = messages;
    outcome.touchedConversation = conversation;
  }

  const entry = outcome.inbox.find((item) => item.conversation === conversation);
  if (!entry) {
    outcome.refresh.social = true;
    return;
  }

  // 晚到的旧消息可以补齐历史，但不能倒退收件箱中的最新位置。
  const lastSeq = entry.last?.seq ?? 0;
  if (seq < lastSeq) return;
  const updated = { ...entry, last: message, unread: entry.unread + Math.max(0, seq - lastSeq) };
  outcome.inbox = outcome.inbox
    .map((item) => item === entry ? updated : item)
    .sort((left, right) => inboxTime(right) - inboxTime(left));
}

export function applyRelay(input: RelayInput, event: Event, me: string): RelayOutcome {
  const outcome: RelayOutcome = {
    ...input,
    refresh: { social: false, nearby: false },
    touchedConversation: null,
  };
  if (event.kind === "Social") applySocial(outcome, event.event, me);
  if (event.kind === "Chat" && event.event.kind === "Posted") applyPosted(outcome, event.event, me);
  return outcome;
}

export function movedEnough(last: Pos | null, now: Pos, tiles: number): boolean {
  return last === null || Math.hypot(now.x - last.x, now.y - last.y) >= tiles;
}
