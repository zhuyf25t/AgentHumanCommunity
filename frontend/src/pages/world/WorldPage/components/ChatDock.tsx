import { useLayoutEffect, useRef } from "react";
import type { Message } from "@/infrastructure/contract";
import { useCards } from "@/shared/stores/cardStore";
import { setChat, useChat } from "@/shared/stores/chatStore";
import { getLiveWorldSnap, useLiveWorld } from "@/shared/stores/liveWorldStore";
import { useWorldInfo } from "@/shared/stores/worldStore";
import { useSocial } from "@/shared/stores/socialStore";
import { palette } from "@/shared/theme";
import { authorLabel, codePoints, riskNotes } from "../functions/chat";
import { chatWritability, type Writability } from "../functions/circles";
import { agentAwayFromWorld, delegationView } from "../functions/delegation";
import { socialErrorText } from "../functions/social";
import type { ConversationController } from "../hooks/useConversation";
import { usePlayerNames } from "../hooks/usePlayerNames";

const labels = [
  { text: "人类", color: palette.human },
  { text: "Agent", color: palette.agent },
  { text: "系统", color: palette.system },
] as const;

const emptyMessages: readonly Message[] = [];

const readOnlyText: Record<Extract<Writability, { writable: false }>["reason"] | "agentAway", string> = {
  agentAway: "角色由 Agent 托管且不在世界中；切回人类即可发言",
  outOfCircle: "回到圈内才能发言",
  dissolved: "圈已消散，只能查看记录",
  notMember: "你已不在这个圈",
  expiredFriend: "好友关系已失效，再次搭话后可继续聊天",
  unknown: "暂时无法确认会话权限",
};

type Props = { accountId: string | null; conversation: ConversationController };

function MessageHistory({ messages, nameOf, accountId, canLoadEarlier, conversation }: {
  messages: readonly Message[];
  nameOf: (id: string) => string;
  accountId: string;
  canLoadEarlier: boolean;
  conversation: ConversationController;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const previous = useRef<{ first: number | undefined; height: number } | null>(null);
  const first = messages[0]?.seq;
  const last = messages.at(-1)?.seq;

  useLayoutEffect(() => {
    const element = scroll.current;
    if (!element) return;
    const old = previous.current;
    if (old?.first !== undefined && first !== undefined && first < old.first) {
      // 向前分页后，让正在阅读的消息留在原位置。
      element.scrollTop += element.scrollHeight - old.height;
    } else if (!old || old.height - element.scrollTop - element.clientHeight <= 12) {
      element.scrollTop = element.scrollHeight;
    }
    previous.current = { first, height: element.scrollHeight };
  }, [first, last]);

  return (
    <div ref={scroll} aria-label="聊天记录" className="min-h-12 flex-1 overflow-y-auto overscroll-contain px-3 py-2 [overflow-anchor:none]">
      {canLoadEarlier && (
        <button type="button" data-testid="history-earlier" className="mx-auto mb-2 block text-xs underline"
          disabled={conversation.loadingEarlier} onClick={conversation.loadEarlier}>
          {conversation.loadingEarlier ? "正在加载…" : "加载更早"}
        </button>
      )}
      <ol className="flex flex-col gap-2">
        {messages.map((message) => {
          const author = message.author;
          const label = authorLabel(author);
          const notes = riskNotes(message.flags);
          const mine = author.kind === "Player" && author.id === accountId;
          return (
            <li key={message.seq} data-testid="message" data-seq={message.seq}
              className={`max-w-[92%] border px-2 py-1.5 [overflow-wrap:anywhere] ${
                mine ? "self-end border-ink/40 bg-paper-deep" : "self-start border-ink/25 bg-paper"
              }`}>
              {author.kind === "Player" && (
                <div data-testid="message-author" className="mb-0.5 text-xs font-bold">{nameOf(author.id)}</div>
              )}
              <p data-testid="message-body" className="whitespace-pre-wrap text-sm leading-snug">{message.body}</p>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-2 text-[11px]">
                <span data-testid="message-label" style={{ color: label.color }}>{label.text}</span>
                {notes.length > 0 && <span data-testid="message-risk" style={{ color: palette.system }}>{notes.join(" · ")}</span>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function ChatDock({ accountId, conversation }: Props) {
  const chat = useChat();
  const { inbox, relations } = useSocial();
  const cards = useCards();
  const { localPos, gate, self } = useLiveWorld();
  const delegation = delegationView(gate);
  const rules = useWorldInfo()?.rules;
  const expanded = accountId !== null && chat.expanded;
  const messages = (chat.open && chat.messages.get(chat.open)) || emptyMessages;
  const friends = new Map(relations?.friends.map((friend) => [friend.conversation, friend]));
  const circles = new Map(relations?.circles.map((circle) => [circle.conversation, circle]));
  const channels = inbox.filter((entry) => entry.channel.kind === "Direct" || entry.channel.kind === "InCircle");
  const rows = channels.map((entry) => {
    if (entry.channel.kind === "InCircle") {
      return { entry, circleName: circles.get(entry.conversation)?.name ?? "已消散的圈", peer: undefined, expired: false };
    }
    const friend = friends.get(entry.conversation);
    const expired = !friend || (friend.tier.kind === "Temporary" && Date.parse(friend.tier.expiresAt) <= Date.now());
    let peer = friend?.other;
    if (!peer) {
      const author = chat.messages.get(entry.conversation)?.find(({ author }) =>
        author.kind === "Player" && author.id !== accountId)?.author;
      if (author?.kind === "Player") peer = author.id;
    }
    return { entry, peer, expired, circleName: undefined };
  });

  const ids = new Set<string>();
  if (expanded) {
    for (const { peer } of rows) if (peer) ids.add(peer);
    for (const { author } of messages) if (author.kind === "Player") ids.add(author.id);
  }
  usePlayerNames([...ids]);
  function nameOf(id: string) {
    const cached = cards.get(id);
    return cached?.kind === "known" ? cached.card.face.displayName : id.slice(0, 8);
  }

  const selected = rows.find(({ entry }) => entry.conversation === chat.open);
  const friend = chat.open ? friends.get(chat.open) : undefined;
  const circle = chat.open ? circles.get(chat.open) : undefined;
  const readable = !!(selected || friend || circle);
  const channel = selected?.entry.channel.kind ?? (circle ? "InCircle" : friend ? "Direct" : undefined);
  // 退出圈或删除好友后，两份列表都可能移除当前项，仍需区分两种只读提示。
  const lastChannel = useRef<{ id: string; kind: string } | null>(null);
  useLayoutEffect(() => {
    if (chat.open && channel) lastChannel.current = { id: chat.open, kind: channel };
  }, [chat.open, channel]);
  const direct = (channel ?? (lastChannel.current?.id === chat.open ? lastChannel.current?.kind : undefined)) === "Direct";
  const access = chat.open && rules
    ? chatWritability(chat.open, inbox, relations, localPos, rules.circleRadius, Date.now())
    : { writable: false, reason: "unknown" } as const;
  let reason: keyof typeof readOnlyText | undefined = access.writable ? undefined : access.reason;
  if (direct && reason === "notMember") reason = "expiredFriend";
  const error = conversation.error;
  const command = error?.kind === "command" ? error.error : null;
  const denied = command?.kind === "Forbidden" && command.reason === "conversation";
  const dissolved = command?.kind === "Conflict" && command.reason === "circleDissolved";
  if (denied) reason = direct ? "expiredFriend" : "notMember";
  if (dissolved) reason = "dissolved";
  const agentAway = agentAwayFromWorld(delegation, self !== null);
  if (agentAway) reason = "agentAway";
  const writable = reason === undefined;
  const serverAgentAway = delegation?.delegation === "Agent" && command?.kind === "Conflict" && command.reason === "notInWorld";
  const serverText = serverAgentAway ? readOnlyText.agentAway
    : command?.kind === "OutOfRange" && !direct ? readOnlyText.outOfCircle
    : error ? socialErrorText(error) : null;
  const count = codePoints(conversation.draft);
  const canSend = writable && !conversation.sending && count > 0 && count <= 500;
  const unread = inbox.reduce((sum, entry) => sum + entry.unread, 0);

  function send() {
    const current = getLiveWorldSnap();
    if (canSend && !agentAwayFromWorld(delegationView(current.gate), current.self !== null)) conversation.send();
  }

  return (
    <section data-testid="chat-dock" aria-label="聊天" className={`pixel-panel absolute right-3 bottom-3 z-10 flex max-w-[calc(100%-1.5rem)] flex-col ${
      expanded ? "h-[min(29rem,55dvh)] w-96" : "w-80"
    }`}>
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-2.5 py-1.5">
        <h2>
          <button type="button" className="flex items-center gap-2 text-sm font-bold" disabled={!accountId}
            aria-expanded={expanded} onClick={() => setChat((state) => ({ ...state, expanded: !state.expanded }))}>
            聊天 <span className="text-xs font-normal" aria-label={`未读 ${unread} 条`}>
              ✉<span data-testid="chat-unread-total">{unread}</span>
            </span>
          </button>
        </h2>
        <div className="flex flex-wrap gap-x-2.5 text-[11px]">
          {labels.map((label) => (
            <span key={label.text} className="flex items-center gap-1">
              <span aria-hidden="true" className="inline-block h-2.5 w-2.5 border border-ink" style={{ background: label.color }} />
              {label.text}
            </span>
          ))}
        </div>
      </header>
      {expanded && accountId && (
        <>
          <nav aria-label="聊天会话" className="max-h-24 shrink-0 overflow-y-auto border-y border-ink/30 bg-paper-deep/65 px-2 py-1">
            {rows.length === 0 && <p className="py-1 text-xs opacity-70">暂无会话。</p>}
            {rows.map(({ entry, peer, expired, circleName }) => (
              <button key={entry.conversation} type="button" data-testid="conversation-item" data-conversation={entry.conversation} data-channel={entry.channel.kind}
                aria-pressed={entry.conversation === chat.open}
                className="flex w-full items-center gap-2 px-2 py-1 text-left text-xs hover:bg-paper aria-pressed:bg-paper aria-pressed:font-bold"
                onClick={() => setChat((state) => ({ ...state, open: entry.conversation, expanded: true }))}>
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{circleName !== undefined ? "◯ " + circleName : peer ? nameOf(peer) : "已过期的私聊"}</span>
                {expired && peer && <span className="font-normal opacity-70">已过期</span>}
                <span data-testid="conversation-unread" aria-label={`未读 ${entry.unread} 条`}>{entry.unread}</span>
              </button>
            ))}
          </nav>
          {chat.open ? (
            <>
              <MessageHistory key={chat.open} messages={readable ? messages : emptyMessages}
                accountId={accountId} nameOf={nameOf} conversation={conversation}
                canLoadEarlier={readable && (messages[0]?.seq ?? 0) > 1 && !chat.reachedStart.has(chat.open)} />
              <div className="shrink-0 border-t border-ink/30 px-2.5 py-2">
                {reason && (
                  <p data-testid="chat-readonly" className="mb-1 text-xs">
                    <span data-testid={denied || dissolved || serverText === readOnlyText[reason] ? "chat-error" : undefined}>
                      {readOnlyText[reason]}
                    </span>
                  </p>
                )}
                {serverText && !denied && !dissolved && (!reason || readOnlyText[reason] !== serverText) && (
                  <p role="alert" data-testid="chat-error" className="mb-1 text-xs">{serverText}</p>
                )}
                <div className="flex items-end gap-2">
                  <textarea rows={2} data-testid="chat-input" aria-label="消息正文" placeholder="输入消息…"
                    className="min-w-0 flex-1 resize-none border border-ink/60 bg-paper px-2 py-1 text-sm disabled:opacity-50"
                    value={conversation.draft} disabled={!writable} readOnly={conversation.sending}
                    onChange={(event) => conversation.setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                      event.preventDefault();
                      if (!event.repeat) send();
                    }} />
                  <button type="button" data-testid="chat-send" className="pixel-button" disabled={!canSend} onClick={send}>
                    {conversation.sending ? "发送中…" : "发送"}
                  </button>
                </div>
                {count > 500 && <p role="alert" className="mt-1 text-xs">{count}/500 字</p>}
              </div>
            </>
          ) : rows.length > 0 && <p className="p-3 text-xs opacity-70">选择会话查看消息。</p>}
        </>
      )}
    </section>
  );
}
