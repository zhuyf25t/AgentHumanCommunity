// 模拟模式 /dev/world（只在开发构建中注册，README §18.5 / F1）：不连后端，用示例数据驱动真正的世界画布。
// WASD / 方向键按格走（每格 250 ms），示例玩家每隔几秒随机走一格；Agent 示例显示血条。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AvatarView, Facing, WorldInfo } from "@/infrastructure/contract";
import { mapText } from "@/infrastructure/mapAsset";
import { ActionBar } from "@/pages/world/WorldPage/components/ActionBar";
import { ChatDock, DOCK_WIDTH_PX } from "@/pages/world/WorldPage/components/ChatDock";
import type { ConversationController } from "@/pages/world/WorldPage/hooks/useConversation";
import { setChat, useChat } from "@/shared/stores/chatStore";
import { isPhone, useMediaQuery, WIDE } from "@/shared/useMediaQuery";
import { setSocial } from "@/shared/stores/socialStore";
import { setWorldInfo } from "@/shared/stores/worldStore";
import { setAsks } from "@/shared/stores/askStore";
import { MinimapCorner } from "@/pages/world/WorldPage/components/MinimapCorner";
import { PlayerCardHud } from "@/pages/world/WorldPage/components/PlayerCardHud";
import { PlayerPopover } from "@/pages/world/WorldPage/components/PlayerPopover";
import { WorldViewport } from "@/pages/world/WorldPage/components/WorldViewport";
import type { Pos } from "@/shared/map/camera";
import { parseTerrainGrid, terrainAt, walkableTerrain, type TerrainGrid } from "@/shared/map/tiledMap";
import { setCards } from "@/shared/stores/cardStore";
import { setCircles } from "@/shared/stores/circleStore";
import { BigMapOverlay } from "@/pages/world/WorldPage/components/BigMapOverlay";
import { closedBigMap, PHONE_MAP_ZOOM, selectTile, setBigMapZoom, toggleBigMap, type BigMapState } from "@/pages/world/WorldPage/functions/bigMapState";
import { useBigMapHotkey } from "@/pages/world/WorldPage/hooks/useBigMapHotkey";
import { devCards, devChat, devCircles, devPeople, devRules, devSelf } from "./fixtures";

/** /dev/world?cooldown：预览击倒后的社交冷却（059），从打开页面起 4 分钟。 */
const devCooldownUntil = new Date(Date.now() + 4 * 60_000).toISOString();

// 稳定的 props：与真实世界页一样让 memo 生效，开发页的性能才有参考价值（065 r3）。
const DEV_SESSION = { kind: "signedIn", actor: { account: { id: devSelf.id, email: "dev@example.org", handle: devSelf.handle }, via: "Human" } } as const;
const HUMAN = { kind: "Human" } as const;
const IDLE = { kind: "idle" } as const;
const NO_NEARBY: readonly never[] = [];
const noop = () => undefined;

const STEP_MS = 250;
const DIRS: Readonly<Record<Facing, readonly [number, number]>> = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] };
const KEYS: Readonly<Record<string, Facing>> = { KeyW: "N", ArrowUp: "N", KeyS: "S", ArrowDown: "S", KeyA: "W", ArrowLeft: "W", KeyD: "E", ArrowRight: "E" };

const walkable = (grid: TerrainGrid, x: number, y: number) => {
  const t = terrainAt(grid, { x, y });
  return t !== null && walkableTerrain[t];
};
function nearestWalkable(grid: TerrainGrid, x: number, y: number): { x: number; y: number } {
  for (let r = 0; r < 8; r++) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (walkable(grid, x + dx, y + dy)) return { x: x + dx, y: y + dy };
  }
  return { x, y };
}

export default function DevWorld() {
  const parsed = useMemo(() => parseTerrainGrid(mapText), []);
  const grid = parsed.kind === "ok" ? parsed.grid : null;
  const info = useMemo((): WorldInfo | null => grid && ({
    map: { version: grid.version, width: grid.width, height: grid.height, tileSize: grid.tileSize, spawn: grid.spawn, attribution: "© OpenStreetMap contributors (ODbL)" },
    rules: devRules,
  }), [grid]);

  const [others, setOthers] = useState<ReadonlyMap<string, AvatarView>>(new Map());
  const [self, setSelf] = useState<AvatarView | null>(null);
  const [you, setYou] = useState<Pos | null>(null);
  const othersRef = useRef(others);
  othersRef.current = others;

  useEffect(() => {
    if (!grid) return;
    document.documentElement.style.overflow = "hidden";
    setCards(devCards());
    setCircles({ nearby: devCircles(grid.spawn), syncedAt: Date.now() });
    const chat = devChat();
    setSocial({ relations: { ...chat.relations, circles: devCircles(grid.spawn) }, inbox: chat.inbox, syncedAt: Date.now() });
    setChat({ expanded: window.matchMedia(WIDE).matches, open: null, messages: chat.messages, reachedStart: new Set(chat.messages.keys()) });
    setAsks([{ id: "dev-ask-1", question: "你和 苏禾 已经各聊了 3 条以上，满足永久好友的条件。要不要由你发起永久好友申请？",
      options: ["去发起申请", "再等等", "不用了"], askedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 30 * 60_000).toISOString() }]);
    setWorldInfo({ map: { version: grid.version, width: grid.width, height: grid.height, tileSize: grid.tileSize, spawn: grid.spawn, attribution: "© OpenStreetMap contributors (ODbL)" }, rules: devRules });
    const start = new Map<string, AvatarView>();
    for (const p of devPeople) {
      const t = nearestWalkable(grid, grid.spawn.x + p.dx, grid.spawn.y + p.dy);
      start.set(p.id, { accountId: p.id, tile: t, facing: "S", controller: p.agent ? { kind: "Agent", hp: 60 + (p.dx * 7 + 40) % 40 } : { kind: "Human" } });
    }
    setOthers(start);
    setSelf({ accountId: devSelf.id, tile: grid.spawn, facing: "S", controller: { kind: "Human" } });
    setYou({ x: grid.spawn.x + 0.5, y: grid.spawn.y + 0.5 });
    return () => { document.documentElement.style.overflow = ""; setCards(null); setCircles(null); setSocial(null); setChat(null); };
  }, [grid]);

  // 示例玩家：每 1.2–3.2 秒随机走一格，不离开出生点附近 6 格。
  useEffect(() => {
    if (!grid) return;
    const timer = window.setInterval(() => {
      setOthers(prev => {
        const next = new Map(prev);
        for (const [id, a] of prev) {
          if (Math.random() < 0.55) continue;
          const dir = (["N", "S", "E", "W"] as const)[Math.floor(Math.random() * 4)] ?? "S";
          const [dx, dy] = DIRS[dir];
          const x = a.tile.x + dx, y = a.tile.y + dy;
          const taken = [...next.values()].some(o => o.tile.x === x && o.tile.y === y);
          const far = Math.abs(x - grid.spawn.x) > 6 || Math.abs(y - grid.spawn.y) > 6;
          next.set(id, walkable(grid, x, y) && !taken && !far ? { ...a, tile: { x, y }, facing: dir } : { ...a, facing: dir });
        }
        return next;
      });
    }, 1200);
    return () => window.clearInterval(timer);
  }, [grid]);

  // 自己：按住方向键时每 250 ms 走一格，期间逐帧插值。
  useEffect(() => {
    if (!grid) return;
    const held: Facing[] = [];
    let stride: { from: Pos; to: Pos; start: number } | null = null, frame = 0;
    const step = (dir: Facing) => {
      setSelf(prev => {
        if (!prev) return prev;
        const [dx, dy] = DIRS[dir], x = prev.tile.x + dx, y = prev.tile.y + dy;
        const taken = [...othersRef.current.values()].some(o => o.tile.x === x && o.tile.y === y);
        if (!walkable(grid, x, y) || taken) return { ...prev, facing: dir };
        stride = { from: { x: prev.tile.x + 0.5, y: prev.tile.y + 0.5 }, to: { x: x + 0.5, y: y + 0.5 }, start: performance.now() };
        return { ...prev, tile: { x, y }, facing: dir };
      });
    };
    const tick = (now: number) => {
      if (stride) {
        const k = Math.min(1, (now - stride.start) / STEP_MS);
        setYou({ x: stride.from.x + (stride.to.x - stride.from.x) * k, y: stride.from.y + (stride.to.y - stride.from.y) * k });
        if (k >= 1) { stride = null; const d = held[held.length - 1]; if (d) step(d); }
      }
      frame = requestAnimationFrame(tick);
    };
    const down = (e: KeyboardEvent) => {
      const d = KEYS[e.code];
      if (!d) return;
      e.preventDefault();
      if (!held.includes(d)) held.push(d);
      if (!stride) step(d);
    };
    const up = (e: KeyboardEvent) => { const d = KEYS[e.code]; const i = d ? held.indexOf(d) : -1; if (i >= 0) held.splice(i, 1); };
    addEventListener("keydown", down);
    addEventListener("keyup", up);
    frame = requestAnimationFrame(tick);
    return () => { removeEventListener("keydown", down); removeEventListener("keyup", up); cancelAnimationFrame(frame); };
  }, [grid]);

  // 模拟的会话控制器：发出的消息直接追加到本地聊天记录。
  const chatState = useChat();
  const wide = useMediaQuery(WIDE);
  const [draft, setDraft] = useState("");
  const [picked, setPicked] = useState<{ id: string; at: { x: number; y: number } } | null>(null);
  // /dev/world?bigmap 打开时直接显示大地图（截图用）。
  const [bigMap, setBigMap] = useState<BigMapState>(() => new URLSearchParams(location.search).has("bigmap") ? toggleBigMap(closedBigMap, isPhone() ? PHONE_MAP_ZOOM : undefined) : closedBigMap);
  const openMap = useCallback(() => setBigMap((s) => toggleBigMap(s, isPhone() ? PHONE_MAP_ZOOM : undefined)), []);
  useBigMapHotkey(openMap, () => setBigMap(closedBigMap), true);
  const open = chatState.open;
  const conversation = useMemo((): ConversationController => ({
    draft, setDraft, sending: false, loadingEarlier: false, error: null, loadEarlier: () => undefined, refreshHistory: () => undefined,
    send: () => {
      const id = open;
      if (!id || !draft.trim()) return;
      setChat(state => {
        const list = state.messages.get(id) ?? [];
        const next = { conversation: id, seq: (list.at(-1)?.seq ?? 0) + 1, author: { kind: "Player" as const, id: devSelf.id, via: "Human" as const },
          body: draft, flags: [], sentAt: new Date().toISOString(), hash: "0".repeat(64) };
        return { ...state, messages: new Map(state.messages).set(id, [...list, next]) };
      });
      setDraft("");
    },
  }), [draft, open]);

  if (!grid || !info) return <p style={{ padding: 24 }}>地图读取失败</p>;
  return (
    <div data-testid="dev-world" style={{ position: "fixed", inset: 0, background: "#0e151c" }}>
      <div style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: chatState.expanded && wide ? DOCK_WIDTH_PX : 0 }}>
      <WorldViewport load={{ kind: "succeeded", result: info }} grid={grid} error={null} you={you} self={self} previewSelf
        others={others} hpMax={devRules.hpMax} connection={{ kind: "live", role: "Pilot" }} monitorAway={false}
        onPickAvatar={(id, at) => setPicked({ id, at })} />
      {picked && <PlayerPopover key={picked.id} accountId={picked.id} at={picked.at} avatar={others.get(picked.id)}
        selfTile={self?.tile ?? null} onClose={() => setPicked(null)} />}
      <PlayerCardHud session={DEV_SESSION}
        rules={devRules} delegation="Human" controller={HUMAN}
        cooldownUntil={new URLSearchParams(location.search).has("cooldown") ? devCooldownUntil : null} />
      <MinimapCorner map={info.map} grid={grid} you={self?.tile ?? null} onOpen={openMap} />
      <ActionBar onOpenBigMap={openMap} signedIn inWorld role="Pilot" nearby={NO_NEARBY} refresh={noop}
        delegation={null} delegationCommand={IDLE} onToggleDelegation={noop} onTakeover={noop} takeoverLeftSec={null} />
      </div>
      <ChatDock accountId={devSelf.id} conversation={conversation} refresh={noop} />
      {bigMap.kind === "open" && (
        <BigMapOverlay map={info.map} rules={devRules} grid={grid} you={self?.tile ?? null} zoom={bigMap.zoom} selected={bigMap.selected}
          onSelect={(tile) => setBigMap((s) => selectTile(s, tile))} onZoom={(z) => setBigMap((s) => setBigMapZoom(s, z))}
          onClose={() => setBigMap(closedBigMap)} />
      )}
    </div>
  );
}
