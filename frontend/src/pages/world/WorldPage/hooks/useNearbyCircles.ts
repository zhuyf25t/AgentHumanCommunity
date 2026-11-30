import { useCallback, useEffect } from "react";
import { socialClient } from "@/infrastructure/socialClient";
import { setCircles } from "@/shared/stores/circleStore";
import { getLiveWorldSnap } from "@/shared/stores/liveWorldStore";
import { expireSession, isAccount, useVisiblePoll } from "./useSocialSync";

export function useNearbyCircles(accountId: string | null, live: boolean): () => void {
  const scope = live ? accountId : null;
  useEffect(() => () => setCircles(null), [scope]);

  const poll = useCallback(async (current: () => boolean) => {
    if (!isAccount(accountId) || getLiveWorldSnap().connection.kind !== "live") return false;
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
  }, [accountId]);

  return useVisiblePoll(scope, 3000, poll);
}
