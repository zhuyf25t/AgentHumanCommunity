// 左上角玩家卡片：头像、名字、HP、MP、模式（README §11.1）。
// 未登录时预览满 MP；在线角色从最近一次状态估算回复与消耗。
import { useEffect, useState } from "react";
import { Link } from "react-router";
import type { ActorKind, Controller, GameRules } from "@/infrastructure/contract";
import { postEmpty } from "@/infrastructure/httpClient";
import type { CommandState } from "@/shared/commandState";
import { InviteFriend } from "@/shared/InviteFriend";
import { SpriteFace } from "@/shared/SpriteFace";
import { useCards } from "@/shared/stores/cardStore";
import { setSession, type SessionState } from "@/shared/stores/sessionStore";
import { avatarLook } from "../functions/delegation";
import { cooldownLeft } from "../functions/social";
import { useMpEstimate } from "../hooks/useMpEstimate";

type Props = {
  session: SessionState;
  rules: GameRules | null;
  delegation: ActorKind;
  controller: Controller | null;
  /** 击倒后的社交冷却（059）：期间不能搭话、画圈、邀请、发消息，移动不受限。 */
  cooldownUntil?: string | null;
};

function CooldownLine({ until }: { until: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (Date.parse(until) <= now) return null;
  return (
    <p data-testid="hud-cooldown" role="status" className="m-0 rounded-[7px] bg-hp/15 px-1.5 py-0.5 text-hp">
      被驱赶出局 · 社交冷却 {cooldownLeft(until, now)}（仍可走动）
    </p>
  );
}

function sessionLabel(session: SessionState): string {
  switch (session.kind) {
    case "signedIn":
      return session.actor.account.handle;
    case "anonymous":
      return "未登录";
    case "unknown":
      return "连接中…";
  }
}

export function PlayerCardHud({ session, rules, delegation, controller, cooldownUntil }: Props) {
  const hpMax = rules?.hpMax ?? 0;
  const hp = controller?.kind === "Agent" ? controller.hp : null;
  const hpRatio = controller && avatarLook(controller, hpMax).hpRatio;
  const mpMax = rules?.mpMax ?? 0;
  const estimate = useMpEstimate(rules);
  const mp = session.kind === "signedIn" ? (controller ? estimate : null) : mpMax;
  const mpPercent = mp !== null && mpMax > 0 ? 100 * Math.min(1, Math.max(0, mp / mpMax)) : 0;
  const [logout, setLogout] = useState<CommandState<null>>({ kind: "idle" });
  const accountId = session.kind === "signedIn" ? session.actor.account.id : null;
  const cards = useCards();   // 自己的名片由 WorldViewport 加载（含 self）
  const mine = accountId ? cards.get(accountId) : undefined;
  const sprite = mine?.kind === "known" ? mine.card.face.sprite : null;

  async function signOut() {
    setLogout({ kind: "submitting" });
    const result = await postEmpty("/api/v1/identity/logout");
    setLogout(result);
    if (result.kind === "succeeded") setSession({ kind: "anonymous" });
  }

  return (
    <section data-testid="player-card" className="pixel-panel absolute left-3 top-3 w-60 p-2">
      <div className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-x-2">
        {sprite
          ? <SpriteFace sprite={sprite} className="row-span-2 h-10 w-10 rounded-[9px]" />
          : <div className="row-span-2 h-10 w-10 rounded-[9px] bg-raise" aria-label="像素头像" />}
        <div data-testid="session-label" className="col-span-2 break-all text-sm leading-4">{sessionLabel(session)}</div>
        <div data-testid="mode-label" data-delegation={delegation}
          className={delegation === "Agent" ? "text-xs text-agent" : "text-xs text-human"}>
          {delegation === "Agent" ? "● Agent 托管" : "● 人类模式"}
        </div>
        {session.kind === "anonymous" && (
          <div className="flex shrink-0 gap-2 text-xs underline underline-offset-2">
            <Link to="/login" data-testid="hud-login-link">登录</Link>
            <Link to="/register" data-testid="hud-register-link">注册</Link>
          </div>
        )}
        {session.kind === "signedIn" && (
          <button
            type="button"
            className="pixel-button shrink-0"
            data-testid="hud-logout"
            disabled={logout.kind === "submitting"}
            onClick={signOut}
          >
            {logout.kind === "failed"
              ? <span role="alert" className="text-xs">登出失败，请重试</span>
              : logout.kind === "submitting" ? "登出中…" : "登出"}
          </button>
        )}
      </div>
      <div className="mt-1 space-y-0.5 text-xs">
        {cooldownUntil && <CooldownLine until={cooldownUntil} />}
        <div className="flex justify-between gap-1">
          {hp === null && <p data-testid="hp-immune">HP 不可攻击</p>}
          {session.kind === "signedIn" && (
            <nav aria-label="玩家名片" className="flex gap-2 underline underline-offset-2">
              <Link to="/me/card" data-testid="hud-my-card">我的名片</Link>
              <Link to="/people" data-testid="hud-people">用户列表</Link>
              <Link to="/me/agent" data-testid="hud-my-agent">我的 Agent</Link>
              <InviteFriend placement="world" />
            </nav>
          )}
        </div>
        {hp !== null && hpRatio !== null && (
          <div className="flex items-center gap-1">
            <span className="w-6">HP</span>
            <div data-testid="hp-bar" role="progressbar" aria-label="HP" aria-valuemin={0}
              aria-valuemax={hpMax} aria-valuenow={Math.min(hpMax, Math.max(0, hp))} className="pixel-bar flex-1">
              <div className="h-full bg-hp" style={{ width: `${hpRatio * 100}%` }} />
            </div>
            <span data-testid="hp-value" className="w-16 text-right">{hp}/{hpMax}</span>
          </div>
        )}
        <div className="flex items-center gap-1">
          <span className="w-6">MP</span>
          <div className="pixel-bar flex-1">
            <div className="h-full bg-mp" style={{ width: `${mpPercent}%` }} />
          </div>
          <span data-testid="mp-value" className="w-16 text-right">
            {mp === null ? "—" : Math.floor(mp)}/{mpMax}
          </span>
        </div>
      </div>
    </section>
  );
}
