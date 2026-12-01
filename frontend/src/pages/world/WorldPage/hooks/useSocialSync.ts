import { useCallback, useEffect, useRef } from "react";
import { socialClient } from "@/infrastructure/socialClient";
import type { Failure } from "@/shared/commandState";
import { setChat } from "@/shared/stores/chatStore";
import { getSessionSnap, setSession } from "@/shared/stores/sessionStore";
import { setSocial } from "@/shared/stores/socialStore";
import { pollDelayMs } from "../functions/social";

export function isAccount(accountId: string | null): boolean {
  const session = getSessionSnap();
  return session.kind === "signedIn" && session.actor.account.id === accountId;
}

export function expireSession(failure: Failure, accountId: string | null): boolean {
  if (failure.kind !== "command" || failure.error.kind !== "Unauthenticated") return false;
  if (isAccount(accountId)) setSession({ kind: "anonymous" });
  return true;
}

// 两种轮询独立计时。普通定时回调不排队，命令或前台切换要求的刷新合并为一次。
export function useVisiblePoll(
  scope: string | null,
  interval: number,
  poll: (current: () => boolean) => Promise<boolean>, // true 表示传输失败
): () => void {
  const busy = useRef(false);
  const pending = useRef(false);
  const wake = useRef<() => void>(() => {});
  useEffect(() => {
    if (scope === null) return;
    let active = true;
    let generation = 0;
    let failures = 0;
    let timer: number | undefined;

    async function run(urgent: boolean) {
      if (!active || document.visibilityState !== "visible") return;
      if (busy.current) {
        if (urgent) pending.current = true;
        return;
      }
      busy.current = true;
      const token = generation;
      const current = () => active && token === generation && document.visibilityState === "visible";
      try {
        const failed = await poll(current);
        if (current()) failures = failed ? failures + 1 : 0;
      } finally {
        busy.current = false;
        if (pending.current) {
          pending.current = false;
          wake.current();
        } else if (current()) {
          timer = window.setTimeout(() => void run(false), failures ? pollDelayMs(failures) : interval);
        }
      }
    }

    function refresh() {
      window.clearTimeout(timer);
      generation++;
      void run(true);
    }

    wake.current = refresh;
    document.addEventListener("visibilitychange", refresh);
    queueMicrotask(() => { if (active) refresh(); });
    return () => {
      active = false;
      pending.current = false;
      wake.current = () => {};
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [scope, interval, poll]);
  return useCallback(() => wake.current(), []);
}

export function useSocialSync(accountId: string | null): () => void {
  useEffect(() => () => {
    setSocial(null);
    setChat(null);
  }, [accountId]);

  const poll = useCallback(async (current: () => boolean) => {
    if (!isAccount(accountId)) return false;
    const [relations, inbox] = await Promise.all([socialClient.relations(), socialClient.inbox()]);
    if (!current() || !isAccount(accountId)) return false;
    for (const result of [relations, inbox]) {
      if (result.kind === "failed" && expireSession(result.failure, accountId)) return false;
    }
    setSocial((prev) => ({
      relations: relations.kind === "succeeded" ? relations.result : prev.relations,
      inbox: inbox.kind === "succeeded" ? inbox.result : prev.inbox,
      syncedAt: relations.kind === "succeeded" && inbox.kind === "succeeded" ? Date.now() : prev.syncedAt,
    }));
    return [relations, inbox].some((r) => r.kind === "failed" && r.failure.kind === "transport");
  }, [accountId]);
  return useVisiblePoll(accountId, 30000, poll);
}
