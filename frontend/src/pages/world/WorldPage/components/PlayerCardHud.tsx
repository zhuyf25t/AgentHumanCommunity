// 左上角玩家卡片（README §11.1，M5.2 重排）：头像、名字、模式、HP / MP、常用入口。
// 未登录时预览满 MP；在线角色从最近一次状态估算回复与消耗。
import { memo, useEffect, useState } from "react";
import { Link } from "react-router";
import type { ActorKind, Controller, GameRules } from "@/infrastructure/contract";
import { postEmpty } from "@/infrastructure/httpClient";
import type { CommandState } from "@/shared/commandState";
import { InviteFriend } from "@/shared/InviteFriend";
import { SpriteFace } from "@/shared/SpriteFace";
import { useCards } from "@/shared/stores/cardStore";
import { setSession, type SessionState } from "@/shared/stores/sessionStore";
import { PixelIcon } from "@/ui/PixelIcon";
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
    <p data-testid="hud-cooldown" role="status" className="m-0 rounded-[7px] bg-hp/15 px-2 py-1 text-hp">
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

const hudLink = "flex items-center gap-1 rounded-[6px] px-1.5 py-1 text-muted hover:bg-raise hover:text-text";

/** 逐帧重渲染的世界页里只在相关数据变化时重画（065 r3）。 */
export const PlayerCardHud = memo(PlayerCardHudView, (a, b) => a.session === b.session && a.rules === b.rules && a.delegation === b.delegation
  && a.cooldownUntil === b.cooldownUntil && a.controller?.kind === b.controller?.kind
  && (a.controller?.kind === "Agent" ? a.controller.hp : null) === (b.controller?.kind === "Agent" ? b.controller.hp : null));

function PlayerCardHudView({ session, rules, delegation, controller, cooldownUntil }: Props) {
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
  const displayName = mine?.kind === "known" ? mine.card.face.displayName : null;
  const agent = delegation === "Agent";

  async function signOut() {
    setLogout({ kind: "submitting" });
    const result = await postEmpty("/api/v1/identity/logout");
    setLogout(result);
    if (result.kind === "succeeded") setSession({ kind: "anonymous" });
  }

  return (
    <section data-testid="player-card" className="pixel-panel absolute left-3 top-3 z-10 w-[268px] max-w-[calc(100%-24px)] p-2.5">
      <div className="flex items-center gap-2.5">
        {sprite
          ? <SpriteFace sprite={sprite} className={`h-11 w-11 rounded-[10px] ring-2 ${agent ? "ring-agent/60" : "ring-human/50"}`} />
          : <div className="h-11 w-11 shrink-0 rounded-[10px] bg-raise" aria-label="像素头像" />}
        <div className="min-w-0 flex-1">
          {displayName && <div className="truncate text-[15px] font-bold leading-5">{displayName}</div>}
          <div className={`truncate leading-4 ${displayName ? "text-xs text-muted" : "text-sm font-bold"}`}>
            {session.kind === "signedIn" && "@"}<span data-testid="session-label">{sessionLabel(session)}</span>
          </div>
          <div data-testid="mode-label" data-delegation={delegation}
            className={`mt-0.5 inline-flex items-center gap-1 rounded-full px-1.5 text-[11px] leading-[18px] ${agent ? "bg-agent/20 text-[#e39be7]" : "bg-human/15 text-human"}`}>
            {agent ? "● Agent 托管" : "● 人类模式"}
          </div>
        </div>
        {session.kind === "anonymous" && (
          <div className="flex shrink-0 flex-col items-end gap-1 text-xs">
            <Link to="/login" data-testid="hud-login-link" className="pixel-button !min-h-7 !bg-human !px-2.5 !font-bold !text-[#1d1206]">登录</Link>
            <Link to="/register" data-testid="hud-register-link" className="text-muted underline underline-offset-2 hover:text-text">注册</Link>
            <Link to="/welcome" data-testid="hud-guide" className="text-muted underline underline-offset-2 hover:text-text">新手指南</Link>
          </div>
        )}
        {session.kind === "signedIn" && (
          <button type="button" data-testid="hud-logout" className="shrink-0 self-start rounded-[6px] px-1.5 py-0.5 text-[11px] text-muted hover:bg-raise hover:text-text"
            disabled={logout.kind === "submitting"} onClick={signOut}>
            {logout.kind === "failed"
              ? <span role="alert">登出失败，重试</span>
              : logout.kind === "submitting" ? "登出中…" : "登出"}
          </button>
        )}
      </div>

      <div className="mt-2 grid gap-1 text-xs">
        {cooldownUntil && <CooldownLine until={cooldownUntil} />}
        {hp !== null && hpRatio !== null ? (
          <div className="flex items-center gap-1.5">
            <span className="w-6 font-[family-name:var(--font-hud)] text-[11px] text-muted">HP</span>
            <div data-testid="hp-bar" role="progressbar" aria-label="HP" aria-valuemin={0}
              aria-valuemax={hpMax} aria-valuenow={Math.min(hpMax, Math.max(0, hp))} className="pixel-bar flex-1">
              <div className="h-full bg-hp" style={{ width: `${hpRatio * 100}%` }} />
            </div>
            <span data-testid="hp-value" className="w-14 text-right font-[family-name:var(--font-hud)] text-[11px]">{hp}/{hpMax}</span>
          </div>
        ) : (
          <p data-testid="hp-immune" className="m-0 text-[11px] text-muted" title="驱赶只对 Agent 托管的角色有效">HP 不可攻击 · 人类操控时不会被驱赶</p>
        )}
        <div className="flex items-center gap-1.5">
          <span className="w-6 font-[family-name:var(--font-hud)] text-[11px] text-muted">MP</span>
          <div className="pixel-bar flex-1">
            <div className="h-full bg-mp-new transition-[width] duration-300" style={{ width: `${mpPercent}%` }} />
          </div>
          <span data-testid="mp-value" className="w-14 text-right font-[family-name:var(--font-hud)] text-[11px]">
            {mp === null ? "—" : Math.floor(mp)}/{mpMax}
          </span>
        </div>
      </div>

      {session.kind === "signedIn" && (
        <nav aria-label="玩家名片" className="-mx-1 mt-1.5 flex flex-wrap items-center border-t border-line pt-1.5 text-[11px]">
          <Link to="/me/card" data-testid="hud-my-card" className={hudLink}><PixelIcon name="card" className="h-3 w-3" />名片</Link>
          <Link to="/people" data-testid="hud-people" className={hudLink}><PixelIcon name="people" className="h-3 w-3" />用户</Link>
          <Link to="/me/agent" data-testid="hud-my-agent" className={hudLink}><PixelIcon name="agent" className="h-3 w-3" />Agent</Link>
          <InviteFriend placement="world" />
          <Link to="/welcome" data-testid="hud-guide" className={hudLink}>指南</Link>
        </nav>
      )}
    </section>
  );
}
