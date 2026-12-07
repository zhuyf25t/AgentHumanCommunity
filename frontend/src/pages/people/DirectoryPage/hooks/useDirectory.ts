import { useEffect, useState } from "react";
import { DirectoryPageSchema, type DirectoryPage } from "@/infrastructure/contract";
import { getJson } from "@/infrastructure/httpClient";
import { setSession } from "@/shared/stores/sessionStore";
import { directoryQuery } from "../functions/search";

type PageRequest = { number: number; after?: string; q?: string };
type LoadedPage = { number: number; q?: string; data: DirectoryPage };

/** q：已校验的搜索词（undefined = 不搜）。换搜索词时回到第一页。 */
export function useDirectory(q?: string) {
  const [request, setRequest] = useState<PageRequest>({ number: 1, q });
  const [page, setPage] = useState<LoadedPage>();
  const [phase, setPhase] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    setRequest(current => current.q === q ? current : { number: 1, q });
  }, [q]);

  useEffect(() => {
    let active = true;
    setPhase("loading");
    void getJson(`/api/v1/profile/directory${directoryQuery(request.after, request.q)}`, DirectoryPageSchema).then((outcome) => {
      if (!active) return;
      if (outcome.kind === "succeeded") {
        setPage({ number: request.number, q: request.q, data: outcome.result });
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
    setRequest({ number, after, q: request.q });
  }

  return {
    page,
    loading: phase === "loading",
    failed: phase === "failed",
    next: () => { if (page?.data.next) load(page.number + 1, page.data.next); },
    first: () => load(1),
    retry: () => setRequest({ ...request }),
  };
}
