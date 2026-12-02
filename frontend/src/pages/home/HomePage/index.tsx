// 世界之外的「我的社交」主页 /home（README §18.14，原型 frontend/prototype/hub.html）。
// 左侧导航 + 右侧内容：消息、通讯录、请求复用聊天面板（page 形态）；我的 Agent、名片、用户列表链接到各自页面。
// 圈聊在这里只读（发言需要人在圈里），私聊与永久群照常聊天。059 之后本页以 ?view=home 连接 WS，也算浏览器在场。
import { useEffect } from "react";
import { Link } from "react-router";
import { InviteFriend } from "@/shared/InviteFriend";
import { SpriteFace } from "@/shared/SpriteFace";
import { ChatDock } from "@/pages/world/WorldPage/components/ChatDock";
import { useLoadAsks } from "@/pages/world/WorldPage/components/AskCards";
import { useConversation } from "@/pages/world/WorldPage/hooks/useConversation";
import { useLoadSession } from "@/pages/world/WorldPage/hooks/useLoadSession";
import { useLoadWorldInfo } from "@/pages/world/WorldPage/hooks/useLoadWorldInfo";
import { usePlayerNames } from "@/pages/world/WorldPage/hooks/usePlayerNames";
import { useRelaySync } from "@/pages/world/WorldPage/hooks/useRelaySync";
import { useWorldConnection } from "@/pages/world/WorldPage/hooks/useWorldConnection";
import { useSocialSync } from "@/pages/world/WorldPage/hooks/useSocialSync";
import { useAsks } from "@/shared/stores/askStore";
import { useCards } from "@/shared/stores/cardStore";
import { setChat } from "@/shared/stores/chatStore";
import { setDockView, useDockView, type DockView } from "@/shared/stores/dockViewStore";
import { useSession } from "@/shared/stores/sessionStore";
import { useSocial } from "@/shared/stores/socialStore";

const NAV: ReadonlyArray<{ view: DockView; label: string; icon: string }> = [
  { view: "list", label: "消息", icon: "✉" },
  { view: "contacts", label: "通讯录", icon: "☺" },
  { view: "requests", label: "请求", icon: "!" },
];
const LINKS: ReadonlyArray<{ to: string; label: string; icon: string }> = [
  { to: "/me/agent", label: "我的 Agent", icon: "A" },
  { to: "/me/card", label: "我的名片", icon: "#" },
  { to: "/people", label: "用户列表", icon: "@" },
];

const Face = SpriteFace;
const noNearby = () => {};   // 主页没有附近的圈

export default function HomePage() {
  useLoadSession();
  useLoadWorldInfo();
  const session = useSession();
  const accountId = session.kind === "signedIn" ? session.actor.account.id : null;
  const refresh = useSocialSync(accountId);
  // 059：主页以 ?view=home 连接 WS——计入浏览器在场（Agent 闸门），永远是 Monitor；社交与聊天事件照常实时到达。
  const onRelay = useRelaySync(accountId, { social: refresh, nearby: noNearby });
  useWorldConnection(accountId, onRelay, "home");
  const conversation = useConversation(accountId, refresh);
  useLoadAsks(accountId);
  const view = useDockView();
  const asks = useAsks();
  const { relations, inbox } = useSocial();
  const cards = useCards();
  usePlayerNames(accountId ? [accountId] : []);
  const me = accountId ? cards.get(accountId) : undefined;
  const myCard = me?.kind === "known" ? me.card : null;
  const unread = inbox.filter((entry) => entry.channel.kind === "Direct").reduce((sum, entry) => sum + entry.unread, 0);
  const pending = relations?.incoming.length ?? 0;

  // 会话历史与已读上报要求聊天处于展开状态（useConversation）；主页始终展开。
  useEffect(() => {
    setChat((state) => ({ ...state, expanded: true }));
    document.title = "我的社交 · 人机共栖";
  }, []);
  useEffect(() => { if (accountId !== null) refresh(); }, [accountId, refresh]);

  if (session.kind === "anonymous") {
    return (
      <main className="grid h-full place-items-center bg-ground p-6 text-center">
        <div className="pixel-panel grid max-w-sm gap-3 p-6">
          <h1 className="m-0 text-lg font-bold">先登录，再来看看你的社交</h1>
          <Link to="/login" className="pixel-button !bg-human !font-bold !text-[#1d1206]">登录</Link>
        </div>
      </main>
    );
  }

  return (
    <div data-testid="home-page" className="grid h-full grid-cols-[216px_minmax(0,1fr)] bg-ground max-[760px]:grid-cols-1 max-[760px]:grid-rows-[auto_minmax(0,1fr)]">
      <nav aria-label="主导航" className="flex min-h-0 flex-col gap-1 border-r border-line bg-panel-solid p-3 max-[760px]:flex-row max-[760px]:overflow-x-auto max-[760px]:border-b max-[760px]:border-r-0">
        <div className="mb-2 flex items-center gap-2.5 rounded-[12px] bg-raise p-2.5 max-[760px]:hidden">
          <Face sprite={myCard?.face.sprite ?? "Scholar"} />
          <div className="min-w-0">
            <div className="truncate text-sm font-bold">{myCard?.face.displayName ?? "…"}</div>
            <small className="block truncate text-xs text-muted">@{myCard?.handle ?? (session.kind === "signedIn" ? session.actor.account.handle : "")}</small>
          </div>
        </div>
        {NAV.map((item) => {
          const badge = item.view === "list" ? unread : item.view === "requests" ? pending : 0;
          return (
            <button key={item.view} type="button" data-testid={`home-nav-${item.view}`} aria-pressed={view === item.view}
              onClick={() => setDockView(item.view)}
              className="flex h-9 shrink-0 items-center gap-2.5 rounded-[9px] px-2.5 text-left text-sm text-muted hover:bg-raise hover:text-text aria-pressed:bg-raise aria-pressed:text-text aria-pressed:shadow-[inset_2px_0_0_var(--color-human)]">
              <span className="w-4 text-center font-[family-name:var(--font-hud)] text-xs">{item.icon}</span>{item.label}
              {badge > 0 && <span className="ml-auto rounded-full bg-hp px-1.5 text-[10px] leading-[18px] text-white">{badge}</span>}
            </button>
          );
        })}
        {LINKS.map((item) => (
          <Link key={item.to} to={item.to} className="flex h-9 shrink-0 items-center gap-2.5 rounded-[9px] px-2.5 text-sm text-muted hover:bg-raise hover:text-text">
            <span className="w-4 text-center font-[family-name:var(--font-hud)] text-xs">{item.icon}</span>{item.label}
            {item.to === "/me/agent" && asks.length > 0 && <span className="ml-auto rounded-full bg-mp-new px-1.5 text-[10px] leading-[18px] text-ground">{asks.length}</span>}
          </Link>
        ))}
        <InviteFriend placement="home" />
        <div className="mt-auto grid gap-2 rounded-[12px] border border-line bg-[linear-gradient(160deg,rgb(87_199_122/0.18),rgb(79_163_255/0.12))] p-3 max-[760px]:mt-0 max-[760px]:border-0 max-[760px]:bg-none max-[760px]:p-0">
          <p className="m-0 text-xs text-muted max-[760px]:hidden">圈聊需要人在圈里。进入世界，走进圈就能发言。</p>
          <Link to="/" data-testid="home-enter-world" className="pixel-button !bg-human !font-bold !text-[#1d1206]">进入世界 →</Link>
        </div>
      </nav>
      <main className="min-h-0 min-w-0">
        <ChatDock variant="page" accountId={accountId} conversation={conversation} refresh={refresh} />
      </main>
    </div>
  );
}
