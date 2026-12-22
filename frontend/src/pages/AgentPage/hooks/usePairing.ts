import { useCallback, useEffect, useRef, useState } from "react"
import type { AccountId } from "../../../apis/identity/objects/AccountId"
import type { AgentLink } from "../../../apis/identity/objects/apiTypes/AgentLink"
import { GetAgentLinkAPI } from "../../../apis/identity/pairing/GetAgentLinkAPI"
import { IssuePairingCodeAPI } from "../../../apis/identity/pairing/IssuePairingCodeAPI"
import { RevokeAgentAPI } from "../../../apis/identity/pairing/RevokeAgentAPI"
import { expireSession, getSessionVersion, isAccount } from "../../../app/session/sessionStore"
import type { CommandState } from "../../../platform/async/CommandState"
import type { Resource } from "../../../platform/async/Resource"
import { useVisiblePoll } from "../../../platform/browser/useVisiblePoll"
import type { Failure } from "../../../platform/http/Failure"
import { isThrottled } from "../../../platform/http/isThrottled"
import { pairingStatus } from "../functions/pairingStatus"
import { clearPairingCode, expirePairingCode, getPairingCode, rememberPairingCode, usePairingCode } from "../pairingCodeStore"

export function usePairing(accountId: AccountId) {
  const version = getSessionVersion()
  const ticket = usePairingCode(accountId)
  const [link, setLink] = useState<Resource<AgentLink>>({ kind: "loading" })
  const [action, setAction] = useState<CommandState<void>>({ kind: "idle" })
  const [pairedNotice, setPairedNotice] = useState(false)
  const [nowMs, setNow] = useState(Date.now)
  const active = useRef(false)
  const sequence = useRef(0)
  const writing = useRef(false)
  const previouslyIssued = useRef(false)
  const valid = useCallback(() => active.current && isAccount(accountId, version), [accountId, version])

  const denied = useCallback((failure: Failure) => {
    if (failure.kind !== "command" ||
      (failure.error.kind !== "Unauthenticated" && failure.error.kind !== "Forbidden")) return false
    clearPairingCode()
    setPairedNotice(false)
    if (!expireSession(failure, accountId, version)) setLink({ kind: "failed", failure })
    return true
  }, [accountId, version])

  const read = useCallback(async (current: () => boolean): Promise<boolean | "transport"> => {
    if (!valid() || !current() || writing.current) return false
    const id = ++sequence.current
    const original = getPairingCode(accountId)
    const result = await new GetAgentLinkAPI().send()
    if (!current() || !valid() || sequence.current !== id || getPairingCode(accountId) !== original) return false
    if (result.kind === "failed") {
      if (denied(result.failure)) return false
      // 等 Agent 来配对时碰上限流，过几秒接着问。停下来就不知道配没配上了。
      if (isThrottled(result) && original?.kind === "issued") return "transport"
      setLink(result)
      return result.failure.kind === "transport" && original?.kind === "issued" ? "transport" : false
    }
    const now = Date.now()
    const status = pairingStatus(result.result, original, now)
    setNow(now)
    setLink({ kind: "ready", data: result.result })
    if (status === "paired") {
      clearPairingCode()
      setPairedNotice(true)
    } else if (status === "expired" && original?.kind === "issued") {
      expirePairingCode(accountId, original.issued)
    }
    return status === "active"
  }, [accountId, denied, valid])

  useEffect(() => {
    active.current = true
    let disposed = false
    function hide() {
      active.current = false
      sequence.current++
      writing.current = false
      setAction({ kind: "idle" })
      setLink({ kind: "loading" })
      setPairedNotice(false)
    }
    function restore(event: PageTransitionEvent) {
      if (!event.persisted && active.current) return
      active.current = true
      void read(valid)
    }
    // An existing ticket supplies its own first read via the visible poll.
    queueMicrotask(() => {
      if (!disposed && getPairingCode(accountId)?.kind !== "issued") void read(valid)
    })
    window.addEventListener("pagehide", hide)
    window.addEventListener("pageshow", restore)
    return () => {
      disposed = true
      active.current = false
      sequence.current++
      writing.current = false
      window.removeEventListener("pagehide", hide)
      window.removeEventListener("pageshow", restore)
    }
  }, [accountId, read, valid])

  const polling = ticket?.kind === "issued" && action.kind !== "submitting"
  const refresh = useVisiblePoll(polling ? accountId : null, 3_000, read)
  useEffect(() => {
    if (ticket?.kind !== "issued") return
    const { issued } = ticket
    function tick() {
      if (!valid()) return
      const now = Date.now()
      setNow(now)
      if (now >= Date.parse(issued.expiresAt)) expirePairingCode(accountId, issued)
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    document.addEventListener("visibilitychange", tick)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", tick)
    }
  }, [accountId, ticket, valid])

  useEffect(() => {
    // If the remembered ticket expired during its initial read, fetch a fresh standalone status.
    if (previouslyIssued.current && ticket?.kind === "expired" && link.kind === "loading" && valid()) void read(valid)
    previouslyIssued.current = ticket?.kind === "issued"
  }, [ticket, link.kind, read, valid])

  function retry() {
    if (!valid() || writing.current) return
    setLink({ kind: "loading" })
    if (getPairingCode(accountId)?.kind === "issued") refresh()
    else void read(valid)
  }

  async function write(intent: "issue" | "revoke") {
    if (!valid() || writing.current || link.kind !== "ready") return
    if (intent === "revoke" && !link.data.paired) return
    writing.current = true
    const id = ++sequence.current
    const wasPaired = link.data.paired
    setAction({ kind: "submitting" })
    setPairedNotice(false)
    clearPairingCode()
    const result = intent === "issue"
      ? await new IssuePairingCodeAPI().send()
      : await new RevokeAgentAPI().send()
    if (!valid() || sequence.current !== id) return
    writing.current = false
    if (result.kind === "failed") {
      setAction(result)
      if (!denied(result.failure)) {
        setLink({ kind: "loading" })
        void read(valid)
      }
      return
    }
    if (result.result !== undefined) {
      setNow(Date.now())
      rememberPairingCode(accountId, result.result, wasPaired)
    } else {
      setLink({ kind: "ready", data: { paired: false } })
    }
    setAction({ kind: "succeeded", result: undefined })
  }

  return { link, ticket, nowMs, action, pairedNotice, retry,
    issue: () => write("issue"), revoke: () => write("revoke") }
}
