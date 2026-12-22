import { useCallback, useEffect, useRef, useState } from "react"
import type { CardProposal } from "../../apis/agent/objects/owner/CardProposal"
import type { CardProposalId } from "../../apis/agent/objects/owner/CardProposalId"
import { DecideProposalAPI } from "../../apis/agent/proposals/DecideProposalAPI"
import { GetProposalsAPI } from "../../apis/agent/proposals/GetProposalsAPI"
import type { AccountId } from "../../apis/identity/objects/AccountId"
import { GetCardAPI } from "../../apis/profile/GetCardAPI"
import { PutCardAPI } from "../../apis/profile/PutCardAPI"
import type { CardFace } from "../../apis/profile/objects/CardFace"
import type { PlayerCard } from "../../apis/profile/objects/PlayerCard"
import type { Skin } from "../../apis/profile/objects/skins/Skin"
import { ChangeSkinAPI } from "../../apis/profile/skins/ChangeSkinAPI"
import { ListSkinsAPI } from "../../apis/profile/skins/ListSkinsAPI"
import { expireSession, getSessionVersion, isAccount } from "../../app/session/sessionStore"
import { forgetCard, rememberCard } from "../../features/profile/stores/cardStore"
import { readAssets, subscribeAssets } from "../../platform/art/resources"
import type { Resource } from "../../platform/async/Resource"
import { useVisiblePoll } from "../../platform/browser/useVisiblePoll"
import type { Outcome } from "../../platform/http/Outcome"
import { hasCardEdits, projectCard, sameFace, validateCard } from "./functions/cardForm"
import { mergeDraft } from "./functions/draftEdits"
import { proposalDiff } from "./functions/proposalDiff"
import type { CardDraft } from "./objects/CardDraft"
import type { CardWrite } from "./objects/CardWrite"
import { keepDraft, recallDraft } from "./stores/cardDraftStore"

type Draft = { edit: null; before: null } | { edit: CardDraft; before: CardFace }
const untouched: Draft = { edit: null, before: null }
const idle: CardWrite = { kind: "save", state: { kind: "idle" } }

function checkOwner(outcome: Outcome<PlayerCard>, accountId: AccountId): Outcome<PlayerCard> {
  if (outcome.kind === "failed" || outcome.result.accountId === accountId) return outcome
  return { kind: "failed", failure: { kind: "transport", reason: "response", message: "名片与当前账号不符" } }
}

export function useCardPage(accountId: AccountId) {
  const version = getSessionVersion()
  const [card, setCard] = useState<Resource<PlayerCard>>({ kind: "loading" })
  const [skins, setSkins] = useState<Resource<readonly Skin[]>>({ kind: "loading" })
  const [proposals, setProposals] = useState<Resource<readonly CardProposal[]>>({ kind: "loading" })
  const [draft, holdDraft] = useState<Draft>(() => recallDraft(accountId, version) ?? untouched)
  const [restored, setRestored] = useState(draft.edit !== null)
  const [write, setWrite] = useState<CardWrite>(idle)
  const mounted = useRef(false)
  const latestWrite = useRef<CardWrite>(idle)
  const generation = useRef(0)
  const proposalsRequest = useRef<AbortController | null>(null)
  const cardRequest = useRef<AbortController | null>(null)
  const active = useCallback(() => mounted.current && isAccount(accountId, version), [accountId, version])

  const reloadProposals = useCallback(() => {
    if (!active() || latestWrite.current.state.kind === "submitting") return
    proposalsRequest.current?.abort()
    const request = new AbortController()
    proposalsRequest.current = request
    setProposals({ kind: "loading" })
    void new GetProposalsAPI().send(request.signal).then(result => {
      if (!active() || request.signal.aborted) return
      proposalsRequest.current = null
      if (result.kind === "failed") {
        if (!expireSession(result.failure, accountId, version)) setProposals(result)
      } else {
        setProposals(result.result.length ? { kind: "ready", data: result.result } : { kind: "empty" })
      }
    })
  }, [active, accountId, version])

  useEffect(() => {
    mounted.current = true
    reloadProposals()
    return () => {
      mounted.current = false
      generation.current++
      cardRequest.current?.abort()
      proposalsRequest.current?.abort()
    }
  }, [reloadProposals])

  const poll = useCallback(async (current: () => boolean) => {
    if (!active() || latestWrite.current.state.kind === "submitting") return true
    const id = generation.current
    const request = new AbortController()
    cardRequest.current = request
    const valid = () => current() && active() && id === generation.current && latestWrite.current.state.kind !== "submitting"
    let offline = false
    setCard(prev => prev.kind === "ready" ? prev : { kind: "loading" })
    setSkins(prev => prev.kind === "ready" ? prev : { kind: "loading" })
    // Each response is independent. A slow skin catalogue must not block text editing.
    await Promise.all([
      new GetCardAPI({ accountId }).send(request.signal).then(raw => {
        if (!valid()) return
        const result = checkOwner(raw, accountId)
        if (result.kind === "succeeded") {
          setCard({ kind: "ready", data: result.result })
          rememberCard(result.result)
        } else if (!expireSession(result.failure, accountId, version)) {
          if (result.failure.kind === "transport") offline = true
          setCard(prev => prev.kind === "ready" ? prev : result)
        }
      }),
      new ListSkinsAPI().send(request.signal).then(result => {
        if (!valid()) return
        if (result.kind === "succeeded") {
          setSkins(result.result.length ? { kind: "ready", data: result.result } : { kind: "empty" })
        } else if (!expireSession(result.failure, accountId, version)) {
          if (result.failure.kind === "transport") offline = true
          // 后台刷新失败不收走已经列出来的形象，与名片一致。
          setSkins(prev => prev.kind === "ready" ? prev : result)
        }
      })
    ])
    if (cardRequest.current === request) cardRequest.current = null
    if (offline) return "transport"
    return true
  }, [active, accountId, version])

  const refresh = useVisiblePoll(accountId, 30_000, poll)
  const reloadCard = useCallback(() => {
    if (active() && latestWrite.current.state.kind !== "submitting") refresh()
  }, [active, refresh])
  useEffect(() => {
    let previous = readAssets()?.release
    const unsubscribe = subscribeAssets(({ release }) => {
      if (release !== previous) {
        previous = release
        reloadCard()
      }
    })
    window.addEventListener("focus", reloadCard)
    return () => {
      unsubscribe()
      window.removeEventListener("focus", reloadCard)
    }
  }, [reloadCard])

  // The server can reply before React commits. Never submit with the previous render's handlers.
  function canWrite() {
    return active() && write === latestWrite.current && write.state.kind !== "submitting"
  }

  function publish(action: CardWrite) {
    latestWrite.current = action
    setWrite(action)
  }

  function setDraft(next: Draft) {
    holdDraft(next)
    keepDraft(next.edit ? { accountId, version, ...next } : null)
    if (!next.edit) setRestored(false)
  }

  function change(next: CardDraft) {
    if (!canWrite() || card.kind !== "ready") return
    const original = draft.before ?? card.data.face
    setDraft(hasCardEdits(next, original) ? { before: original, edit: next } : untouched)
    if (write.kind === "save") publish(idle)
  }

  function discard() {
    if (!canWrite()) return
    setDraft(untouched)
    if (write.kind === "save") publish(idle)
  }

  /** 名片在别处更新过：把自己改过的几项接到新名片上，仍由用户核对后保存。 */
  function carryOver() {
    if (!canWrite() || card.kind !== "ready" || !draft.edit) return
    const { face } = card.data
    const edit = mergeDraft(draft.edit, draft.before, face)
    setDraft(hasCardEdits(edit, face) ? { before: face, edit } : untouched)
    if (write.kind === "save") publish(idle)
  }

  // Writes invalidate both reads and hold a synchronous lock through the server response.
  function begin(action: CardWrite) {
    const id = ++generation.current
    cardRequest.current?.abort()
    proposalsRequest.current?.abort()
    publish(action)
    return () => active() && id === generation.current
  }

  function finish(action: CardWrite, refreshProposals: boolean) {
    publish(action)
    if (refreshProposals || proposalsRequest.current) reloadProposals()
    reloadCard()
  }

  async function save(face: CardFace) {
    if (!canWrite() || card.kind !== "ready" || !draft.edit) return
    const { before, edit } = draft
    if (!sameFace(card.data.face, before)) return
    const checked = validateCard(projectCard(edit, before), before.skinId, skins.kind === "ready" ? skins.data : [])
    if (checked.kind !== "valid" || !sameFace(checked.face, face)) return
    const onlySkin = before.skinId !== face.skinId && sameFace({ ...before, skinId: face.skinId }, face)
    const current = begin({ kind: "save", state: { kind: "submitting" } })
    const operation = onlySkin
      ? new ChangeSkinAPI({ expected: before.skinId, skinId: face.skinId })
      : new PutCardAPI({ before, after: checked.face })
    const result = checkOwner(await operation.send(), accountId)
    if (!current()) return
    if (result.kind === "succeeded") {
      setCard({ kind: "ready", data: result.result })
      rememberCard(result.result)
      setDraft(untouched)
      finish({ kind: "save", state: { kind: "succeeded", result: undefined } }, false)
      return
    }
    const { failure } = result
    if (expireSession(failure, accountId, version)) return
    if (failure.kind === "command" && failure.error.kind === "Invalid" && failure.error.field === "skinId") {
      setSkins({ kind: "loading" })
    }
    finish({ kind: "save", state: result }, failure.kind === "transport" || failure.error.kind === "Conflict")
  }

  async function decide(id: CardProposalId, accept: boolean) {
    if (!canWrite() || card.kind !== "ready" || proposals.kind !== "ready") return
    const proposal = proposals.data.find(p => p.id === id)
    if (!proposal || (accept && proposalDiff(card.data.face, proposal.patch).some(d => d.conflict))) return
    const current = begin({ kind: "decision", id, accept, state: { kind: "submitting" } })
    const result = await new DecideProposalAPI({ id, accept }).send()
    if (!current()) return
    if (result.kind === "failed" && expireSession(result.failure, accountId, version)) return
    if (result.kind === "succeeded" && accept) {
      setDraft(untouched)
      forgetCard(accountId)
      setCard({ kind: "loading" })
    }
    finish({ kind: "decision", id, accept, state: result }, true)
  }

  return { card, skins, proposals, restored, write, change, discard, carryOver, reloadCard, reloadProposals, save, decide, ...draft }
}
