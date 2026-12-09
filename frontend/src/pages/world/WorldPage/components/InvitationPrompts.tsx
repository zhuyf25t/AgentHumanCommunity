import { memo, useCallback, useEffect, useRef, useState } from "react";
import { promptMode } from "../functions/promptBurst";
import { loadSnoozed, newPromptClock, saveSnoozed, visiblePrompts } from "../functions/promptSnooze";
import type { Outcome } from "@/shared/commandState";
import type { Invitation } from "@/infrastructure/contract";
import { socialClient } from "@/infrastructure/socialClient";
import { useCards } from "@/shared/stores/cardStore";
import { TitleBadge } from "@/shared/CampusBadges";
import { SpriteFace } from "@/shared/SpriteFace";
import { useLiveWorldSelect } from "@/shared/stores/liveWorldStore";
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

export const InvitationPrompts = memo(InvitationPromptsView);

/** 发起人此刻由 Agent 操控（在视野内时可知）时标出来：Agent 代发的请求要让人一眼看出来。
 *  人类操控时不标「本人」：Agent 也能在人类操控期间调用社交接口，无法据此断定是本人。 */
function SenderChip({ from }: { from: string }) {
  const agent = useLiveWorldSelect(state => state.others.get(from)?.controller.kind === "Agent");
  if (!agent) return null;
  return (
    <span data-testid="invitation-sender" data-kind="Agent"
      className="inline-flex w-fit items-center gap-1 rounded-full bg-agent/15 px-1.5 text-[11px] leading-5 text-agent">🤖 此刻由 TA 的 Agent 操控</span>
  );
}

function InvitationPromptsView({ refresh }: { refresh: () => void }) {
  const { relations } = useSocial();
  const { nearby } = useCircles();
  const cards = useCards();
  const now = useCircleClock(!!relations?.incoming.length);
  const [replyKey, setReplyKey] = useState<string | null>(null);
  const { command, run } = useCircleCommand(refresh);
  const prompts = relations ? [...pendingPrompts(relations, now), ...circlePrompts(relations, now)]
    .sort((left, right) => inviteExpiryMs(left) - inviteExpiryMs(right)) : [];
  // 「稍后」或 60 秒没动的提示（连同之前积压的）收进「请求」页，不再弹出（promptSnooze.ts）。
  const [snoozed, setSnoozed] = useState(() => loadSnoozed());
  const promptClock = useRef(newPromptClock());
  const { shown, expired } = visiblePrompts(prompts, invitationKey, snoozed, promptClock.current, Date.now());
  const snooze = useCallback((keys: readonly string[]) => {
    if (!keys.length) return;
    setSnoozed(current => saveSnoozed(new Set([...current, ...keys]), [...prompts.map(invitationKey), ...keys]));
  }, [prompts]);
  const expiredKey = expired.join("|");
  useEffect(() => { if (expiredKey) snooze(expiredKey.split("|")); }, [expiredKey]);   // eslint-disable-line react-hooks/exhaustive-deps
  // 同一时刻只弹一条提示（README §18.9）：5 秒内到达多个请求时合成「N 个新请求」，否则显示最紧急的那一个。
  const firstSeen = useRef(new Map<string, number>());
  const mode = promptMode(firstSeen.current, shown.map(invitationKey), Date.now());
  const visible = mode.kind === "single" ? shown.slice(0, 1) : [];
  usePlayerNames(visible.map(invite => invite.from));
  const busy = command.kind === "submitting";

  // 请求已过期或已被处理时，服务器回「找不到这个邀请」：当作已处理，从本地列表拿掉并重新同步，
  // 不让它卡在顶部（以前本机时钟慢于服务器时，过期请求点接受、拒绝都会失败，永远关不掉）。
  function dropIfGone<T>(key: string) {
    return (outcome: Outcome<T>): Outcome<T> => {
      if (outcome.kind === "failed" && outcome.failure.kind === "command" && outcome.failure.error.kind === "NotFound") {
        setSocial(state => state.relations ? { ...state, relations: { ...state.relations,
          incoming: state.relations.incoming.filter(item => invitationKey(item) !== key) } } : state);
        refresh();
      }
      return outcome;
    };
  }

  function respond(invite: Invitation, accept: boolean) {
    if (busy) return;
    const subject = invite.subject;
    const key = invitationKey(invite);
    setReplyKey(key);
    if (subject.kind === "ToCircle") {
      void run(() => socialClient.respondCircle(subject.circle, accept).then(dropIfGone(key)), () => {
        setSocial(state => state.relations ? { ...state, relations: { ...state.relations,
          incoming: state.relations.incoming.filter(item => invitationKey(item) !== key) } } : state);
      });
    } else if (subject.kind === "Acquaint" || subject.kind === "Promote") {
      void run(() => socialClient.respond(invite.from, subject.kind, accept).then(dropIfGone(key)), next =>
        setSocial(state => ({ ...state, relations: next })));
    }
  }

  function openInbox() {
    setChat((state) => ({ ...state, expanded: true }));
    setDockView("requests");
  }

  if (!shown.length) return null;
  return (
    <section aria-label="邀请" className="grid gap-2">
      {visible.map((invite) => {
        const key = invitationKey(invite);
        const entry = cards.get(invite.from);
        const face = entry?.kind === "known" ? entry.card.face : null;
        const name = face ? face.displayName : invite.from.slice(0, 8);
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
            <div className="flex items-start gap-2">
              {face
                ? <SpriteFace sprite={face.sprite} className="h-9 w-9 shrink-0 rounded-[9px]" />
                : <span className="h-9 w-9 shrink-0 rounded-[9px] bg-raise" aria-hidden="true" />}
              <div className="grid min-w-0 gap-1">
                <p className="m-0 break-words"><strong>{name}</strong> {text}</p>
                <span className="flex flex-wrap items-center gap-1">
                  {face && <TitleBadge face={face} />}
                  <SenderChip from={invite.from} />
                </span>
              </div>
            </div>
            <div className="mt-2 flex items-center gap-2">
              <span data-testid="invitation-countdown" className="mr-auto tabular-nums text-muted">{remaining}</span>
              <button type="button" data-testid="invitation-accept" className="pixel-button !bg-human !font-bold !text-[#1d1206]" disabled={busy}
                onClick={() => respond(invite, true)}>接受</button>
              <button type="button" data-testid="invitation-decline" className="pixel-button" disabled={busy}
                onClick={() => respond(invite, false)}>拒绝</button>
              <button type="button" data-testid="invitation-later" className="pixel-button" title="收进「请求」，不再弹出"
                onClick={() => snooze([key])}>稍后</button>
            </div>
            {replyKey === key && command.kind === "failed" && <p role="alert" className="mt-1">{socialErrorText(command.failure)}</p>}
            {prompts.length > 1 && (
              <button type="button" data-testid="invitation-more" className="mt-2 text-[11px] text-muted underline underline-offset-2"
                onClick={openInbox}>还有 {prompts.length - 1} 个请求 · 查看全部</button>
            )}
          </article>
        );
      })}
      {mode.kind === "burst" && (
        <article data-testid="invitation-burst" data-count={mode.count} className="pixel-panel pointer-events-auto flex items-center gap-2 p-2 text-xs">
          <p className="mr-auto"><strong>{mode.count} 个新请求</strong> · 已放进「请求」</p>
          <button type="button" data-testid="invitation-more" className="pixel-button" onClick={openInbox}>查看全部</button>
          <button type="button" data-testid="invitation-later" className="pixel-button" title="收进「请求」，不再弹出"
            onClick={() => snooze(shown.map(invitationKey))}>稍后</button>
        </article>
      )}
    </section>
  );
}
