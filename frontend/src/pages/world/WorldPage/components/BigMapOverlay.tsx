// 大地图浮层（README §11.1，M5.2 重做）：整张地图先「装得下」地显示；滚轮以鼠标为中心缩放，按住拖动平移，
// 点击选目的地（拖动不算点击），也可以输入坐标「定位」；底部确认穿越。
// M6.3：黄色圆点是在线人群（数字是人数），点一下把目的地设在人群旁边能站的格上。
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { SelfStatusSchema, TeleportRequestSchema, type GameRules, type MapMeta, type SelfStatus, type Tile } from "@/infrastructure/contract";
import { sendJson } from "@/infrastructure/httpClient";
import type { CommandState, Failure } from "@/shared/commandState";
import { tileCenter } from "@/shared/map/camera";
import { terrainAt, walkableTerrain, type TerrainGrid } from "@/shared/map/tiledMap";
import { setLiveWorld, useLiveWorld } from "@/shared/stores/liveWorldStore";
import { useSocial } from "@/shared/stores/socialStore";
import { landingNear, useCrowds } from "@/shared/stores/crowdStore";
import { isPhone, useMediaQuery } from "@/shared/useMediaQuery";
import { PHONE_MAP_ZOOM } from "../functions/bigMapState";
import { circleStyle } from "../functions/circles";
import { fractionToTile, nextZoom, parseTileInput, tileToFraction, zoomLimits } from "../functions/mapProjection";
import { teleportCost } from "../functions/pilot";
import { TerrainPreview } from "./MinimapCorner";

type Props = {
  map: MapMeta;
  rules: GameRules;
  grid: TerrainGrid | null;
  you: Tile | null;
  zoom: number;
  selected: Tile | null;
  onSelect: (tile: Tile) => void;
  /** 新的缩放倍数（已夹在 zoomLimits 内）。 */
  onZoom: (zoom: number) => void;
  onClose: () => void;
};

function teleportError(failure: Failure): string {
  if (failure.kind === "command") {
    switch (failure.error.kind) {
      case "NotEnoughMp": return "MP 不够了";
      case "Invalid": return "这里不能穿越";
      case "Conflict": return "角色不在世界中，请刷新";
    }
  }
  return "网络或服务器异常";
}

type Anchor = { ax: number; ay: number; mx: number; my: number };

export function BigMapOverlay({ map, rules, grid, you, zoom, selected, onSelect, onZoom, onClose }: Props) {
  const [xText, setXText] = useState("");
  const [yText, setYText] = useState("");
  const typed = parseTileInput(xText, yText, map);
  const { connection, localPos, self } = useLiveWorld();
  const { relations } = useSocial();
  const touch = useMediaQuery("(pointer: coarse)");   // 触屏：没有滚轮和 Esc（065 r1）
  const cost = localPos && selected ? teleportCost(localPos, selected, rules) : null;
  const terrain = grid && selected ? terrainAt(grid, selected) : null;
  const walkable = terrain !== null && walkableTerrain[terrain];
  const [teleport, setTeleport] = useState<CommandState<SelfStatus>>({ kind: "idle" });
  const pending = teleport.kind === "submitting";
  const monitor = connection.kind === "live" && connection.role === "Monitor";
  const canTeleport = connection.kind === "live" && connection.role === "Pilot" && walkable
    && self !== null && cost !== null && self.mp >= cost;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // ── 视口尺寸：缩放 1× 时整张地图正好装进视口（contain）。
  //    视口隐藏原生滚动条（平移靠拖动 / 触控板）：滚动条出现会让视口变窄变矮、地图再缩一次，
  //    锚点与「定位」「回到我」就会偏（065 r2 A5）。隐藏后视口尺寸在各缩放档位都不变。
  const viewport = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => setBox({ w: element.clientWidth, h: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const aspect = map.width / map.height;
  const baseW = box ? Math.min(box.w, box.h * aspect) : 0;
  const surfaceW = baseW * zoom, surfaceH = surfaceW / aspect;
  const contentW = box ? Math.max(surfaceW, box.w) : 0, contentH = box ? Math.max(surfaceH, box.h) : 0;

  // ── 以鼠标为中心缩放：锚点按「实际绘制的地图表面」计算——表面比视口小时在该轴上居中，
  //    居中留白 (ox, oy) 必须算进去（065 r1 A5：之前按整块滚动内容算，放大后指针下的格会漂一格）。
  const geometry = (z: number) => {
    const sw = baseW * z, sh = sw / aspect;
    return { sw, sh, ox: box ? Math.max(0, (box.w - sw) / 2) : 0, oy: box ? Math.max(0, (box.h - sh) / 2) : 0 };
  };
  const anchor = useRef<Anchor | null>(null);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  function zoomAround(next: number, mx: number, my: number) {
    const element = viewport.current;
    if (!element || next === zoomRef.current || baseW === 0) return;
    const g = geometry(zoomRef.current);
    anchor.current = { ax: (element.scrollLeft + mx - g.ox) / g.sw, ay: (element.scrollTop + my - g.oy) / g.sh, mx, my };
    onZoom(next);
  }
  function applyAnchor(a: Anchor, z: number) {
    const element = viewport.current;
    if (!element) return;
    const g = geometry(z);
    // 浏览器把滚动位置取成整数 px。理想值落在两个整数之间时，选能让指针下仍是原来那一格的那个
    // （065 r3：理想 7.5 被取成 8 会跨过格界）；两个都不行时取最近的。
    const pick = (ideal: number, fraction: number, size: number, offset: number, pointer: number, cells: number) => {
      const cell = Math.floor(fraction * cells);
      const keeps = (s: number) => Math.floor(((s + pointer - offset) / size) * cells) === cell;
      const candidates = [Math.floor(ideal), Math.ceil(ideal)].sort((p, q) => Math.abs(p - ideal) - Math.abs(q - ideal));
      return candidates.find(keeps) ?? candidates[0]!;
    };
    element.scrollLeft = pick(a.ax * g.sw + g.ox - a.mx, a.ax, g.sw, g.ox, a.mx, map.width);
    element.scrollTop = pick(a.ay * g.sh + g.oy - a.my, a.ay, g.sh, g.oy, a.my, map.height);
  }
  useLayoutEffect(() => {
    const a = anchor.current;
    if (!a) return;
    anchor.current = null;
    applyAnchor(a, zoom);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在缩放倍数变化后放回锚点
  }, [zoom]);
  const wheelState = useRef({ zoomAround });
  wheelState.current.zoomAround = zoomAround;
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    function onWheel(event: WheelEvent) {
      event.preventDefault();
      event.stopPropagation();
      // 横向为主的滚动（触控板左右滑、横向滚轮）：平移，倍率不变；纵向滚轮才以指针为中心缩放（065 r3）。
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        element!.scrollLeft += event.deltaX;
        element!.scrollTop += event.deltaY;
        return;
      }
      if (event.deltaY === 0) return;
      const rect = element!.getBoundingClientRect();
      wheelState.current.zoomAround(nextZoom(zoomRef.current, event.deltaY), event.clientX - rect.left, event.clientY - rect.top);
    }
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);

  function centerOn(tile: Tile, nextZoomValue: number) {
    if (!box) return;
    const { fx, fy } = tileToFraction(tile, map);
    const a = { ax: fx, ay: fy, mx: box.w / 2, my: box.h / 2 };
    if (nextZoomValue === zoomRef.current) applyAnchor(a, nextZoomValue);
    else { anchor.current = a; onZoom(nextZoomValue); }
  }

  // 手机（浏览器 CSS 视口 < 640 px）：1× 全图每格只有约 3.5 px，手指点不准。父组件已按 3× 打开（PHONE_MAP_ZOOM），
  // 这里在第一次量到视口后、浏览器绘制之前对准自己，不会先闪一下别处（065 r3）。桌面不受影响。
  const openedPhone = useRef(false);
  useLayoutEffect(() => {
    if (openedPhone.current || !box || !you || !isPhone()) return;
    openedPhone.current = true;
    centerOn(you, Math.max(zoomRef.current, PHONE_MAP_ZOOM));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在第一次量到视口尺寸时执行一次
  }, [box, you]);

  // ── 拖动平移：移动超过 4 px 才算拖动；拖动后的那次 click 不选点。
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !viewport.current) return;
    drag.current = { x: event.clientX, y: event.clientY, left: viewport.current.scrollLeft, top: viewport.current.scrollTop, moved: false };
  }
  useEffect(() => {
    function move(event: globalThis.PointerEvent) {
      const d = drag.current, element = viewport.current;
      if (!d || !element) return;
      const dx = event.clientX - d.x, dy = event.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < 4) return;
      if (!d.moved) { d.moved = true; setDragging(true); }
      element.scrollLeft = d.left - dx;
      element.scrollTop = d.top - dy;
    }
    function up() {
      if (drag.current?.moved) window.setTimeout(() => { drag.current = null; }, 0);   // 让紧随的 click 还能看到 moved
      else drag.current = null;
      setDragging(false);
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  }, []);

  function choose(tile: Tile) {
    if (pending) return;
    setTeleport({ kind: "idle" });
    onSelect(tile);
  }
  const onSurfaceClick = (event: MouseEvent<HTMLDivElement>) => {
    if (pending || drag.current?.moved) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const tile = fractionToTile((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height, map);
    choose(tile);
    setXText(String(tile.x));
    setYText(String(tile.y));
  };

  async function confirmTeleport() {
    if (!canTeleport || pending || selected === null) return;
    const request = TeleportRequestSchema.safeParse({ target: selected });
    if (!request.success) {
      setTeleport({ kind: "failed", failure: { kind: "command", error: { kind: "Invalid", field: "target", reason: "目的地坐标无效" } } });
      return;
    }
    setTeleport({ kind: "submitting" });
    const result = await sendJson("POST", "/api/v1/world/teleport", request.data, SelfStatusSchema);
    if (result.kind === "succeeded") {
      const arrived = result.result;
      setLiveWorld((state) => state.self?.avatar.accountId === arrived.avatar.accountId
        ? { ...state, self: arrived, localPos: tileCenter(arrived.avatar.tile) }
        : state);
      if (mounted.current) onClose();
    } else if (mounted.current) {
      setTeleport(result);
    }
  }

  const youMark = you === null ? null : tileToFraction(you, map);
  const selectedMark = selected === null ? null : tileToFraction(selected, map);
  const circles = relations ? relations.circles.flatMap((circle) => {
    const style = circleStyle(circle.phase);
    return style ? [{ circle, style, ...tileToFraction(circle.center, map) }] : [];
  }) : [];
  const { crowds } = useCrowds();
  const canStand = (tile: Tile) => grid !== null && tile.x >= 0 && tile.y >= 0 && tile.x < map.width && tile.y < map.height
    && ((terrain) => terrain !== null && walkableTerrain[terrain])(terrainAt(grid, tile));
  function goToCrowd(center: Tile) {
    const landing = landingNear(center, canStand) ?? center;
    choose(landing);
    setXText(String(landing.x));
    setYText(String(landing.y));
    centerOn(landing, Math.max(zoom, 3));
  }
  const busiest = crowds[0] ?? null;
  const mp = self ? Math.floor(self.mp) : null;
  const destinationNote = selected === null ? "点地图或输入坐标选一个目的地"
    : !walkable ? "这里是建筑或水面，不能穿越"
    : cost !== null && mp !== null && mp < cost ? `MP 不够（还差 ${Math.ceil(cost - mp)}）` : null;

  return (
    <div data-testid="big-map" className="absolute inset-0 z-30 grid place-items-center bg-[rgb(6_10_14/0.72)] p-4 backdrop-blur-[2px]"
      onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section role="dialog" aria-label="大地图"
        className="pixel-panel flex h-full max-h-[880px] w-full max-w-[1280px] flex-col overflow-hidden !bg-panel-solid">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2.5">
          <h2 className="m-0 text-base font-bold">大地图</h2>
          <span className="text-xs text-muted">
            {touch ? "拖动平移 · 点按选目的地 · 用 +/− 缩放" : "滚轮缩放 · 拖动平移 · 点击选目的地 · Esc 关闭"} · 缩放 {zoom.toFixed(2)}×
          </span>
          <div className="ml-auto flex items-center gap-1.5">
            <button type="button" className="pixel-button !min-h-8 !w-8 !px-0" aria-label="缩小" disabled={zoom <= zoomLimits.min}
              onClick={() => box && zoomAround(nextZoom(zoom, 1), box.w / 2, box.h / 2)}>−</button>
            <button type="button" className="pixel-button !min-h-8 !w-8 !px-0" aria-label="放大" disabled={zoom >= zoomLimits.max}
              onClick={() => box && zoomAround(nextZoom(zoom, -1), box.w / 2, box.h / 2)}>+</button>
            <button type="button" data-testid="big-map-busiest" className="pixel-button" disabled={busiest === null || pending}
              title={busiest ? `${busiest.count} 人在 (${busiest.center.x}, ${busiest.center.y}) 附近` : "暂时没有别人在线"}
              onClick={() => busiest && goToCrowd(busiest.center)}>去人多的地方</button>
            <button type="button" data-testid="big-map-me" className="pixel-button" disabled={you === null}
              onClick={() => you && centerOn(you, Math.max(zoom, 3))}>回到我</button>
            <button type="button" className="pixel-button" onClick={onClose}>关闭</button>
          </div>
        </header>

        <div ref={viewport} data-testid="big-map-viewport" onPointerDown={onPointerDown}
          className={`relative min-h-0 flex-1 overflow-auto bg-ground [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${dragging ? "cursor-grabbing" : "cursor-grab"}`}>
          <div className="grid place-items-center" style={{ width: contentW || "100%", height: contentH || "100%" }}>
            <div data-testid="big-map-surface" onClick={onSurfaceClick}
              className={`map-surface relative shadow-[0_0_0_1px_var(--color-line)] ${dragging ? "" : "cursor-crosshair"}`}
              style={{ width: surfaceW || "100%", aspectRatio: `${map.width} / ${map.height}` }}>
              {grid !== null && <TerrainPreview grid={grid} testId="big-map-canvas" />}
              {circles.map(({ circle, style, fx, fy }) => (
                <span key={circle.id} title={circle.name}
                  className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2"
                  style={{ left: `${fx * 100}%`, top: `${fy * 100}%`, width: `${(8 / map.width) * 100}%`, aspectRatio: "1",
                    borderColor: style.color, borderStyle: style.dashed ? "dashed" : "solid", backgroundColor: `${style.color}22` }} />
              ))}
              {crowds.map((crowd) => {
                const { fx, fy } = tileToFraction(crowd.center, map);
                return (
                  <button key={`${crowd.center.x},${crowd.center.y}`} type="button" data-testid="big-map-crowd" data-count={crowd.count}
                    title={`${crowd.count} 人在这附近，点一下选为目的地`}
                    className="absolute grid min-h-5 min-w-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-[#3a2400] bg-[#f5b942] px-1 text-[10px] font-bold leading-none text-[#3a2400] shadow-[0_0_0_2px_rgb(245_185_66/0.35)]"
                    style={{ left: `${fx * 100}%`, top: `${fy * 100}%` }}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => { event.stopPropagation(); if (!pending) goToCrowd(crowd.center); }}>
                    {crowd.count}
                  </button>
                );
              })}
              {youMark !== null && (
                <span className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2" style={{ left: `${youMark.fx * 100}%`, top: `${youMark.fy * 100}%` }} title="你">
                  <span className="absolute left-1/2 top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 animate-ping rounded-full bg-human/40" />
                  <span className="relative block h-3 w-3 rounded-[3px] border-2 border-white bg-human shadow-[0_0_0_1px_rgb(0_0_0/0.5)]" />
                  <span className="absolute left-1/2 top-full mt-1 -translate-x-1/2 rounded-full bg-[rgb(14_21_28/0.85)] px-1.5 text-[10px] font-bold text-human">我</span>
                </span>
              )}
              {selectedMark !== null && (
                <span data-testid="big-map-selected"
                  className={`pointer-events-none absolute h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-[4px] border-2 border-dashed ${walkable ? "border-mp-new bg-mp-new/20" : "border-danger bg-danger/20"}`}
                  style={{ left: `${selectedMark.fx * 100}%`, top: `${selectedMark.fy * 100}%` }} />
              )}
            </div>
          </div>
        </div>

        <footer className="grid gap-2 border-t border-line px-4 py-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-muted">
              X
              <input data-testid="coord-x" className="w-16 rounded-[7px] border border-line bg-ground px-2 py-1 font-[family-name:var(--font-hud)] text-text"
                inputMode="numeric" value={xText} onChange={(e) => setXText(e.target.value)} />
            </label>
            <label className="flex items-center gap-1.5 text-muted">
              Y
              <input data-testid="coord-y" className="w-16 rounded-[7px] border border-line bg-ground px-2 py-1 font-[family-name:var(--font-hud)] text-text"
                inputMode="numeric" value={yText} onChange={(e) => setYText(e.target.value)} />
            </label>
            <button type="button" className="pixel-button" disabled={typed === null || pending}
              onClick={() => { if (typed !== null) { choose(typed); centerOn(typed, Math.max(zoom, 3)); } }}>
              定位
            </button>
            <span data-testid="selected-label" className="ml-1">
              目的地：<b className="font-[family-name:var(--font-hud)]">{selected === null ? "未选择" : `(${selected.x}, ${selected.y})`}</b>
            </span>
            {destinationNote && <span className="text-xs text-muted">{destinationNote}</span>}
            <div className="ml-auto flex items-center gap-3">
              {cost !== null && (
                <span data-testid="teleport-cost" className="text-muted">
                  消耗 <b className="text-mp-new">{Math.ceil(cost)} MP</b>{mp !== null && <> · 现有 {mp}</>}
                </span>
              )}
              <button type="button" data-testid="teleport-confirm" className="pixel-button !bg-human !font-bold !text-[#1d1206] disabled:!bg-raise disabled:!text-muted"
                disabled={!canTeleport || pending} title={monitor ? "角色由 Agent 托管" : undefined} onClick={confirmTeleport}>
                {pending ? "穿越中…" : "确认穿越"}
              </button>
            </div>
          </div>
          {teleport.kind === "failed" && (
            <p data-testid="teleport-error" role="alert" className="m-0 text-right text-sm text-danger">{teleportError(teleport.failure)}</p>
          )}
          <span className="text-[11px] text-muted">{map.attribution}</span>
        </footer>
      </section>
    </div>
  );
}
