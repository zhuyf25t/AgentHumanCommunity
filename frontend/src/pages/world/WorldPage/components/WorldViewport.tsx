import { useEffect, useRef, useState } from "react";
import type { AvatarView, Pos, WorldInfo } from "@/infrastructure/contract";
import { WorldRenderer } from "@/infrastructure/pixi/WorldRenderer";
import type { CommandState } from "@/shared/commandState";
import type { TerrainGrid } from "@/shared/map/tiledMap";
import type { ConnectionState } from "@/shared/stores/liveWorldStore";

type Props = {
  load: CommandState<WorldInfo>;
  grid: TerrainGrid | null;
  error: string | null;
  you: Pos | null;
  others: ReadonlyMap<string, AvatarView>;
  connection: ConnectionState;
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

function TerrainView({ grid, you, others }: { grid: TerrainGrid; you: Pos; others: ReadonlyMap<string, AvatarView> }) {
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
    renderer?.setCamera(you);
  }, [renderer, you]);

  useEffect(() => {
    renderer?.setAvatars(Array.from(others.values()));
  }, [renderer, others]);

  return (
    <>
      <div ref={host} className="absolute inset-0" />
      {renderError !== null && <MapError reason={renderError} />}
    </>
  );
}

export function WorldViewport({ load, grid, error, you, others, connection }: Props) {
  return (
    <main data-testid="world-viewport" className="absolute inset-0 bg-paper-deep">
      {error !== null
        ? <MapError reason={error} />
        : grid && you && <TerrainView grid={grid} you={you} others={others} />}
      <p data-testid="world-status" className="pixel-panel absolute bottom-24 left-1/2 -translate-x-1/2 px-2 py-1 text-xs">
        {statusText(load)}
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
