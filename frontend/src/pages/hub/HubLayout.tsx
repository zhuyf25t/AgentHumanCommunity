// 世界之外的统一框架（M5.2）：「我的社交」主页、我的 Agent、我的名片、用户列表共用同一条左侧导航（手机上是顶部横条）。
// 主页的三个分区（消息 / 通讯录 / 请求）在主页内切换；在其他页面点它们会回到主页并打开对应分区。
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { usePlayerNames } from "@/pages/world/WorldPage/hooks/usePlayerNames";
import { InviteFriend } from "@/shared/InviteFriend";
import { SpriteFace } from "@/shared/SpriteFace";
import { useAsks } from "@/shared/stores/askStore";
import { useCards } from "@/shared/stores/cardStore";
import { useLiveWorldSelect } from "@/shared/stores/liveWorldStore";
import { setDockView, type DockView } from "@/shared/stores/dockViewStore";
import { useSession } from "@/shared/stores/sessionStore";
import { useSocial } from "@/shared/stores/socialStore";
import { PixelIcon, type PixelIconName } from "@/ui/PixelIcon";
import { joinMixed } from "@/pages/world/WorldPage/functions/chat";
import { agentLatest, agoLabel } from "./functions/agentLatest";

export type HubSection = DockView | "agent" | "card" | "people";

const HOME: ReadonlyArray<{ view: DockView; label: string; icon: PixelIconName }> = [
  { view: "list", label: "消息", icon: "mail" },
  { view: "contacts", label: "通讯录", icon: "contacts" },
  { view: "requests", label: "请求", icon: "bell" },
];
const PAGES: ReadonlyArray<{ section: HubSection; to: string; label: string; icon: PixelIconName }> = [
  { section: "agent", to: "/me/agent", label: "我的 Agent", icon: "agent" },
  { section: "card", to: "/me/card", label: "我的名片", icon: "card" },
  { section: "people", to: "/people", label: "用户列表", icon: "people" },
];

const item = "flex h-9 shrink-0 items-center gap-2.5 rounded-[9px] px-2.5 text-left text-sm text-muted hover:bg-raise hover:text-text max-md:h-8 max-md:gap-1.5 max-md:px-2 max-md:text-xs "
  + "aria-[current=page]:bg-raise aria-[current=page]:text-text aria-[current=page]:shadow-[inset_2px_0_0_var(--color-human)]";

function Badge({ count, tone = "hp" }: { count: number; tone?: "hp" | "mp" }) {
  if (count <= 0) return null;
  return <span className={`ml-auto rounded-full px-1.5 text-[10px] leading-[18px] ${tone === "hp" ? "bg-hp text-white" : "bg-mp-new text-ground"}`}>{count}</span>;
}

/** 托管状态（闸门的 delegation 决定是否显示）：Agent 在线时给出位置与 HP，随世界帧实时更新；
 *  没连上时提醒主人去启动它。单独订阅，导航其余部分不跟着逐步重渲染。 */
function AgentOnDuty({ me }: { me: string }) {
  const gate = useLiveWorldSelect((state) => state.gate);
  const avatar = useLiveWorldSelect((state) => state.self?.avatar ?? null);
  const { inbox, relations } = useSocial();
  const latest = agentLatest(inbox, relations, me);
  usePlayerNames(latest?.peer ? [latest.peer] : []);
  const cards = useCards();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  if (gate?.presence.delegation !== "Agent") return null;
  const offline = gate.blockers.includes("AgentOffline");
  const where = avatar?.controller.kind === "Agent" ? `在 (${avatar.tile.x}, ${avatar.tile.y}) 附近 · HP ${avatar.controller.hp}` : null;
  const ago = latest && agoLabel(latest.sentAt, now);
  const peerCard = latest?.peer ? cards.get(latest.peer) : undefined;
  const to = latest?.place ? ["在「" + latest.place + "」"] : peerCard?.kind === "known" ? ["对", peerCard.card.face.displayName] : ["在私聊里"];
  const heading = ago ? joinMixed([ago, "替你", ...to, "说"]) : "";
  return (
    <div data-testid="hub-agent-live" data-state={offline ? "offline" : "active"} className="grid gap-0.5 text-xs">
      <span className={`flex items-center gap-1.5 font-bold ${offline ? "text-muted" : "text-[#e39be7]"}`}>
        <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${offline ? "bg-muted" : "bg-agent motion-safe:animate-pulse"}`} />
        <span className="max-md:hidden">{offline ? "已交给 Agent · 它还没上线" : "Agent 正在代你社交"}</span>
        <span className="md:hidden">{offline ? "Agent 未上线" : "Agent 托管中"}</span>
      </span>
      {offline
        ? <span className="text-muted max-md:hidden">在你的电脑上启动它（例如 Codex），它会接着替你社交。</span>
        : where && <span data-testid="hub-agent-where" className="text-muted max-md:hidden">{where}</span>}
      {latest && ago && (
        // 主人最想知道的：它刚刚替我说了什么。点一下打开那个会话。
        <Link to="/home" state={{ open: latest.conversation }} data-testid="hub-agent-latest"
          className="mt-1 grid gap-0.5 rounded-[8px] bg-ground/40 px-2 py-1.5 text-muted no-underline hover:text-text max-md:hidden">
          <span className="text-[11px]">{heading}</span>
          <span className="line-clamp-2 text-text [overflow-wrap:anywhere]">「{latest.body}」</span>
        </Link>
      )}
    </div>
  );
}

type Props = {
  active: HubSection;
  /** 页面标题（浏览器标签）。 */
  title: string;
  children: ReactNode;
  /** 主页上点「消息 / 通讯录 / 请求」时就地切换，不跳转。 */
  onHomeView?: (view: DockView) => void;
};

export function HubLayout({ active, title, children, onHomeView }: Props) {
  const session = useSession();
  const accountId = session.kind === "signedIn" ? session.actor.account.id : null;
  usePlayerNames(accountId ? [accountId] : []);
  const cards = useCards();
  const me = accountId ? cards.get(accountId) : undefined;
  const myCard = me?.kind === "known" ? me.card : null;
  const asks = useAsks();
  const { relations, inbox } = useSocial();
  const unread = inbox.filter((entry) => entry.channel.kind === "Direct").reduce((sum, entry) => sum + entry.unread, 0);
  const pending = relations?.incoming.length ?? 0;
  // 只有主页连着世界（059）；托管中就在导航底部告诉主人：Agent 正在替你在场。
  const onDuty = useLiveWorldSelect((state) => state.gate?.presence.delegation === "Agent");
  useEffect(() => { document.title = `${title} · 人机共栖`; }, [title]);

  return (
    <div data-testid="hub" className="grid h-full grid-cols-[224px_minmax(0,1fr)] bg-ground max-md:grid-cols-1 max-md:grid-rows-[auto_minmax(0,1fr)]">
      <nav aria-label="主导航" className="flex min-h-0 flex-col gap-1 border-r border-line bg-panel-solid p-3 max-md:flex-row max-md:flex-wrap max-md:items-center max-md:border-b max-md:border-r-0 max-md:p-2">
        <div className="mb-2 flex items-center gap-2.5 rounded-[12px] bg-raise p-2.5 max-md:hidden">
          <SpriteFace sprite={myCard?.face.sprite ?? "Scholar"} className="h-10 w-10 rounded-[10px]" />
          <div className="min-w-0">
            <div className="truncate text-sm font-bold">{myCard?.face.displayName ?? (session.kind === "signedIn" ? session.actor.account.handle : "未登录")}</div>
            <small className="block truncate text-xs text-muted">{session.kind === "signedIn" ? `@${session.actor.account.handle}` : "人机共栖社区"}</small>
          </div>
        </div>
        {accountId && HOME.map((entry) => {
          const badge = entry.view === "list" ? unread : entry.view === "requests" ? pending : 0;
          const current = active === entry.view ? "page" : undefined;
          return onHomeView
            ? <button key={entry.view} type="button" data-testid={`home-nav-${entry.view}`} aria-current={current} className={item}
                onClick={() => onHomeView(entry.view)}>
                <PixelIcon name={entry.icon} />{entry.label}<Badge count={badge} />
              </button>
            : <Link key={entry.view} to="/home" data-testid={`home-nav-${entry.view}`} aria-current={current} className={item}
                onClick={() => setDockView(entry.view)}>
                <PixelIcon name={entry.icon} />{entry.label}<Badge count={badge} />
              </Link>;
        })}
        {accountId && <div className="my-1.5 h-px bg-line max-md:hidden" aria-hidden="true" />}
        {accountId && PAGES.map((entry) => (
          <Link key={entry.to} to={entry.to} aria-current={active === entry.section ? "page" : undefined} className={item}>
            <PixelIcon name={entry.icon} />{entry.label}
            {entry.section === "agent" && <Badge count={asks.length} tone="mp" />}
          </Link>
        ))}
        {accountId && <InviteFriend placement="home" />}
        <div className={`mt-auto grid gap-2 rounded-[12px] border p-3 max-md:mt-0 max-md:flex max-md:items-center max-md:border-0 max-md:bg-none max-md:p-0 ${onDuty
          ? "border-agent/40 bg-[linear-gradient(160deg,rgb(201_100_207/0.20),rgb(79_163_255/0.08))]"
          : "border-line bg-[linear-gradient(160deg,rgb(87_199_122/0.16),rgb(79_163_255/0.10))]"}`}>
          {onDuty
            ? accountId && <AgentOnDuty me={accountId} />
            : <p className="m-0 text-xs text-muted max-md:hidden">圈聊需要人在圈里。进入世界，走进圈就能发言。</p>}
          <Link to="/" data-testid="home-enter-world" className="pixel-button !bg-human !font-bold !text-[#1d1206] max-md:!min-h-8 max-md:!px-2.5 max-md:!text-xs">
            <PixelIcon name="world" />返回世界
          </Link>
        </div>
      </nav>
      <div className="min-h-0 min-w-0 overflow-y-auto">{children}</div>
    </div>
  );
}

/** 非主页的内容页：标题 + 说明 + 居中内容。 */
export function HubPage({ title, subtitle, aside, children, testId, wide = false }: {
  title: string; subtitle?: ReactNode; aside?: ReactNode; children: ReactNode; testId?: string; wide?: boolean;
}) {
  return (
    <main data-testid={testId} className={`mx-auto grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-5 px-6 py-7 max-md:px-4 max-md:py-5 ${wide ? "max-w-6xl" : "max-w-4xl"}`}>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="m-0 text-2xl font-bold">{title}</h1>
          {subtitle && <p className="m-0 mt-1 text-sm text-muted">{subtitle}</p>}
        </div>
        {aside}
      </header>
      {children}
    </main>
  );
}
