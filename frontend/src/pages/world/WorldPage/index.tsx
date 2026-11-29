// 世界页总装图（README §11.1）。
import { useCallback, useState } from "react";
import { useLiveWorld } from "@/shared/stores/liveWorldStore";
import { useSession } from "@/shared/stores/sessionStore";
import { useWorldInfo } from "@/shared/stores/worldStore";
import { ActionBar } from "./components/ActionBar";
import { BigMapOverlay } from "./components/BigMapOverlay";
import { ChatDock } from "./components/ChatDock";
import { MinimapCorner } from "./components/MinimapCorner";
import { OccupiedNotice } from "./components/OccupiedNotice";
import { PlayerCardHud } from "./components/PlayerCardHud";
import { ChannelColumn, FriendColumn } from "./components/SideColumns";
import { WorldViewport } from "./components/WorldViewport";
import { minimapHeightPx } from "./functions/mapProjection";
import { closedBigMap, selectTile, toggleBigMap, zoomBigMap, type BigMapState } from "./functions/bigMapState";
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
  const send = useWorldConnection(session.kind === "signedIn" ? session.actor.account.id : null);
  const { localPos, connection, others } = useLiveWorld();
  const role = session.kind === "signedIn" && connection.kind === "live" ? connection.role : null;
  const occupied = role === "Occupied";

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
        <FriendColumn />
        <MinimapCorner grid={terrain.grid} map={map} you={tile} onOpen={toggle} />
        <ChannelColumn top={minimapHeight + 60} />
        <ActionBar onOpenBigMap={toggle} />
        <ChatDock />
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
