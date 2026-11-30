import { useEffect } from "react";
import { PlayerCardSchema } from "@/infrastructure/contract";
import { getJson } from "@/infrastructure/httpClient";
import { getCardsSnap, setCards, useCards, type CardEntry } from "@/shared/stores/cardStore";
import { useSession } from "@/shared/stores/sessionStore";
import { isAccount } from "./useSocialSync";

let cacheOwner: string | null = null;

export function usePlayerNames(ids: readonly string[]): void {
  const session = useSession();
  const owner = session.kind === "signedIn" ? session.actor.account.id : null;
  const cards = useCards();
  const requested = [...new Set(ids)].sort().join(",");
  useEffect(() => {
    if (cacheOwner !== owner) {
      cacheOwner = owner;
      setCards(null);
    }
    if (!owner || !requested) return;
    const keys = requested.split(",");
    let timer: number | undefined;

    function fetchMissing() {
      window.clearTimeout(timer);
      if (document.visibilityState !== "visible" || !isAccount(owner)) return;
      const now = Date.now();
      let retryAt = Infinity;
      for (const id of keys) {
        const entry = getCardsSnap().get(id);
        if (entry?.kind === "known" || entry?.kind === "loading") continue;
        if (entry?.kind === "unknown" && entry.retryAfter > now) {
          retryAt = Math.min(retryAt, entry.retryAfter);
          continue;
        }
        const loading: CardEntry = { kind: "loading" };
        setCards((prev) => new Map(prev).set(id, loading));
        void getJson("/api/v1/profile/card/" + encodeURIComponent(id), PlayerCardSchema).then((result) => {
          if (getCardsSnap().get(id) !== loading) return;
          if (!isAccount(owner)) {
            setCards((prev) => { const next = new Map(prev); next.delete(id); return next; });
            return;
          }
          const next: CardEntry = result.kind === "succeeded"
            ? { kind: "known", card: result.result }
            : { kind: "unknown", retryAfter: Date.now() + 30_000 };
          setCards((prev) => new Map(prev).set(id, next));
        });
      }
      if (Number.isFinite(retryAt)) timer = window.setTimeout(fetchMissing, Math.max(0, retryAt - Date.now()));
    }
    fetchMissing();
    document.addEventListener("visibilitychange", fetchMissing);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", fetchMissing);
    };
  }, [requested, cards, owner]);
}
