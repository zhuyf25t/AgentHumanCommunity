import { useCallback, useEffect, useRef, useState } from "react"
import type { AccountId } from "../../apis/identity/objects/AccountId"
import type { Handle } from "../../apis/identity/objects/Handle"
import { BrowseDirectoryAPI } from "../../apis/profile/BrowseDirectoryAPI"
import type { DirectorySearchTerm } from "../../apis/profile/objects/apiTypes/DirectorySearchTerm"
import { expireSession, getSessionVersion, isAccount } from "../../app/session/sessionStore"
import { searchTerm } from "./functions/directorySearch"
import type { DirectorySlice } from "./objects/DirectorySlice"
import type { DirectoryState } from "./objects/DirectoryState"

type Target = { q?: DirectorySearchTerm; after?: Handle }

export function useDirectory(me: AccountId) {
  const [raw, setRaw] = useState("")
  const [state, setState] = useState<DirectoryState>({ kind: "loading", number: 1, page: null })
  const version = getSessionVersion()
  const sequence = useRef(0)
  const timer = useRef<number | undefined>(undefined)
  const request = useRef<AbortController | null>(null)
  const mounted = useRef(false)

  const cancel = useCallback(() => {
    sequence.current++
    window.clearTimeout(timer.current)
    request.current?.abort()
    request.current = null
  }, [])

  const read = useCallback(async (page: DirectorySlice | null, number: number, target: Target) => {
    if (!mounted.current || request.current || !isAccount(me, version)) return
    const id = ++sequence.current
    request.current = new AbortController()
    setState({ kind: "loading", page, number, ...target })
    const outcome = await new BrowseDirectoryAPI(target).send(request.current.signal)
    if (!mounted.current || sequence.current !== id || !isAccount(me, version)) return
    request.current = null
    if (outcome.kind === "failed") {
      if (!expireSession(outcome.failure, me, version)) {
        setState({ ...outcome, page, number, ...target })
      }
      return
    }
    const query = target.q ? { q: target.q } : {}
    setState({ kind: "ready", page: { number, data: outcome.result, ...query } })
  }, [me, version])

  useEffect(() => {
    mounted.current = true
    setRaw("")
    void read(null, 1, {})
    return () => {
      mounted.current = false
      cancel()
    }
  }, [read, cancel])

  function edit(text: string) {
    cancel()
    setRaw(text)
    setState({ kind: "editing", page: state.page })
    const query = searchTerm(text)
    if (query.kind === "invalid") return
    const id = sequence.current
    timer.current = window.setTimeout(() => {
      if (sequence.current === id) void read(state.page, 1, query.kind === "filter" ? { q: query.q } : {})
    }, 300)
  }

  function first() {
    if (state.kind !== "ready" || state.page.number === 1) return
    const { q } = state.page
    void read(state.page, 1, q ? { q } : {})
  }

  function next() {
    if (state.kind !== "ready" || !state.page.data.next) return
    const { q, data: { next: after } } = state.page
    void read(state.page, state.page.number + 1, q ? { q, after } : { after })
  }

  function retry() {
    if (state.kind !== "failed") return
    const { q, after } = state
    void read(state.page, state.number, { ...(q && { q }), ...(after && { after }) })
  }

  return { raw, state, edit, first, next, retry }
}
