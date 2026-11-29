// 世界页总装图（README §11.1）：只负责把零件拼起来，不写具体细节。
import { useCallback, useState } from "react";
import { useSession } from "@/shared/stores/sessionStore";
import { useWorldInfo } from "@/shared/stores/worldStore";
import { ActionBar } from "./components/ActionBar";
import { BigMapOverlay } from "./components/BigMapOverlay";
import { ChatDock } from "./components/ChatDock";
import { MinimapCorner } from "./components/MinimapCorner";
import { PlayerCardHud } from "./components/PlayerCardHud";
import { ChannelColumn, FriendColumn } from "./components/SideColumns";
import { WorldViewport } from "./components/WorldViewport";
import { minimapHeightPx } from "./functions/mapProjection";
import { closedBigMap, selectTile, toggleBigMap, zoomBigMap, type BigMapState } from "./functions/bigMapState";
import { useBigMapHotkey } from "./hooks/useBigMapHotkey";
import { useLoadSession } from "./hooks/useLoadSession";
import { useTerrainGrid } from "./hooks/useTerrainGrid";
import { useLoadWorldInfo } from "./hooks/useLoadWorldInfo";

export default function WorldPage() {
  const load = useLoadWorldInfo();
  useLoadSession();
  const worldInfo = useWorldInfo();
  const session = useSession();
  const [bigMap, setBigMap] = useState<BigMapState>(closedBigMap);

  const toggle = useCallback(() => setBigMap(toggleBigMap), []);
  const close = useCallback(() => setBigMap(closedBigMap), []);
  useBigMapHotkey(toggle, close);

  const map = worldInfo?.map ?? null;
  const terrain = useTerrainGrid(map);
  // 接入实时角色位置之前，使用服务端的出生点。
  const you = map?.spawn ?? null;
  const minimapHeight = minimapHeightPx(map);

  return (
    <div data-testid="world-page" className="relative h-full w-full overflow-hidden">
      <WorldViewport load={load} grid={terrain.grid} error={terrain.error} you={you} />
      <PlayerCardHud session={session} rules={worldInfo?.rules ?? null} />
      <FriendColumn />
      <MinimapCorner grid={terrain.grid} map={map} you={you} onOpen={toggle} />
      <ChannelColumn top={minimapHeight + 60} />
      <ActionBar onOpenBigMap={toggle} />
      <ChatDock />
      {bigMap.kind === "open" && map !== null && (
        <BigMapOverlay
          grid={terrain.grid}
          map={map}
          you={you}
          zoom={bigMap.zoom}
          selected={bigMap.selected}
          onSelect={(tile) => setBigMap((state) => selectTile(state, tile))}
          onWheel={(deltaY) => setBigMap((state) => zoomBigMap(state, deltaY))}
          onClose={close}
        />
      )}
    </div>
  );
}
