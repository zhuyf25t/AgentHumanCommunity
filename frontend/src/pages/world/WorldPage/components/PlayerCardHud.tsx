// 左上角玩家卡片：头像、名字、HP、MP、模式（README §11.1）。
// M0：没有角色，HP 显示"人类模式不可被攻击"，MP 显示满值；M1 起由 SelfStatus 驱动。
import type { GameRules } from "@/infrastructure/contract";
import type { SessionState } from "@/shared/stores/sessionStore";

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
  return (
    <section data-testid="player-card" className="pixel-panel absolute left-3 top-3 w-60 p-2">
      <div className="flex items-center gap-2">
        <div className="h-10 w-10 border-2 border-ink bg-paper-deep" aria-label="像素头像" />
        <div className="min-w-0">
          <div data-testid="session-label" className="truncate text-sm">{sessionLabel(session)}</div>
          <div className="text-xs text-human">● 人类模式</div>
        </div>
      </div>
      <div className="mt-2 space-y-1 text-xs">
        <div className="flex items-center gap-1">
          <span className="w-6">HP</span>
          <div className="pixel-bar flex-1">
            <div className="h-full bg-hp" style={{ width: "100%" }} />
          </div>
          <span className="w-16 text-right">不可攻击</span>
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
