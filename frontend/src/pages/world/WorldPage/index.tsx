import { tileCenter } from "@/shared/map/camera";
// 世界页总装图（README §11.1）。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AgentGateSchema, DelegationRequestSchema, type AgentGate, type AvatarView } from "@/infrastructure/contract";
import type { Pos } from "@/shared/map/camera";
import { sendJson } from "@/infrastructure/httpClient";
import type { CommandState } from "@/shared/commandState";
import { getLiveWorldSnap, setLiveWorld, useLiveWorld } from "@/shared/stores/liveWorldStore";
import { getSessionSnap, useSession } from "@/shared/stores/sessionStore";
import { useSocial } from "@/shared/stores/socialStore";
import { useWorldInfo } from "@/shared/stores/worldStore";
import { ActionBar } from "./components/ActionBar";
import { BigMapOverlay } from "./components/BigMapOverlay";
import { CircleBanner } from "./components/CircleBanner";
import { ChatDock, DOCK_WIDTH_PX } from "./components/ChatDock";
import { useLoadAsks } from "./components/AskCards";
import { PlayerPopover } from "./components/PlayerPopover";
import { useChat } from "@/shared/stores/chatStore";
import { isPhone, useMediaQuery, WIDE } from "@/shared/useMediaQuery";
import { GateBanner } from "./components/GateBanner";
import { InvitationPrompts } from "./components/InvitationPrompts";
import { MinimapCorner } from "./components/MinimapCorner";
import { OccupiedNotice } from "./components/OccupiedNotice";
import { PlayerCardHud } from "./components/PlayerCardHud";
import { WorldViewport } from "./components/WorldViewport";
import { minimapHeightPx } from "./functions/mapProjection";
import { closedBigMap, PHONE_MAP_ZOOM, selectTile, setBigMapZoom, toggleBigMap, type BigMapState } from "./functions/bigMapState";
import { agentAwayFromWorld, delegationView, nextDelegation } from "./functions/delegation";
import { nearbyPlayers } from "./functions/social";
import { useConversation } from "./hooks/useConversation";
import { useNearbyCircles } from "./hooks/useNearbyCircles";
import { useRelaySync } from "./hooks/useRelaySync";
import { useSocialSync } from "./hooks/useSocialSync";
import { useBigMapHotkey } from "./hooks/useBigMapHotkey";
import { useLoadSession } from "./hooks/useLoadSession";
import { useLoadWorldInfo } from "./hooks/useLoadWorldInfo";
import { usePilotMovement } from "./hooks/usePilotMovement";
import { useTerrainGrid } from "./hooks/useTerrainGrid";
import { useWorldConnection } from "./hooks/useWorldConnection";

/** M6.2「我来走」：临时接管后停手这么久（毫秒）自动交还 Agent。 */
const TAKEOVER_IDLE_MS = 20_000;

export default function WorldPage() {
  useLayoutEffect(() => {
    const root = document.documentElement.style;
    const body = document.body.style;
    const rootOverflow = root.overflow;
    const bodyOverflow = body.overflow;
    root.overflow = "hidden";
    body.overflow = "hidden";
    return () => {
      root.overflow = rootOverflow;
      body.overflow = bodyOverflow;
    };
  }, []);
  const load = useLoadWorldInfo();
  useLoadSession();
  const worldInfo = useWorldInfo();
  const session = useSession();
  const accountId = session.kind === "signedIn" ? session.actor.account.id : null;
  const { localPos, connection, others, gate, self } = useLiveWorld();
  const delegation = useMemo(() => delegationView(gate), [gate]);   // 稳定引用：子组件 memo 生效（065 r3）
  const mode = delegation?.delegation ?? "Human";
  const away = agentAwayFromWorld(delegation, self !== null);
  const refreshSocial = useSocialSync(accountId);
  const refreshNearby = useNearbyCircles(accountId, connection.kind === "live", self?.avatar.tile ?? null);
  const onRelay = useRelaySync(accountId, { social: refreshSocial, nearby: refreshNearby });
  const send = useWorldConnection(accountId, onRelay);
  const refresh = useCallback(() => {
    refreshSocial();
    refreshNearby();
  }, [refreshSocial, refreshNearby]);
  const conversation = useConversation(accountId, refreshSocial);
  const { refreshHistory } = conversation;
  useEffect(() => {
    if (accountId === null || connection.kind !== "live") return;
    refreshSocial();
    refreshHistory();
  }, [accountId, connection.kind, refreshSocial, refreshHistory]);
  const { relations } = useSocial();
  useLoadAsks(accountId);
  const [picked, setPicked] = useState<{ id: string; at: { x: number; y: number } } | null>(null);
  const closePicked = useCallback(() => setPicked(null), []);
  const chatState = useChat();
  const wide = useMediaQuery(WIDE);
  // 宽屏：世界区给聊天面板让位；窄屏（手机）：聊天面板整屏盖在世界上，世界区不缩。
  const dockOpen = accountId !== null && chatState.expanded && wide;
  const role = session.kind === "signedIn" && connection.kind === "live" ? connection.role : null;
  const occupied = role === "Occupied";
  let avatar: AvatarView | null = away ? null : self?.avatar ?? null;
  if (mode === "Agent" && avatar?.controller.kind !== "Agent") avatar = null;
  // 回到 Pilot 或 Occupied 已确认人类操控。在线切回时不一定会立即再发 Status。
  if (mode === "Human" && (role === "Pilot" || occupied) && avatar?.controller.kind === "Agent") {
    avatar = { ...avatar, controller: { kind: "Human" } };
  }
  const switching = useRef(false);
  const [delegationCommand, setDelegationCommand] = useState<CommandState<AgentGate>>({ kind: "idle" });

  const blocked = useMemo(() => new Set(relations?.blocked ?? []), [relations?.blocked]);
  const radius = worldInfo?.rules.interactRadius;
  const nearby = useMemo(
    () => self && radius !== undefined ? nearbyPlayers(self.avatar.tile, others.values(), radius, blocked) : [],
    [self, others, radius, blocked],
  );

  const [bigMap, setBigMap] = useState<BigMapState>(closedBigMap);
  const toggle = useCallback(() => setBigMap((s) => toggleBigMap(s, isPhone() ? PHONE_MAP_ZOOM : undefined)), []);
  const close = useCallback(() => setBigMap(closedBigMap), []);
  useBigMapHotkey(toggle, close, !occupied);

  const map = worldInfo?.map ?? null;
  const terrain = useTerrainGrid(map);
  const currentPos = role === "Monitor" || mode === "Agent" ? self ? tileCenter(self.avatar.tile) : localPos : localPos;
  const lastPosition = useRef<{ accountId: string; pos: Pos } | null>(null);
  useLayoutEffect(() => {
    if (accountId === null) lastPosition.current = null;
    else if (currentPos) lastPosition.current = { accountId, pos: currentPos };
  }, [accountId, currentPos]);
  const lastPos = lastPosition.current?.accountId === accountId ? lastPosition.current.pos : null;
  const spawn = map?.spawn;
  const pos = currentPos ?? lastPos ?? (spawn ? { x: spawn.x + 0.5, y: spawn.y + 0.5 } : null);
  const tile = pos && { x: Math.floor(pos.x), y: Math.floor(pos.y) };
  const minimapHeight = minimapHeightPx(map);
  usePilotMovement(terrain.grid, worldInfo?.rules ?? null, role === "Pilot" && mode === "Human", bigMap.kind === "open", send);

  // M6.2「我来走」：托管期间临时接管身体；停手 TAKEOVER_IDLE_MS 后自动交还 Agent。
  const [takeoverUntil, setTakeoverUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const toggleRef = useRef<(target?: "Human" | "Agent") => Promise<boolean>>(async () => false);
  const onToggleDelegation = useCallback(() => { setTakeoverUntil(null); void toggleRef.current(); }, []);
  const onTakeover = useCallback(() => {
    void toggleRef.current("Human").then(ok => { if (ok) setTakeoverUntil(Date.now() + TAKEOVER_IDLE_MS); });
  }, []);
  toggleRef.current = toggleDelegation;
  useEffect(() => {
    if (takeoverUntil === null) return;
    const extend = () => setTakeoverUntil(current => current === null ? null : Date.now() + TAKEOVER_IDLE_MS);
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    window.addEventListener("keydown", extend);
    window.addEventListener("pointerdown", extend);
    return () => {
      window.clearInterval(tick);
      window.removeEventListener("keydown", extend);
      window.removeEventListener("pointerdown", extend);
    };
  }, [takeoverUntil === null]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (takeoverUntil === null) return;
    if (mode === "Agent" && !switching.current && now - (takeoverUntil - TAKEOVER_IDLE_MS) > 3000) setTakeoverUntil(null);
    else if (now >= takeoverUntil) {
      setTakeoverUntil(null);
      void toggleRef.current("Agent");
    }
  }, [now, takeoverUntil, mode]);
  const takeoverLeftSec = takeoverUntil === null || mode !== "Human" ? null : Math.max(0, Math.ceil((takeoverUntil - now) / 1000));

  async function toggleDelegation(target?: "Human" | "Agent"): Promise<boolean> {
    const owner = getSessionSnap();
    const before = getLiveWorldSnap();
    const view = delegationView(before.gate);
    if (owner.kind !== "signedIn" || owner.actor.account.id !== accountId || before.connection.kind !== "live" || !view || switching.current) return false;
    if (target !== undefined && view.delegation === target) return true;

    const body = DelegationRequestSchema.parse({ delegation: target ?? nextDelegation(view) });
    switching.current = true;
    setDelegationCommand({ kind: "submitting" });
    const result = await sendJson("POST", "/api/v1/world/delegation", body, AgentGateSchema);
    switching.current = false;
    const current = getSessionSnap();
    if (current.kind !== "signedIn" || current.actor.account.id !== accountId) {
      setDelegationCommand({ kind: "idle" });
      return false;
    }
    if (result.kind === "succeeded") {
      // 若连接已收到新的闸门快照，保留它，避免较晚返回的 HTTP 响应盖住其他标签页的切换。
      setLiveWorld(state => state.gate === before.gate ? { ...state, gate: result.result } : state);
    }
    setDelegationCommand(result);
    return result.kind === "succeeded";
  }

  return (
    <div data-testid="world-page" className="relative h-full w-full overflow-hidden bg-ground">
      <div inert={occupied}>
        {/* 世界区：聊天面板展开时让出右侧 DOCK_WIDTH_PX（README §18.11）；画布、HUD、浮层都以它为参照。 */}
        <div className="@container absolute inset-y-0 left-0" style={{ right: dockOpen ? DOCK_WIDTH_PX : 0 }}>
        <WorldViewport load={load} grid={terrain.grid} error={terrain.error} you={pos} self={avatar} previewSelf={mode === "Human"}
          others={others} hpMax={worldInfo?.rules.hpMax ?? 0} connection={connection} monitorAway={role === "Monitor" && away}
          onPickAvatar={accountId ? (id, at) => setPicked({ id, at }) : undefined} />
        {picked && (
          <PlayerPopover key={picked.id} accountId={picked.id} at={picked.at} avatar={others.get(picked.id)}
            selfTile={self?.avatar.tile ?? null} onClose={closePicked} />
        )}
        <PlayerCardHud session={session} rules={worldInfo?.rules ?? null} delegation={mode} controller={avatar?.controller ?? null}
          cooldownUntil={self?.socialCooldownUntil ?? null} />
        <MinimapCorner grid={terrain.grid} map={map} you={tile} onOpen={toggle} signedIn={accountId !== null} />
        <ActionBar onOpenBigMap={toggle} signedIn={accountId !== null} role={role}
          inWorld={connection.kind === "live" && localPos !== null} nearby={nearby} refresh={refresh}
          delegation={delegation} delegationCommand={delegationCommand} onToggleDelegation={onToggleDelegation}
          onTakeover={onTakeover} takeoverLeftSec={takeoverLeftSec} />
        {/* 通知与提示：居中一列 288px，夹在左上玩家卡片（280px）和右上小地图（约 208px）之间。
            手机（窗口不到 640px，竖屏够高）放在 HUD 下方（065 r1）。
            电脑上按世界区宽度判断（r26：窄窗口里展开聊天面板时世界区会变窄）：不到 864px 放不下，
            贴到底部动作栏上方，别盖住画面中央的自己。 */}
        <div className="pointer-events-none absolute left-1/2 top-12 z-10 grid w-72 max-w-[90%] -translate-x-1/2 gap-2
          max-[640px]:top-[196px] max-[640px]:w-[calc(100%-24px)] min-[641px]:@max-[864px]:top-auto min-[641px]:@max-[864px]:bottom-[108px]">
          <GateBanner view={delegation} />
          <InvitationPrompts refresh={refresh} />
          <CircleBanner refresh={refresh} />
        </div>
        </div>
        <ChatDock accountId={accountId} conversation={conversation} refresh={refresh} />
        {bigMap.kind === "open" && worldInfo && (
          <BigMapOverlay
            grid={terrain.grid}
            map={worldInfo.map}
            rules={worldInfo.rules}
            you={tile}
            zoom={bigMap.zoom}
            selected={bigMap.selected}
            onSelect={(next) => setBigMap((state) => selectTile(state, next))}
            onZoom={(zoom) => setBigMap((state) => setBigMapZoom(state, zoom))}
            onClose={close}
          />
        )}
      </div>
      {occupied && <OccupiedNotice onTakeOver={() => send({ kind: "TakeOver" })} />}
    </div>
  );
}
