import type { AgentGate, Blocker, Controller } from "@/infrastructure/contract";
import type { Failure } from "@/shared/commandState";
import { palette } from "@/shared/theme";

export type DelegationView = { delegation: "Human" | "Agent"; blockers: readonly Blocker[] };

const blockerText: Record<Blocker, string> = {
  AgentOffline: "Agent 未连接：超过 60 秒没有收到它的请求。让它运行 ahc wait-gate 或任意命令即可恢复。",
  NoWorldPage: "没有打开的世界页：关闭最后一页 90 秒后 Agent 会暂停。（本页打开时通常不会出现）",
  HumanControl: "已切回人类托管，Agent 暂停。",
};

export function delegationView(gate: AgentGate | null): DelegationView | null {
  return gate && { delegation: gate.presence.delegation, blockers: gate.blockers };
}

export function gateBannerLines(view: DelegationView | null): string[] {
  return view?.delegation === "Agent" ? view.blockers.map(blocker => blockerText[blocker]) : [];
}

export function toggleLabel(view: DelegationView | null): string | null {
  if (!view) return null;
  return view.delegation === "Human" ? "交给 Agent" : "切回人类";
}

export function nextDelegation(view: DelegationView): "Human" | "Agent" {
  return view.delegation === "Human" ? "Agent" : "Human";
}

export function agentAwayFromWorld(view: DelegationView | null, selfInWorld: boolean): boolean {
  return view?.delegation === "Agent" && (!selfInWorld || view.blockers.length > 0);
}

export function avatarLook(controller: Controller, hpMax: number): { color: string; hpRatio: number | null } {
  if (controller.kind === "Human") return { color: palette.human, hpRatio: null };
  const hpRatio = hpMax > 0 ? Math.min(1, Math.max(0, controller.hp / hpMax)) : 0;
  return { color: palette.agent, hpRatio };
}

export function delegationErrorText(failure: Failure): string {
  if (failure.kind === "command") {
    const error = failure.error;
    if (error.kind === "Unauthenticated") return "登录已失效，请重新登录";
    if (error.kind === "Forbidden" && error.reason === "humanOnly") return "只能在浏览器中切换";
  }
  return "网络或服务器异常，请稍后再试";
}
