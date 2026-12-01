import { visibleTiles } from "@/shared/map/vision";
import { terrainAt, walkableTerrain } from "@/shared/map/tiledMap";
import { MoveTicketSchema, type Tile } from "@/infrastructure/contract";
import { sendJson } from "@/infrastructure/httpClient";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AvatarView, Circle, WorldInfo } from "@/infrastructure/contract";
import type { Pos } from "@/shared/map/camera";
import { WorldRenderer, type CircleShape } from "@/infrastructure/pixi/WorldRenderer";
import type { CommandState } from "@/shared/commandState";
import type { TerrainGrid } from "@/shared/map/tiledMap";
import type { ConnectionState } from "@/shared/stores/liveWorldStore";
import { useCircles } from "@/shared/stores/circleStore";
import { palette } from "@/shared/theme";
import { circleCenter, circleStyle, phaseLabel } from "../functions/circles";
import { avatarLook } from "../functions/delegation";

type Props = {
  load: CommandState<WorldInfo>;
  grid: TerrainGrid | null;
  error: string | null;
  you: Pos | null;
  self: AvatarView | null;
  previewSelf: boolean;
  others: ReadonlyMap<string, AvatarView>;
  hpMax: number;
  connection: ConnectionState;
  monitorAway: boolean;
};

function statusText(load: CommandState<WorldInfo>): string {
  switch (load.kind) {
    case "idle":
    case "submitting":
      return "正在读取世界信息…";
    case "succeeded":
      return `地图 ${load.result.map.width}×${load.result.map.height} 格 · 版本 ${load.result.map.version}`;
    case "failed":
      return load.failure.kind === "command" ? `世界信息读取失败：${load.failure.error.kind}` : `世界信息读取失败：${load.failure.message}`;
  }
}

function MapError({ reason }: { reason: string }) {
  return (
    <p data-testid="map-error" role="alert" className="pixel-panel absolute left-1/2 top-1/2 max-w-lg -translate-x-1/2 -translate-y-1/2 px-3 py-2 text-sm">
      {reason}
    </p>
  );
}

type TerrainProps = Pick<Props, "self" | "previewSelf" | "others" | "hpMax"> & {
  grid: TerrainGrid;
  you: Pos;
  circleRadius: number | null;
  visionRadius: number;
  canWalk: boolean;
};
type VisibleCircle = CircleShape & Pick<Circle, "phase" | "name">;

function TerrainView({ grid, you, self, previewSelf, others, hpMax, circleRadius, visionRadius, canWalk }: TerrainProps) {
  const { nearby } = useCircles();
  const x = self?.tile.x ?? Math.floor(you.x);
  const y = self?.tile.y ?? Math.floor(you.y);
  const seen = useMemo(() => visibleTiles(grid, { x, y }, visionRadius), [grid, x, y, visionRadius]);
  const avatars = useMemo(() => Array.from(others.values()).filter(a => seen.has(`${a.tile.x},${a.tile.y}`)), [others, seen]);
  const look = self && avatarLook(self.controller, hpMax);
  const playerColor = look?.color ?? (previewSelf ? palette.human : null);
  const playerHpRatio = look?.hpRatio ?? null;
  const circles = useMemo((): VisibleCircle[] => {
    if (circleRadius === null) return [];
    return nearby.flatMap((circle) => {
      const style = circleStyle(circle.phase);
      if (!style || !seen.has(`${circle.center.x},${circle.center.y}`)) return [];
      const { x, y } = circleCenter(circle);
      return [{ id: circle.id, cx: x, cy: y, radius: circleRadius, style, name: circle.name, phase: circle.phase }];
    });
  }, [nearby, circleRadius, seen]);
  const host = useRef<HTMLDivElement>(null);
  const [renderer, setRenderer] = useState<WorldRenderer | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const lifetime = new AbortController();
    let active: WorldRenderer | null = null;
    void WorldRenderer.create(element, lifetime.signal).then((created) => {
      if (lifetime.signal.aborted) created.destroy();
      else {
        active = created;
        setRenderer(created);
      }
    }).catch((cause: unknown) => {
      if (!lifetime.signal.aborted) setRenderError(`无法创建世界画布：${String(cause)}`);
    });
    return () => {
      lifetime.abort();
      active?.destroy();
    };
  }, []);

  useEffect(() => {
    if (!renderer) return;
    try {
      renderer.setTerrain(grid);
      setRenderError(null);
    } catch (cause) {
      setRenderError(`无法绘制地图：${String(cause)}`);
    }
  }, [renderer, grid]);

  useEffect(() => {
    renderer?.setCamera(you, playerColor, playerHpRatio);
  }, [renderer, you, playerColor, playerHpRatio]);

  useEffect(() => { renderer?.setVision(grid, seen); }, [renderer, grid, seen]);

  async function moveTo(tile: Tile) {
    if (!canWalk || !renderer) return;
    const terrain = terrainAt(grid, tile);
    if (!seen.has(`${tile.x},${tile.y}`) || !terrain || !walkableTerrain[terrain] ||
        avatars.some(avatar => avatar.tile.x === tile.x && avatar.tile.y === tile.y)) {
      renderer.flashRejected(tile);
      return;
    }
    const result = await sendJson("POST", "/api/v1/world/move-to", { target: tile }, MoveTicketSchema);
    if (result.kind === "failed" && host.current?.isConnected) renderer.flashRejected(tile);
  }

  useEffect(() => {
    renderer?.setAvatars(avatars, hpMax);
  }, [renderer, avatars, hpMax]);

  useEffect(() => {
    renderer?.setCircles(circles);
  }, [renderer, circles]);

  return (
    <>
      <div ref={host} className="absolute inset-0" onClick={event => {
        const tile = renderer?.tileAt(event.clientX, event.clientY);
        if (tile) void moveTo(tile);
      }} />
      <ul data-testid="visible-circles" className="sr-only" aria-label="视野内的圈">
        {renderer && !renderError && circles.map(({ id, name, phase }) => (
          <li key={id} data-testid="visible-circle" data-circle={id} data-phase={phase.kind}
            data-openness={phase.kind === "Settled" ? phase.openness : ""}>
            {name} · {phaseLabel(phase, Date.now())}
          </li>
        ))}
      </ul>
      <ul data-testid="visible-avatars" className="sr-only" aria-label="视野内的角色">
        {renderer && !renderError && (self ? [self, ...avatars] : avatars).map(({ accountId, controller }) => {
          const own = accountId === self?.accountId;
          return (
            <li key={accountId} data-testid="visible-avatar" data-account={accountId}
              data-controller={controller.kind} data-hp={controller.kind === "Agent" ? controller.hp : ""}
              data-self={own}>
              {own ? "你" : accountId} · {controller.kind === "Agent" ? `Agent · HP ${controller.hp}` : "人类"}
            </li>
          );
        })}
      </ul>
      {renderError !== null && <MapError reason={renderError} />}
    </>
  );
}

export function WorldViewport({ load, grid, error, you, self, previewSelf, others, hpMax, connection, monitorAway }: Props) {
  return (
    <main data-testid="world-viewport" className="absolute inset-0 bg-paper-deep">
      {error !== null
        ? <MapError reason={error} />
        : grid && you && <TerrainView grid={grid} you={you} self={self} previewSelf={previewSelf} others={others} hpMax={hpMax}
            canWalk={connection.kind === "live" && connection.role === "Pilot" && self?.controller.kind === "Human"}
            visionRadius={load.kind === "succeeded" ? load.result.rules.visionRadius : 0}
            circleRadius={load.kind === "succeeded" ? load.result.rules.circleRadius : null} />}
      <p data-testid="world-status" className="pixel-panel absolute bottom-24 left-1/2 -translate-x-1/2 px-2 py-1 text-xs">
        {statusText(load)}
        {monitorAway && <>{" · "}<span data-testid="monitor-away">角色不在世界中</span></>}
        {connection.kind !== "idle" && (
          <>
            {" · "}<span data-testid="connection-state">{connection.kind === "live" ? "已连接" : connection.kind === "lost" ? "重连中" : "连接中"}</span>
            {" · "}<span data-testid="nearby-count">附近 {others.size} 人</span>
          </>
        )}
      </p>
    </main>
  );
}
