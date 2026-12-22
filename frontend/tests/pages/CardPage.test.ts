// @vitest-environment jsdom
import { createElement, type ReactNode } from "react"
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { CardProposalSchema } from "../../src/apis/agent/objects/owner/CardProposal"
import { DecideProposalAPI } from "../../src/apis/agent/proposals/DecideProposalAPI"
import { GetProposalsAPI } from "../../src/apis/agent/proposals/GetProposalsAPI"
import { GetCardAPI } from "../../src/apis/profile/GetCardAPI"
import { PutCardAPI } from "../../src/apis/profile/PutCardAPI"
import { CardFaceSchema } from "../../src/apis/profile/objects/CardFace"
import { CardPatchSchema } from "../../src/apis/profile/objects/CardPatch"
import type { PlayerCard } from "../../src/apis/profile/objects/PlayerCard"
import { SkinSchema } from "../../src/apis/profile/objects/skins/Skin"
import { ChangeSkinAPI } from "../../src/apis/profile/skins/ChangeSkinAPI"
import { ListSkinsAPI } from "../../src/apis/profile/skins/ListSkinsAPI"
import { clearCards, getCardsSnap } from "../../src/features/profile/stores/cardStore"
import CardPage from "../../src/pages/CardPage"
import { cardDraft, hasCardEdits, projectCard, sameFace, validateCard } from "../../src/pages/CardPage/functions/cardForm"
import { draftEdits, mergeDraft } from "../../src/pages/CardPage/functions/draftEdits"
import { proposalDiff } from "../../src/pages/CardPage/functions/proposalDiff"
import { useCardPage } from "../../src/pages/CardPage/useCardPage"
import type { Outcome } from "../../src/platform/http/Outcome"
import { card, deferred, me, now, offline, ok, pageFixture, tick } from "./webPeopleFixture"

vi.mock("../../src/platform/art/resources", () => ({
  readAssets: () => null, subscribeAssets: () => () => {}
}))
vi.mock("../../src/platform/art/spriteAtlas", () => ({
  readSpriteAtlas: () => null, subscribeSpriteAtlas: () => () => {}
}))
vi.mock("../../src/features/profile/components/SpriteFace", () => ({ SpriteFace: () => null }))
vi.mock("../../src/app/navigation/HubLayout", () => ({ HubLayout: ({ children }: { children: ReactNode }) => children }))
vi.mock("../../src/app/navigation/HubContent", () => ({ HubContent: ({ children }: { children: ReactNode }) => children }))

pageFixture()
afterEach(clearCards)
const proposal = CardProposalSchema.parse({
  id: "12345678-1234-4123-abcd-123456789abc",
  note: "增加感兴趣的乐器", createdAt: new Date(now).toISOString(),
  patch: { bio: { before: card.face.bio, after: "最近练习长笛" } }
})
const original = SkinSchema.parse({ id: "default", name: "默认", series: "校园" })
const owl = SkinSchema.parse({ id: "agent.owl", name: "猫头鹰", series: "特别版" })
const wearing = { ...card, face: { ...card.face, skinId: owl.id } }
const accepted = { ...card, face: CardFaceSchema.parse({ ...card.face, bio: "最近练习长笛" }) }
const conflict: Outcome<never> = {
  kind: "failed", failure: { kind: "command", error: { kind: "Conflict", reason: "cardChanged" } }
}

function setup() {
  const get = vi.spyOn(GetCardAPI.prototype, "send").mockResolvedValue(ok(card))
  const skins = vi.spyOn(ListSkinsAPI.prototype, "send").mockResolvedValue(ok([original, owl]))
  const list = vi.spyOn(GetProposalsAPI.prototype, "send").mockResolvedValue(ok([proposal]))
  const decide = vi.spyOn(DecideProposalAPI.prototype, "send").mockResolvedValue(ok(undefined))
  const save = vi.spyOn(PutCardAPI.prototype, "send").mockResolvedValue(ok(card))
  const changeSkin = vi.spyOn(ChangeSkinAPI.prototype, "send").mockResolvedValue(ok(wearing))
  return { get, skins, list, decide, save, changeSkin }
}

export async function checkCardConflict() {
  const { get, list, decide, save } = setup()
  list.mockResolvedValueOnce(ok([]))
  const { result } = renderHook(() => useCardPage(me.id))
  await tick()
  act(() => {
    result.current.change({ ...cardDraft(card.face), displayName: "小秋" })
    result.current.reloadProposals()
  })
  await tick()
  expect(result.current.proposals).toEqual({ kind: "ready", data: [proposal] })
  get.mockResolvedValue(ok(accepted))
  decide.mockResolvedValueOnce(conflict)
  await act(async () => result.current.decide(proposal.id, true))
  await tick()
  expect(result.current.write).toMatchObject({ kind: "decision", state: conflict })
  expect(result.current.card).toEqual({ kind: "ready", data: accepted })
  expect(result.current.edit?.displayName).toBe("小秋")
  expect(result.current.before).toEqual(card.face)
  await act(async () => result.current.decide(proposal.id, true))
  expect(decide).toHaveBeenCalledTimes(1)
  expect(save).not.toHaveBeenCalled()
  await act(async () => result.current.decide(proposal.id, false))
  expect(result.current.edit?.displayName).toBe("小秋")
  expect(decide.mock.instances[1]).toMatchObject({ input: { id: proposal.id, accept: false } })
}

it("preserves the draft on a decision conflict and allows rejection", checkCardConflict)

it("名片在别处更新后，把自己的改动接到新名片上再保存", async () => {
  const { get, list, save } = setup()
  list.mockResolvedValue(ok([]))
  render(createElement(CardPage))
  await tick()
  fireEvent.change(screen.getByTestId("card-display-name"), { target: { value: "小秋" } })
  get.mockResolvedValue(ok(accepted))
  await tick(30_000)
  expect(screen.getByTestId("card-conflict").textContent).toContain("你改过的显示名小秋")
  expect(screen.getByTestId<HTMLButtonElement>("card-save").disabled).toBe(true)
  fireEvent.click(screen.getByTestId("card-carry-over"))
  expect(screen.queryByTestId("card-conflict")).toBeNull()
  expect(screen.getByTestId<HTMLInputElement>("card-display-name").value).toBe("小秋")
  expect(screen.getByTestId<HTMLTextAreaElement>("card-bio").value).toBe("最近练习长笛")
  expect(save).not.toHaveBeenCalled()
  await act(async () => { fireEvent.click(screen.getByTestId("card-save")) })
  expect(save.mock.instances[0]).toMatchObject({
    input: { before: accepted.face, after: { ...accepted.face, displayName: "小秋" } }
  })
})

it("同一项两边都改过时保留自己写的，并标出来", () => {
  const draft = { ...cardDraft(card.face), bio: "我写的", tags: "散步" }
  const latest = CardFaceSchema.parse({ ...card.face, bio: "别处写的", displayName: "新名字" })
  expect(draftEdits(draft, card.face, latest).map(({ field, clash }) => [field, clash])).toEqual([["bio", true], ["tags", false]])
  expect(mergeDraft(draft, card.face, latest)).toEqual({ ...cardDraft(latest), bio: "我写的", tags: "散步" })
})

it("keeps the listed skins when a background refresh fails", async () => {
  const { skins } = setup()
  const { result } = renderHook(() => useCardPage(me.id))
  await tick()
  skins.mockResolvedValue({ kind: "failed", failure: { kind: "transport", reason: "network", message: "断网" } })
  await tick(30_000)
  expect(skins).toHaveBeenCalledTimes(2)
  expect(result.current.skins).toEqual({ kind: "ready", data: [original, owl] })
})

it("uses only ChangeSkin for a skin change, rejects concurrent decisions and ignores stale poll data", async () => {
  const { get, changeSkin, save, decide } = setup()
  const stale = deferred<Outcome<PlayerCard>>()
  get.mockResolvedValueOnce(ok(card)).mockImplementationOnce(() => stale.promise).mockResolvedValue(ok(wearing))
  const { result } = renderHook(() => useCardPage(me.id))
  await tick()
  act(() => result.current.change(cardDraft(wearing.face)))
  await tick(30_000)
  expect(get).toHaveBeenCalledTimes(2)
  await act(async () => {
    const first = result.current.save(wearing.face)
    await result.current.save(wearing.face)
    await result.current.decide(proposal.id, true)
    await first
  })
  expect(changeSkin).toHaveBeenCalledTimes(1)
  expect(changeSkin.mock.instances[0]).toMatchObject({ input: { expected: original.id, skinId: owl.id } })
  expect(save).not.toHaveBeenCalled()
  expect(decide).not.toHaveBeenCalled()
  expect(result.current.edit).toBeNull()
  await act(async () => stale.finish(ok(card)))
  await tick()
  expect(result.current.card).toEqual({ kind: "ready", data: wearing })
  expect(getCardsSnap().get(me.id)).toMatchObject({ kind: "known", card: wearing })
})

it("does not let unchanged assets substitute for a fresh grant check", async () => {
  const { skins, get, save, changeSkin } = setup()
  const { result } = renderHook(() => useCardPage(me.id))
  await tick()
  act(() => result.current.change({ ...cardDraft(wearing.face), bio: "新简介" }))
  skins.mockResolvedValue(ok([original]))
  await tick(30_000)
  expect(get).toHaveBeenCalledTimes(2)
  expect(skins).toHaveBeenCalledTimes(2)
  const after = CardFaceSchema.parse({ ...wearing.face, bio: "新简介" })
  await act(async () => result.current.save(after))
  expect(save).not.toHaveBeenCalled()
  expect(changeSkin).not.toHaveBeenCalled()
  expect(result.current.edit?.bio).toBe("新简介")
  skins.mockResolvedValue(ok([original, owl]))
  act(() => result.current.reloadCard())
  await tick()
  get.mockResolvedValue(ok({ ...card, face: after }))
  save.mockResolvedValue(ok({ ...card, face: after }))
  await act(async () => result.current.save(after))
  expect(save).toHaveBeenCalledTimes(1)
  expect(save.mock.instances[0]).toMatchObject({ input: { before: card.face, after } })
  expect(changeSkin).not.toHaveBeenCalled()
})

it("keeps an accepted decision on a failed reread and retries only the read", async () => {
  const { get, list, decide, save } = setup()
  get.mockResolvedValueOnce(ok(card)).mockResolvedValueOnce(offline).mockResolvedValue(ok(accepted))
  list.mockResolvedValueOnce(ok([proposal])).mockResolvedValue(ok([]))
  render(createElement(CardPage))
  await tick()
  fireEvent.change(screen.getByTestId("card-display-name"), { target: { value: "小秋" } })
  fireEvent.click(screen.getByText("同意"))
  fireEvent.click(screen.getByText("取消"))
  expect(screen.getByDisplayValue("小秋")).toBeTruthy()
  expect(decide).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText("同意"))
  fireEvent.click(screen.getByText("确认同意"))
  await tick()
  expect(screen.getByText("已同意，重新读取失败")).toBeTruthy()
  expect(getCardsSnap().has(me.id)).toBe(false)
  fireEvent.click(screen.getByText("重读名片"))
  await tick()
  expect(screen.getByDisplayValue("最近练习长笛")).toBeTruthy()
  expect(decide).toHaveBeenCalledTimes(1)
  expect(list).toHaveBeenCalledTimes(2)
  expect(save).not.toHaveBeenCalled()
  expect(getCardsSnap().get(me.id)).toMatchObject({ kind: "known", card: accepted })
})

it("keeps an unsaved draft while visiting another page and drops it once discarded", async () => {
  setup()
  const first = render(createElement(CardPage))
  await tick()
  fireEvent.change(screen.getByTestId("card-bio"), { target: { value: "写到一半" } })
  first.unmount()
  const second = render(createElement(CardPage))
  await tick()
  expect(screen.getByDisplayValue("写到一半")).toBeTruthy()
  expect(screen.getByTestId("card-draft-restored")).toBeTruthy()
  const leave = new Event("beforeunload", { cancelable: true })
  window.dispatchEvent(leave)
  expect(leave.defaultPrevented).toBe(true)
  vi.spyOn(window, "confirm").mockReturnValue(true)
  fireEvent.click(screen.getByTestId("card-discard"))
  expect(screen.queryByDisplayValue("写到一半")).toBeNull()
  expect(screen.queryByTestId("card-draft-restored")).toBeNull()
  second.unmount()
  render(createElement(CardPage))
  await tick()
  expect(screen.queryByTestId("card-draft-restored")).toBeNull()
})

it("focuses invalid tags, keeps text edits when skin lookup fails, and saves the corrected form", async () => {
  const { skins, save } = setup()
  skins.mockResolvedValue(offline)
  render(createElement(CardPage))
  await tick()
  expect(screen.getByText("重试读取形象")).toBeTruthy()
  const tags = screen.getByTestId("card-tags")
  fireEvent.change(tags, { target: { value: "春,夏,秋,冬,东,西,南,北,中" } })
  fireEvent.click(screen.getByTestId("card-save"))
  expect(document.activeElement).toBe(tags)
  expect(screen.getByText("最多可填 8 个标签。")).toBeTruthy()
  expect(save).not.toHaveBeenCalled()
  fireEvent.change(tags, { target: { value: "春,夏,秋,冬,东,西,南,北" } })
  expect(tags.getAttribute("aria-invalid")).toBe("false")
  fireEvent.click(screen.getByTestId("card-save"))
  await tick()
  expect(save).toHaveBeenCalledTimes(1)
})

it("compares original fields and tags in order, normalizes optional fields and validates Unicode length", () => {
  const seed = cardDraft(card.face)
  const values = projectCard({ ...seed, college: " ", about: " ", displayName: "书🌱".repeat(8) }, card.face)
  expect(values.tags).toEqual(["桌游 社"])
  expect(values).not.toHaveProperty("college")
  expect(values).not.toHaveProperty("about")
  expect(validateCard(values, card.face.skinId, []).kind).toBe("valid")
  const changed = projectCard({ ...seed, displayName: values.displayName + "字", tags: "园艺，跑步 园艺" }, card.face)
  expect(validateCard(changed, card.face.skinId, [])).toMatchObject({
    kind: "invalid", errors: { tags: "标签不能重复。", displayName: "显示名应为 1 至 16 字。" }
  })
  expect(hasCardEdits({ ...seed, bio: seed.bio + " " }, card.face)).toBe(true)
  expect(validateCard(wearing.face, original.id, []).kind).toBe("invalid")
  expect(validateCard(wearing.face, owl.id, []).kind).toBe("valid")
  expect(sameFace(card.face, { ...card.face })).toBe(true)
  expect(proposalDiff(wearing.face, proposal.patch)).toMatchObject([{ field: "bio", conflict: false }])
  const patch = CardPatchSchema.parse({ tags: { before: ["甲", "乙"], after: ["丙"] }, about: { after: "介绍" } })
  const face = CardFaceSchema.parse({ ...card.face, tags: ["乙", "甲"] })
  expect(proposalDiff(face, patch)).toMatchObject([{ field: "tags", conflict: true },
    { field: "about", before: "（空）", current: "（空）", conflict: false }])
})
