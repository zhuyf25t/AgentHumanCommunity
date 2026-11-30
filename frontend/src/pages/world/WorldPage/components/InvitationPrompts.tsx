import { useEffect, useMemo, useState } from "react";
import type { Invitation } from "@/infrastructure/contract";
import { socialClient } from "@/infrastructure/socialClient";
import type { CommandState } from "@/shared/commandState";
import { useCards } from "@/shared/stores/cardStore";
import { getSessionSnap, setSession } from "@/shared/stores/sessionStore";
import { setSocial, useSocial } from "@/shared/stores/socialStore";
import { pendingPrompts, socialErrorText } from "../functions/social";
import { usePlayerNames } from "../hooks/usePlayerNames";

function invitationKey(invite: Invitation) {
  return [invite.from, invite.subject.kind, invite.expiresAt].join("/");
}

export function InvitationPrompts({ refresh }: { refresh: () => void }) {
  const { relations } = useSocial();
  const cards = useCards();
  const [, tick] = useState(0);
  const [reply, setReply] = useState<{ key: string; command: CommandState<null> } | null>(null);
  const now = Date.now();
  const prompts = relations ? pendingPrompts(relations, now) : [];
  const visible = prompts.slice(0, 3);
  const senders = useMemo(() => relations ? pendingPrompts(relations, Date.now()).map((invite) => invite.from) : [], [relations]);
  usePlayerNames(senders);
  const ticking = prompts.length > 0;
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => tick((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);

  const busy = reply?.command.kind === "submitting";

  async function respond(invite: Invitation, accept: boolean) {
    const subject = invite.subject.kind;
    const owner = getSessionSnap();
    if (busy || owner.kind !== "signedIn" || (subject !== "Acquaint" && subject !== "Promote")) return;
    const key = invitationKey(invite);
    setReply({ key, command: { kind: "submitting" } });
    const outcome = await socialClient.respond(invite.from, subject, accept);
    if (getSessionSnap() !== owner) {
      setReply(null);
      return;
    }
    if (outcome.kind === "failed") {
      setReply({ key, command: outcome });
      if (outcome.failure.kind === "command" && outcome.failure.error.kind === "Unauthenticated") {
        setSession({ kind: "anonymous" });
      }
      return;
    }
    setSocial((state) => ({ ...state, relations: outcome.result }));
    setReply(null);
    refresh();
  }

  if (!ticking) return null;
  return (
    <section aria-label="好友邀请" className="pointer-events-none absolute left-1/2 top-12 z-10 grid w-72 max-w-[90%] -translate-x-1/2 gap-2">
      {visible.map((invite) => {
        const key = invitationKey(invite);
        const entry = cards.get(invite.from);
        const name = entry?.kind === "known" ? entry.card.face.displayName : invite.from.slice(0, 8);
        const remaining = Math.ceil((Date.parse(invite.expiresAt) - now) / 1000);
        return (
          <article key={key} data-testid="invitation-prompt" data-from={invite.from} data-subject={invite.subject.kind}
            className="pixel-panel pointer-events-auto p-2 text-xs">
            <p className="break-words"><strong>{name}</strong> {invite.subject.kind === "Acquaint" ? "想和你成为临时好友" : "想和你升级为永久好友"}</p>
            <div className="mt-2 flex items-center gap-2">
              <span data-testid="invitation-countdown" className="mr-auto tabular-nums">{remaining} 秒</span>
              <button type="button" data-testid="invitation-accept" className="pixel-button" disabled={busy}
                onClick={() => void respond(invite, true)}>接受</button>
              <button type="button" data-testid="invitation-decline" className="pixel-button" disabled={busy}
                onClick={() => void respond(invite, false)}>拒绝</button>
            </div>
            {reply?.key === key && reply.command.kind === "failed" && <p role="alert" className="mt-1">{socialErrorText(reply.command.failure)}</p>}
          </article>
        );
      })}
      {prompts.length > visible.length && <p className="pixel-panel justify-self-center px-2 py-1 text-xs">还有 {prompts.length - visible.length} 条邀请</p>}
    </section>
  );
}
