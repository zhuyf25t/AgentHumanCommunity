// 左上角玩家卡片：头像、名字、HP、MP、模式（README §11.1）。
// M0：没有角色，HP 显示"人类模式不可被攻击"，MP 显示满值；M1 起由 SelfStatus 驱动。
import { useState } from "react";
import { Link } from "react-router";
import type { GameRules } from "@/infrastructure/contract";
import { postEmpty } from "@/infrastructure/httpClient";
import type { CommandState } from "@/shared/commandState";
import { setSession, type SessionState } from "@/shared/stores/sessionStore";

type Props = { session: SessionState; rules: GameRules | null };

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

export function PlayerCardHud({ session, rules }: Props) {
  const mpMax = rules?.mpMax ?? 0;
  const [logout, setLogout] = useState<CommandState<null>>({ kind: "idle" });

  async function signOut() {
    setLogout({ kind: "submitting" });
    const result = await postEmpty("/api/v1/identity/logout");
    setLogout(result);
    if (result.kind === "succeeded") setSession({ kind: "anonymous" });
  }

  return (
    <section data-testid="player-card" className="pixel-panel absolute left-3 top-3 w-60 p-2">
      <div className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-x-2">
        <div className="row-span-2 h-10 w-10 border-2 border-ink bg-paper-deep" aria-label="像素头像" />
        <div data-testid="session-label" className="col-span-2 break-all text-sm leading-4">{sessionLabel(session)}</div>
        <div className="text-xs text-human">● 人类模式</div>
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
            onKeyDown={(event) => {
              // 让空格按原生按钮行为激活登出；世界页也监听空格以打开地图。
              if (event.key === " ") event.stopPropagation();
            }}
          >
            {logout.kind === "failed"
              ? <span role="alert" className="text-xs">登出失败，请重试</span>
              : logout.kind === "submitting" ? "登出中…" : "登出"}
          </button>
        )}
      </div>
      <div className="mt-1 space-y-0.5 text-xs">
        <div className="flex justify-between gap-1">
          <p data-testid="hp-immune">HP 不可攻击</p>
          {session.kind === "signedIn" && (
            <nav aria-label="玩家名片" className="flex gap-2 underline underline-offset-2">
              <Link to="/me/card" data-testid="hud-my-card">我的名片</Link>
              <Link to="/people" data-testid="hud-people">用户列表</Link>
            </nav>
          )}
        </div>
        <div className="flex items-center gap-1">
          <span className="w-6">MP</span>
          <div className="pixel-bar flex-1">
            <div className="h-full bg-mp" style={{ width: mpMax > 0 ? "100%" : "0%" }} />
          </div>
          <span data-testid="mp-value" className="w-16 text-right">
            {Math.floor(mpMax)}/{Math.floor(mpMax)}
          </span>
        </div>
      </div>
    </section>
  );
}
