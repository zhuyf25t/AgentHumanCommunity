import { useEffect, useRef, useState } from "react";
import { socialClient } from "@/infrastructure/socialClient";
import type { CommandState, Outcome } from "@/shared/commandState";
import { useCards } from "@/shared/stores/cardStore";
import { recordSpend, resetMp } from "@/shared/stores/mpStore";
import { getSessionSnap, setSession, useSession } from "@/shared/stores/sessionStore";
import { useWorldInfo } from "@/shared/stores/worldStore";
import { circleNameError } from "../functions/circles";
import { socialErrorText } from "../functions/social";
import { usePlayerNames } from "../hooks/usePlayerNames";

export function useCircleCommand(refresh: () => void) {
  const [command, setCommand] = useState<CommandState<null>>({ kind: "idle" });
  const pending = useRef(false);
  async function run<T>(request: () => Promise<Outcome<T>>, onSuccess?: (result: T) => void) {
    const owner = getSessionSnap();
    if (owner.kind !== "signedIn" || pending.current) return;
    pending.current = true;
    setCommand({ kind: "submitting" });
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
        setCommand({ kind: "succeeded", result: null });
        onSuccess?.(outcome.result);
        refresh();
      }
    } finally {
      pending.current = false;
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
  const cost = useWorldInfo()?.rules.circleCreateCost ?? 15;
  const { command, run, clear } = useCircleCommand(refresh);
  const busy = command.kind === "submitting";

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog ref={dialog} data-testid="circle-draw-dialog" aria-labelledby="circle-draw-title"
      className="pixel-panel fixed inset-0 m-auto w-80 max-w-[calc(100vw-2rem)] p-4 text-ink backdrop:bg-ink/40"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => {
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onClose();
      }}>
      <form onSubmit={event => {
        event.preventDefault();
        if (error || busy) return;
        const sentAtMs = Date.now();
        void run(() => socialClient.createCircle(name.trim(), requestKey), () => {
          recordSpend(cost, sentAtMs);
          onClose();
        });
      }}>
        <h2 id="circle-draw-title" className="mb-3 border-b-2 border-ink pb-2 text-base font-bold">画圈</h2>
        <label className="grid gap-1 text-sm">
          圈名
          <input data-testid="circle-name-input" autoFocus disabled={busy} value={name} aria-invalid={!!error}
            className="w-full rounded-[9px] border border-line bg-ground px-2.5 py-1.5"
            onChange={event => { setDraft(event.target.value); clear(); }} />
        </label>
        {(error || command.kind === "failed") && <p role="alert" data-testid="circle-draw-error" className="mt-2 text-xs">
          {error ?? (command.kind === "failed" ? socialErrorText(command.failure) : null)}
        </p>}
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="submit" data-testid="circle-draw-confirm" disabled={busy || !!error} className="pixel-button">
            {busy ? "画圈中…" : `画圈（消耗 ${cost} MP）`}
          </button>
          <button type="button" data-testid="circle-draw-cancel" onClick={onClose} className="pixel-button">取消</button>
        </div>
      </form>
    </dialog>
  );
}
