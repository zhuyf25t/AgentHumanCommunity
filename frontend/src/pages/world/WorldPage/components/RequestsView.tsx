// 请求收件箱（README §18.9，工单 056）：所有请求都留在这里，直到处理或过期；过期的进「错过的」，保留 7 天。
import { useCallback, useEffect, useState } from "react";
import type { Invitation, Requests, Sprite } from "@/infrastructure/contract";
import { SpriteFace } from "@/shared/SpriteFace";
import { socialClient } from "@/infrastructure/socialClient";
import { useCards } from "@/shared/stores/cardStore";
import { useCircles } from "@/shared/stores/circleStore";
import { setSocial, useSocial } from "@/shared/stores/socialStore";
import { inviteExpiryMs } from "../functions/circles";
import { socialErrorText } from "../functions/social";
import { usePlayerNames } from "../hooks/usePlayerNames";
import { newKey } from "@/shared/uuid";
import { openCard } from "@/shared/stores/cardDialogStore";

const keyOf = (invite: Invitation) =>
  `${invite.from}/${invite.subject.kind}/${invite.subject.kind === "ToCircle" ? invite.subject.circle : ""}`;

function leftText(invite: Invitation, now: number): string {
  const expiry = inviteExpiryMs(invite);
  if (!Number.isFinite(expiry)) return "至圈解散";
  const minutes = Math.ceil((expiry - now) / 60_000);
  return minutes <= 1 ? "1 分钟内过期" : `${minutes} 分钟后过期`;
}

export function RequestsView({ refresh }: { refresh: () => void }) {
  const { relations } = useSocial();
  const cards = useCards();
  const { nearby } = useCircles();
  const [data, setData] = useState<Requests | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const incomingCount = relations?.incoming.length ?? 0;

  const load = useCallback(async () => {
    const result = await socialClient.requests();
    if (result.kind === "succeeded") setData(result.result);
  }, []);
  useEffect(() => { void load(); }, [load, incomingCount]);

  const ids = [...(data?.pending ?? []), ...(data?.missed.map((m) => m.invitation) ?? [])].map((i) => i.from);
  usePlayerNames(ids);
  const nameOf = (id: string) => {
    const entry = cards.get(id);
    return entry?.kind === "known" ? entry.card.face.displayName : entry?.kind === "loading" ? "…" : id.slice(0, 8);
  };
  const spriteOf = (id: string): Sprite | null => {
    const entry = cards.get(id);
    return entry?.kind === "known" ? entry.card.face.sprite : null;
  };
  const what = (invite: Invitation) => {
    if (invite.subject.kind === "ToCircle") {
      const circleId = invite.subject.circle;
      const circle = nearby.find((c) => c.id === circleId);
      return circle ? `邀请你进圈「${circle.name}」` : "邀请你进一个圈";
    }
    if (invite.subject.kind === "ToGroup") {
      const groupId = invite.subject.group;
      const group = relations?.groups.find((g) => g.id === groupId);
      const voting = group?.phase.kind === "Voting";
      return group ? `${voting ? "发起了永久群表决" : "邀请你进永久群"}「${group.name}」` : "邀请你加入一个永久群";
    }
    return invite.subject.kind === "Acquaint" ? "想认识你" : invite.subject.kind === "Promote" ? "想和你成为永久好友" : "邀请你进群";
  };

  async function respond(invite: Invitation, accept: boolean) {
    const key = keyOf(invite);
    setBusy(key);
    setError(null);
    const subject = invite.subject;
    const result = subject.kind === "ToCircle"
      ? await socialClient.respondCircle(subject.circle, accept)
      : subject.kind === "ToGroup"
        ? await socialClient.respondGroup(subject.group, accept)   // 永久群：表决中的选择或群主拉人（058，只能本人）
        : subject.kind === "Acquaint" || subject.kind === "Promote"
          ? await socialClient.respond(invite.from, subject.kind, accept)
          : null;
    setBusy(null);
    // 已过期或已被处理：服务器回「找不到这个邀请」，当作处理完，刷新列表（它会出现在「错过的」里）。
    const gone = result?.kind === "failed" && result.failure.kind === "command" && result.failure.error.kind === "NotFound";
    if (result?.kind === "failed" && !gone) { setError(socialErrorText(result.failure)); return; }
    if (result?.kind === "succeeded" && "friends" in result.result) setSocial((state) => ({ ...state, relations: result.result as typeof state.relations }));
    refresh();
    void load();
  }
  async function ignoreAll() {
    for (const invite of data?.pending ?? []) await respond(invite, false);
  }
  async function dismiss(invite: Invitation) {
    setBusy(keyOf(invite));
    await socialClient.dismissMissed(invite.from, invite.subject);
    setBusy(null);
    void load();
  }
  async function greetBack(from: string) {
    setBusy(from);
    const result = await socialClient.acquaint(from, newKey());
    setBusy(null);
    setError(result.kind === "failed" ? socialErrorText(result.failure) : null);
    void load();
  }

  const now = Date.now();
  const pending = data?.pending ?? [];
  const missed = data?.missed ?? [];
  return (
    <div data-testid="requests-view" className="min-h-0 flex-1 overflow-y-auto border-t border-line px-2 py-2 text-sm">
      <h3 className="flex items-center gap-2 px-2 pb-1 text-[11px] font-medium tracking-wide text-muted">
        待处理 · {pending.length}
        {data && data.queued > 0 && <span data-testid="requests-queued">· 另有 {data.queued} 个排队中</span>}
        {pending.length > 1 && <button type="button" className="ml-auto text-xs text-mp-new" onClick={() => void ignoreAll()}>全部忽略</button>}
      </h3>
      {data === null && <p className="px-2 text-xs text-muted">正在读取…</p>}
      {data && pending.length === 0 && <p className="px-2 pb-2 text-xs text-muted">没有待处理的请求。</p>}
      <ul className="m-0 grid list-none gap-1.5 p-0">
        {pending.map((invite) => (
          <li key={keyOf(invite)} data-testid="request-item" data-from={invite.from} data-subject={invite.subject.kind}
            className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-1.5 rounded-[12px] border border-line bg-raise/40 px-2.5 py-2.5">
            {spriteOf(invite.from)
              ? <SpriteFace sprite={spriteOf(invite.from)!} className="row-span-2 h-9 w-9 rounded-[9px]" />
              : <span className="row-span-2 h-9 w-9 rounded-[9px] bg-raise" aria-hidden="true" />}
            <span>
              <button type="button" data-testid="request-from-card" title="看看 TA 的名片"
                className="font-medium underline decoration-dotted underline-offset-2 hover:text-human"
                onClick={() => openCard(invite.from)}>{nameOf(invite.from)}</button>
              {" "}<span className="text-muted">{what(invite)}</span>
            </span>
            <small className="text-xs text-muted">{leftText(invite, now)}</small>
            <span className="col-start-2 flex gap-1.5">
              <button type="button" data-testid="request-accept" className="pixel-button !bg-human !font-bold !text-[#1d1206]"
                disabled={busy === keyOf(invite)} onClick={() => void respond(invite, true)}>{invite.subject.kind === "ToGroup" ? "加入" : "接受"}</button>
              <button type="button" data-testid="request-decline" className="pixel-button"
                disabled={busy === keyOf(invite)} onClick={() => void respond(invite, false)}>{invite.subject.kind === "ToGroup" ? "不加入" : "忽略"}</button>
            </span>
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="px-2 text-xs text-danger">{error}</p>}
      <h3 className="px-2 pb-1 pt-3 text-[11px] font-medium tracking-wide text-muted">错过的 · 保留 7 天</h3>
      {missed.length === 0 && <p className="px-2 text-xs text-muted">没有错过的请求。</p>}
      <ul className="grid gap-1">
        {missed.map(({ invitation, expiredAt, senderVisible }) => (
          <li key={keyOf(invitation) + expiredAt} data-testid="missed-item" className="grid gap-1.5 rounded-[10px] px-2 py-2 opacity-80 hover:bg-raise">
            <span><b className="font-medium">{nameOf(invitation.from)}</b> <span className="text-muted">{what(invitation)}</span></span>
            <small className="text-xs text-muted">{new Date(expiredAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })} 过期</small>
            <span className="flex gap-1.5">
              {senderVisible && invitation.subject.kind === "Acquaint" && (
                <button type="button" data-testid="missed-greet" className="pixel-button" disabled={busy === invitation.from}
                  onClick={() => void greetBack(invitation.from)}>TA 还在附近 · 回一个搭话</button>
              )}
              <button type="button" data-testid="missed-dismiss" className="pixel-button" disabled={busy === keyOf(invitation)}
                onClick={() => void dismiss(invitation)}>移除</button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
