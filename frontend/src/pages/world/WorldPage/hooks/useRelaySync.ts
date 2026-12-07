import { useCallback, useLayoutEffect, useMemo } from "react";
import type { Event } from "@/infrastructure/contract";
import { addAsk, removeAsk } from "@/shared/stores/askStore";
import { getChatSnap, setChat } from "@/shared/stores/chatStore";
import { getCirclesSnap, setCircles } from "@/shared/stores/circleStore";
import { emitHit } from "@/shared/stores/hitStore";
import { emitSpeech } from "@/shared/stores/speechStore";
import { getSocialSnap, setSocial } from "@/shared/stores/socialStore";
import { applyRelay, type RelayRefresh } from "../functions/relay";
import { isAccount } from "./useSocialSync";

export function useRelaySync(
  accountId: string | null,
  refresh: { social: () => void; nearby: () => void },
): (event: Event) => void {
  const { social: refreshSocial, nearby: refreshNearby } = refresh;
  const batch = useMemo<{ active: boolean; timer: number | undefined; refresh: RelayRefresh }>(() => ({
    active: false,
    timer: undefined,
    refresh: { social: false, nearby: false },
  }), [accountId, refreshSocial, refreshNearby]);

  useLayoutEffect(() => {
    batch.active = true;
    return () => {
      batch.active = false;
      window.clearTimeout(batch.timer);
      batch.timer = undefined;
      batch.refresh.social = false;
      batch.refresh.nearby = false;
    };
  }, [batch]);

  return useCallback((event: Event) => {
    if (!batch.active || accountId === null || !isAccount(accountId)) return;
    // 请示主人（054）：只推给本账号的人类页面。
    if (event.kind === "AskPosted") { addAsk(event.ask); return; }
    if (event.kind === "AskClosed") { removeAsk(event.id); return; }
    // 驱赶（059）：能看见目标的页面收到；画布据此播放受击效果。
    if (event.kind === "World" && event.event.kind === "Repelled") { emitHit(event.event.target, event.event.by); return; }
    // 头顶气泡：我在受众里的玩家发言（含我自己的 Agent 替我说的话）。画布只给视野内的人画。
    if (event.kind === "Chat" && event.event.kind === "Posted" && event.event.audience.includes(accountId)) {
      const { author, body } = event.event.message;
      if (author.kind === "Player") emitSpeech({ author: author.id, text: body, viaAgent: author.via === "Agent" });
    }
    const social = getSocialSnap();
    const chat = getChatSnap();
    const circles = getCirclesSnap();
    const next = applyRelay({
      relations: social.relations, inbox: social.inbox, messages: chat.messages, nearby: circles.nearby,
    }, event, accountId);

    if (next.relations !== social.relations || next.inbox !== social.inbox) {
      setSocial({ ...social, relations: next.relations, inbox: next.inbox });
    }
    if (next.messages !== chat.messages) setChat({ ...chat, messages: next.messages });
    if (next.nearby !== circles.nearby) setCircles({ ...circles, nearby: next.nearby });

    if (!next.refresh.social && !next.refresh.nearby) return;
    batch.refresh.social ||= next.refresh.social;
    batch.refresh.nearby ||= next.refresh.nearby;
    if (batch.timer !== undefined) return;
    batch.timer = window.setTimeout(() => {
      const { social, nearby } = batch.refresh;
      batch.timer = undefined;
      batch.refresh.social = false;
      batch.refresh.nearby = false;
      if (!isAccount(accountId)) return;
      if (social) refreshSocial();
      if (nearby) refreshNearby();
    }, 100);
  }, [accountId, batch, refreshSocial, refreshNearby]);
}
