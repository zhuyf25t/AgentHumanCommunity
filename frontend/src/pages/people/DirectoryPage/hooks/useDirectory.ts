import { useEffect, useState } from "react";
import { DirectoryPageSchema, type DirectoryPage } from "@/infrastructure/contract";
import { getJson } from "@/infrastructure/httpClient";
import { setSession } from "@/shared/stores/sessionStore";

type PageRequest = { number: number; after?: string };
type LoadedPage = { number: number; data: DirectoryPage };

export function useDirectory() {
  const [request, setRequest] = useState<PageRequest>({ number: 1 });
  const [page, setPage] = useState<LoadedPage>();
  const [phase, setPhase] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    let active = true;
    const query = request.after ? `?after=${encodeURIComponent(request.after)}` : "";
    void getJson(`/api/v1/profile/directory${query}`, DirectoryPageSchema).then((outcome) => {
      if (!active) return;
      if (outcome.kind === "succeeded") {
        setPage({ number: request.number, data: outcome.result });
        setPhase("ready");
      } else if (outcome.failure.kind === "command" && outcome.failure.error.kind === "Unauthenticated") {
        setSession({ kind: "anonymous" });
      } else {
        setPhase("failed");
      }
    });
    return () => { active = false; };
  }, [request]);

  function load(number: number, after?: string) {
    setPhase("loading");
    setRequest({ number, after });
  }

  return {
    page,
    loading: phase === "loading",
    failed: phase === "failed",
    next: () => { if (page?.data.next) load(page.number + 1, page.data.next); },
    first: () => load(1),
    retry: () => load(request.number, request.after),
  };
}
