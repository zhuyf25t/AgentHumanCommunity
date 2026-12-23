// @vitest-environment jsdom
import { createElement } from "react"
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { expect, it, vi } from "vitest"
import { AgentSettingsSchema } from "../../src/apis/agent/objects/settings/AgentSettings"
import { StoredAgentSettingsSchema, type StoredAgentSettings } from "../../src/apis/agent/objects/settings/StoredAgentSettings"
import { GetSettingsAPI } from "../../src/apis/agent/settings/GetSettingsAPI"
import { PutSettingsAPI } from "../../src/apis/agent/settings/PutSettingsAPI"
import { AgentLinkSchema, type AgentLink } from "../../src/apis/identity/objects/apiTypes/AgentLink"
import { PairingCodeIssuedSchema, type PairingCodeIssued } from "../../src/apis/identity/objects/apiTypes/PairingCodeIssued"
import { GetAgentLinkAPI } from "../../src/apis/identity/pairing/GetAgentLinkAPI"
import { IssuePairingCodeAPI } from "../../src/apis/identity/pairing/IssuePairingCodeAPI"
import { RevokeAgentAPI } from "../../src/apis/identity/pairing/RevokeAgentAPI"
import { getSessionSnap, getSessionVersion, setSession } from "../../src/app/session/sessionStore"
import { AgentSettingsPanel } from "../../src/pages/AgentPage/components/AgentSettingsPanel"
import { PairingPanel } from "../../src/pages/AgentPage/components/PairingPanel"
import { countdownLabel, pairingStatus } from "../../src/pages/AgentPage/functions/pairingStatus"
import { prepareSettings, selectedDraft } from "../../src/pages/AgentPage/functions/settings"
import { guessPlatform, pairingPrompt, resolveSkillUrl, setupCommand } from "../../src/pages/AgentPage/functions/setupInstructions"
import { useAgentSettings } from "../../src/pages/AgentPage/hooks/useAgentSettings"
import { usePairing } from "../../src/pages/AgentPage/hooks/usePairing"
import { expirePairingCode, getPairingCode, rememberPairingCode } from "../../src/pages/AgentPage/pairingCodeStore"
import { QUESTIONS, RECOMMENDED } from "../../src/pages/AgentPage/questionnaireData"
import { hasAnswers } from "../../src/pages/AgentPage/stores/settingsDraftStore"
import type { Outcome } from "../../src/platform/http/Outcome"
import { deferred, login, me, now, offline, ok, other, pageFixture, tick } from "./webPeopleFixture"

pageFixture()

const issue = PairingCodeIssuedSchema.parse({ code: "ABCD2345", expiresAt: new Date(now + 1_800_000).toISOString() })
const paired = AgentLinkSchema.parse({ paired: true, pairedAt: new Date(now).toISOString() })
const missing: Outcome<never> = {
  kind: "failed", failure: { kind: "command", error: { kind: "NotFound", what: "agentSettings" } }
}
const saved = StoredAgentSettingsSchema.parse({ settings: RECOMMENDED, updatedAt: new Date(now).toISOString() })

function pairingPanel() {
  return createElement(MemoryRouter, null,
    createElement(PairingPanel, { accountId: me.id, settingsOpen: false, onToggleSettings: vi.fn() }))
}

export async function checkPairingAndDraft() {
  const writeText = vi.fn().mockRejectedValueOnce(new Error("denied")).mockResolvedValue(undefined)
  vi.stubGlobal("navigator", { userAgent: "Windows", clipboard: { writeText } })
  const request = vi.spyOn(IssuePairingCodeAPI.prototype, "send")
    .mockResolvedValueOnce(ok({ ...issue, expiresAt: PairingCodeIssuedSchema.parse({
      ...issue, expiresAt: new Date(now + 2_000).toISOString()
    }).expiresAt }))
  vi.spyOn(GetAgentLinkAPI.prototype, "send").mockResolvedValue(ok({ paired: false }))
  const view = render(pairingPanel())
  await tick()
  fireEvent.click(screen.getByTestId("agent-generate"))
  await tick()
  expect(request).toHaveBeenCalledTimes(1)
  const prompt = screen.getByLabelText("接入提示词")
  fireEvent.click(screen.getByTestId("agent-copy"))
  await tick()
  expect(document.activeElement).toBe(prompt)
  if (!(prompt instanceof HTMLTextAreaElement)) throw new Error("缺少提示词")
  expect(prompt.selectionEnd - prompt.selectionStart).toBe(prompt.value.length)
  expect(screen.getByText("请手动复制")).toBeTruthy()
  fireEvent.click(screen.getByTestId("agent-copy-command"))
  await tick()
  expect(screen.getByText("已复制")).toBeTruthy()
  expect(screen.getByText("请手动复制")).toBeTruthy()
  fireEvent.click(screen.getByTestId("agent-os-unix"))
  expect(screen.queryByText("请手动复制")).toBeNull()
  expect(screen.queryByText("已复制")).toBeNull()
  expect(screen.getByTestId("agent-command").textContent).toContain("curl")
  expect(request).toHaveBeenCalledTimes(1)
  await tick(2_000)
  expect(getPairingCode(me.id)).toEqual({ kind: "expired", owner: me.id })
  expect(screen.queryAllByRole("textbox")).toHaveLength(0)
  expect(document.body.textContent).not.toContain(issue.code)
  expect(writeText).toHaveBeenCalledTimes(2)
  view.unmount()

  const delayed = deferred<Outcome<PairingCodeIssued>>()
  request.mockImplementationOnce(() => delayed.promise)
  const { result } = renderHook(() => usePairing(me.id))
  await tick()
  await act(async () => {
    void result.current.issue()
    login()
    delayed.finish(ok(issue))
  })
  expect(getPairingCode(me.id)).toBeNull()
}

it("allows manual copy on denial, expires both routes, ignores replies to the previous session", checkPairingAndDraft)

it("keeps a new replacement active through the issuance millisecond, then stops on redemption", () => {
  rememberPairingCode(me.id, issue, true)
  const ticket = getPairingCode(me.id)
  expect(pairingStatus(paired, ticket, now + 1_799_600)).toBe("active")
  expect(countdownLabel(issue.expiresAt, now + 1_799_600)).toBe("00:01")
  const replaced = AgentLinkSchema.parse({ paired: true, pairedAt: new Date(now + 1).toISOString() })
  expect(pairingStatus(replaced, ticket, now + 1_800_000)).toBe("paired")
  expect(countdownLabel(issue.expiresAt, now + 1_800_000)).toBe("00:00")
  setSession(getSessionSnap(), "check")
  expect(getPairingCode(me.id)).toBe(ticket)
  const next = PairingCodeIssuedSchema.parse({ ...issue, code: "5678CDEF" })
  rememberPairingCode(me.id, next, true)
  expirePairingCode(me.id, issue)
  expect(getPairingCode(me.id)).toMatchObject({ issued: next })
  login(other)
  expect(getPairingCode(me.id)).toBeNull()
  login()
  expect(getPairingCode(me.id)).toBeNull()
})

it("clears secrets on pagehide and invalidates a late write even before unmount", async () => {
  const pending = deferred<Outcome<PairingCodeIssued>>()
  vi.spyOn(IssuePairingCodeAPI.prototype, "send").mockImplementation(() => pending.promise)
  const query = vi.spyOn(GetAgentLinkAPI.prototype, "send").mockResolvedValue(ok({ paired: false }))
  const { result } = renderHook(() => usePairing(me.id))
  await tick()
  await act(async () => {
    void result.current.issue()
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }))
    pending.finish(ok(issue))
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))
  })
  expect(query).toHaveBeenCalledTimes(2)
  expect(getPairingCode(me.id)).toBeNull()
  act(() => {
    rememberPairingCode(me.id, issue, false)
    window.dispatchEvent(new PageTransitionEvent("pagehide"))
  })
  expect(getPairingCode(me.id)).toBeNull()
})

it("keeps waiting for the Agent when a status check is throttled", async () => {
  rememberPairingCode(me.id, issue, false)
  vi.spyOn(GetAgentLinkAPI.prototype, "send").mockResolvedValueOnce(ok({ paired: false }))
    .mockResolvedValueOnce({ kind: "failed", failure: { kind: "command", error: { kind: "RateLimited", retryAfterMs: 400 } } })
    .mockResolvedValue(ok(paired))
  const { result } = renderHook(() => usePairing(me.id))
  await tick()
  await tick(3_000)
  expect(result.current.link).toEqual({ kind: "ready", data: { paired: false } })
  expect(result.current.pairedNotice).toBe(false)
  await tick(5_000)
  expect(result.current.pairedNotice).toBe(true)
})

it("cancels replace without issuing and ignores a delayed poll after successful revocation", async () => {
  const delayed = deferred<Outcome<AgentLink>>()
  const read = vi.spyOn(GetAgentLinkAPI.prototype, "send")
    .mockResolvedValueOnce(ok(paired)).mockResolvedValueOnce(ok(paired)).mockImplementation(() => delayed.promise)
  const generate = vi.spyOn(IssuePairingCodeAPI.prototype, "send").mockResolvedValue(ok(issue))
  const revoke = vi.spyOn(RevokeAgentAPI.prototype, "send").mockResolvedValue(ok(undefined))
  render(pairingPanel())
  await tick()
  expect(screen.getByTestId("agent-go-delegate").getAttribute("href")).toBe("/")
  fireEvent.click(screen.getByText("重新配对"))
  fireEvent.click(screen.getByText("取消"))
  expect(generate).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText("重新配对"))
  fireEvent.click(screen.getByText("确认重新配对"))
  await tick()
  expect(screen.getByTestId("agent-code")).toBeTruthy()
  await tick(3_000)
  expect(read).toHaveBeenCalledTimes(3)
  fireEvent.click(screen.getByText("吊销"))
  fireEvent.click(screen.getByText("确认吊销"))
  await tick()
  expect(revoke).toHaveBeenCalledTimes(1)
  await act(async () => delayed.finish(ok(paired)))
  expect(screen.getByTestId("agent-status").dataset.paired).toBe("false")
  expect(screen.queryByTestId("agent-go-delegate")).toBeNull()
  expect(getPairingCode(me.id)).toBeNull()
})

it("checks status before showing a remembered code and clears it on Forbidden", async () => {
  rememberPairingCode(me.id, issue, false)
  const delayed = deferred<Outcome<AgentLink>>()
  const read = vi.spyOn(GetAgentLinkAPI.prototype, "send").mockImplementationOnce(() => delayed.promise)
    .mockResolvedValue({ kind: "failed", failure: { kind: "command", error: { kind: "Forbidden", reason: "humanOnly" } } })
  render(pairingPanel())
  await tick()
  expect(read).toHaveBeenCalledTimes(1)
  expect(screen.queryByTestId("agent-code")).toBeNull()
  await act(async () => delayed.finish(ok({ paired: false })))
  expect(screen.getByTestId("agent-code")).toBeTruthy()
  await tick(3_000)
  expect(getPairingCode(me.id)).toBeNull()
  expect(screen.queryAllByRole("textbox")).toHaveLength(0)
})

it("keeps the ticket across SPA navigation and retires both instructions when a replacement redeems", async () => {
  const replaced = AgentLinkSchema.parse({ paired: true, pairedAt: new Date(now + 1000).toISOString() })
  const read = vi.spyOn(GetAgentLinkAPI.prototype, "send")
    .mockResolvedValueOnce(ok(paired)).mockResolvedValueOnce(ok(paired)).mockResolvedValue(ok(replaced))
  rememberPairingCode(me.id, issue, true)
  const view = render(pairingPanel())
  await tick()
  expect(screen.getAllByRole("textbox")).toHaveLength(2)
  view.unmount()
  await tick(5 * 60_000)
  expect(getPairingCode(me.id)?.kind).toBe("issued")
  render(pairingPanel())
  await tick()
  expect(screen.getByTestId("agent-countdown").textContent).toBe("25:00")
  await tick(3_000)
  expect(getPairingCode(me.id)).toBeNull()
  expect(screen.queryAllByRole("textbox")).toHaveLength(0)
  expect(screen.getByTestId("agent-paired-notice")).toBeTruthy()
  await tick(30_000)
  expect(read).toHaveBeenCalledTimes(3)
})

it("expires while unmounted and reads once when returning with only the expired notice", async () => {
  rememberPairingCode(me.id, issue, false)
  await tick(1_800_000)
  expect(getPairingCode(me.id)).toEqual({ kind: "expired", owner: me.id })
  const read = vi.spyOn(GetAgentLinkAPI.prototype, "send").mockResolvedValue(ok({ paired: false }))
  render(pairingPanel())
  await tick()
  expect(screen.getByTestId("agent-expired")).toBeTruthy()
  expect(read).toHaveBeenCalledTimes(1)
})

it("only offers the first questionnaire on a matching NotFound and preserves edits after a failed PUT", async () => {
  const get = vi.spyOn(GetSettingsAPI.prototype, "send").mockResolvedValueOnce(offline).mockResolvedValueOnce(missing)
  const put = vi.spyOn(PutSettingsAPI.prototype, "send").mockResolvedValueOnce(offline).mockResolvedValueOnce(ok(saved))
  render(createElement(MemoryRouter, null, createElement(AgentSettingsPanel, { accountId: me.id })))
  await tick()
  expect(screen.queryByText("保存设置")).toBeNull()
  fireEvent.click(screen.getByText("重试读取设置"))
  await tick()
  expect(get).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByText("保存设置"))
  expect(put).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText("完整设置"))
  fireEvent.change(screen.getByLabelText("主动搭话"), { target: { value: "7" } })
  fireEvent.change(screen.getByLabelText("主动画圈"), { target: { value: "0" } })
  fireEvent.click(screen.getByText("快速设置"))
  expect(screen.getByText("7 人")).toBeTruthy()
  expect(screen.getByText("0 次")).toBeTruthy()
  fireEvent.click(screen.getByRole("checkbox"))
  fireEvent.click(screen.getByText("保存设置"))
  await tick()
  expect(put.mock.instances[0]).toMatchObject({ input: { ...RECOMMENDED, greets: 7, circles: 0 } })
  expect(screen.getByText(/已保留草稿/)).toBeTruthy()
  expect(screen.getByText("7 人")).toBeTruthy()
  fireEvent.click(screen.getByText("保存设置"))
  await tick()
  expect(screen.getByTestId("agent-settings-saved")).toBeTruthy()
  expect(screen.queryByRole("checkbox")).toBeNull()
  expect(screen.queryByText("7 人")).toBeNull()
})

it("keeps unsaved answers while visiting another page, until they are saved, the settings change or someone else logs in", async () => {
  const newer = StoredAgentSettingsSchema.parse({ settings: RECOMMENDED, updatedAt: new Date(now + 1000).toISOString() })
  const get = vi.spyOn(GetSettingsAPI.prototype, "send").mockResolvedValue(ok(saved))
  const open = async () => {
    const view = render(createElement(MemoryRouter, null, createElement(AgentSettingsPanel, { accountId: me.id })))
    await tick()
    return view
  }
  const first = await open()
  expect(hasAnswers(me.id, getSessionVersion())).toBe(false)
  fireEvent.click(screen.getByText("完整设置"))
  fireEvent.change(screen.getByLabelText("主动搭话"), { target: { value: "7" } })
  first.unmount()
  expect(hasAnswers(me.id, getSessionVersion())).toBe(true)
  const back = await open()
  expect(screen.getByTestId("agent-settings-restored")).toBeTruthy()
  expect(screen.getByLabelText("主动搭话")).toHaveProperty("value", "7")
  back.unmount()
  get.mockResolvedValue(ok(newer))
  const changed = await open()
  expect(screen.queryByTestId("agent-settings-restored")).toBeNull()
  expect(hasAnswers(me.id, getSessionVersion())).toBe(false)
  fireEvent.click(screen.getByText("完整设置"))
  fireEvent.change(screen.getByLabelText("主动搭话"), { target: { value: "7" } })
  changed.unmount()
  login(other)
  expect(hasAnswers(me.id, getSessionVersion())).toBe(false)
  expect(hasAnswers(other.id, getSessionVersion())).toBe(false)
})

it("serializes writes and drops a previous owner's save after a new login", async () => {
  vi.spyOn(GetSettingsAPI.prototype, "send").mockResolvedValue(missing)
  const delayed = deferred<Outcome<StoredAgentSettings>>()
  const put = vi.spyOn(PutSettingsAPI.prototype, "send").mockImplementation(() => delayed.promise)
  const { result } = renderHook(() => useAgentSettings(me.id))
  await tick()
  await act(async () => {
    void result.current.submit(RECOMMENDED)
    void result.current.submit(RECOMMENDED)
    login(other)
    delayed.finish(ok(saved))
  })
  expect(put).toHaveBeenCalledTimes(1)
  expect(result.current.settings.kind).toBe("empty")
})

it("uses validated settings, public URLs and the same server, port and script for both platforms", () => {
  expect(new Set(QUESTIONS.map(q => q.key)).size).toBe(8)
  const zero = { ...RECOMMENDED, circles: 0, greets: 0, lightReader: false }
  expect(prepareSettings(selectedDraft("quick", null, zero))).toEqual({ kind: "valid", value: zero })
  expect(prepareSettings({ ...zero, greets: 31 }).kind).toBe("invalid")
  expect(AgentSettingsSchema.safeParse({ ...zero, lightReader: "false" }).success).toBe(false)
  const origin = "http://192.168.1.23:8765"
  expect(resolveSkillUrl(origin)?.href).toBe(origin + "/skill/SKILL.md")
  const url = resolveSkillUrl(origin, "/skill/SKILL.md?beta=1#top")
  if (!url) throw new Error("有效路径解析失败")
  for (const text of [setupCommand("windows", url, origin, issue.code), setupCommand("unix", url, origin, issue.code),
    pairingPrompt(url, origin, issue.code, "10:30")]) {
    expect(text).toContain(origin + "/skill/ahc.mjs")
    expect(text).not.toContain("ahc.mjs?")
    expect(text).toContain("--server")
    expect(text).toContain("--home")
    expect(text).toContain(issue.code)
  }
  expect(guessPlatform("Windows NT")).toBe("windows")
  expect(guessPlatform("Macintosh")).toBe("unix")
  for (const invalid of ["//bad.test/x", "file:///root", "https://u:p@host/x", "/x\nurl", "/x$(other)/SKILL.md", "/x'word"]) {
    expect(resolveSkillUrl(origin, invalid)).toBeNull()
  }
})
