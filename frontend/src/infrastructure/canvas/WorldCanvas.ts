// 世界画布（Claude，README §18.5）：取代 Pixi 版 WorldRenderer，公开方法保持一致，便于页面与 e2e 无感切换。
// 画法与 frontend/prototype/world.html 相同：先画进「每格 16 像素」的低分辨率缓冲，再最近邻放大；文字在放大后的画布上画。
import type { AvatarView, Facing, Sprite, Tile } from "@/infrastructure/contract";
import { toCanvas } from "@/art/canvas";
import { spritePixels, type WalkFrame } from "@/art/sprites";
import { labelBuildings, paintTerrain, TILE_PX } from "@/art/terrain";
import type { Pos } from "@/shared/map/camera";
import type { TerrainGrid } from "@/shared/map/tiledMap";
import type { CircleStyle } from "@/pages/world/WorldPage/functions/circles";
import { bubbleLines, bubbleMs } from "@/shared/stores/speechStore";
import { bubbleLeft, tailBase, type Rect } from "./bubbleLayout";
import { clockHour, skyAt, type Sky } from "@/shared/map/daylight";
import { advance, retarget, startChase, STEP_MS, type Chase } from "./chase";

export const VIEW_TILES = { width: 25, height: 15 } as const;
const WATER_MS = 650;
const HIT_MS = 900;
const BUBBLE_POP_MS = 140;
const BUBBLE_FADE_MS = 400;
const PORTRAIT_TILES = 13;
const COLORS = { ground: "#0e151c", fog: "rgba(12,18,30,0.58)", human: "#f28c28", agent: "#c964cf", text: "#eef3f6", hp: "#e8604c", reject: "#ff6b5e" } as const;

export type CircleShape = { id: string; cx: number; cy: number; radius: number; style: CircleStyle; label?: string };
/** 画布需要的角色外观；sprite / name 未知时用默认形象与空名字。 */
export type AvatarLook = {
  accountId: string; tile: Tile; facing: Facing; controller: AvatarView["controller"];
  sprite: Sprite; name: string; hpRatio: number | null;
  /** 被我屏蔽的人（README §2.6，工单 059）：仍然显示，但淡化。 */
  faded?: boolean;
};
export type SelfLook = Omit<AvatarLook, "accountId" | "tile"> | null;


export class WorldCanvas {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly buf = document.createElement("canvas");
  private readonly bctx: CanvasRenderingContext2D;
  private readonly resizeObserver: ResizeObserver;
  private maps: [HTMLCanvasElement, HTMLCanvasElement] | null = null;
  private visible: ReadonlySet<string> = new Set();
  private circles: ReadonlyArray<CircleShape> = [];
  private avatars: ReadonlyArray<AvatarLook> = [];
  private readonly chases = new Map<string, Chase>();
  private center: Pos = { x: 0, y: 0 };
  private lastCenter: Pos = { x: 0, y: 0 };
  private selfMovedAt = 0;
  private self: SelfLook = null;
  private flash: { tile: Tile; at: number } | null = null;
  private readonly hits = new Map<string, { at: number; damage: number }>();
  private readonly bubbles = new Map<string, { lines: string[]; agent: boolean; at: number; ms: number }>();
  private view = { scale: 1, ox: 0, oy: 0, bw: 0, bh: 0, dpr: 1 };
  private readonly shade = document.createElement("canvas");
  private sky: { at: number; value: Sky } | null = null;
  private frame = 0;
  private destroyed = false;
  // 按需重绘：状态变了、有动画在播、或水面换帧（每 650ms）时才画。静止时每秒不到 2 帧，省电也不抢 CPU。
  private dirty = true;
  private animUntil = 0;
  private lastWater = -1;
  private animate(ms: number): void { this.animUntil = Math.max(this.animUntil, performance.now() + ms); this.wake(); }
  // 2026-12-09：静止时连 requestAnimationFrame 也不排——哪怕回调里什么都不画，浏览器每帧仍要合成提交一次整张画布，
  // 实测空闲占主线程约 12%（高分屏、慢电脑更多），点什么都慢。现在只在有东西变化或在动时才排下一帧，
  // 水面换帧和气泡开始淡出用定时器叫醒。
  private timer: number | undefined;
  private invalidate(): void { this.dirty = true; this.wake(); }
  private wake(): void {
    if (this.frame || this.destroyed) return;
    if (this.timer !== undefined) { window.clearTimeout(this.timer); this.timer = undefined; }
    this.frame = requestAnimationFrame(this.loop);
  }
  private wakeAt(at: number): void {
    if (this.frame || this.destroyed) return;
    if (this.timer !== undefined) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => { this.timer = undefined; this.wake(); }, Math.max(0, at - performance.now()));
  }

  private constructor(private readonly host: HTMLElement) {
    this.canvas = document.createElement("canvas");
    this.canvas.tabIndex = -1;
    this.canvas.dataset.testid = "world-canvas";
    Object.assign(this.canvas.style, { position: "absolute", inset: "0", width: "100%", height: "100%", display: "block", imageRendering: "pixelated", cursor: "pointer" });
    this.canvas.setAttribute("role", "img");
    this.canvas.setAttribute("aria-label", "世界地图，你位于画布中央");
    const ctx = this.canvas.getContext("2d"), bctx = this.buf.getContext("2d");
    if (!ctx || !bctx) throw new Error("浏览器不支持 Canvas 2D");
    this.ctx = ctx;
    this.bctx = bctx;
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    host.appendChild(this.canvas);
    this.resize();
    this.frame = requestAnimationFrame(this.loop);
  }

  /** 与旧渲染器相同的异步工厂（调用方不必改）。 */
  static async create(host: HTMLElement, signal?: AbortSignal): Promise<WorldCanvas> {
    if (signal?.aborted) throw new DOMException("世界视图已卸载", "AbortError");
    return new WorldCanvas(host);
  }

  setTerrain(grid: TerrainGrid): void {
    const ids = labelBuildings(grid);
    this.maps = [toCanvas(paintTerrain(grid, 0, ids)), toCanvas(paintTerrain(grid, 1, ids))];
    this.invalidate();
  }

  setVision(_grid: TerrainGrid, visible: ReadonlySet<string>): void { this.visible = visible; this.invalidate(); }

  setCircles(circles: ReadonlyArray<CircleShape>): void { this.circles = circles; this.invalidate(); }

  setAvatars(avatars: ReadonlyArray<AvatarLook>): void {
    const now = performance.now(), seen = new Set<string>();
    for (const a of avatars) {
      seen.add(a.accountId);
      const target = { x: a.tile.x, y: a.tile.y };
      const old = this.chases.get(a.accountId);
      if (!old) { this.chases.set(a.accountId, startChase(target, now)); continue; }
      if (old.to.x === target.x && old.to.y === target.y) continue;
      const next = retarget(old, target, now);   // 跳太远（穿越、重连）时直接到位
      this.chases.set(a.accountId, next);
      if (next.movingSince !== null) this.animate(STEP_MS + 80);
    }
    for (const id of [...this.chases.keys()]) if (!seen.has(id)) this.chases.delete(id);
    this.avatars = avatars;
    this.invalidate();
  }

  setCamera(center: Pos, self: SelfLook): void {
    if (center.x !== this.center.x || center.y !== this.center.y) {
      this.selfMovedAt = performance.now();
      this.animate(140);
    }
    this.lastCenter = this.center;
    this.center = center;
    this.self = self;
    this.invalidate();
    this.canvas.setAttribute("aria-label", self ? "世界地图，你位于画布中央" : "世界地图");
  }

  tileAt(clientX: number, clientY: number): Tile | null {
    const r = this.canvas.getBoundingClientRect(), { scale, ox, oy, dpr } = this.view;
    if (!scale) return null;
    const ax = ((clientX - r.left) * dpr) / scale + ox, ay = ((clientY - r.top) * dpr) / scale + oy;
    return { x: Math.floor(ax / TILE_PX), y: Math.floor(ay / TILE_PX) };
  }

  flashRejected(tile: Tile): void { this.flash = { tile, at: performance.now() }; this.animate(480); }

  /** 被驱赶（059）：角色左右抖动并飘出伤害数字；key 是 accountId，自己用 "self"。 */
  hit(key: string, damage: number): void { this.hits.set(key, { at: performance.now(), damage }); this.animate(HIT_MS + 40); }

  /** 头顶气泡：同一个人的新话替换旧话；key 是 accountId，自己用 "self"。 */
  say(key: string, text: string, agent: boolean): void {
    const lines = bubbleLines(text);
    if (!lines.length) return;
    const ms = bubbleMs(text);
    this.bubbles.set(key, { lines, agent, at: performance.now(), ms });
    this.invalidate();
  }

  /** 气泡只有弹出和淡出两段在动；中间几秒是静止的，不必每帧重画整个世界（r21：4 个页面同时 60fps 重绘会把 2 核机器拖慢好几秒）。
   *  过期的气泡也算一次，让下一帧把它删掉。 */
  private bubbleMoving(now: number): boolean {
    for (const b of this.bubbles.values()) {
      const age = now - b.at;
      if (age < BUBBLE_POP_MS + 40 || age > b.ms - BUBBLE_FADE_MS) return true;   // +40：保证弹出完成后再画一帧定格
    }
    return false;
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.frame);
    if (this.timer !== undefined) window.clearTimeout(this.timer);
    this.resizeObserver.disconnect();
    this.canvas.remove();
  }

  private resize(): void {
    const dpr = window.devicePixelRatio || 1, r = this.host.getBoundingClientRect();
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
    // 横屏：完整容纳 25×15 格（README §18.3）。竖屏（手机）：放大到横向约 13 格，角色不至于太小；视野外本来就是雾。
    let scale = Math.min(this.canvas.width / (VIEW_TILES.width * TILE_PX), this.canvas.height / (VIEW_TILES.height * TILE_PX));
    if (this.canvas.height > this.canvas.width * 1.1) scale = Math.max(scale, this.canvas.width / (PORTRAIT_TILES * TILE_PX));
    const bw = Math.ceil(this.canvas.width / scale) + 1, bh = Math.ceil(this.canvas.height / scale) + 1;
    this.buf.width = bw;
    this.buf.height = bh;
    this.view = { ...this.view, scale, bw, bh, dpr };
    this.invalidate();
  }

  private readonly loop = (now: number) => {
    this.frame = 0;
    if (this.destroyed) return;
    const water = Math.floor(now / WATER_MS) % 2;
    if (this.dirty || now < this.animUntil || water !== this.lastWater || this.bubbleMoving(now)) {
      this.dirty = false;
      this.lastWater = water;
      this.draw(now);
    }
    if (this.dirty || now < this.animUntil || this.bubbleMoving(now)) { this.wake(); return; }
    // 静止：下一次要画的是水面换帧，或某个气泡开始淡出。
    let next = (Math.floor(now / WATER_MS) + 1) * WATER_MS;
    for (const b of this.bubbles.values()) {
      const fade = b.at + b.ms - BUBBLE_FADE_MS;
      if (fade > now) next = Math.min(next, fade);
    }
    this.wakeAt(next);
  };

  private draw(now: number): void {
    const { bctx, ctx } = this, { scale, bw, bh, dpr } = this.view;
    // 相机中心是格心坐标（x.5）；换成格左上角的像素坐标。
    const camX = Math.round((this.center.x - 0.5) * TILE_PX + 8), camY = Math.round((this.center.y - 0.5) * TILE_PX + 8);
    const ox = camX - Math.floor(bw / 2), oy = camY - Math.floor(bh / 2);
    this.view.ox = ox;
    this.view.oy = oy;
    bctx.imageSmoothingEnabled = false;
    bctx.fillStyle = COLORS.ground;
    bctx.fillRect(0, 0, bw, bh);
    if (this.maps) {
      const map = this.maps[Math.floor(now / WATER_MS) % 2] ?? this.maps[0];
      bctx.drawImage(map, -ox, -oy);
    }
    for (const c of this.circles) this.ring(c, ox, oy);
    if (this.flash && now - this.flash.at < 450 && Math.floor((now - this.flash.at) / 110) % 2 === 0) {
      bctx.strokeStyle = COLORS.reject;
      bctx.strokeRect(this.flash.tile.x * TILE_PX - ox + 0.5, this.flash.tile.y * TILE_PX - oy + 0.5, TILE_PX - 1, TILE_PX - 1);
    }

    type Drawn = { key: string; pos: Pos; facing: Facing; sprite: Sprite; agent: boolean; moving: number | null; name: string; hp: number | null; self: boolean; faded?: boolean };
    const drawn: Drawn[] = [];
    for (const a of this.avatars) {
      const old = this.chases.get(a.accountId);
      const c = old ? advance(old, now) : null;
      if (c) {
        this.chases.set(a.accountId, c);
        if (c.movingSince !== null) this.animUntil = Math.max(this.animUntil, now + 50);   // 还没追到：继续逐帧画
      }
      const pos = c ? c.pos : { x: a.tile.x, y: a.tile.y };
      const moving = c?.movingSince ?? null;
      drawn.push({ key: a.accountId, pos, facing: a.facing, sprite: a.sprite, agent: a.controller.kind === "Agent", moving, name: a.name, hp: a.hpRatio, self: false, faded: a.faded });
    }
    if (this.self) {
      const moving = now - this.selfMovedAt < 120 ? this.selfMovedAt : null;
      drawn.push({ key: "self", pos: { x: this.center.x - 0.5, y: this.center.y - 0.5 }, facing: this.self.facing, sprite: this.self.sprite,
        agent: this.self.controller.kind === "Agent", moving, name: "我", hp: this.self.hpRatio, self: true });
    }
    for (const [key, h] of this.hits) if (now - h.at > HIT_MS) this.hits.delete(key);
    drawn.sort((a, b) => a.pos.y - b.pos.y || (a.self ? 1 : 0) - (b.self ? 1 : 0));   // 同一行时自己画在最上面（§18.8）
    for (const d of drawn) {
      const h = this.hits.get(d.key);
      const shake = h && now - h.at < 360 ? [1, -1, 2, -2, 1, 0][Math.floor((now - h.at) / 60)] ?? 0 : 0;
      const x = Math.round(d.pos.x * TILE_PX) - ox + shake, y = Math.round(d.pos.y * TILE_PX) - oy;
      bctx.globalAlpha = d.faded ? 0.35 : 1;
      bctx.fillStyle = d.agent ? "rgba(201,100,207,0.55)" : "rgba(242,140,40,0.55)";
      bctx.fillRect(x + 3, y + 14, 10, 2);
      bctx.fillRect(x + 4, y + 13, 8, 1);
      const frame: WalkFrame = d.moving === null ? 0 : ((1 + (Math.floor((now - d.moving) / (STEP_MS / 2)) % 2)) as WalkFrame);
      bctx.drawImage(spriteCanvas(d.sprite, d.facing, frame), x, y - 2);
      if (h && now - h.at < 240 && Math.floor((now - h.at) / 80) % 2 === 0) {   // 受击闪红
        bctx.fillStyle = "rgba(232,72,72,0.45)";
        bctx.fillRect(x + 3, y, 10, 13);
      }
      if (d.hp !== null) {
        bctx.fillStyle = "rgba(14,21,28,0.8)";
        bctx.fillRect(x + 2, y - 5, 12, 3);
        bctx.fillStyle = COLORS.hp;
        bctx.fillRect(x + 3, y - 4, Math.round(10 * Math.max(0, Math.min(1, d.hp))), 1);
      }
    }
    bctx.globalAlpha = 1;
    this.nightfall(now, drawn.map(d => ({ x: Math.round(d.pos.x * TILE_PX) - ox + 8, y: Math.round(d.pos.y * TILE_PX) - oy + 8, self: d.self })));
    // 雾：可见格之外压暗，雾里不画角色（角色列表已由页面按可见格过滤）。
    const tx0 = Math.floor(ox / TILE_PX) - 1, ty0 = Math.floor(oy / TILE_PX) - 1;
    const tx1 = tx0 + Math.ceil(bw / TILE_PX) + 2, ty1 = ty0 + Math.ceil(bh / TILE_PX) + 2;
    bctx.fillStyle = COLORS.fog;
    for (let y = ty0; y <= ty1; y++) for (let x = tx0; x <= tx1; x++) if (!this.visible.has(`${x},${y}`)) bctx.fillRect(x * TILE_PX - ox, y * TILE_PX - oy, TILE_PX, TILE_PX);

    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.buf, 0, 0, bw, bh, 0, 0, bw * scale, bh * scale);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const c of this.circles) {
      if (!c.label || !this.visible.has(`${Math.floor(c.cx)},${Math.floor(c.cy)}`)) continue;
      this.pill((c.cx * TILE_PX - ox) * scale, (c.cy * TILE_PX - oy - c.radius * TILE_PX - 6) * scale, c.label, c.style.color, dpr, true);
    }
    // 名字牌：正上方一格有人时改挂在脚下，免得盖住上面那个人（人一多、Agent 往人堆里走时很常见）。
    const occupied = new Set(drawn.map(d => `${Math.round(d.pos.x)},${Math.round(d.pos.y)}`));
    const pills: Rect[] = [];
    const nameBelow = new Set<string>();
    for (const d of drawn) {
      const tx = Math.round(d.pos.x), ty = Math.round(d.pos.y);
      const below = occupied.has(`${tx},${ty - 1}`) && !occupied.has(`${tx},${ty + 1}`);
      if (below) nameBelow.add(d.key);
      if (!d.name) continue;
      ctx.globalAlpha = d.faded ? 0.4 : 1;
      const y = below ? d.pos.y * TILE_PX - oy + TILE_PX + 5 : d.pos.y * TILE_PX - oy - (d.hp !== null ? 10 : 6);
      pills.push(this.pill((d.pos.x * TILE_PX + 8 - ox) * scale, y * scale, d.name, d.agent ? COLORS.agent : COLORS.human, dpr, false));
    }
    ctx.globalAlpha = 1;
    // 头顶气泡：画在名字上方；视野外的人不在 drawn 里，自然不画。最后 400ms 淡出。
    // 正上方挡着别人时侧放（bubbleLayout），免得两个人面对面聊天时互相盖住。
    for (const [key, b] of this.bubbles) if (now - b.at > b.ms) this.bubbles.delete(key);
    const sprites = drawn.map(d => {
      const sx = Math.round(d.pos.x * TILE_PX) - ox, sy = Math.round(d.pos.y * TILE_PX) - oy;
      return { key: d.key, rect: { l: (sx + 2) * scale, t: (sy - (d.hp !== null ? 5 : 2)) * scale, r: (sx + 14) * scale, b: (sy + 14) * scale } };
    });
    const placed: Rect[] = [];
    for (const d of drawn) {
      const b = this.bubbles.get(d.key);
      if (!b) continue;
      const pop = Math.min(1, (now - b.at) / BUBBLE_POP_MS);
      ctx.globalAlpha = Math.min(1, (b.ms - (now - b.at)) / BUBBLE_FADE_MS) * (d.faded ? 0.4 : 1);
      const x = (d.pos.x * TILE_PX + 8 - ox) * scale, lift = (1 - pop) * 4 * dpr;
      const { w, h, tail } = this.bubbleSize(b.lines, dpr);
      // 名字牌挂在脚下时（正上方有人），气泡也跟着挂在名字下面、尾巴朝上，免得尾巴指到上面那个人。
      const under = nameBelow.has(d.key);
      const nameY = (under ? d.pos.y * TILE_PX - oy + TILE_PX + 5 : d.pos.y * TILE_PX - oy - (d.hp !== null ? 10 : 6)) * scale;
      const tip = under ? nameY + 14 * dpr + lift : nameY - 14 * dpr - lift;
      const top = Math.round(under ? tip + tail : tip - tail - h);
      const hard = sprites.filter(s => s.key !== d.key).map(s => s.rect);
      const left = Math.round(bubbleLeft(x, top, top + h, w, 8 * scale + 4 * dpr, hard, [...pills, ...placed], bw * scale));
      placed.push({ l: left, t: top, r: left + w, b: top + h });
      this.bubble(x, tip, top, left, w, h, b.lines, b.agent, dpr);
    }
    ctx.globalAlpha = 1;
    // 伤害数字：从头顶上飘并淡出。
    for (const d of drawn) {
      const h = this.hits.get(d.key);
      if (!h) continue;
      const k = (now - h.at) / HIT_MS;
      ctx.globalAlpha = Math.max(0, 1 - k);
      ctx.font = `800 ${15 * dpr}px "Noto Sans SC", "Microsoft YaHei", system-ui, sans-serif`;
      ctx.lineWidth = 3 * dpr;
      ctx.strokeStyle = "rgba(14,21,28,0.9)";
      const tx = (d.pos.x * TILE_PX + 8 - ox) * scale, ty = (d.pos.y * TILE_PX - oy - 18 - 10 * k) * scale;
      ctx.strokeText(`−${h.damage}`, tx, ty);
      ctx.fillStyle = COLORS.hp;
      ctx.fillText(`−${h.damage}`, tx, ty);
      ctx.globalAlpha = 1;
    }
  }

  /** 当前天色（每 30 秒按本地时钟重算一次）。 */
  currentSky(now: number = performance.now()): Sky {
    if (!this.sky || now - this.sky.at > 30_000) this.sky = { at: now, value: skyAt(clockHour()) };
    return this.sky.value;
  }

  // 昼夜：天色画在单独一层上，再在每个人脚下挖出一圈「灯笼光」，夜里看得清身边的人。
  private nightfall(now: number, lights: ReadonlyArray<{ x: number; y: number; self: boolean }>): void {
    const sky = this.currentSky(now), { bw, bh } = this.view;
    if (sky.a <= 0.005 || bw === 0 || bh === 0) return;
    const shade = this.shade;
    if (shade.width !== bw || shade.height !== bh) { shade.width = bw; shade.height = bh; }
    const sctx = shade.getContext("2d");
    if (!sctx) return;
    sctx.globalCompositeOperation = "source-over";
    sctx.clearRect(0, 0, bw, bh);
    sctx.fillStyle = `rgba(${sky.r},${sky.g},${sky.b},${sky.a})`;
    sctx.fillRect(0, 0, bw, bh);
    if (sky.lamp > 0) {
      sctx.globalCompositeOperation = "destination-out";
      for (const l of lights) {
        // 自己的灯最亮最大；别人的灯弱一些，几个人挤在一起时也不会比自己脚下还亮。
        const r = l.self ? 46 : 24, peak = (l.self ? 0.9 : 0.5) * sky.lamp;
        const g = sctx.createRadialGradient(l.x, l.y, 2, l.x, l.y, r);
        g.addColorStop(0, `rgba(0,0,0,${peak})`);
        g.addColorStop(0.6, `rgba(0,0,0,${peak / 2})`);
        g.addColorStop(1, "rgba(0,0,0,0)");
        sctx.fillStyle = g;
        sctx.fillRect(l.x - r, l.y - r, r * 2, r * 2);
      }
    }
    this.bctx.drawImage(shade, 0, 0);
    if (sky.lamp > 0) {   // 暖色光晕
      const bctx = this.bctx;
      bctx.globalCompositeOperation = "lighter";
      for (const l of lights) {
        const r = l.self ? 30 : 14;
        const g = bctx.createRadialGradient(l.x, l.y, 1, l.x, l.y, r);
        g.addColorStop(0, `rgba(255,180,90,${(l.self ? 0.16 : 0.08) * sky.lamp})`);
        g.addColorStop(1, "rgba(255,180,90,0)");
        bctx.fillStyle = g;
        bctx.fillRect(l.x - r, l.y - r, r * 2, r * 2);
      }
      bctx.globalCompositeOperation = "source-over";
    }
  }

  private ring(c: CircleShape, ox: number, oy: number): void {
    const b = this.bctx, cx = Math.round(c.cx * TILE_PX) - ox, cy = Math.round(c.cy * TILE_PX) - oy, r = Math.round(c.radius * TILE_PX);
    const fill = c.style.fillAlpha > 0 ? hexAlpha(c.style.color, c.style.fillAlpha) : null;
    for (let y = -r - 1; y <= r + 1; y++) {
      for (let x = -r - 1; x <= r + 1; x++) {
        const d = Math.sqrt(x * x + y * y);
        if (fill && d < r - 1) { b.fillStyle = fill; b.fillRect(cx + x, cy + y, 1, 1); }
        if (d >= r - 1 && d < r + 1) {
          if (c.style.dashed && Math.floor((Math.atan2(y, x) + Math.PI) / (Math.PI / 12)) % 2) continue;
          b.fillStyle = c.style.color;
          b.fillRect(cx + x, cy + y, 1, 1);
        }
      }
    }
  }

  /** 像素风气泡：浅底深字、方角带 1px 描边，底部一个小尾巴指向说话人；Agent 说的话描边用紫色。 */
  private bubbleSize(lines: string[], dpr: number): { w: number; h: number; tail: number } {
    const ctx = this.ctx;
    ctx.font = `500 ${12 * dpr}px "Noto Sans SC", "Microsoft YaHei", system-ui, sans-serif`;
    const w = Math.round(Math.max(...lines.map((l) => ctx.measureText(l).width)) + 16 * dpr);
    return { w, h: lines.length * 16 * dpr + 10 * dpr, tail: 5 * dpr };
  }

  /** 像素风气泡：浅底深字、方角带 1px 描边，一个小尾巴指向说话人（tip 在身体下方或上方；侧放时尾巴斜着指回去）；
   *  Agent 说的话描边用紫色。 */
  private bubble(x: number, tip: number, top: number, left: number, w: number, h: number, lines: string[], agent: boolean, dpr: number): void {
    const ctx = this.ctx, lineH = 16 * dpr, padY = 5 * dpr, tail = 5 * dpr;
    const base = tailBase(x, left, w, tail + 3 * dpr);
    const down = tip > top, edge = down ? top + h : top, s = down ? 1 : -1;   // 尾巴从哪条边伸出、朝哪个方向
    ctx.font = `500 ${12 * dpr}px "Noto Sans SC", "Microsoft YaHei", system-ui, sans-serif`;
    ctx.fillStyle = agent ? COLORS.agent : "#2a3641";
    ctx.fillRect(left - dpr, top - dpr, w + 2 * dpr, h + 2 * dpr);
    ctx.beginPath();
    ctx.moveTo(base - tail - dpr, edge);
    ctx.lineTo(x, tip + s * dpr);
    ctx.lineTo(base + tail + dpr, edge);
    ctx.fill();
    ctx.fillStyle = "#f4f1e8";
    ctx.fillRect(left, top, w, h);
    ctx.beginPath();
    ctx.moveTo(base - tail, edge - s * dpr);
    ctx.lineTo(x, tip - s * dpr);
    ctx.lineTo(base + tail, edge - s * dpr);
    ctx.fill();
    ctx.fillStyle = "#1d232b";
    const mid = left + w / 2;
    lines.forEach((line, i) => ctx.fillText(line, mid, top + padY + lineH * (i + 0.5) + 0.5 * dpr));
  }

  private pill(x: number, y: number, text: string, color: string, dpr: number, strong: boolean): Rect {
    const ctx = this.ctx;
    ctx.font = `${strong ? 700 : 500} ${12 * dpr}px "Noto Sans SC", "Microsoft YaHei", system-ui, sans-serif`;
    const w = ctx.measureText(text).width + 18 * dpr, h = 20 * dpr;
    ctx.fillStyle = "rgba(14,21,28,0.78)";
    ctx.beginPath();
    ctx.roundRect(x - w / 2, y - h / 2, w, h, h / 2);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x - w / 2 + 9 * dpr, y, 3 * dpr, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = strong ? color : COLORS.text;
    ctx.fillText(text, x + 4 * dpr, y + 0.5 * dpr);
    return { l: x - w / 2, t: y - h / 2, r: x + w / 2, b: y + h / 2 };
  }
}

const spriteCache = new Map<string, HTMLCanvasElement>();
function spriteCanvas(sprite: Sprite, facing: Facing, frame: WalkFrame): HTMLCanvasElement {
  const key = `${sprite}|${facing}|${frame}`;
  let c = spriteCache.get(key);
  if (!c) { c = toCanvas(spritePixels(sprite, facing, frame)); spriteCache.set(key, c); }
  return c;
}

function hexAlpha(color: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return color;
  const n = parseInt(m[1] ?? "000000", 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${alpha})`;
}
