import { useEffect, useRef, useState } from "react";
import { socialClient } from "@/infrastructure/socialClient";
import type { CommandState, Outcome } from "@/shared/commandState";
import { useCards } from "@/shared/stores/cardStore";
import { recordSpend, refundSpend, resetMp } from "@/shared/stores/mpStore";
import { getSessionSnap, setSession, useSession } from "@/shared/stores/sessionStore";
import { useWorldInfo } from "@/shared/stores/worldStore";
import { circleNameError } from "../functions/circles";
import { socialErrorText } from "../functions/social";
import { usePlayerNames } from "../hooks/usePlayerNames";

export function useCircleCommand(refresh: () => void) {
  const [command, setCommand] = useState<CommandState<null>>({ kind: "idle" });
  const pending = useRef(false);
  async function run<T>(request: () => Promise<Outcome<T>>, onSuccess?: (result: T) => void, onFailure?: () => void) {
    const owner = getSessionSnap();
    if (owner.kind !== "signedIn" || pending.current) return;
    pending.current = true;
    setCommand({ kind: "submitting" });
    let succeeded = false;
    try {
      const outcome = await request();
      if (getSessionSnap() !== owner) return;
      if (outcome.kind === "failed") {
        setCommand(outcome);
        if (outcome.failure.kind === "command") {
          const error = outcome.failure.error;
          if (error.kind === "Unauthenticated") setSession({ kind: "anonymous" });
          if (error.kind === "NotEnoughMp") resetMp(error.current);
        }
      } else {
        succeeded = true;
        setCommand({ kind: "succeeded", result: null });
        onSuccess?.(outcome.result);
        refresh();
      }
    } finally {
      pending.current = false;
      if (!succeeded) onFailure?.();
    }
  }
  return { command, run, clear: () => setCommand({ kind: "idle" }) };
}

type Props = { requestKey: string; onClose: () => void; refresh: () => void };

export function CircleDrawDialog({ requestKey, onClose, refresh }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const session = useSession();
  const account = session.kind === "signedIn" ? session.actor.account : null;
  usePlayerNames(account ? [account.id] : []);
  const cards = useCards();
  const card = account ? cards.get(account.id) : undefined;
  const displayName = card?.kind === "known" ? card.card.face.displayName : account?.handle ?? "";
  const [draft, setDraft] = useState<string | null>(null);
  const name = draft ?? displayName + "的圈";
  const error = circleNameError(name);
  const rules = useWorldInfo()?.rules;
  const cost = rules?.circleCreateCost ?? 15;
  const rulesHint = rules ? `至少 1 人接受后开始凝固，${rules.formingSec} 秒后圈里有 ${rules.settleQuorum} 人就变成黄圈。` : "";
  const { command, run, clear } = useCircleCommand(refresh);
  const busy = command.kind === "submitting";

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog ref={dialog} data-testid="circle-draw-dialog" aria-labelledby="circle-draw-title"
      className="pixel-panel fixed inset-0 m-auto h-fit w-[340px] max-w-[calc(100vw-2rem)] !bg-panel-solid p-5 text-text shadow-[0_20px_60px_rgb(0_0_0/0.55)] backdrop:bg-[rgb(6_10_14/0.6)] backdrop:backdrop-blur-[2px]"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => {
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onClose();
      }}>
      <form onSubmit={event => {
        event.preventDefault();
        if (error || busy) return;
        // 点下就先扣 HUD（r28：服务器忙时回复要好几秒，HUD 一直不动像没点上）；失败退回。
        // 服务器扣完会推一帧 Status，账本以它为准。
        const sentAtMs = Date.now();
        recordSpend(cost, sentAtMs);
        void run(() => socialClient.createCircle(name.trim(), requestKey), onClose, () => refundSpend(cost, sentAtMs));
      }}>
        <h2 id="circle-draw-title" className="m-0 text-base font-bold">在这里画一个圈</h2>
        <p className="m-0 mb-4 mt-1 text-xs leading-relaxed text-muted">圈会固定在你脚下。{rulesHint}</p>
        <label className="grid gap-1.5 text-sm font-bold">
          圈名
          <input data-testid="circle-name-input" autoFocus disabled={busy} value={name} aria-invalid={!!error}
            className="w-full rounded-[10px] border border-line bg-ground px-3 py-2 font-normal focus:border-mp-new/60 focus:outline-none aria-[invalid=true]:border-danger"
            onChange={event => { setDraft(event.target.value); clear(); }} />
        </label>
        {(error || command.kind === "failed") && <p role="alert" data-testid="circle-draw-error" className="m-0 mt-2 text-xs text-danger">
          {error ?? (command.kind === "failed" ? socialErrorText(command.failure) : null)}
        </p>}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button type="submit" data-testid="circle-draw-confirm" disabled={busy || !!error} className="pixel-button order-2 !bg-human !font-bold !text-[#1d1206] disabled:!bg-raise disabled:!text-muted">
            {busy ? "画圈中…" : `画圈（消耗 ${cost} MP）`}
          </button>
          <button type="button" data-testid="circle-draw-cancel" onClick={onClose} className="pixel-button order-1">取消</button>
        </div>
      </form>
    </dialog>
  );
}
