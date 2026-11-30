// 世界页总装图（README §11.1）。
import { useCallback, useMemo, useState } from "react";
import { useLiveWorld } from "@/shared/stores/liveWorldStore";
import { useSession } from "@/shared/stores/sessionStore";
import { useSocial } from "@/shared/stores/socialStore";
import { useWorldInfo } from "@/shared/stores/worldStore";
import { ActionBar } from "./components/ActionBar";
import { BigMapOverlay } from "./components/BigMapOverlay";
import { CircleBanner } from "./components/CircleBanner";
import { ChatDock } from "./components/ChatDock";
import { InvitationPrompts } from "./components/InvitationPrompts";
import { MinimapCorner } from "./components/MinimapCorner";
import { OccupiedNotice } from "./components/OccupiedNotice";
import { PlayerCardHud } from "./components/PlayerCardHud";
import { ChannelColumn, FriendColumn } from "./components/SideColumns";
import { WorldViewport } from "./components/WorldViewport";
import { minimapHeightPx } from "./functions/mapProjection";
import { closedBigMap, selectTile, toggleBigMap, zoomBigMap, type BigMapState } from "./functions/bigMapState";
import { nearbyPlayers } from "./functions/social";
import { useConversation } from "./hooks/useConversation";
import { useNearbyCircles } from "./hooks/useNearbyCircles";
import { useSocialSync } from "./hooks/useSocialSync";
import { useBigMapHotkey } from "./hooks/useBigMapHotkey";
import { useLoadSession } from "./hooks/useLoadSession";
import { useLoadWorldInfo } from "./hooks/useLoadWorldInfo";
import { usePilotMovement } from "./hooks/usePilotMovement";
import { useTerrainGrid } from "./hooks/useTerrainGrid";
import { useWorldConnection } from "./hooks/useWorldConnection";

export default function WorldPage() {
  const load = useLoadWorldInfo();
  useLoadSession();
  const worldInfo = useWorldInfo();
  const session = useSession();
  const accountId = session.kind === "signedIn" ? session.actor.account.id : null;
  const send = useWorldConnection(accountId);
  const { localPos, connection, others } = useLiveWorld();
  const refreshSocial = useSocialSync(accountId);
  const refreshNearby = useNearbyCircles(accountId, connection.kind === "live");
  const refresh = useCallback(() => {
    refreshSocial();
    refreshNearby();
  }, [refreshSocial, refreshNearby]);
  const conversation = useConversation(accountId, refresh);
  const { relations } = useSocial();
  const role = session.kind === "signedIn" && connection.kind === "live" ? connection.role : null;
  const occupied = role === "Occupied";
  const blocked = useMemo(() => new Set(relations?.blocked ?? []), [relations?.blocked]);
  const radius = worldInfo?.rules.interactRadius;
  const nearby = useMemo(
    () => localPos && radius !== undefined ? nearbyPlayers(localPos, others.values(), radius, blocked) : [],
    [localPos, others, radius, blocked],
  );

  const [bigMap, setBigMap] = useState<BigMapState>(closedBigMap);
  const toggle = useCallback(() => setBigMap(toggleBigMap), []);
  const close = useCallback(() => setBigMap(closedBigMap), []);
  useBigMapHotkey(toggle, close, !occupied);

  const map = worldInfo?.map ?? null;
  const terrain = useTerrainGrid(map);
  const spawn = map?.spawn;
  const pos = localPos ?? (spawn ? { x: spawn.x + 0.5, y: spawn.y + 0.5 } : null);
  const tile = pos && { x: Math.floor(pos.x), y: Math.floor(pos.y) };
  const minimapHeight = minimapHeightPx(map);
  usePilotMovement(terrain.grid, worldInfo?.rules ?? null, role === "Pilot", bigMap.kind === "open", send);

  return (
    <div data-testid="world-page" className="relative h-full w-full overflow-hidden">
      <div inert={occupied}>
        <WorldViewport load={load} grid={terrain.grid} error={terrain.error} you={pos} others={others} connection={connection} />
        <PlayerCardHud session={session} rules={worldInfo?.rules ?? null} />
        <FriendColumn refresh={refresh} />
        <MinimapCorner grid={terrain.grid} map={map} you={tile} onOpen={toggle} />
        <ChannelColumn top={minimapHeight + 60} refresh={refresh} />
        <ActionBar onOpenBigMap={toggle} signedIn={accountId !== null} role={role}
          inWorld={connection.kind === "live" && localPos !== null} nearby={nearby} refresh={refresh} />
        <div className="pointer-events-none absolute left-1/2 top-12 z-10 grid w-72 max-w-[90%] -translate-x-1/2 gap-2">
          <InvitationPrompts refresh={refresh} />
          <CircleBanner refresh={refresh} />
        </div>
        <ChatDock accountId={accountId} conversation={conversation} />
        {bigMap.kind === "open" && worldInfo && (
          <BigMapOverlay
            grid={terrain.grid}
            map={worldInfo.map}
            rules={worldInfo.rules}
            you={tile}
            zoom={bigMap.zoom}
            selected={bigMap.selected}
            onSelect={(next) => setBigMap((state) => selectTile(state, next))}
            onWheel={(deltaY) => setBigMap((state) => zoomBigMap(state, deltaY))}
            onClose={close}
          />
        )}
      </div>
      {occupied && <OccupiedNotice onTakeOver={() => send({ kind: "TakeOver" })} />}
    </div>
  );
}
