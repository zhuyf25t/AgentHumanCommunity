// @vitest-environment jsdom
import { createElement } from "react"
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { expect, it, vi } from "vitest"
import { BrowseDirectoryAPI } from "../../src/apis/profile/BrowseDirectoryAPI"
import { DirectoryPageSchema, type DirectoryPage } from "../../src/apis/profile/objects/apiTypes/DirectoryPage"
import { RelationsSchema } from "../../src/apis/social/objects/apiTypes/Relations"
import { getSessionSnap } from "../../src/app/session/sessionStore"
import { DirectorySearch } from "../../src/pages/DirectoryPage/components/DirectorySearch"
import { PlayerCards } from "../../src/pages/DirectoryPage/components/PlayerCards"
import { directoryRelation } from "../../src/pages/DirectoryPage/functions/directoryRelation"
import { searchTerm } from "../../src/pages/DirectoryPage/functions/directorySearch"
import { DirectoryPlaceSchema } from "../../src/pages/DirectoryPage/objects/DirectoryPlace"
import { useDirectory } from "../../src/pages/DirectoryPage/useDirectory"
import type { Outcome } from "../../src/platform/http/Outcome"
import { card, deferred, login, me, now, offline, ok, other, pageFixture, tick } from "./webPeopleFixture"

vi.mock("../../src/platform/art/spriteAtlas", () => ({
  readSpriteAtlas: () => null,
  subscribeSpriteAtlas: () => () => {}
}))
vi.mock("../../src/features/profile/components/SpriteFace", () => ({ SpriteFace: () => null }))
pageFixture()

function page(prefix: string) {
  const cards = Array.from({ length: 20 }, (_, i) => ({
    ...card, handle: prefix + String(i).padStart(2, "0"),
    accountId: "abcd1234-aaaa-4aaa-aaaa-" + String(i).padStart(12, "0")
  }))
  return DirectoryPageSchema.parse({ cards, next: prefix + "19" })
}

export async function checkSearchOrder() {
  const oldFirst = deferred<Outcome<DirectoryPage>>()
  const oldNext = deferred<Outcome<DirectoryPage>>()
  const request = vi.spyOn(BrowseDirectoryAPI.prototype, "send")
    .mockResolvedValueOnce(ok(page("all")))
    .mockImplementationOnce(() => oldFirst.promise)
    .mockResolvedValueOnce(ok(page("apple")))
    .mockImplementationOnce(() => oldNext.promise)
    .mockResolvedValueOnce(ok(page("berry")))
    .mockResolvedValueOnce(offline)
    .mockResolvedValueOnce(ok({ cards: [] }))
  const { result } = renderHook(() => useDirectory(me.id))
  await tick()
  expect(request.mock.instances[0]).toMatchObject({ input: {} })
  act(() => result.current.edit("甲"))
  await tick(299)
  expect(request).toHaveBeenCalledTimes(1)
  await tick(1)
  act(() => result.current.edit("@apple"))
  await tick(300)
  act(() => {
    result.current.next()
    result.current.next()
  })
  expect(request.mock.instances[3]).toMatchObject({ input: { q: "apple", after: "apple19" } })
  act(() => result.current.edit("乙"))
  await tick(300)
  expect(request).toHaveBeenCalledTimes(5)
  await act(async () => {
    oldNext.finish(ok(page("apple2")))
    oldFirst.finish(ok(page("apple1")))
  })
  expect(result.current.state).toMatchObject({ kind: "ready", page: { number: 1, q: "乙", data: { next: "berry19" } } })
  act(() => result.current.next())
  await tick()
  expect(result.current.state).toMatchObject({ kind: "failed", number: 2, after: "berry19", page: { number: 1 } })
  act(() => result.current.retry())
  await tick()
  for (const index of [5, 6]) {
    expect(request.mock.instances[index]).toMatchObject({ input: { q: "乙", after: "berry19" } })
  }
  expect(result.current.state).toMatchObject({ kind: "ready", page: { number: 2, data: { cards: [] } } })
  const repeated = { ...card, handle: "willow" }
  expect(DirectoryPageSchema.safeParse({ cards: [card, repeated] }).success).toBe(false)
  expect(DirectoryPageSchema.safeParse({ cards: [], next: "willow" }).success).toBe(false)
}

it("ignores late first/next pages and retries only the failed cursor", checkSearchOrder)

it("validates Unicode scalar length and cancels work on invalid edits or changed sessions", async () => {
  expect(searchTerm("  ")).toEqual({ kind: "all" })
  expect(searchTerm("@reader_1")).toEqual({ kind: "filter", q: "reader_1" })
  expect(searchTerm("a&b")).toEqual({ kind: "filter", q: "a&b" })
  expect(searchTerm("🌿".repeat(20)).kind).toBe("filter")
  expect(searchTerm("🌿".repeat(21))).toEqual({ kind: "invalid", reason: "tooLong" })
  expect(searchTerm("a\0b")).toEqual({ kind: "invalid", reason: "invalidText" })
  expect(searchTerm("\ud800").kind).toBe("invalid")
  const stale = deferred<Outcome<DirectoryPage>>()
  const request = vi.spyOn(BrowseDirectoryAPI.prototype, "send").mockResolvedValueOnce(ok(page("oak")))
    .mockImplementationOnce(() => stale.promise)
  const { result } = renderHook(() => useDirectory(me.id))
  await tick()
  act(() => result.current.edit("甲"))
  act(() => result.current.edit("甲".repeat(21)))
  await tick(300)
  expect(request).toHaveBeenCalledTimes(1)
  act(() => result.current.edit("乙"))
  await tick(300)
  await act(async () => {
    login(other)
    stale.finish({ kind: "failed", failure: { kind: "command", error: { kind: "Unauthenticated" } } })
  })
  expect(getSessionSnap()).toMatchObject({ kind: "signedIn", actor: { account: other } })
})

it("renders published data and keeps a temporary chat during a pending promotion", () => {
  const expiresAt = new Date(now + 1_000).toISOString()
  const conversation = "12345678-1234-4234-abcd-123456789abc"
  const relations = RelationsSchema.parse({
    friends: [{ other: other.id, conversation, tier: { kind: "Temporary", expiresAt },
      progress: { mine: 1, theirs: 0, needed: 3 } }],
    incoming: [{ from: other.id, to: me.id, subject: { kind: "Promote" }, expiresAt }],
    outgoing: [], circles: [], groups: [], blocked: []
  })
  expect(directoryRelation(relations, me.id, other.id, now)).toEqual({ tag: "incoming", chat: conversation })
  expect(directoryRelation({ ...relations, blocked: [other.id] }, me.id, other.id, now)).toEqual({ tag: "blocked", chat: null })
  expect(directoryRelation(relations, me.id, other.id, now + 1_000)).toEqual({ tag: null, chat: null })
  expect(directoryRelation(null, me.id, me.id, now)).toEqual({ tag: "self", chat: null })
  const publicCard = { ...card, accountId: other.id, handle: other.handle }
  render(createElement(MemoryRouter, null,
    createElement(PlayerCards, { me: me.id, cards: [card, publicCard], relations, loading: true })))
  expect(screen.getByText("这是你")).toBeTruthy()
  expect(screen.getByRole("link", { name: "待我处理" }).getAttribute("href")).toBe("/home")
  expect(screen.getAllByRole("link", { name: /私聊/ })).toHaveLength(1)
  expect(screen.getByRole("list", { name: "玩家名片" }).getAttribute("aria-busy")).toBe("true")
  expect(document.body.textContent).not.toContain(other.email)
})

it("reopens at the saved search and page, and saves every move", async () => {
  const request = vi.spyOn(BrowseDirectoryAPI.prototype, "send").mockResolvedValue(ok(page("apple")))
  const keep = vi.fn()
  const saved = DirectoryPlaceSchema.parse({ owner: me.id, number: 3, q: "建筑", after: "apple19" })
  const { result } = renderHook(() => useDirectory(me.id, saved, keep))
  await tick()
  expect(request.mock.instances[0]).toMatchObject({ input: { q: "建筑", after: "apple19" } })
  expect(result.current.raw).toBe("建筑")
  expect(result.current.state).toMatchObject({ kind: "ready", page: { number: 3, q: "建筑" } })
  expect(keep).not.toHaveBeenCalled()
  act(() => result.current.first())
  await tick()
  expect(keep).toHaveBeenLastCalledWith({ owner: me.id, number: 1, q: "建筑" })
  act(() => result.current.edit("乐队"))
  await tick(300)
  expect(keep).toHaveBeenLastCalledWith({ owner: me.id, number: 1, q: "乐队" })
  act(() => result.current.next())
  await tick()
  expect(keep).toHaveBeenLastCalledWith({ owner: me.id, number: 2, q: "乐队", after: "apple19" })
  expect(DirectoryPlaceSchema.safeParse({ view: "list" }).success).toBe(false)
  expect(DirectoryPlaceSchema.safeParse(null).success).toBe(false)
})

it("does not label the last page with an in-progress query", () => {
  const edit = vi.fn()
  render(createElement(DirectorySearch, {
    raw: "乙", state: { kind: "editing", page: { number: 2, data: page("maple") } },
    edit, first: vi.fn(), next: vi.fn(), retry: vi.fn()
  }))
  expect(screen.getByText(/全部玩家 · 第 2 页/)).toBeTruthy()
  expect(screen.getByRole("button", { name: /下一页/ }).hasAttribute("disabled")).toBe(true)
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "丙" } })
  expect(edit).toHaveBeenCalledWith("丙")
})
