import { useLayoutEffect, useRef, useState } from "react";
import type { Friendship, Group, InboxEntry, Message } from "@/infrastructure/contract";
import { socialClient } from "@/infrastructure/socialClient";
import { useCircles } from "@/shared/stores/circleStore";
import { useSession } from "@/shared/stores/sessionStore";
import { setDockView, useDockView } from "@/shared/stores/dockViewStore";
import { AskCards } from "./AskCards";
import { RequestsView } from "./RequestsView";
import { ChannelColumn, FriendColumn } from "./SideColumns";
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
  voting: "永久群还在表决中，成立后才能发言",
  notMember: "你已不在这个圈",
  expiredFriend: "好友关系已失效，再次搭话后可继续聊天",
  unknown: "暂时无法确认会话权限",
};

type Props = {
  accountId: string | null; conversation: ConversationController; refresh: () => void;
  /** dock：世界页右侧可收起的面板；page：主页 /home 中铺满容器、始终展开（README §18.14）。 */
  variant?: "dock" | "page";
};

/** 临时好友私聊顶部的升级进度（README §18.13，工单 057）：双方各满 3 条才能发起；只能本人确认。 */
function PromoteBanner({ friend, pending, onDone }: { friend: Friendship; pending: boolean; onDone: () => void }) {
  const [state, setState] = useState<{ kind: "idle" | "sending" } | { kind: "failed"; text: string }>({ kind: "idle" });
  const progress = friend.progress;
  if (friend.tier.kind !== "Temporary" || !progress) return null;
  const ready = progress.mine >= progress.needed && progress.theirs >= progress.needed;
  async function promote() {
    setState({ kind: "sending" });
    const result = await socialClient.promote(friend.other);
    if (result.kind === "succeeded") { setState({ kind: "idle" }); onDone(); }
    else setState({ kind: "failed", text: socialErrorText(result.failure) });
  }
  return (
    <div data-testid="promote-banner" data-ready={ready}
      className={`mx-3 mt-2 grid gap-1.5 rounded-[10px] px-3 py-2 text-xs ${ready ? "border border-forming/40 bg-forming/10" : "bg-raise text-muted"}`}>
      {/* 双方进度始终显示（README §18.13；061 r1）：达标后也保留 3/3，再在下面给出申请或等待状态。 */}
      <span data-testid="promote-progress">升永久好友：你 {Math.min(progress.mine, progress.needed)}/{progress.needed} · TA {Math.min(progress.theirs, progress.needed)}/{progress.needed}{ready ? "" : `（双方各发满 ${progress.needed} 条）`}</span>
      {pending ? <span data-testid="promote-pending">已发起永久好友申请，等待对方本人确认。</span>
        : ready && (
          <>
            <span><b className="text-text">可以成为永久好友了</b> · 两人都要亲手确认（Agent 不能代替）</span>
            <button type="button" data-testid="promote-start" className="pixel-button justify-self-start !bg-human !font-bold !text-[#1d1206]"
              disabled={state.kind === "sending"} onClick={() => void promote()}>发起永久好友申请</button>
          </>
        )}
      {state.kind === "failed" && <span role="alert" className="text-danger">{state.text}</span>}
    </div>
  );
}

/** 永久群会话顶部（README §18.13，工单 058）：表决中显示进度；成立后群主可以拉自己的永久好友。 */
function GroupBanner({ group, me, permanentFriends, nameOf, onDone }: {
  group: Group; me: string | null; permanentFriends: readonly string[]; nameOf: (id: string) => string; onDone: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (group.phase.kind === "Voting") {
    const hours = Math.max(0, Math.ceil((Date.parse(group.phase.deadline) - Date.now()) / 3_600_000));
    return (
      <div data-testid="group-voting" className="mx-3 mt-2 rounded-[10px] border border-settled/40 bg-settled/10 px-3 py-2 text-xs">
        <b className="text-text">永久群表决中</b> · 已有 {group.members.length} 人加入，需要 {group.phase.needed} 人 · {hours} 小时内截止。选择在「请求」里，只能本人决定。
      </div>
    );
  }
  if (group.owner !== me) return null;
  const candidates = permanentFriends.filter((id) => !group.members.includes(id));
  async function invite(to: string) {
    const result = await socialClient.inviteToGroup(group.id, to);
    setNote(result.kind === "succeeded" ? `已邀请 ${nameOf(to)}，等 TA 本人接受` : socialErrorText(result.failure));
    setPicking(false);
    onDone();
  }
  return (
    <div data-testid="group-owner" className="mx-3 mt-2 grid gap-1.5 text-xs">
      {picking ? (
        <div className="grid gap-1 rounded-[10px] bg-raise p-2">
          {candidates.length === 0 && <span className="text-muted">没有可以拉进来的永久好友。</span>}
          {candidates.map((id) => (
            <button key={id} type="button" data-testid="group-invite-pick" className="pixel-button justify-start" onClick={() => void invite(id)}>{nameOf(id)}</button>
          ))}
          <button type="button" className="pixel-button" onClick={() => setPicking(false)}>取消</button>
        </div>
      ) : (
        <button type="button" data-testid="group-invite" className="pixel-button justify-self-start" onClick={() => setPicking(true)}>邀请永久好友进群</button>
      )}
      {note && <span role="status" className="text-muted">{note}</span>}
    </div>
  );
}

/** 右侧聊天面板的宽度（README §18.11）；世界页用它给画布与右侧 HUD 让位。 */
export const DOCK_WIDTH_PX = 360;
const DAY_MS = 24 * 3600 * 1000;

type Row = { entry: InboxEntry; peer: string | undefined; expired: boolean; circleName: string | undefined };

function RowButton({ row, active, nameOf, mention, onOpen }: {
  row: Row; active: boolean; nameOf: (id: string) => string; mention: boolean; onOpen: () => void;
}) {
  const { entry, peer, expired, circleName } = row;
  const direct = entry.channel.kind === "Direct";
  const title = circleName !== undefined ? circleName : peer ? nameOf(peer) : "已过期的私聊";
  const kind = direct ? (expired ? "已过期" : "私聊") : entry.channel.kind === "InCircle" ? "圈" : "群";
  const last = entry.last;
  const preview = last ? (last.author.kind === "System" ? last.body : `${last.author.kind === "Player" ? nameOf(last.author.id) : ""}：${last.body}`) : "还没有消息";
  const color = direct ? "var(--color-human)" : entry.channel.kind === "InCircle" ? "var(--color-settled)" : "var(--color-mp-new)";
  return (
    <button type="button" data-testid="conversation-item" data-conversation={entry.conversation} data-channel={entry.channel.kind}
      aria-pressed={active} onClick={onOpen}
      className="flex w-full items-center gap-2.5 rounded-[9px] px-2 py-1.5 text-left hover:bg-raise aria-pressed:bg-raise">
      <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] text-sm font-bold text-ground" style={{ background: color }}>
        {title.slice(0, 1)}
      </span>
      <span className="grid min-w-0 flex-1">
        <span className="truncate text-sm font-medium">{title}</span>
        <small className="truncate text-xs text-muted">{kind} · {preview}</small>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        {direct || mention
          ? <span data-testid="conversation-unread" aria-label={`未读 ${entry.unread} 条`}
              className={entry.unread ? `min-w-5 rounded-full px-1.5 text-center text-[10px] leading-[18px] ${mention ? "bg-mp-new text-ground" : "bg-hp text-white"}` : "sr-only"}>
              {mention && entry.unread ? "@" : ""}{entry.unread}
            </span>
          : <span data-testid="conversation-unread" aria-label={`未读 ${entry.unread} 条`}
              className={entry.unread ? "h-2 w-2 rounded-full bg-muted text-[0px]" : "sr-only"}>{entry.unread}</span>}
      </span>
    </button>
  );
}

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
              className={`max-w-[88%] px-2.5 py-1.5 [overflow-wrap:anywhere] ${
                mine ? "self-end rounded-[12px] rounded-tr-[4px] bg-human/15" : "self-start rounded-[12px] rounded-tl-[4px] bg-raise"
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

export function ChatDock({ accountId, conversation, refresh, variant = "dock" }: Props) {
  const page = variant === "page";
  const chat = useChat();
  const session = useSession();
  const myHandle = session.kind === "signedIn" ? session.actor.account.handle : null;
  const { nearby } = useCircles();
  const view = useDockView();
  const contacts = view === "contacts";
  const { inbox, relations } = useSocial();
  const cards = useCards();
  const { localPos, gate, self } = useLiveWorld();
  const delegation = delegationView(gate);
  const rules = useWorldInfo()?.rules;
  const expanded = accountId !== null && (page || chat.expanded);
  const messages = (chat.open && chat.messages.get(chat.open)) || emptyMessages;
  const friends = new Map(relations?.friends.map((friend) => [friend.conversation, friend]));
  const circles = new Map(relations?.circles.map((circle) => [circle.conversation, circle]));
  const groups = new Map(relations?.groups.map((group) => [group.conversation, group]));
  const rows = inbox.map((entry): Row => {
    if (entry.channel.kind === "InCircle") {
      return { entry, circleName: circles.get(entry.conversation)?.name ?? "已消散的圈", peer: undefined, expired: false };
    }
    if (entry.channel.kind === "InGroup") {   // 永久群（M5）
      return { entry, circleName: groups.get(entry.conversation)?.name ?? "群聊", peer: undefined, expired: false };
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
    ? chatWritability(chat.open, inbox, relations, localPos, rules.circleRadius, Date.now(), accountId)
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

  // 分层列表（README §18.11）：@我 → 附近的圈 → 未读 → 最近 24 小时 → 全部（折叠）。角标：私聊与 @我 显示数字，圈与群只显示一个点。
  const mentionOf = (entry: InboxEntry) =>
    !!myHandle && entry.unread > 0 && entry.channel.kind !== "Direct" && !!entry.last?.body.includes(`@${myHandle}`);
  const nearbyConversations = new Set(nearby.map((circle) => circle.conversation));
  const nowMs = Date.now();
  const age = (row: Row) => (row.entry.last ? nowMs - Date.parse(row.entry.last.sentAt) : Infinity);
  const byRecent = (a: Row, b: Row) => age(a) - age(b);
  const used = new Set<string>();
  const take = (list: Row[]) => list.filter((row) => !used.has(row.entry.conversation) && !!used.add(row.entry.conversation));
  const sections = [
    { title: "@我", rows: take(rows.filter((row) => mentionOf(row.entry))) },
    { title: "附近 · 你所在与看得见的圈", rows: take(rows.filter((row) => row.entry.channel.kind === "InCircle" && nearbyConversations.has(row.entry.conversation))) },
    { title: "未读", rows: take(rows.filter((row) => row.entry.unread > 0).sort(byRecent)) },
    { title: "最近 24 小时", rows: take(rows.filter((row) => age(row) < DAY_MS).sort(byRecent)) },
  ];
  const rest = rows.filter((row) => !used.has(row.entry.conversation)).sort(byRecent);
  const pendingInvites = relations?.incoming.length ?? 0;
  const threadTitle = selected?.circleName ?? (selected?.peer ? nameOf(selected.peer) : friend ? nameOf(friend.other) : circle?.name ?? "会话");
  const openRow = (id: string) => setChat((state) => ({ ...state, open: id, expanded: true }));
  const rowButton = (row: Row) => (
    <RowButton key={row.entry.conversation} row={row} active={row.entry.conversation === chat.open} nameOf={nameOf}
      mention={mentionOf(row.entry)} onOpen={() => openRow(row.entry.conversation)} />
  );

  return (
    <section data-testid="chat-dock" aria-label="聊天" data-expanded={expanded}
      className={page ? "flex h-full min-h-0 flex-col bg-panel-solid"
        : expanded
        ? "absolute inset-y-0 right-0 z-20 flex max-w-full flex-col border-l border-line bg-panel-solid"
        : "pixel-panel absolute bottom-3 right-3 z-10 flex flex-col"}
      style={expanded && !page ? { width: DOCK_WIDTH_PX } : undefined}>
      <header className="flex shrink-0 items-center justify-between gap-2 px-3 py-2.5">
        <h2>
          <button type="button" className="flex items-center gap-2 text-sm font-bold" disabled={!accountId}
            aria-expanded={expanded} onClick={() => setChat((state) => ({ ...state, expanded: !state.expanded }))}>
            聊天 <span className="text-xs font-normal text-muted" aria-label={`未读 ${unread} 条`}>
              ✉<span data-testid="chat-unread-total">{unread}</span>
            </span>
          </button>
        </h2>
        {expanded ? (
          <span className="flex items-center gap-1.5">
            <button type="button" data-testid="chat-contacts" aria-pressed={contacts} className="pixel-button text-xs"
              onClick={() => setDockView(contacts ? "list" : "contacts")}>{contacts ? "会话" : "通讯录"}</button>
            <button type="button" data-testid="chat-requests-tab" aria-pressed={view === "requests"} className="pixel-button text-xs"
              onClick={() => setDockView(view === "requests" ? "list" : "requests")}>
              {view === "requests" ? "会话" : <>请求{pendingInvites > 0 && <span className="rounded-full bg-hp px-1.5 text-[10px] leading-4 text-white">{pendingInvites}</span>}</>}
            </button>
            {page
              ? null
              : <>
                  <a href="/home" data-testid="chat-home" aria-label="我的社交主页" className="pixel-button text-xs">⌂</a>
                  <button type="button" aria-label="收起聊天" className="pixel-button text-xs"
                    onClick={() => setChat((state) => ({ ...state, expanded: false }))}>→</button>
                </>}
          </span>
        ) : (
          <span className="flex gap-x-2 text-[11px] text-muted">
            {labels.map((label) => (
              <span key={label.text} className="flex items-center gap-1">
                <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full" style={{ background: label.color }} />
                {label.text}
              </span>
            ))}
          </span>
        )}
      </header>
      {accountId && <AskCards />}
      {expanded && accountId && (view === "requests" ? <RequestsView refresh={refresh} /> : contacts ? (
        <div data-testid="chat-contacts-view" className="min-h-0 flex-1 overflow-y-auto border-t border-line">
          <FriendColumn refresh={refresh} embedded />
          <ChannelColumn top={0} refresh={refresh} embedded />
        </div>
      ) : !chat.open ? (
        <nav aria-label="聊天会话" className="min-h-0 flex-1 overflow-y-auto border-t border-line px-2 py-1">
          {pendingInvites > 0 && (
            <button type="button" data-testid="chat-requests" onClick={() => setDockView("requests")}
              className="mx-1 my-2 w-[calc(100%-0.5rem)] rounded-[10px] bg-human/10 px-3 py-2 text-left text-xs hover:bg-human/20">
              需要你处理：{pendingInvites} 个请求 →
            </button>
          )}
          {rows.length === 0 && <p className="p-2 text-xs text-muted">暂无会话。走近别人点「搭话」，或在人群里画一个圈。</p>}
          {sections.map((section) => section.rows.length > 0 && (
            <div key={section.title} className="grid gap-0.5 py-1">
              <h3 className="px-2 pt-1 text-[11px] font-medium tracking-wide text-muted">{section.title}</h3>
              {section.rows.map(rowButton)}
            </div>
          ))}
          {rest.length > 0 && (
            <details className="py-1" open={rows.length <= 8}>
              <summary className="cursor-pointer rounded-[8px] px-2 py-1.5 text-xs text-muted hover:bg-raise">全部会话（{rows.length}）· 其余 {rest.length} 个</summary>
              {rest.map(rowButton)}
            </details>
          )}
        </nav>
      ) : (
            <>
              <div className="flex shrink-0 items-center gap-2 border-y border-line px-3 py-2">
                <button type="button" data-testid="chat-back" aria-label="返回会话列表" className="pixel-button text-xs"
                  onClick={() => setChat((state) => ({ ...state, open: null }))}>←</button>
                <span className="truncate text-sm font-medium">{threadTitle}</span>
              </div>
              {friend && <PromoteBanner friend={friend} onDone={refresh}
                pending={!!relations?.outgoing.some((invite) => invite.subject.kind === "Promote" && invite.to === friend.other)} />}
              {chat.open && groups.get(chat.open) && (
                <GroupBanner group={groups.get(chat.open)!} me={accountId} nameOf={nameOf} onDone={refresh}
                  permanentFriends={(relations?.friends ?? []).filter((f) => f.tier.kind === "Permanent").map((f) => f.other)} />
              )}
              <MessageHistory key={chat.open} messages={readable ? messages : emptyMessages}
                accountId={accountId} nameOf={nameOf} conversation={conversation}
                canLoadEarlier={readable && (messages[0]?.seq ?? 0) > 1 && !chat.reachedStart.has(chat.open)} />
              <div className="shrink-0 border-t border-line px-3 py-2.5">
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
                    className="min-w-0 flex-1 resize-none rounded-[9px] border border-line bg-ground px-2.5 py-1.5 text-sm disabled:opacity-50"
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
      ))}
    </section>
  );
}
