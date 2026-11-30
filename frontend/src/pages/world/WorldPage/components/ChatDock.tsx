import { useLayoutEffect, useRef } from "react";
import type { Message } from "@/infrastructure/contract";
import { useCards } from "@/shared/stores/cardStore";
import { setChat, useChat } from "@/shared/stores/chatStore";
import { useSocial } from "@/shared/stores/socialStore";
import { palette } from "@/shared/theme";
import { authorLabel, codePoints, riskNotes } from "../functions/chat";
import { socialErrorText } from "../functions/social";
import type { ConversationController } from "../hooks/useConversation";
import { usePlayerNames } from "../hooks/usePlayerNames";

const labels = [
  { text: "人类", color: palette.human },
  { text: "Agent", color: palette.agent },
  { text: "系统", color: palette.system },
] as const;

const emptyMessages: readonly Message[] = [];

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
  const expanded = accountId !== null && chat.expanded;
  const messages = (chat.open && chat.messages.get(chat.open)) || emptyMessages;
  const friends = new Map(relations?.friends.map((friend) => [friend.conversation, friend]));
  const directs = inbox.filter((entry) => entry.channel.kind === "Direct");
  const rows = directs.map((entry) => {
    const friend = friends.get(entry.conversation);
    const expired = !friend || (friend.tier.kind === "Temporary" && Date.parse(friend.tier.expiresAt) <= Date.now());
    let peer = friend?.other;
    if (!peer) {
      const author = chat.messages.get(entry.conversation)?.find(({ author }) =>
        author.kind === "Player" && author.id !== accountId)?.author;
      if (author?.kind === "Player") peer = author.id;
    }
    return { entry, peer, expired };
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
  const error = conversation.error;
  const unavailable = error?.kind === "command" && error.error.kind === "Forbidden" && error.error.reason === "conversation";
  const writable = !!friend && !relations?.blocked.includes(friend.other) && !unavailable &&
    (friend.tier.kind === "Permanent" || Date.parse(friend.tier.expiresAt) > Date.now());
  const count = codePoints(conversation.draft);
  const canSend = writable && !conversation.sending && count > 0 && count <= 500;
  const unread = inbox.reduce((sum, entry) => sum + entry.unread, 0);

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
          <nav aria-label="私聊会话" className="max-h-24 shrink-0 overflow-y-auto border-y border-ink/30 bg-paper-deep/65 px-2 py-1">
            {rows.length === 0 && <p className="py-1 text-xs opacity-70">暂无会话。</p>}
            {rows.map(({ entry, peer, expired }) => (
              <button key={entry.conversation} type="button" data-testid="conversation-item" data-conversation={entry.conversation}
                aria-pressed={entry.conversation === chat.open}
                className="flex w-full items-center gap-2 px-2 py-1 text-left text-xs hover:bg-paper aria-pressed:bg-paper aria-pressed:font-bold"
                onClick={() => setChat((state) => ({ ...state, open: entry.conversation, expanded: true }))}>
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{peer ? nameOf(peer) : "已过期的私聊"}</span>
                {expired && peer && <span className="font-normal opacity-70">已过期</span>}
                <span data-testid="conversation-unread" aria-label={`未读 ${entry.unread} 条`}>{entry.unread}</span>
              </button>
            ))}
          </nav>
          {chat.open ? (
            <>
              <MessageHistory key={chat.open} messages={selected || friend ? messages : emptyMessages}
                accountId={accountId} nameOf={nameOf} conversation={conversation}
                canLoadEarlier={!!(selected || friend) && (messages[0]?.seq ?? 0) > 1 && !chat.reachedStart.has(chat.open)} />
              <div className="shrink-0 border-t border-ink/30 px-2.5 py-2">
                {!writable && (
                  <p data-testid="chat-readonly" className="mb-1 text-xs">
                    <span data-testid={unavailable ? "chat-error" : undefined}>好友关系已失效，再次搭话后可继续聊天</span>
                  </p>
                )}
                {error && !unavailable && (
                  <p role="alert" data-testid="chat-error" className="mb-1 text-xs">{socialErrorText(error)}</p>
                )}
                <div className="flex items-end gap-2">
                  <textarea rows={2} data-testid="chat-input" aria-label="消息正文" placeholder="输入消息…"
                    className="min-w-0 flex-1 resize-none border border-ink/60 bg-paper px-2 py-1 text-sm disabled:opacity-50"
                    value={conversation.draft} disabled={!writable} readOnly={conversation.sending}
                    onChange={(event) => conversation.setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                      event.preventDefault();
                      if (canSend && !event.repeat) conversation.send();
                    }} />
                  <button type="button" data-testid="chat-send" className="pixel-button" disabled={!canSend} onClick={conversation.send}>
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
