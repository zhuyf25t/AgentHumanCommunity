import { useEffect, useRef, useState } from "react";
import type { Invitation } from "@/infrastructure/contract";
import { socialClient } from "@/infrastructure/socialClient";
import type { CommandState } from "@/shared/commandState";
import { useCards } from "@/shared/stores/cardStore";
import { recordSpend, resetMp } from "@/shared/stores/mpStore";
import { getWorldInfoSnap } from "@/shared/stores/worldStore";
import { getSessionSnap, setSession } from "@/shared/stores/sessionStore";
import { useSocial } from "@/shared/stores/socialStore";
import { palette } from "@/shared/theme";
import { SpriteFace } from "@/shared/SpriteFace";
import { inviteExpiryMs } from "../functions/circles";
import { socialErrorText, type Nearby } from "../functions/social";
import { usePlayerNames } from "../hooks/usePlayerNames";
import { newKey } from "@/shared/uuid";

type Props = { open: boolean; nearby: readonly Nearby[]; onClose: () => void; refresh: () => void };
type Action = { kind: "invite"; key: string } | { kind: "block" };
type Attempt = { action: Action; state: CommandState<Invitation | null> };

export function AcquaintPicker({ open, nearby, onClose, refresh }: Props) {
  const { relations } = useSocial();
  const cards = useCards();
  usePlayerNames(open ? nearby.map(player => player.accountId) : []);
  const [attempts, setAttempts] = useState<ReadonlyMap<string, Attempt>>(new Map());
  const [confirming, setConfirming] = useState<string | null>(null);
  const [opening, setOpening] = useState("");
  const inFlight = useRef(new Set<string>());
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) closeButton.current?.focus({ preventScroll: true });
    else setConfirming(null);
  }, [open]);

  function record(id: string, action: Action, state: Attempt["state"]) {
    setAttempts(current => new Map(current).set(id, { action, state }));
  }

  async function submit(id: string, action: Action) {
    const session = getSessionSnap();
    if (session.kind !== "signedIn" || inFlight.current.has(id)) return;
    inFlight.current.add(id);
    record(id, action, { kind: "submitting" });
    try {
      const sentAtMs = Date.now();
      const result = action.kind === "invite" ? await socialClient.acquaint(id, action.key, opening) : await socialClient.block(id);
      if (getSessionSnap() !== session) return;
      record(id, action, result);
      if (result.kind === "succeeded") {
        const rules = getWorldInfoSnap()?.rules;
        if (action.kind === "invite" && rules) recordSpend(rules.acquaintCost, sentAtMs);
        refresh();
      } else if (result.failure.kind === "command") {
        if (result.failure.error.kind === "NotEnoughMp") resetMp(result.failure.error.current);
        if (result.failure.error.kind === "Unauthenticated") setSession({ kind: "anonymous" });
      }
    } finally {
      inFlight.current.delete(id);
    }
  }

  if (!open) return null;
  return (
    <section role="dialog" aria-labelledby="acquaint-heading" data-testid="acquaint-picker"
      className="pixel-panel absolute bottom-[calc(100%+10px)] left-1/2 z-20 flex max-h-[55vh] w-80 max-w-[calc(100vw-24px)] -translate-x-1/2 flex-col !bg-panel-solid p-3 shadow-[0_10px_40px_rgb(0_0_0/0.5)]">
      <header className="flex items-center justify-between gap-4 border-b border-line pb-2">
        <h2 id="acquaint-heading" className="m-0 text-sm font-bold">附近的人 <small className="font-normal text-muted">4 格内</small></h2>
        <button ref={closeButton} type="button" className="pixel-button !min-h-7 !px-2 text-xs" onClick={onClose}>关闭</button>
      </header>
      <label className="mt-2 grid gap-1 text-xs text-muted">
        开场白（可选：对方接受后自动作为私聊第一条发出）
        <input data-testid="acquaint-opening" className="w-full rounded-[8px] border border-line bg-ground px-2 py-1 text-xs text-text placeholder:text-muted/70 focus:border-mp-new/60 focus:outline-none" maxLength={200} value={opening}
          placeholder="例如：你好，我也在找人一起自习" onChange={event => setOpening(event.target.value)} />
      </label>
      {nearby.length === 0 && <p className="m-0 py-3 text-xs text-muted">附近 4 格内没有人</p>}
      <ul className="overflow-y-auto">
        {nearby.map(({ accountId: id, distance, controller }) => {
          const card = cards.get(id);
          const name = card?.kind === "known" ? card.card.face.displayName : id.slice(0, 8);
          const human = controller.kind === "Human";
          const friend = relations?.friends.some(entry => entry.other === id);
          const attempt = attempts.get(id);
          const busy = attempt?.state.kind === "submitting";
          const retry = attempt?.action.kind === "invite" && attempt.state.kind === "failed"
            && attempt.state.failure.kind === "transport" ? attempt.action.key : undefined;
          const invited = !friend && attempt?.state.kind === "succeeded" && attempt.state.result !== null
            && inviteExpiryMs(attempt.state.result) > Date.now();
          const feedback = attempt?.state.kind === "failed" ? socialErrorText(attempt.state.failure)
            : invited ? "已发出邀请（10 分钟内有效）" : undefined;
          return (
            <li key={id} data-testid="acquaint-target" data-account={id} className="border-b border-line py-2.5 last:border-b-0">
              <div className="flex items-center gap-2">
                {card?.kind === "known"
                  ? <SpriteFace sprite={card.card.face.sprite} className={`h-8 w-8 rounded-[8px] ring-1 ${human ? "ring-human/40" : "ring-agent/50"}`} />
                  : <span aria-hidden="true" className="h-8 w-8 shrink-0 rounded-[8px]" style={{ backgroundColor: human ? palette.human : palette.agent }} />}
                <span className="min-w-0 truncate text-sm font-bold" title={card?.kind === "known" ? "@" + card.card.handle : id}>{name}</span>
                <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-muted">{distance.toFixed(1)} 格<span className={`rounded-full px-1.5 text-[10px] leading-4 ${human ? "bg-human/15 text-human" : "bg-agent/20 text-[#e39be7]"}`}>{human ? "人类" : "Agent"}</span></span>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" data-testid="acquaint-send" className="pixel-button !bg-human !font-bold !text-[#1d1206] disabled:!bg-raise disabled:!text-muted" disabled={busy || friend}
                  onClick={() => void submit(id, { kind: "invite", key: retry ?? newKey() })}>
                  {friend ? "已是好友" : busy && attempt?.action.kind === "invite" ? "发送中…" : retry ? "重试搭话" : "搭话"}
                </button>
                <button type="button" data-testid="acquaint-block" className="pixel-button !text-muted" disabled={busy}
                  onClick={() => setConfirming(id)}>
                  {busy && attempt?.action.kind === "block" ? "屏蔽中…" : "屏蔽"}
                </button>
              </div>
              {confirming === id && (
                <div className="mt-2 rounded-[8px] border-l-2 border-danger bg-danger/10 p-2 text-xs">
                  <p className="m-0">确认屏蔽{name}？屏蔽会移除好友关系与待处理邀请。</p>
                  <div className="mt-2 flex gap-2">
                    <button type="button" data-testid="confirm-ok" className="pixel-button" disabled={busy}
                      onClick={() => { setConfirming(null); void submit(id, { kind: "block" }); }}>确认屏蔽</button>
                    <button type="button" data-testid="confirm-cancel" className="pixel-button" disabled={busy}
                      onClick={() => setConfirming(null)}>取消</button>
                  </div>
                </div>
              )}
              {feedback && <p role="status" data-testid="acquaint-status" className="m-0 mt-2 break-words text-xs text-muted">{feedback}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
