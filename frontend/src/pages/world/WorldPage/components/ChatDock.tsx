import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Friendship, Group, InboxEntry, Message, Sprite } from "@/infrastructure/contract";
import { SpriteFace } from "@/shared/SpriteFace";
import { PixelIcon } from "@/ui/PixelIcon";
import { socialClient } from "@/infrastructure/socialClient";
import { useCircles } from "@/shared/stores/circleStore";
import { useSession } from "@/shared/stores/sessionStore";
import { Link } from "react-router";
import { showDockView, useDockView } from "@/shared/stores/dockViewStore";
import { AskCards } from "./AskCards";
import { CardDialogHost } from "./CardDialog";
import { openCard } from "@/shared/stores/cardDialogStore";
import { RequestsView } from "./RequestsView";
import { ChannelColumn, FriendColumn } from "./SideColumns";
import { useCards } from "@/shared/stores/cardStore";
import { setChat, useChat } from "@/shared/stores/chatStore";
import { getLiveWorldSnap, useLiveWorldSelect } from "@/shared/stores/liveWorldStore";
import { useWorldInfo } from "@/shared/stores/worldStore";
import { useSocial } from "@/shared/stores/socialStore";
import { palette } from "@/shared/theme";
import { authorLabel, codePoints, riskNotes, systemText, thinkingSince } from "../functions/chat";
import { GlobalChat } from "./GlobalChat";
import { chatWritability, type Writability } from "../functions/circles";
import { agentAwayFromWorld, delegationView } from "../functions/delegation";
import { socialErrorText } from "../functions/social";
import type { ConversationController } from "../hooks/useConversation";
import { deleteConversation } from "../hooks/clearHistory";
import { usePlayerNames } from "../hooks/usePlayerNames";

const emptyMessages: readonly Message[] = [];

const readOnlyText: Record<Extract<Writability, { writable: false }>["reason"] | "agentAway", string> = {
  agentAway: "角色由 Agent 托管且不在世界中；切回人类即可发言",
  outOfCircle: "回到圈内才能发言",
  dissolved: "圈已消散，只能查看记录",
  groupDissolved: "群已解散，只能查看记录",
  voting: "永久群还在表决中，成立后才能发言",
  notMember: "你已不在这个圈",
  expiredFriend: "好友关系已失效，再次搭话后可继续聊天",
  unknown: "暂时无法确认会话权限",
};

/** 已消散的圈 / 已解散的群：删除自己的这段记录（主人反馈 2026-12-08）。群 = 退出已解散的群；圈 = 清空后从消息列表消失。 */
function DeleteHistory({ conversation, group, onDone }: { conversation: string; group: string | undefined; onDone: () => void }) {
  const [step, setStep] = useState<"idle" | "confirm" | "busy">("idle");
  const [failed, setFailed] = useState<string | null>(null);
  async function remove() {
    setStep("busy");
    const outcome = group ? await socialClient.leaveGroup(group) : await deleteConversation(conversation);
    if (outcome.kind === "failed") { setFailed(socialErrorText(outcome.failure)); setStep("confirm"); return; }
    setChat((chat) => (chat.open === conversation ? { ...chat, open: null } : chat));
    onDone();
  }
  if (step === "idle") {
    return <button type="button" data-testid="chat-delete-history" className="ml-2 underline hover:text-text" onClick={() => setStep("confirm")}>删除这段记录</button>;
  }
  return (
    <span className="mt-1 flex flex-wrap items-center gap-1.5">
      <span>只删除你这边，无法恢复。</span>
      <button type="button" data-testid="chat-delete-confirm" className="pixel-button" disabled={step === "busy"} onClick={() => void remove()}>确认删除</button>
      <button type="button" className="pixel-button" disabled={step === "busy"} onClick={() => { setStep("idle"); setFailed(null); }}>取消</button>
      {failed && <span role="alert" className="text-danger">{failed}</span>}
    </span>
  );
}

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
  if (group.owner !== me || group.phase.kind === "Dissolved") return null;   // 已解散的群不能再拉人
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

function timeLabel(iso: string, nowMs: number): string {
  const ms = nowMs - Date.parse(iso);
  if (ms < 60_000) return "刚刚";
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)} 分钟`;
  if (ms < DAY_MS) return new Date(iso).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  return new Date(iso).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
}

function RowButton({ row, active, nameOf, systemOf, spriteOf, mention, onOpen }: {
  row: Row; active: boolean; nameOf: (id: string) => string; systemOf: (body: string) => string;
  spriteOf: (id: string) => Sprite | null; mention: boolean; onOpen: () => void;
}) {
  const { entry, peer, expired, circleName } = row;
  const direct = entry.channel.kind === "Direct";
  const title = circleName !== undefined ? circleName : peer ? nameOf(peer) : "已过期的私聊";
  const kind = direct ? (expired ? "已过期" : "私聊") : entry.channel.kind === "InCircle" ? "圈" : "群";
  const last = entry.last;
  const preview = last ? (last.author.kind === "System" ? systemOf(last.body) : `${last.author.kind === "Player" ? nameOf(last.author.id) : ""}：${last.body}`) : "还没有消息";
  const color = direct ? "var(--color-human)" : entry.channel.kind === "InCircle" ? "var(--color-settled)" : "var(--color-mp-new)";
  const sprite = direct && peer ? spriteOf(peer) : null;
  return (
    <button type="button" data-testid="conversation-item" data-conversation={entry.conversation} data-channel={entry.channel.kind}
      aria-pressed={active} onClick={onOpen}
      className={`flex w-full items-center gap-2.5 rounded-[10px] px-2 py-1.5 text-left hover:bg-raise aria-pressed:bg-raise-2 ${expired ? "opacity-60" : ""}`}>
      {sprite
        ? <SpriteFace sprite={sprite} className="h-9 w-9 rounded-[10px]" />
        : <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] text-sm font-bold text-ground" style={{ background: color }}>
            {title.slice(0, 1)}
          </span>}
      <span className="grid min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="truncate text-sm font-medium">{title}</span>
          {last && <small className="ml-auto shrink-0 text-[10px] text-muted">{timeLabel(last.sentAt, Date.now())}</small>}
        </span>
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

/** 对方的 Agent 平均要几秒到几十秒才能回复（模型在思考）。最后一条是我发的、对方由 Agent 托管时，
 *  显示「正在想」，让人知道消息已经送到、不是石沉大海。超过 THINK_MAX_S 秒不再显示。 */
// 实测：模型「满载」时 Codex 会静默等约 6 分钟再重试，所以提示保留 7 分钟。
const THINK_MAX_S = 420;
const THINK_SLOW_S = 60;
function AgentThinking({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  if (seconds > THINK_MAX_S) return null;
  return (
    <li data-testid="agent-thinking" aria-live="polite"
      className="flex items-center gap-2 self-start rounded-[14px] rounded-tl-[4px] bg-raise px-3 py-1.5 text-xs text-muted shadow-[inset_2px_0_0_var(--color-agent)]">
      <span aria-hidden="true" className="flex gap-0.5">
        {[0, 160, 320].map((delay) => (
          <i key={delay} className="block h-1.5 w-1.5 animate-pulse rounded-full bg-agent" style={{ animationDelay: `${delay}ms` }} />
        ))}
      </span>
      {seconds >= THINK_SLOW_S
        ? `对方的 Agent 那边的模型有点忙，可能要几分钟 · 已等 ${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`
        : `对方的 Agent 正在想怎么回${seconds >= 20 ? ` · 已等 ${seconds} 秒` : "…"}`}
    </li>
  );
}

function MessageHistory({ messages, nameOf, systemOf, accountId, canLoadEarlier, conversation, thinking }: {
  messages: readonly Message[];
  nameOf: (id: string) => string;
  systemOf: (body: string) => string;
  accountId: string;
  canLoadEarlier: boolean;
  conversation: ConversationController;
  thinking?: number;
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
          const time = new Date(message.sentAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
          if (author.kind !== "Player") {
            return (
              <li key={message.seq} data-testid="message" data-seq={message.seq}
                className="max-w-[92%] self-center rounded-full bg-raise px-3 py-1 text-center text-xs text-muted [overflow-wrap:anywhere]">
                <span data-testid="message-label" style={{ color: label.color }}>{label.text}</span>
                {" · "}<p data-testid="message-body" data-raw={message.body} className="m-0 inline whitespace-pre-wrap">
                  {author.kind === "System" ? systemOf(message.body) : message.body}</p>
                {notes.length > 0 && <span data-testid="message-risk" style={{ color: palette.system }}> · {notes.join(" · ")}</span>}
              </li>
            );
          }
          const agentAuthor = author.via === "Agent";
          return (
            <li key={message.seq} data-testid="message" data-seq={message.seq}
              className={`max-w-[85%] px-3 py-1.5 [overflow-wrap:anywhere] ${
                mine ? "self-end rounded-[14px] rounded-tr-[4px] bg-human/15" : "self-start rounded-[14px] rounded-tl-[4px] bg-raise"
              } ${agentAuthor ? "shadow-[inset_2px_0_0_var(--color-agent)]" : ""}`}>
              <div className="mb-0.5 flex items-baseline gap-1.5 text-[11px]">
                {mine ? <span data-testid="message-author" className="font-bold text-text">{nameOf(author.id)}</span>
                  : <button type="button" data-testid="message-author" title="看名片" onClick={() => openCard(author.id)}
                      className="font-bold text-text hover:underline">{nameOf(author.id)}</button>}
                <span data-testid="message-label" style={{ color: label.color }}>{label.text}</span>
                <time className="ml-auto pl-2 text-muted" dateTime={message.sentAt}>{time}</time>
              </div>
              <p data-testid="message-body" className="m-0 whitespace-pre-wrap text-sm leading-snug">{message.body}</p>
              {notes.length > 0 && <p data-testid="message-risk" className="m-0 mt-1 text-[11px]" style={{ color: palette.system }}>{notes.join(" · ")}</p>}
            </li>
          );
        })}
        {thinking !== undefined && <AgentThinking key={thinking} since={thinking} />}
      </ol>
    </div>
  );
}

/** 聊天面板：逐帧变化的 localPos 只在打开圈聊时（判断人是否在圈内）按 1/4 格订阅（065 r3）。 */
export const ChatDock = memo(ChatDockView, (a, b) =>
  a.accountId === b.accountId && a.refresh === b.refresh && a.variant === b.variant && shallowEqual(a.conversation, b.conversation));

function shallowEqual(a: object, b: object): boolean {
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k]);
}

function ChatDockView({ accountId, conversation, refresh, variant = "dock" }: Props) {
  const page = variant === "page";
  const chat = useChat();
  const session = useSession();
  const myHandle = session.kind === "signedIn" ? session.actor.account.handle : null;
  const { nearby } = useCircles();
  const view = useDockView();
  const contacts = view === "contacts";
  const [global, setGlobal] = useState(false);   // M6.3 全服聊天（只在世界页的面板里）
  const { inbox, relations } = useSocial();
  const cards = useCards();
  const friends = new Map(relations?.friends.map((friend) => [friend.conversation, friend]));
  const circles = new Map(relations?.circles.map((circle) => [circle.conversation, circle]));
  const circleOpen = !!chat.open && circles.has(chat.open);
  const gate = useLiveWorldSelect((state) => state.gate);
  const inWorld = useLiveWorldSelect((state) => state.self !== null);
  const posKey = useLiveWorldSelect((state) => circleOpen && state.localPos
    ? `${Math.round(state.localPos.x * 4) / 4},${Math.round(state.localPos.y * 4) / 4}` : "");
  const localPos = posKey ? { x: Number(posKey.split(",")[0]), y: Number(posKey.split(",")[1]) } : null;
  const delegation = useMemo(() => delegationView(gate), [gate]);
  const rules = useWorldInfo()?.rules;
  const expanded = accountId !== null && (page || chat.expanded);
  const messages = (chat.open && chat.messages.get(chat.open)) || emptyMessages;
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
    for (const { peer, entry } of rows) {
      if (peer) ids.add(peer);
      if (entry.last?.author.kind === "Player") ids.add(entry.last.author.id);   // 预览里的发言人（M5.2：此前显示 ID 前缀）
    }
    for (const { author } of messages) if (author.kind === "Player") ids.add(author.id);
  }
  usePlayerNames([...ids]);
  function nameOf(id: string) {
    const cached = cards.get(id);
    return cached?.kind === "known" ? cached.card.face.displayName : cached?.kind === "loading" ? "…" : id.slice(0, 8);
  }
  // 系统消息里的 handle → 「你」/ 显示名（只认已加载的名片；私聊对方的名片总是会加载）。
  function systemOf(body: string): string {
    return systemText(body, (handle) => {
      if (handle === myHandle) return "你";
      for (const entry of cards.values()) if (entry.kind === "known" && entry.card.handle === handle) return entry.card.face.displayName;
      return null;
    });
  }
  function spriteOf(id: string): Sprite | null {
    const cached = cards.get(id);
    return cached?.kind === "known" ? cached.card.face.sprite : null;
  }

  const selected = rows.find(({ entry }) => entry.conversation === chat.open);
  const friend = chat.open ? friends.get(chat.open) : undefined;
  const circle = chat.open ? circles.get(chat.open) : undefined;
  // 清空后没有新消息的会话不在收件箱里，但好友、圈、群仍可打开（主人反馈 2026-12-08）。
  const readable = !!(selected || friend || circle || (chat.open && groups.has(chat.open)));
  const channel = selected?.entry.channel.kind ?? (circle ? "InCircle" : friend ? "Direct" : undefined);
  // 退出圈或删除好友后，两份列表都可能移除当前项，仍需区分两种只读提示。
  const lastChannel = useRef<{ id: string; kind: string } | null>(null);
  useLayoutEffect(() => {
    if (chat.open && channel) lastChannel.current = { id: chat.open, kind: channel };
  }, [chat.open, channel]);
  const direct = (channel ?? (lastChannel.current?.id === chat.open ? lastChannel.current?.kind : undefined)) === "Direct";
  const peerId = direct ? (friend?.other ?? selected?.peer) : undefined;
  const peerController = useLiveWorldSelect((state) => (peerId ? state.others.get(peerId)?.controller.kind ?? null : null));
  const thinking = direct && accountId ? thinkingSince(messages, accountId, peerId, peerController) : undefined;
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
  const agentAway = agentAwayFromWorld(delegation, inWorld);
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
    <RowButton key={row.entry.conversation} row={row} active={row.entry.conversation === chat.open} nameOf={nameOf} systemOf={systemOf} spriteOf={spriteOf}
      mention={mentionOf(row.entry)} onOpen={() => openRow(row.entry.conversation)} />
  );

  const listView = (
    <nav aria-label="聊天会话" className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
      {pendingInvites > 0 && (
        <button type="button" data-testid="chat-requests" onClick={() => showDockView("requests")}
          className="mx-1 my-2 flex w-[calc(100%-0.5rem)] items-center gap-2 rounded-[10px] border border-human/30 bg-human/10 px-3 py-2 text-left text-xs hover:bg-human/20">
          <PixelIcon name="bell" className="h-3.5 w-3.5 text-human" />需要你处理：{pendingInvites} 个请求<span className="ml-auto">→</span>
        </button>
      )}
      {rows.length === 0 && (
        <div className="grid justify-items-center gap-2 px-4 py-10 text-center text-xs text-muted">
          <PixelIcon name="chat" className="h-6 w-6 opacity-60" />
          <p className="m-0">暂无会话。走近别人点「搭话」，或在人群里画一个圈。</p>
        </div>
      )}
      {sections.map((section) => section.rows.length > 0 && (
        <div key={section.title} className="grid gap-0.5 py-1">
          <h3 className="px-2 pt-1 text-[11px] font-medium tracking-wide text-muted">{section.title}</h3>
          {section.rows.map(rowButton)}
        </div>
      ))}
      {rest.length > 0 && (
        <details className="py-1" open={rows.length <= 8}>
          <summary className="cursor-pointer rounded-[8px] px-2 py-1.5 text-xs text-muted hover:bg-raise">更早的会话 · {rest.length} 个</summary>
          {rest.map(rowButton)}
        </details>
      )}
    </nav>
  );

  const threadView = chat.open && accountId ? (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2">
        <button type="button" data-testid="chat-back" aria-label={contacts ? "返回通讯录" : "返回会话列表"} title={contacts ? "返回通讯录" : "返回会话列表"}
          className={`pixel-button !min-h-7 !px-2 text-xs ${page ? "md:hidden" : ""}`}
          onClick={() => setChat((state) => ({ ...state, open: null }))}>←</button>
        {peerId ? (
          <button type="button" data-testid="chat-peer-card" title="看名片" onClick={() => openCard(peerId)}
            className="truncate text-sm font-bold underline decoration-line decoration-dotted underline-offset-4 hover:decoration-text">{threadTitle}</button>
        ) : <span className="truncate text-sm font-bold">{threadTitle}</span>}
        {channel && <span className="shrink-0 rounded-full bg-raise px-1.5 text-[10px] leading-4 text-muted">{channel === "Direct" ? "私聊" : channel === "InCircle" ? "圈" : "群"}</span>}
      </div>
      {friend && <PromoteBanner friend={friend} onDone={refresh}
        pending={!!relations?.outgoing.some((invite) => invite.subject.kind === "Promote" && invite.to === friend.other)} />}
      {groups.get(chat.open) && (
        <GroupBanner group={groups.get(chat.open)!} me={accountId} nameOf={nameOf} onDone={refresh}
          permanentFriends={(relations?.friends ?? []).filter((f) => f.tier.kind === "Permanent").map((f) => f.other)} />
      )}
      <MessageHistory key={chat.open} messages={readable ? messages : emptyMessages}
        accountId={accountId} nameOf={nameOf} systemOf={systemOf} conversation={conversation} thinking={readable ? thinking : undefined}
        canLoadEarlier={readable && (messages[0]?.seq ?? 0) > 1 && !chat.reachedStart.has(chat.open)} />
      <div className="shrink-0 border-t border-line px-3 py-2.5">
        {reason && (
          <p data-testid="chat-readonly" className="mb-1.5 rounded-[7px] bg-raise px-2 py-1 text-xs text-muted">
            <span data-testid={denied || dissolved || serverText === readOnlyText[reason] ? "chat-error" : undefined}>
              {readOnlyText[reason]}
            </span>
            {(reason === "dissolved" || reason === "groupDissolved") && chat.open && (
              <DeleteHistory conversation={chat.open} group={groups.get(chat.open)?.id} onDone={refresh} />
            )}
          </p>
        )}
        {serverText && !denied && !dissolved && (!reason || readOnlyText[reason] !== serverText) && (
          <p role="alert" data-testid="chat-error" className="mb-1.5 text-xs text-danger">{serverText}</p>
        )}
        <div className="flex items-end gap-2">
          <textarea rows={2} data-testid="chat-input" aria-label="消息正文" placeholder={writable ? "输入消息… Enter 发送，Shift+Enter 换行" : "现在不能发言"}
            className="min-w-0 flex-1 resize-none rounded-[10px] border border-line bg-ground px-2.5 py-1.5 text-sm placeholder:text-muted/70 focus:border-mp-new/60 focus:outline-none disabled:opacity-50"
            value={conversation.draft} disabled={!writable} readOnly={conversation.sending}
            onChange={(event) => conversation.setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
              event.preventDefault();
              if (!event.repeat) send();
            }} />
          <button type="button" data-testid="chat-send" className="pixel-button !min-h-[52px] !bg-human !font-bold !text-[#1d1206] disabled:!bg-raise disabled:!text-muted"
            disabled={!canSend} onClick={send}>
            {conversation.sending ? "发送中…" : "发送"}
          </button>
        </div>
        {count > 500 && <p role="alert" className="mt-1 text-xs text-danger">{count}/500 字</p>}
      </div>
    </>
  ) : null;

  const emptyThread = (
    <div className="grid flex-1 place-items-center p-8 text-center text-sm text-muted">
      <div className="grid justify-items-center gap-2">
        <PixelIcon name="chat" className="h-8 w-8 opacity-50" />
        <p className="m-0">选一个会话开始聊天</p>
        <small className="max-w-xs text-xs">私聊和永久群在这里随时能聊；圈聊需要人在圈里，进入世界走进圈就能发言。</small>
      </div>
    </div>
  );

  const wide = (node: ReactNode) => page ? <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">{node}</div> : node;
  // 会话在当前页签里打开：主页宽屏左列表右会话，窄屏与世界里的面板整栏切换，返回回到原来的列表。
  const split = (list: ReactNode) => (
    <div className="flex min-h-0 flex-1 border-t border-line">
      <div className={`flex min-h-0 w-full flex-col md:w-[340px] md:shrink-0 md:border-r md:border-line ${chat.open ? "max-md:hidden" : ""}`}>{list}</div>
      <div className={`min-h-0 min-w-0 flex-1 flex-col ${chat.open ? "flex" : "hidden md:flex"}`}>{threadView ?? emptyThread}</div>
    </div>
  );
  const contactsView = (
    <div data-testid="chat-contacts-view" className={`min-h-0 flex-1 overflow-y-auto ${page ? "" : "border-t border-line"}`}>
      <FriendColumn refresh={refresh} embedded />
      <ChannelColumn top={0} refresh={refresh} embedded />
    </div>
  );
  let body: ReactNode = null;
  if (expanded && accountId) {
    if (global && !page) body = <GlobalChat accountId={accountId} />;
    else if (view === "requests") body = wide(<RequestsView refresh={refresh} />);
    else if (page) body = split(contacts ? contactsView : listView);
    else body = threadView ?? (contacts ? contactsView : <div className="flex min-h-0 flex-1 flex-col border-t border-line">{listView}</div>);
  }

  return (
    <section data-testid="chat-dock" aria-label="聊天" data-expanded={expanded}
      className={page ? "flex h-full min-h-0 flex-col bg-panel-solid"
        : expanded
        ? "absolute inset-y-0 right-0 z-20 flex w-[360px] max-w-full flex-col border-l border-line bg-panel-solid shadow-[-12px_0_32px_rgb(0_0_0/0.25)] max-md:z-40 max-md:w-full"
        : "pixel-panel absolute bottom-3 right-3 z-10 flex flex-col max-[640px]:bottom-[84px]"}>
      <header className="flex shrink-0 items-center justify-between gap-2 px-3 py-2.5">
        <h2 className="m-0">
          <button type="button" className="flex items-center gap-2 text-sm font-bold" disabled={!accountId || page}
            aria-expanded={expanded} onClick={() => setChat((state) => ({ ...state, expanded: !state.expanded }))}>
            {!expanded && <PixelIcon name="chat" className="h-4 w-4 text-mp-new" />}
            {page ? (contacts ? "通讯录" : view === "requests" ? "请求" : "消息") : "聊天"}
            <span className={`rounded-full px-1.5 text-[11px] font-normal leading-[18px] ${unread > 0 ? "bg-hp text-white" : "bg-raise text-muted"}`} aria-label={`未读 ${unread} 条`}>
              <span data-testid="chat-unread-total">{unread}</span>
            </span>
          </button>
        </h2>
        {expanded && (
          <span className="flex items-center gap-1.5">
            {!page && (
              <>
                <button type="button" data-testid="chat-global" aria-pressed={global} title="全服聊天：只有真人" className="pixel-button !min-h-7 !px-2 text-xs aria-pressed:!bg-raise-2"
                  onClick={() => setGlobal((on) => !on)}>{global ? "会话" : "全服"}</button>
                <button type="button" data-testid="chat-contacts" aria-pressed={contacts && !global} className="pixel-button !min-h-7 !px-2 text-xs aria-pressed:!bg-raise-2"
                  onClick={() => { setGlobal(false); showDockView(contacts ? "list" : "contacts"); }}>{contacts && !global ? "会话" : "通讯录"}</button>
                <button type="button" data-testid="chat-requests-tab" aria-pressed={view === "requests" && !global} className="pixel-button !min-h-7 !px-2 text-xs aria-pressed:!bg-raise-2"
                  onClick={() => { setGlobal(false); showDockView(view === "requests" ? "list" : "requests"); }}>
                  {view === "requests" && !global ? "会话" : <>请求{pendingInvites > 0 && <span className="rounded-full bg-hp px-1.5 text-[10px] leading-4 text-white">{pendingInvites}</span>}</>}
                </button>
                {/* 站内跳转：整页刷新会让世界页的连接晚一步断开，回来时可能误显示「已在另一个窗口游玩」。 */}
                <Link to="/home" data-testid="chat-home" aria-label="我的社交主页" title="我的社交主页" className="pixel-button !min-h-7 !px-2"><PixelIcon name="home" className="h-3.5 w-3.5" /></Link>
                <button type="button" aria-label="收起聊天" title="收起聊天" className="pixel-button !min-h-7 !px-2 text-xs"
                  onClick={() => setChat((state) => ({ ...state, expanded: false }))}>→</button>
              </>
            )}
          </span>
        )}
      </header>
      {accountId && <AskCards />}
      {body}
      {accountId && <CardDialogHost />}
    </section>
  );
}
