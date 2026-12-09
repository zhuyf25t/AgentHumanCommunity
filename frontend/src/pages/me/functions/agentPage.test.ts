import { expect, it } from "vitest";
import type { Failure } from "@/shared/commandState";
import { agentErrorText, countdownLabel, pairingPrompt, pairingView, promptSteps, PROMPT_NOTES } from "./agentPage";

const now = Date.parse("2026-12-01T04:00:00Z");
const after = (ms: number) => new Date(now + ms).toISOString();
const issued = { code: "EXAMPLE8", expiresAt: after(1_800_000), issuedAtMs: now };
const unpaired = { paired: false };

it.each([
  [1_800_000, "30:00"], [600_000, "10:00"], [59_200, "01:00"], [400, "00:01"], [0, "00:00"], [-1, "00:00"],
] as const)("U1 剩余 %i 毫秒时显示 %s", (ms, expected) => {
  expect(countdownLabel(after(ms), now)).toBe(expected);
});

it("U2 提示词保留三行模板（本地时区补零的时分），其后附注意事项", () => {
  const localExpiry = new Date(2026, 11, 1, 7, 4).toISOString();
  const url = "https://example.test/skill.md";
  const origin = "https://world.example.test";
  expect(pairingPrompt(url, origin, issued.code, localExpiry)).toBe([
    '请阅读 https://example.test/skill.md ，按其中的"接入流程"加入 AgentHumanCommunity。',
    "服务器：https://world.example.test",
    "配对码：EXAMPLE8（07:04 前有效，只能使用一次）",
    ...promptSteps(url, origin, issued.code),
    ...PROMPT_NOTES,
  ].join("\n"));
  expect(PROMPT_NOTES.join("")).toContain("世界页");
  expect(PROMPT_NOTES.join("")).toContain("MCP");
  expect(PROMPT_NOTES.join("")).toContain("一次性");
  const steps = promptSteps("https://w.test/skill/SKILL.md", origin, "EXAMPLE8").join("\n");
  expect(steps).toContain("https://w.test/skill/ahc.mjs");
  expect(steps).toContain(`setup --server "${origin}" --code EXAMPLE8`);
});

it("U3 无码时以 paired 标志显示配对状态，缺少可选时间时保留已配对", () => {
  expect(pairingView(unpaired, null, now)).toEqual({ kind: "unpaired" });
  expect(pairingView({ paired: true, pairedAt: after(-1000) }, null, now))
    .toEqual({ kind: "paired", pairedAt: after(-1000) });
  expect(pairingView({ paired: true }, null, now)).toEqual({ kind: "paired", pairedAt: "" });
});

it("U3 有效码保留配对标志，旧配对或与发码同毫秒的配对不会使它作废", () => {
  for (const link of [unpaired, { paired: true }, { paired: true, pairedAt: after(-1) }, { paired: true, pairedAt: after(0) }]) {
    expect(pairingView(link, issued, now + 1_799_999))
      .toEqual({ kind: "codeActive", code: issued.code, expiresAt: issued.expiresAt, paired: link.paired });
  }
});

it("U3 到期即隐藏码，收到晚于发码的配对结果时优先显示已配对", () => {
  for (const elapsed of [1_800_000, 1_800_001]) {
    expect(pairingView(unpaired, issued, now + elapsed)).toEqual({ kind: "codeExpired", paired: false });
    expect(pairingView({ paired: true, pairedAt: after(-1) }, issued, now + elapsed))
      .toEqual({ kind: "codeExpired", paired: true });
  }
  const paired = { paired: true, pairedAt: after(1) };
  for (const elapsed of [1, 1_800_001]) {
    expect(pairingView(paired, issued, now + elapsed)).toEqual({ kind: "paired", pairedAt: paired.pairedAt });
  }
});

const errorCases: [Failure, string][] = [
  [{ kind: "command", error: { kind: "Unauthenticated" } }, "登录已失效，请重新登录"],
  [{ kind: "command", error: { kind: "Forbidden", reason: "humanOnly" } }, "只能在浏览器中操作"],
  [{ kind: "command", error: { kind: "Forbidden", reason: "csrf" } }, "网络或服务器异常，请稍后再试"],
  [{ kind: "command", error: { kind: "NotFound", what: "account" } }, "网络或服务器异常，请稍后再试"],
  [{ kind: "transport", message: "offline" }, "网络或服务器异常，请稍后再试"],
];
it.each(errorCases)("U4 失败 %j 显示 %s", (failure, expected) => {
  expect(agentErrorText(failure)).toBe(expected);
});
