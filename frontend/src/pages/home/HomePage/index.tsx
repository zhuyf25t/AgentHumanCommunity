// 世界之外的「我的社交」主页 /home（README §18.14；M5.2 并入统一框架 HubLayout）。
// 消息、通讯录、请求复用聊天面板（page 形态，宽屏左右分栏）；我的 Agent、名片、用户列表在同一条导航里。
// 圈聊在这里只读（发言需要人在圈里），私聊与永久群照常聊天。059 之后本页以 ?view=home 连接 WS，也算浏览器在场。
import { useEffect } from "react";
import { Link, useLocation } from "react-router";
import { HubLayout } from "@/pages/hub/HubLayout";
import { ChatDock } from "@/pages/world/WorldPage/components/ChatDock";
import { useLoadAsks } from "@/pages/world/WorldPage/components/AskCards";
import { useConversation } from "@/pages/world/WorldPage/hooks/useConversation";
import { useLoadSession } from "@/pages/world/WorldPage/hooks/useLoadSession";
import { useLoadWorldInfo } from "@/pages/world/WorldPage/hooks/useLoadWorldInfo";
import { useRelaySync } from "@/pages/world/WorldPage/hooks/useRelaySync";
import { useWorldConnection } from "@/pages/world/WorldPage/hooks/useWorldConnection";
import { useSocialSync } from "@/pages/world/WorldPage/hooks/useSocialSync";
import { setChat } from "@/shared/stores/chatStore";
import { setDockView, showDockView, useDockView } from "@/shared/stores/dockViewStore";
import { useSession } from "@/shared/stores/sessionStore";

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

  // 会话历史与已读上报要求聊天处于展开状态（useConversation）；主页始终展开。
  useEffect(() => { setChat((state) => ({ ...state, expanded: true })); }, []);
  // 从别的页面直达某个会话（如用户列表上好友名片的「私聊」）：经路由 state 传入，
  // 因为离开上一页时 useSocialSync 会清空聊天状态。
  const location = useLocation();
  const openConversation = (location.state as { open?: unknown } | null)?.open;
  useEffect(() => {
    if (typeof openConversation !== "string") return;
    setChat((state) => ({ ...state, expanded: true, open: openConversation }));
    setDockView("list");
  }, [openConversation, location.key]);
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
    <HubLayout active={view} title="我的社交" onHomeView={showDockView}>
      <div data-testid="home-page" className="h-full">
        <ChatDock variant="page" accountId={accountId} conversation={conversation} refresh={refresh} />
      </div>
    </HubLayout>
  );
}
