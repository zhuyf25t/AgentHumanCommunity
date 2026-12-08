import { visibleTiles } from "@/shared/map/vision";
import { terrainAt, walkableTerrain } from "@/shared/map/tiledMap";
import { MoveTicketSchema, type Tile } from "@/infrastructure/contract";
import { sendJson } from "@/infrastructure/httpClient";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AvatarView, Circle, WorldInfo } from "@/infrastructure/contract";
import type { Pos } from "@/shared/map/camera";
import { WorldCanvas as WorldRenderer, type AvatarLook, type CircleShape, type SelfLook } from "@/infrastructure/canvas/WorldCanvas";
import type { CommandState } from "@/shared/commandState";
import type { TerrainGrid } from "@/shared/map/tiledMap";
import type { ConnectionState } from "@/shared/stores/liveWorldStore";
import { useCards } from "@/shared/stores/cardStore";
import { useCircles } from "@/shared/stores/circleStore";
import { onHit } from "@/shared/stores/hitStore";
import { onSpeech } from "@/shared/stores/speechStore";
import { clockHour, skyAt } from "@/shared/map/daylight";
import { useSocial } from "@/shared/stores/socialStore";
import { useWorldInfo } from "@/shared/stores/worldStore";
import { circleCenter, circleStyle, phaseLabel } from "../functions/circles";
import { avatarLook } from "../functions/delegation";
import { usePlayerNames } from "../hooks/usePlayerNames";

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
  /** 点击视野内的其他角色：打开名片气泡（坐标相对于视口左上角，CSS 像素）。 */
  onPickAvatar?: (accountId: string, at: { x: number; y: number }) => void;
};

function statusText(load: CommandState<WorldInfo>): string {
  switch (load.kind) {
    case "idle":
    case "submitting":
      return "正在读取世界信息…";
    case "succeeded":
      return `地图 ${load.result.map.width}×${load.result.map.height} 格`;
    case "failed":
      return load.failure.kind === "command" ? `世界信息读取失败：${load.failure.error.kind}` : `世界信息读取失败：${load.failure.message}`;
  }
}

const SKY_MARK: Record<string, string> = { 深夜: "🌙", 夜晚: "🌙", 入夜: "🌆", 傍晚: "🌇", 清晨: "🌅", 上午: "☀️", 中午: "☀️", 下午: "🌤️" };

/** 状态栏里的时段（与画布的昼夜天色同源，每分钟刷新）。 */
function SkyLabel() {
  const [label, setLabel] = useState(() => skyAt(clockHour()).label);
  useEffect(() => {
    const timer = setInterval(() => setLabel(skyAt(clockHour()).label), 60_000);
    return () => clearInterval(timer);
  }, []);
  return <span data-testid="sky-label">{SKY_MARK[label] ?? ""} {label} ·</span>;
}

function MapError({ reason }: { reason: string }) {
  return (
    <p data-testid="map-error" role="alert" className="pixel-panel absolute left-1/2 top-1/2 max-w-lg -translate-x-1/2 -translate-y-1/2 px-3 py-2 text-sm">
      {reason}
    </p>
  );
}

type TerrainProps = Pick<Props, "self" | "previewSelf" | "others" | "hpMax" | "onPickAvatar"> & {
  grid: TerrainGrid;
  you: Pos;
  circleRadius: number | null;
  visionRadius: number;
  canWalk: boolean;
};
type VisibleCircle = CircleShape & Pick<Circle, "phase" | "name">;

function TerrainView({ grid, you, self, previewSelf, others, hpMax, circleRadius, visionRadius, canWalk, onPickAvatar }: TerrainProps) {
  const { nearby } = useCircles();
  const x = self?.tile.x ?? Math.floor(you.x);
  const y = self?.tile.y ?? Math.floor(you.y);
  const seen = useMemo(() => visibleTiles(grid, { x, y }, visionRadius), [grid, x, y, visionRadius]);
  const avatars = useMemo(() => Array.from(others.values()).filter(a => seen.has(`${a.tile.x},${a.tile.y}`)), [others, seen]);
  // 名片（形象与显示名）：页面已有的名片缓存；未取到时用默认形象。
  const cards = useCards();
  usePlayerNames(useMemo(() => [...avatars.map(a => a.accountId), ...(self ? [self.accountId] : [])], [avatars, self]));
  const blocked = useSocial().relations?.blocked;
  const looks = useMemo((): AvatarLook[] => avatars.map((a) => {
    const entry = cards.get(a.accountId), card = entry?.kind === "known" ? entry.card : null;
    return { accountId: a.accountId, tile: a.tile, facing: a.facing, controller: a.controller,
      sprite: card?.face.sprite ?? "Scholar", name: card?.face.displayName ?? "", hpRatio: avatarLook(a.controller, hpMax).hpRatio,
      faded: blocked?.includes(a.accountId) ?? false };
  }), [avatars, cards, hpMax, blocked]);
  const selfLook = useMemo((): SelfLook => {
    if (!self && !previewSelf) return null;
    const entry = self ? cards.get(self.accountId) : undefined, card = entry?.kind === "known" ? entry.card : null;
    const controller = self?.controller ?? { kind: "Human" as const };
    return { facing: self?.facing ?? "S", controller, sprite: card?.face.sprite ?? "Scholar", name: "我", hpRatio: avatarLook(controller, hpMax).hpRatio };
  }, [self, previewSelf, cards, hpMax]);
  const circles = useMemo((): VisibleCircle[] => {
    if (circleRadius === null) return [];
    return nearby.flatMap((circle) => {
      const style = circleStyle(circle.phase);
      if (!style || !seen.has(`${circle.center.x},${circle.center.y}`)) return [];
      const { x, y } = circleCenter(circle);
      return [{ id: circle.id, cx: x, cy: y, radius: circleRadius, style, name: circle.name, phase: circle.phase,
        label: `${circle.name} · ${phaseLabel(circle.phase, Date.now())}` }];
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
    renderer?.setCamera(you, selfLook);
  }, [renderer, you, selfLook]);

  useEffect(() => { renderer?.setVision(grid, seen); }, [renderer, grid, seen]);

  // 驱赶（059）：受击效果。目标是自己时画在中央的自己身上。
  const damage = useWorldInfo()?.rules.repelDamage ?? 25;
  const selfId = self?.accountId ?? null;
  useEffect(() => renderer ? onHit(({ target }) => renderer.hit(target === selfId ? "self" : target, damage)) : undefined,
    [renderer, selfId, damage]);
  // 头顶气泡：看得见的人（以及自己，包括 Agent 替我说的话）说话时冒泡。
  useEffect(() => renderer ? onSpeech(({ author, text, viaAgent }) => renderer.say(author === selfId ? "self" : author, text, viaAgent)) : undefined,
    [renderer, selfId]);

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
    renderer?.setAvatars(looks);
  }, [renderer, looks]);

  useEffect(() => {
    renderer?.setCircles(circles);
  }, [renderer, circles]);

  return (
    <>
      <div ref={host} className="absolute inset-0" onClick={event => {
        const tile = renderer?.tileAt(event.clientX, event.clientY);
        if (!tile) return;
        // 点到视野内的人：打开名片（同格多人时按 README §18.8 的顺序取第一个）；否则走过去。
        const picked = avatars.find(avatar => avatar.tile.x === tile.x && avatar.tile.y === tile.y);
        if (picked && onPickAvatar) {
          const box = event.currentTarget.getBoundingClientRect();
          onPickAvatar(picked.accountId, { x: event.clientX - box.left, y: event.clientY - box.top });
          return;
        }
        void moveTo(tile);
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
          // 读屏用：和画布头顶一样念显示名；名片还没取到时念「某位同学」，不念账号 ID。
          const name = own ? "你" : looks.find(l => l.accountId === accountId)?.name || "某位同学";
          return (
            <li key={accountId} data-testid="visible-avatar" data-account={accountId}
              data-controller={controller.kind} data-hp={controller.kind === "Agent" ? controller.hp : ""}
              data-self={own}>
              {name} ·{controller.kind === "Agent" ? `Agent · HP ${controller.hp}` : "人类"}
            </li>
          );
        })}
      </ul>
      {renderError !== null && <MapError reason={renderError} />}
    </>
  );
}

export function WorldViewport({ load, grid, error, you, self, previewSelf, others, hpMax, connection, monitorAway, onPickAvatar }: Props) {
  return (
    <main data-testid="world-viewport" className="absolute inset-0 bg-ground">
      {error !== null
        ? <MapError reason={error} />
        : grid && you && <TerrainView grid={grid} you={you} self={self} previewSelf={previewSelf} others={others} hpMax={hpMax} onPickAvatar={onPickAvatar}
            canWalk={connection.kind === "live" && connection.role === "Pilot" && self?.controller.kind === "Human"}
            visionRadius={load.kind === "succeeded" ? load.result.rules.visionRadius : 0}
            circleRadius={load.kind === "succeeded" ? load.result.rules.circleRadius : null} />}
      <p data-testid="world-status" title={load.kind === "succeeded" ? `地图版本 ${load.result.map.version}` : undefined}
        className={`absolute bottom-3 left-3 z-[5] m-0 flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] leading-4 ${
          load.kind === "failed" || connection.kind === "lost" ? "pixel-panel !border-danger/50 text-text max-[640px]:bottom-auto max-[640px]:top-3 max-[640px]:left-1/2 max-[640px]:-translate-x-1/2"
            : "bg-[rgb(14_21_28/0.72)] text-muted max-[640px]:hidden"}`}>
        {connection.kind !== "idle" && (
          <span aria-hidden="true" className={`h-2 w-2 rounded-full ${connection.kind === "live" ? "bg-forming" : connection.kind === "lost" ? "bg-danger" : "bg-settled"}`} />
        )}
        <SkyLabel />
        <span>{statusText(load)}</span>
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
