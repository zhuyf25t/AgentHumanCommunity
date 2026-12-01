import { useState } from "react";
import type { Invitation } from "@/infrastructure/contract";
import { socialClient } from "@/infrastructure/socialClient";
import { useCards } from "@/shared/stores/cardStore";
import { useCircles } from "@/shared/stores/circleStore";
import { setSocial, useSocial } from "@/shared/stores/socialStore";
import { setChat } from "@/shared/stores/chatStore";
import { setDockView } from "@/shared/stores/dockViewStore";
import { circlePrompts, inviteExpiryMs } from "../functions/circles";
import { pendingPrompts, socialErrorText } from "../functions/social";
import { usePlayerNames } from "../hooks/usePlayerNames";
import { useCircleClock } from "./CircleBanner";
import { useCircleCommand } from "./CircleDrawDialog";

function invitationKey(invite: Invitation) {
  return [invite.from, invite.subject.kind, invite.subject.kind === "ToCircle" ? invite.subject.circle : "", invite.expiresAt ?? "until-dissolved"].join("/");
}

export function InvitationPrompts({ refresh }: { refresh: () => void }) {
  const { relations } = useSocial();
  const { nearby } = useCircles();
  const cards = useCards();
  const now = useCircleClock(!!relations?.incoming.length);
  const [replyKey, setReplyKey] = useState<string | null>(null);
  const { command, run } = useCircleCommand(refresh);
  const prompts = relations ? [...pendingPrompts(relations, now), ...circlePrompts(relations, now)]
    .sort((left, right) => inviteExpiryMs(left) - inviteExpiryMs(right)) : [];
  const visible = prompts.slice(0, 1);   // 同一时刻只弹一个，其余都在请求收件箱里（README §18.9）
  usePlayerNames(visible.map(invite => invite.from));
  const busy = command.kind === "submitting";

  function respond(invite: Invitation, accept: boolean) {
    if (busy) return;
    const subject = invite.subject;
    const key = invitationKey(invite);
    setReplyKey(key);
    if (subject.kind === "ToCircle") {
      void run(() => socialClient.respondCircle(subject.circle, accept), () => {
        setSocial(state => state.relations ? { ...state, relations: { ...state.relations,
          incoming: state.relations.incoming.filter(item => invitationKey(item) !== key) } } : state);
      });
    } else if (subject.kind === "Acquaint" || subject.kind === "Promote") {
      void run(() => socialClient.respond(invite.from, subject.kind, accept), next =>
        setSocial(state => ({ ...state, relations: next })));
    }
  }

  if (!prompts.length) return null;
  return (
    <section aria-label="邀请" className="grid gap-2">
      {visible.map((invite) => {
        const key = invitationKey(invite);
        const entry = cards.get(invite.from);
        const name = entry?.kind === "known" ? entry.card.face.displayName : invite.from.slice(0, 8);
        const circleId = invite.subject.kind === "ToCircle" ? invite.subject.circle : undefined;
        const circle = circleId && nearby.find(item => item.id === circleId);
        const text = invite.subject.kind === "ToCircle"
          ? (circle ? `邀请你加入圈「${circle.name}」` : "邀请你加入一个圈")
          : invite.subject.kind === "Acquaint" ? "想和你成为临时好友" : "想和你升级为永久好友";
        const expiry = inviteExpiryMs(invite);
        const left = Math.ceil((expiry - now) / 1000);
        const remaining = Number.isFinite(expiry) ? (left >= 60 ? `${Math.ceil(left / 60)} 分钟` : `${left} 秒`) : "直到圈解散";
        return (
          <article key={key} data-testid="invitation-prompt" data-from={invite.from} data-subject={invite.subject.kind} data-circle={circleId}
            className="pixel-panel pointer-events-auto p-2 text-xs">
            <p className="break-words"><strong>{name}</strong> {text}</p>
            <div className="mt-2 flex items-center gap-2">
              <span data-testid="invitation-countdown" className="mr-auto tabular-nums">{remaining}</span>
              <button type="button" data-testid="invitation-accept" className="pixel-button" disabled={busy}
                onClick={() => respond(invite, true)}>接受</button>
              <button type="button" data-testid="invitation-decline" className="pixel-button" disabled={busy}
                onClick={() => respond(invite, false)}>拒绝</button>
            </div>
            {replyKey === key && command.kind === "failed" && <p role="alert" className="mt-1">{socialErrorText(command.failure)}</p>}
          </article>
        );
      })}
      {prompts.length > visible.length && (
        <button type="button" data-testid="invitation-more" className="pixel-panel pointer-events-auto justify-self-center px-3 py-1.5 text-xs hover:bg-raise"
          onClick={() => { setChat((state) => ({ ...state, expanded: true })); setDockView("requests"); }}>
          还有 {prompts.length - visible.length} 个请求 · 查看全部
        </button>
      )}
    </section>
  );
}
