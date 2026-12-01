import { useCallback, useEffect, useMemo } from "react";
import type { Pos } from "@/infrastructure/contract";
import { socialClient } from "@/infrastructure/socialClient";
import { setCircles } from "@/shared/stores/circleStore";
import { getLiveWorldSnap } from "@/shared/stores/liveWorldStore";
import { movedEnough } from "../functions/relay";
import { expireSession, isAccount, useVisiblePoll } from "./useSocialSync";

export function useNearbyCircles(accountId: string | null, live: boolean, pos: Pos | null): () => void {
  const scope = live ? accountId : null;
  const lastFetch = useMemo(() => ({ at: -Infinity, pos: null as Pos | null, movementQueued: false }), [scope]);
  useEffect(() => () => setCircles(null), [scope]);

  const poll = useCallback(async (current: () => boolean) => {
    const world = getLiveWorldSnap();
    if (!isAccount(accountId) || world.connection.kind !== "live") return false;
    lastFetch.at = performance.now();
    lastFetch.pos = world.self?.avatar.pos ?? null;
    lastFetch.movementQueued = false;
    const outcome = await socialClient.nearbyCircles();
    if (!current() || !isAccount(accountId) || getLiveWorldSnap().connection.kind !== "live") return false;

    if (outcome.kind === "succeeded") {
      setCircles({ nearby: outcome.result, syncedAt: Date.now() });
      return false;
    }
    const { failure } = outcome;
    if (expireSession(failure, accountId)) return false;
    if (failure.kind === "command" && failure.error.kind === "Conflict" && failure.error.reason === "notInWorld") {
      setCircles({ nearby: [], syncedAt: Date.now() });
      return false;
    }
    return true;
  }, [accountId, lastFetch]);

  // scope 从 null 进入 live 时，useVisiblePoll 已立即刷新附近的圈。
  const refresh = useVisiblePoll(scope, 30000, poll);
  useEffect(() => {
    if (!scope || !pos || !Number.isFinite(lastFetch.at)) return;
    if (lastFetch.pos === null) {
      // Welcome 先于首个 Status，附近的圈可能已开始取数。
      lastFetch.pos = pos;
      return;
    }
    if (lastFetch.movementQueued || !movedEnough(lastFetch.pos, pos, 4)) return;

    let timer: number | undefined;
    function refreshAfterMovement() {
      const world = getLiveWorldSnap();
      const currentPos = world.self?.avatar.pos;
      if (!isAccount(scope) || world.connection.kind !== "live" || document.visibilityState !== "visible"
        || lastFetch.movementQueued || !currentPos || !movedEnough(lastFetch.pos, currentPos, 4)) return;
      const delay = lastFetch.at + 1000 - performance.now();
      if (delay > 0) {
        timer = window.setTimeout(refreshAfterMovement, delay);
        return;
      }
      lastFetch.movementQueued = true;
      refresh();
    }

    refreshAfterMovement();
    return () => window.clearTimeout(timer);
  }, [lastFetch, pos, refresh, scope]);
  return refresh;
}
