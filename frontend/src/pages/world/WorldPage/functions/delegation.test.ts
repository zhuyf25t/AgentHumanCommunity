import { describe, expect, it } from "vitest";
import { AgentGateSchema, DelegationRequestSchema, type AgentGate } from "@/infrastructure/contract";
import { palette } from "@/shared/theme";
import {
  agentAwayFromWorld, avatarLook, delegationErrorText, delegationView,
  gateBannerLines, nextDelegation, toggleLabel, type DelegationView,
} from "./delegation";

function gate(delegation: DelegationView["delegation"], blockers: AgentGate["blockers"]): AgentGate {
  return AgentGateSchema.parse({ presence: { delegation, worldPages: 1 }, blockers });
}

const offline = "Agent 未连接：超过 60 秒没有收到它的请求。让它运行 ahc wait-gate 或任意命令即可恢复。";
const noWorldPage = "没有打开的世界页：关闭最后一页 90 秒后 Agent 会暂停。（本页打开时通常不会出现）";

describe("delegation", () => {
  it("U1 projects the gate and switches to the opposite delegation", () => {
    const human = delegationView(gate("Human", ["HumanControl"]))!;
    const agent = delegationView(gate("Agent", ["AgentOffline"]))!;
    expect(delegationView(null)).toBeNull();
    expect(toggleLabel(null)).toBeNull();
    expect(human).toEqual({ delegation: "Human", blockers: ["HumanControl"] });
    expect(toggleLabel(human)).toBe("交给 Agent");
    expect(DelegationRequestSchema.parse({ delegation: nextDelegation(human) })).toEqual({ delegation: "Agent" });
    expect(agent).toEqual({ delegation: "Agent", blockers: ["AgentOffline"] });
    expect(toggleLabel(agent)).toBe("切回人类");
    expect(DelegationRequestSchema.parse({ delegation: nextDelegation(agent) })).toEqual({ delegation: "Human" });
  });

  it("U2 lists Agent blockers in wire order and hides an open gate or Human delegation", () => {
    expect(gateBannerLines(null)).toEqual([]);
    expect(gateBannerLines(delegationView(gate("Human", ["HumanControl"])))).toEqual([]);
    expect(gateBannerLines(delegationView(gate("Agent", ["AgentOffline"])))).toEqual([offline]);
    expect(gateBannerLines(delegationView(gate("Agent", ["NoWorldPage", "AgentOffline"])))).toEqual([noWorldPage, offline]);
    expect(gateBannerLines(delegationView(gate("Agent", ["HumanControl"])))).toEqual(["已切回人类托管，Agent 暂停。"]);
    expect(gateBannerLines(delegationView(gate("Agent", [])))).toEqual([]);
  });

  it("U3 treats a missing self or any blocker as away during Agent delegation", () => {
    const human = delegationView(gate("Human", ["HumanControl"]));
    const agentInWorld = delegationView(gate("Agent", []));
    const blockedAgent = delegationView(gate("Agent", ["AgentOffline"]));
    expect(agentAwayFromWorld(null, false)).toBe(false);
    expect(agentAwayFromWorld(human, false)).toBe(false);
    expect(agentAwayFromWorld(agentInWorld, true)).toBe(false);
    expect(agentAwayFromWorld(agentInWorld, false)).toBe(true);
    expect(agentAwayFromWorld(blockedAgent, true)).toBe(true);
  });

  it("U4 uses controller colors and clamps the Agent HP ratio", () => {
    expect(avatarLook({ kind: "Agent", hp: 70 }, 100)).toEqual({ color: palette.agent, hpRatio: 0.7 });
    expect(avatarLook({ kind: "Human" }, 100)).toEqual({ color: palette.human, hpRatio: null });
    expect(avatarLook({ kind: "Agent", hp: -5 }, 100).hpRatio).toBe(0);
    expect(avatarLook({ kind: "Agent", hp: 110 }, 100).hpRatio).toBe(1);
    expect(avatarLook({ kind: "Agent", hp: 70 }, 0).hpRatio).toBe(0);
  });

  it("U6 maps authentication and humanOnly failures and uses a fallback otherwise", () => {
    expect(delegationErrorText({ kind: "command", error: { kind: "Unauthenticated" } })).toBe("登录已失效，请重新登录");
    expect(delegationErrorText({ kind: "command", error: { kind: "Forbidden", reason: "humanOnly" } })).toBe("只能在浏览器中切换");
    expect(delegationErrorText({ kind: "command", error: { kind: "Forbidden", reason: "other" } })).toBe("网络或服务器异常，请稍后再试");
    expect(delegationErrorText({ kind: "transport", message: "offline" })).toBe("网络或服务器异常，请稍后再试");
  });
});
