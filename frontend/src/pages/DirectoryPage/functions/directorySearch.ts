import { DirectorySearchTermSchema, type DirectorySearchTerm } from "../../../apis/profile/objects/apiTypes/DirectorySearchTerm"
import type { DirectoryState } from "../objects/DirectoryState"

type Query =
  | { kind: "all" }
  | { kind: "filter"; q: DirectorySearchTerm }
  | { kind: "invalid"; reason: "tooLong" | "invalidText" }

export function searchTerm(raw: string): Query {
  if (/[\u0000\ud800-\udfff]/u.test(raw)) {
    return { kind: "invalid", reason: "invalidText" }
  }
  const text = raw.replace(/^[\x01-\x20]+|[\x01-\x20]+$/g, "")
  if (text === "") return { kind: "all" }
  const q = /^@[a-z0-9_]{3,20}$/.test(text) ? text.slice(1) : text
  const result = DirectorySearchTermSchema.safeParse(q)
  if (result.success) return { kind: "filter", q: result.data }
  return { kind: "invalid",
    reason: Array.from(q).length > 20 ? "tooLong" : "invalidText" }
}

export function directoryStatus(raw: string, state: DirectoryState) {
  if (searchTerm(raw).kind === "invalid") return "invalid"
  switch (state.kind) {
    case "editing": return "waiting"
    case "loading": return "loading"
    case "failed": return "failed"
    case "ready": return state.page.data.cards.length ? "ready" : "empty"
  }
  return state satisfies never
}
