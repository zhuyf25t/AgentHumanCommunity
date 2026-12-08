import { useMemo, useState } from "react";
import { socialClient } from "@/infrastructure/socialClient";
import type { CommandState, Outcome } from "@/shared/commandState";
import { useCards, type CardEntry } from "@/shared/stores/cardStore";
import { setChat, useChat } from "@/shared/stores/chatStore";
import { openCard } from "@/shared/stores/cardDialogStore";
import { getSessionSnap, setSession, useSession } from "@/shared/stores/sessionStore";
import { setSocial, useSocial } from "@/shared/stores/socialStore";
import { friendRows, remainingLabel, socialErrorText, type FriendRow } from "../functions/social";
import { circleNameError, circleRows, circleStyle, phaseLabel, type CircleRow } from "../functions/circles";
import { useCircleClock } from "./CircleBanner";
import { useCircleCommand } from "./CircleDrawDialog";
import { usePlayerNames } from "../hooks/usePlayerNames";
import { SpriteFace } from "@/shared/SpriteFace";
import type { Group } from "@/infrastructure/contract";
import { clearConversation } from "../hooks/clearHistory";

/** 从通讯录打开会话：留在通讯录这一页里打开，返回时回到通讯录（主人反馈 2026-12-08，取代 065 r1 的切回消息页）。 */
function openThread(conversation: string) {
  setChat((chat) => ({ ...chat, expanded: true, open: conversation }));
}

const heading = "m-0 mb-1 flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-muted";

function Dot({ color }: { color: string }) {
  return <span aria-hidden="true" className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />;
}

function Section({ title, empty, color }: { title: string; empty: string; color: string }) {
  return (
    <div className="mb-3">
      <h3 className={heading}><Dot color={color} />{title}</h3>
      <p className="m-0 px-1 text-[11px] text-muted">{empty}</p>
    </div>
  );
}

function playerLabel(accountId: string, card: CardEntry | undefined) {
  return card?.kind === "known"
    ? { name: card.card.face.displayName, handle: "@" + card.card.handle, sprite: card.card.face.sprite }
    : { name: accountId.slice(0, 8), handle: undefined, sprite: null };
}

// Each row owns its command feedback, including the retry after a failure.
function useFriendCommand(refresh: () => void) {
  const [command, setCommand] = useState<CommandState<null>>({ kind: "idle" });
  async function run<T>(request: () => Promise<Outcome<T>>, onSuccess?: (result: T) => void) {
    const owner = getSessionSnap();
    if (owner.kind !== "signedIn" || command.kind === "submitting") return;
    setCommand({ kind: "submitting" });
    const outcome = await request();
    if (getSessionSnap() !== owner) {
      setCommand({ kind: "idle" });
      return;
    }
    if (outcome.kind === "failed") {
      setCommand(outcome);
      if (outcome.failure.kind === "command" && outcome.failure.error.kind === "Unauthenticated") {
        setSession({ kind: "anonymous" });
      }
      return;
    }
    onSuccess?.(outcome.result);
    setCommand({ kind: "succeeded", result: null });
    refresh();
  }
  return { command, run };
}

type RowLabel = ReturnType<typeof playerLabel>;
type DestructiveAction = "remove" | "block" | "clear";
const actionLabels = { remove: "删除好友", block: "屏蔽", clear: "清空聊天记录" } as const;
/** 清空只对自己生效（主人反馈 2026-12-08）；确认时要说清楚，免得以为对方那边也没了。 */
const clearNote = "只清空你这边，对方仍能看到；之后的新消息照常显示。";
const menuButton = "pixel-button w-full text-left";

function FriendItem({ row, label, now, refresh, active }: { row: FriendRow; label: RowLabel; now: number; refresh: () => void; active: boolean }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirm, setConfirm] = useState<DestructiveAction | null>(null);
  const { command, run } = useFriendCommand(refresh);
  const busy = command.kind === "submitting";

  function promote() {
    void run(() => socialClient.promote(row.accountId), (invitation) => {
      setSocial((s) => {
        if (!s.relations) return s;
        const outgoing = s.relations.outgoing.filter((old) =>
          old.to !== invitation.to || old.subject.kind !== "Promote");
        return { ...s, relations: { ...s.relations, outgoing: [...outgoing, invitation] } };
      });
    });
  }

  return (
    <li data-testid="friend-row" data-account={row.accountId} data-tier={row.tier} aria-current={active || undefined}
      className={`rounded-[9px] hover:bg-raise ${active ? "bg-raise" : ""}`}>
      <div className="flex items-center gap-1 pr-1">
        {/* 头像看名片，名字进私聊（主人反馈 2026-12-08）。 */}
        <button type="button" data-testid="friend-card" title="看名片" aria-label={label.name + "的名片"}
          className="ml-1.5 shrink-0 rounded-[7px] hover:ring-2 hover:ring-mp-new/50" onClick={() => openCard(row.accountId)}>
          {label.sprite ? <SpriteFace sprite={label.sprite} className="h-7 w-7 rounded-[7px]" /> : <span className="block h-7 w-7 rounded-[7px] bg-raise" aria-hidden="true" />}
        </button>
        <button type="button" data-testid="friend-open" title={label.handle}
          className="flex min-w-0 flex-1 items-center gap-2 py-1.5 pr-1.5 text-left"
          onClick={() => openThread(row.conversation)}>
          <span className="min-w-0 truncate text-sm">{label.name}</span>
          {row.expiresAt && <span data-testid="friend-remaining" className="shrink-0 rounded-full bg-raise px-1.5 text-[10px] leading-4 text-muted" title="临时好友在最后一条消息后 24 小时过期">{remainingLabel(row.expiresAt, now)}</span>}
          {row.unread > 0 && <span data-testid="friend-unread" className="ml-auto shrink-0 rounded-full bg-hp px-1.5 text-[10px] leading-4 text-white">✉{row.unread}</span>}
        </button>
        <button type="button" data-testid="friend-menu" aria-expanded={menuOpen} aria-label={label.name + "的好友操作"}
          className="shrink-0 rounded-[6px] px-1.5 font-bold text-muted hover:bg-raise-2 hover:text-text" disabled={busy}
          onClick={() => { setMenuOpen(!menuOpen); setConfirm(null); }}>⋯</button>
      </div>
      {menuOpen && (
        <div className="mx-1.5 mb-1.5 grid gap-1">
          {confirm ? (
            <>
              <p className="m-0">{confirm === "clear" ? `清空与「${label.name}」的聊天记录吗？` : `确定${actionLabels[confirm]}「${label.name}」吗？`}</p>
              {confirm === "clear" && <p className="m-0 text-muted">{clearNote}</p>}
              <div className="flex gap-1">
                <button type="button" data-testid="confirm-ok" className="pixel-button" disabled={busy}
                  onClick={() => void run(() => confirm === "clear" ? clearConversation(row.conversation) : socialClient[confirm](row.accountId),
                    () => setMenuOpen(false))}>确认</button>
                <button type="button" data-testid="confirm-cancel" className="pixel-button" disabled={busy}
                  onClick={() => setConfirm(null)}>取消</button>
              </div>
            </>
          ) : (
            <>
              {row.tier === "temporary" && <button type="button" data-testid="friend-promote" className={menuButton}
                disabled={busy || row.promotePending} onClick={promote}>{row.promotePending ? "等待对方确认" : "升级为永久"}</button>}
              <button type="button" data-testid="friend-clear" className={menuButton} disabled={busy} onClick={() => setConfirm("clear")}>清空聊天记录</button>
              <button type="button" data-testid="friend-remove" className={menuButton} disabled={busy} onClick={() => setConfirm("remove")}>删除好友</button>
              <button type="button" data-testid="friend-block" className={menuButton} disabled={busy} onClick={() => setConfirm("block")}>屏蔽</button>
            </>
          )}
          {command.kind === "failed" && <p role="alert">{socialErrorText(command.failure)}</p>}
        </div>
      )}
    </li>
  );
}

function BlockedItem({ id, label, refresh }: { id: string; label: RowLabel; refresh: () => void }) {
  const { command, run } = useFriendCommand(refresh);
  return (
    <li data-testid="blocked-row" data-account={id}>
      <div className="flex items-center justify-between gap-1 py-1">
        <span className="truncate" title={label.handle}>{label.name}</span>
        <button type="button" data-testid="unblock" className="pixel-button shrink-0" disabled={command.kind === "submitting"}
          onClick={() => void run(() => socialClient.unblock(id))}>解除屏蔽</button>
      </div>
      {command.kind === "failed" && <p role="alert">{socialErrorText(command.failure)}</p>}
    </li>
  );
}

// embedded：放进右侧聊天面板的「通讯录」视图（README §18.11），不再浮在画布上。
const EMBEDDED = "border-b border-line p-3 text-xs";

export function FriendColumn({ refresh, embedded = false }: { refresh: () => void; embedded?: boolean }) {
  const { relations, inbox } = useSocial();
  const cards = useCards();
  const open = useChat().open;
  const ids = useMemo(() => relations ? [...relations.friends.map((f) => f.other), ...relations.blocked] : [], [relations]);
  usePlayerNames(ids);
  const label = (id: string) => playerLabel(id, cards.get(id));
  const now = Date.now();
  const rows = relations ? friendRows(relations, inbox, now) : [];
  const temporary = rows.filter((row) => row.tier === "temporary");
  const permanent = rows.filter((row) => row.tier === "permanent").sort((a, b) =>
    label(a.accountId).name.localeCompare(label(b.accountId).name, "zh-CN") || a.accountId.localeCompare(b.accountId));

  return (
    <aside data-testid="friend-column" className={embedded ? EMBEDDED : "pixel-panel absolute left-3 top-[132px] max-h-[calc(100%_-_15rem)] w-48 overflow-y-auto p-2 text-[11px]"}>
      <h2 className="m-0 mb-2 text-sm font-bold">好友</h2>
      {[
        { tier: "temporary", title: "临时", color: "var(--color-human)", items: temporary, empty: "走近别人，点「搭话」。" },
        { tier: "permanent", title: "永久", color: "var(--color-settled)", items: permanent, empty: "临时好友双方各发满 3 条、本人确认后升级。" },
      ].map(({ tier, title, color, items, empty }) => (
        <section key={tier} data-testid={"friend-section-" + tier} className="mb-3">
          <h3 className={heading}><Dot color={color} />{title}{items.length > 0 && <span>· {items.length}</span>}</h3>
          {items.length ? <ul className="m-0 grid list-none gap-0.5 p-0">{items.map((row) => <FriendItem key={row.accountId} row={row} label={label(row.accountId)} now={now} refresh={refresh} active={row.conversation === open} />)}</ul>
            : <p className="m-0 px-1 text-muted">{empty}</p>}
        </section>
      ))}
      {!!relations?.blocked.length && (
        <section data-testid="friend-section-blocked">
          <h3 className={heading}><Dot color="var(--color-system)" />已屏蔽 · {relations.blocked.length}</h3>
          <ul className="m-0 grid list-none gap-0.5 p-0">{relations.blocked.map((id) => <BlockedItem key={id} id={id} label={label(id)} refresh={refresh} />)}</ul>
        </section>
      )}
    </aside>
  );
}

type CircleMenu = "closed" | "menu" | "rename" | "leave" | "group" | "clear";

function ConfirmBlock({ text, note, ok, busy, onOk, onCancel }: {
  text: string; note?: string; ok: string; busy: boolean; onOk: () => void; onCancel: () => void;
}) {
  return (
    <div className="mt-2 grid gap-1.5">
      <p className="m-0">{text}</p>
      {note && <p className="m-0 text-muted">{note}</p>}
      <div className="flex gap-1">
        <button type="button" data-testid="confirm-ok" className="pixel-button" disabled={busy} onClick={onOk}>{ok}</button>
        <button type="button" data-testid="confirm-cancel" className="pixel-button" disabled={busy} onClick={onCancel}>取消</button>
      </div>
    </div>
  );
}

function CircleItem({ row, now, refresh, active }: { row: CircleRow; now: number; refresh: () => void; active: boolean }) {
  const { circle, unread, isCreator } = row;
  const [mode, setMode] = useState<CircleMenu>("closed");
  const [draft, setDraft] = useState("");
  const { command, run, clear } = useCircleCommand(refresh);
  const busy = command.kind === "submitting";
  const error = circleNameError(draft);
  const color = circleStyle(circle.phase)?.color;
  const nextOpenness = circle.phase.kind === "Settled" && circle.phase.openness === "Closed" ? "Open" : "Closed";
  function changeMode(next: CircleMenu) {
    clear();
    if (next === "rename" || next === "group") setDraft(circle.name);
    setMode(next);
  }
  return (
    <li data-testid="circle-row" data-circle={circle.id} data-phase={circle.phase.kind} aria-current={active || undefined}
      className={`rounded-[9px] px-1.5 py-1.5 hover:bg-raise ${active ? "bg-raise" : ""}`}>
      <div className="flex items-start gap-1">
        <button type="button" className="min-w-0 flex-1 text-left"
          onClick={() => openThread(circle.conversation)}>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
            <strong className="break-all text-sm">{circle.name}</strong>
            {unread > 0 && <span data-testid="circle-unread" className="ml-auto shrink-0 rounded-full bg-raise-2 px-1.5 text-[10px] leading-4">✉{unread}</span>}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center justify-between gap-x-2 text-muted">
            <span data-testid="circle-phase" className="tabular-nums">{phaseLabel(circle.phase, now)}</span>
            <span><span data-testid="circle-members">{circle.members.length}</span> 人</span>
          </span>
        </button>
        <button type="button" data-testid="circle-menu" className="shrink-0 rounded-[6px] px-1.5 font-bold text-muted hover:bg-raise-2 hover:text-text" disabled={busy}
          aria-expanded={mode !== "closed"} aria-label={circle.name + "的圈操作"}
          onClick={() => changeMode(mode === "closed" ? "menu" : "closed")}>⋯</button>
      </div>
      {mode === "menu" && <div className="mt-1 grid gap-1">
        {isCreator && <button type="button" data-testid="circle-rename" className={menuButton} disabled={busy}
          onClick={() => changeMode("rename")}>改名</button>}
        {isCreator && circle.phase.kind === "Settled" &&
          <button type="button" data-testid="circle-openness" className={menuButton} disabled={busy}
            onClick={() => void run(() => socialClient.setOpenness(circle.id, nextOpenness), () => setMode("closed"))}>
            {nextOpenness === "Open" ? "设为开放" : "设为不开放"}
          </button>}
        {isCreator && circle.phase.kind === "Settled" &&
          <button type="button" data-testid="circle-save-as-group" className={menuButton} disabled={busy}
            onClick={() => changeMode("group")}>保存为永久群…</button>}
        <button type="button" data-testid="circle-clear" className={menuButton} disabled={busy}
          onClick={() => changeMode("clear")}>清空聊天记录</button>
        <button type="button" data-testid="circle-leave" className={menuButton} disabled={busy}
          onClick={() => changeMode("leave")}>离开圈</button>
      </div>}
      {mode === "clear" && <ConfirmBlock text={`清空圈「${circle.name}」的聊天记录吗？`} note="只清空你这边，圈里其他人仍能看到。"
        ok="确认清空" busy={busy} onCancel={() => changeMode("menu")}
        onOk={() => void run(() => clearConversation(circle.conversation), () => setMode("closed"))} />}
      {mode === "rename" && <form className="mt-2 grid gap-1.5" onSubmit={event => {
        event.preventDefault();
        if (!error && !busy) void run(() => socialClient.renameCircle(circle.id, draft.trim()), () => setMode("closed"));
      }}>
        <label className="grid gap-1">新圈名
          <input autoFocus data-testid="circle-rename-input" value={draft} disabled={busy} aria-invalid={!!error}
            className="w-full rounded-[7px] border border-line bg-ground px-2 py-1"
            onChange={event => { setDraft(event.target.value); clear(); }} />
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="flex gap-1">
          <button type="submit" data-testid="circle-rename-confirm" className="pixel-button" disabled={busy || !!error}>确认改名</button>
          <button type="button" className="pixel-button" disabled={busy} onClick={() => changeMode("menu")}>取消</button>
        </div>
      </form>}
      {mode === "group" && <form className="mt-2 grid gap-1.5" onSubmit={event => {
        event.preventDefault();
        if (!error && !busy) void run(() => socialClient.saveAsGroup(circle.id, draft.trim()), () => setMode("closed"));
      }}>
        {/* README §18.13：只有圈主能发起；每位成员在 24 小时内各自选择，≥ 3 人加入才成立。 */}
        <p className="text-muted">圈里每个人会在「请求」里收到邀请，24 小时内各自决定是否加入；至少 3 人加入才成立。</p>
        <label className="grid gap-1">永久群的名字
          <input autoFocus data-testid="circle-group-name" value={draft} disabled={busy} aria-invalid={!!error}
            className="w-full rounded-[7px] border border-line bg-ground px-2 py-1"
            onChange={event => { setDraft(event.target.value); clear(); }} />
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="flex gap-1">
          <button type="submit" data-testid="circle-group-confirm" className="pixel-button !bg-human !font-bold !text-[#1d1206]" disabled={busy || !!error}>发起表决</button>
          <button type="button" className="pixel-button" disabled={busy} onClick={() => changeMode("menu")}>取消</button>
        </div>
      </form>}
      {mode === "leave" && <div className="mt-2 grid gap-1.5">
        <p>确定离开圈「{circle.name}」吗？</p>
        <div className="flex gap-1">
          <button type="button" data-testid="confirm-ok" className="pixel-button" disabled={busy}
            onClick={() => void run(() => socialClient.leaveCircle(circle.id), () => setMode("closed"))}>确认离开</button>
          <button type="button" data-testid="confirm-cancel" className="pixel-button" disabled={busy}
            onClick={() => changeMode("menu")}>取消</button>
        </div>
      </div>}
      {mode !== "closed" && command.kind === "failed" && <p role="alert" className="mt-1">{socialErrorText(command.failure)}</p>}
    </li>
  );
}

type GroupMenu = "closed" | "menu" | "clear" | "leave";

/** 永久群一行：清空聊天记录 / 退出群；已解散的群只剩「删除群聊记录」（= 退出，主人反馈 2026-12-08）。 */
function GroupItem({ group, me, unread, active, refresh }: { group: Group; me: string | null; unread: number; active: boolean; refresh: () => void }) {
  const [mode, setMode] = useState<GroupMenu>("closed");
  const { command, run, clear } = useCircleCommand(refresh);
  const busy = command.kind === "submitting";
  const dissolved = group.phase.kind === "Dissolved";
  const left = group.members.length - 1;
  function changeMode(next: GroupMenu) { clear(); setMode(next); }
  const status = group.phase.kind === "Voting" ? "表决中" : dissolved ? "已解散 · 只能查看" : `${group.members.length} 人`;
  return (
    <li data-testid="group-row" data-group={group.id} data-phase={group.phase.kind} aria-current={active || undefined}
      className={`rounded-[9px] hover:bg-raise ${active ? "bg-raise" : ""}`}>
      <div className="flex items-center gap-1 pr-1">
        <button type="button" data-testid="group-open" className="flex min-w-0 flex-1 items-center gap-2 px-1.5 py-1.5 text-left"
          onClick={() => openThread(group.conversation)}>
          <span aria-hidden="true" className={`grid h-7 w-7 shrink-0 place-items-center rounded-[7px] text-xs font-bold text-ground ${dissolved ? "bg-muted" : "bg-mp-new"}`}>{group.name.slice(0, 1)}</span>
          <span className="grid min-w-0 flex-1">
            <strong className="truncate text-sm">{group.name}</strong>
            <small data-testid="group-status" className="text-muted">
              {status}{me && group.owner === me && !dissolved ? " · 我是群主" : ""}
            </small>
          </span>
          {unread > 0 && <span className="shrink-0 h-2 w-2 rounded-full bg-muted" aria-label={`未读 ${unread} 条`} />}
        </button>
        {group.phase.kind !== "Voting" && <button type="button" data-testid="group-menu" aria-expanded={mode !== "closed"} aria-label={group.name + "的群操作"}
          className="shrink-0 rounded-[6px] px-1.5 font-bold text-muted hover:bg-raise-2 hover:text-text" disabled={busy}
          onClick={() => changeMode(mode === "closed" ? "menu" : "closed")}>⋯</button>}
      </div>
      <div className="mx-1.5">
        {mode === "menu" && <div className="mb-1.5 grid gap-1">
          {dissolved ? (
            <button type="button" data-testid="group-delete" className={menuButton} disabled={busy} onClick={() => changeMode("leave")}>删除群聊记录</button>
          ) : (<>
            <button type="button" data-testid="group-clear" className={menuButton} disabled={busy} onClick={() => changeMode("clear")}>清空聊天记录</button>
            <button type="button" data-testid="group-leave" className={menuButton} disabled={busy} onClick={() => changeMode("leave")}>退出群</button>
          </>)}
        </div>}
        {mode === "clear" && <ConfirmBlock text={`清空群「${group.name}」的聊天记录吗？`} note="只清空你这边，群里其他人仍能看到；群还留在通讯录里。"
          ok="确认清空" busy={busy} onCancel={() => changeMode("menu")}
          onOk={() => void run(() => clearConversation(group.conversation), () => setMode("closed"))} />}
        {mode === "leave" && <ConfirmBlock
          text={dissolved ? `删除群「${group.name}」的聊天记录吗？` : `确定退出群「${group.name}」吗？`}
          note={dissolved ? "删除后这个群从你的通讯录消失，无法恢复；其他人仍能查看。"
            : left < 3 ? `退出后群里只剩 ${left} 人，群会自动解散；剩下的人仍能查看记录。` : "退出后你将看不到这个群的记录。"}
          ok={dissolved ? "确认删除" : "确认退出"} busy={busy} onCancel={() => changeMode("menu")}
          onOk={() => void run(() => socialClient.leaveGroup(group.id), () => {
            setMode("closed");
            setChat((chat) => (chat.open === group.conversation ? { ...chat, open: null } : chat));
          })} />}
        {mode !== "closed" && command.kind === "failed" && <p role="alert" className="mb-1.5">{socialErrorText(command.failure)}</p>}
      </div>
    </li>
  );
}

export function ChannelColumn({ top, refresh, embedded = false }: { top: number; refresh: () => void; embedded?: boolean }) {
  const { relations, inbox } = useSocial();
  const session = useSession();
  const me = session.kind === "signedIn" ? session.actor.account.id : null;
  const open = useChat().open;
  const rows = me && relations ? circleRows(relations, inbox, me) : [];
  const groups = [...(relations?.groups ?? [])].sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  const now = useCircleClock(rows.some(({ circle }) => circle.phase.kind === "Proposed" || circle.phase.kind === "Forming"));
  return (
    <aside data-testid="channel-column" className={embedded ? EMBEDDED : "pixel-panel absolute right-3 w-48 overflow-y-auto p-2 text-[11px]"}
      style={embedded ? undefined : { top, maxHeight: `calc(100% - ${top + 70}px)` }}>
      <h2 className="m-0 mb-2 text-sm font-bold">圈 / 群</h2>
      {rows.length > 0 ? <section className="mb-3">
        <h3 className={heading}><Dot color="var(--color-forming)" />临时（圈）· {rows.length}</h3>
        <ul className="m-0 grid list-none gap-0.5 p-0">{rows.map(row => <CircleItem key={row.circle.id} row={row} now={now} refresh={refresh} active={row.circle.conversation === open} />)}</ul>
      </section> : <Section title="临时（圈）" color="var(--color-forming)" empty="在人群中「画圈」。" />}
      {groups.length > 0 ? <section data-testid="group-section" className="mb-1">
        <h3 className={heading}><Dot color="var(--color-mp-new)" />永久（群）· {groups.length}</h3>
        <ul className="m-0 grid list-none gap-0.5 p-0">
          {groups.map((group) => (
            <GroupItem key={group.id} group={group} me={me} refresh={refresh} active={group.conversation === open}
              unread={inbox.find((entry) => entry.conversation === group.conversation)?.unread ?? 0} />
          ))}
        </ul>
      </section> : <Section title="永久（群）" color="var(--color-mp-new)" empty="圈主可以把黄圈保存为永久群。" />}
    </aside>
  );
}
