import { useMemo, useState } from "react";
import { socialClient } from "@/infrastructure/socialClient";
import type { CommandState, Outcome } from "@/shared/commandState";
import { useCards, type CardEntry } from "@/shared/stores/cardStore";
import { setChat } from "@/shared/stores/chatStore";
import { getSessionSnap, setSession } from "@/shared/stores/sessionStore";
import { setSocial, useSocial } from "@/shared/stores/socialStore";
import { friendRows, remainingLabel, socialErrorText, type FriendRow } from "../functions/social";
import { usePlayerNames } from "../hooks/usePlayerNames";

function Section({ title, empty }: { title: string; empty: string }) {
  return (
    <div className="mb-2">
      <h3 className="mb-1 border-b-2 border-ink/30 text-xs">{title}</h3>
      <p className="text-[11px] opacity-60">{empty}</p>
    </div>
  );
}

function playerLabel(accountId: string, card: CardEntry | undefined) {
  return card?.kind === "known"
    ? { name: card.card.face.displayName, handle: "@" + card.card.handle }
    : { name: accountId.slice(0, 8), handle: undefined };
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
type DestructiveAction = "remove" | "block";
const actionLabels = { remove: "删除好友", block: "屏蔽" } as const;
const menuButton = "pixel-button w-full text-left";

function FriendItem({ row, label, now, refresh }: { row: FriendRow; label: RowLabel; now: number; refresh: () => void }) {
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
    <li data-testid="friend-row" data-account={row.accountId} data-tier={row.tier} className="border-b border-ink/15 last:border-0">
      <div className="flex items-center gap-1">
        <button type="button" title={label.handle}
          className="flex min-w-0 flex-1 items-center gap-1 py-1 text-left hover:underline"
          onClick={() => setChat((chat) => ({ ...chat, expanded: true, open: row.conversation }))}>
          <span className="min-w-0 truncate">{label.name}</span>
          {row.expiresAt && <span data-testid="friend-remaining" className="shrink-0 opacity-70">{remainingLabel(row.expiresAt, now)}</span>}
          {row.unread > 0 && <span data-testid="friend-unread" className="shrink-0 font-bold">✉{row.unread}</span>}
        </button>
        <button type="button" data-testid="friend-menu" aria-expanded={menuOpen} aria-label={label.name + "的好友操作"}
          className="shrink-0 px-1 font-bold" disabled={busy}
          onClick={() => { setMenuOpen(!menuOpen); setConfirm(null); }}>⋯</button>
      </div>
      {menuOpen && (
        <div className="mb-1 grid gap-1">
          {confirm ? (
            <>
              <p>确定{actionLabels[confirm]}「{label.name}」吗？</p>
              <div className="flex gap-1">
                <button type="button" data-testid="confirm-ok" className="pixel-button" disabled={busy}
                  onClick={() => void run(() => socialClient[confirm](row.accountId), () => setMenuOpen(false))}>确认</button>
                <button type="button" data-testid="confirm-cancel" className="pixel-button" disabled={busy}
                  onClick={() => setConfirm(null)}>取消</button>
              </div>
            </>
          ) : (
            <>
              {row.tier === "temporary" && <button type="button" data-testid="friend-promote" className={menuButton}
                disabled={busy || row.promotePending} onClick={promote}>{row.promotePending ? "等待对方确认" : "升级为永久"}</button>}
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

export function FriendColumn({ refresh }: { refresh: () => void }) {
  const { relations, inbox } = useSocial();
  const cards = useCards();
  const ids = useMemo(() => relations ? [...relations.friends.map((f) => f.other), ...relations.blocked] : [], [relations]);
  usePlayerNames(ids);
  const label = (id: string) => playerLabel(id, cards.get(id));
  const now = Date.now();
  const rows = relations ? friendRows(relations, inbox, now) : [];
  const temporary = rows.filter((row) => row.tier === "temporary");
  const permanent = rows.filter((row) => row.tier === "permanent").sort((a, b) =>
    label(a.accountId).name.localeCompare(label(b.accountId).name, "zh-CN") || a.accountId.localeCompare(b.accountId));

  return (
    <aside data-testid="friend-column" className="pixel-panel absolute left-3 top-[132px] max-h-[calc(100%_-_15rem)] w-48 overflow-y-auto p-2 text-[11px]">
      <h2 className="mb-2 text-sm">好友</h2>
      {[
        { tier: "temporary", title: "● 临时", items: temporary, empty: "走近别人，点「搭话」。" },
        { tier: "permanent", title: "● 永久", items: permanent, empty: "临时好友双方确认后升级。" },
      ].map(({ tier, title, items, empty }) => (
        <section key={tier} data-testid={"friend-section-" + tier} className="mb-2">
          <h3 className="mb-1 border-b-2 border-ink/30 text-xs">{title}</h3>
          {items.length ? <ul>{items.map((row) => <FriendItem key={row.accountId} row={row} label={label(row.accountId)} now={now} refresh={refresh} />)}</ul>
            : <p className="opacity-60">{empty}</p>}
        </section>
      ))}
      {!!relations?.blocked.length && (
        <section data-testid="friend-section-blocked">
          <h3 className="mb-1 border-b-2 border-ink/30 text-xs">已屏蔽</h3>
          <ul>{relations.blocked.map((id) => <BlockedItem key={id} id={id} label={label(id)} refresh={refresh} />)}</ul>
        </section>
      )}
    </aside>
  );
}

export function ChannelColumn({ top }: { top: number }) {
  return (
    <aside data-testid="channel-column" className="pixel-panel absolute right-3 w-48 p-2" style={{ top }}>
      <h2 className="mb-2 text-sm">圈 / 群</h2>
      <Section title="● 临时（圈）" empty="在人群中「画圈」。" />
      <Section title="● 永久（群）" empty="由黄圈结成。" />
    </aside>
  );
}
