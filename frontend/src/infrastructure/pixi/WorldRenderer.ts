import { Application, CanvasSource, Graphics, Sprite, Texture } from "pixi.js";
import { cameraOrigin, viewportTileSize } from "@/shared/map/camera";
import { terrainPixels } from "@/shared/map/terrainPixels";
import type { TerrainGrid } from "@/shared/map/tiledMap";
import type { Tile, AvatarView } from "@/infrastructure/contract";
import type { Pos } from "@/shared/map/camera";
import { palette } from "@/shared/theme";
import type { CircleStyle } from "@/pages/world/WorldPage/functions/circles";
import { avatarLook } from "@/pages/world/WorldPage/functions/delegation";

export type CircleShape = { id: string; cx: number; cy: number; radius: number; style: CircleStyle };
type Controller = AvatarView["controller"];

function drawHpBar(layer: Graphics, x: number, avatarTop: number, ratio: number): void {
  const y = avatarTop - 0.2;
  layer.rect(x, y, 1, 0.15).fill(palette.paperDeep);
  if (ratio > 0) layer.rect(x, y, ratio, 0.15).fill(palette.hp);
}

export class WorldRenderer {
  private readonly terrain = new Sprite();
  private readonly fog = new Graphics();
  private readonly rejected = new Graphics();
  private flashTimer: number | undefined;
  private readonly circleLayer = new Graphics();
  private circles: ReadonlyArray<CircleShape> = [];
  private readonly others = new Graphics();
  private readonly player = new Sprite(Texture.WHITE);
  private readonly playerHp = new Graphics();
  private readonly resizeObserver: ResizeObserver;
  private center = { x: 0, y: 0 };
  private tilePx = 0;
  private renderPending = false;
  private destroyed = false;

  private constructor(private readonly app: Application, host: HTMLElement) {
    this.player.tint = palette.human;
    this.player.anchor.set(0.5);
    app.stage.addChild(this.terrain, this.circleLayer, this.fog, this.others, this.player, this.playerHp, this.rejected);
    this.resizeObserver = new ResizeObserver(() => {
      const scale = viewportTileSize(host.clientWidth, host.clientHeight);
      if (scale <= 0) return;
      const width = Math.round(scale * 25), height = Math.round(scale * 15);
      // Preserve the CSS viewport and camera coordinates while rasterizing at pixel-art resolution.
      app.renderer.resize(width, height, Math.min(1, 24 / scale));
      app.canvas.style.width = width + "px";
      app.canvas.style.height = height + "px";
      this.resizeTiles();
    });
    this.resizeObserver.observe(host);
  }

  static async create(host: HTMLElement, signal?: AbortSignal): Promise<WorldRenderer> {
    const canvas = document.createElement("canvas");
    canvas.tabIndex = -1;
    canvas.dataset.testid = "world-canvas";
    canvas.style.display = "block";
    canvas.style.position = "absolute";
    canvas.style.left = "50%";
    canvas.style.top = "50%";
    canvas.style.transform = "translate(-50%, -50%)";
    canvas.style.imageRendering = "pixelated";
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "世界地图，你位于画布中央");
    const app = new Application();
    await app.init({
      canvas, width: host.clientWidth, height: host.clientHeight,
      background: palette.paperDeep, antialias: false, autoStart: false,
    });
    if (signal?.aborted) {
      app.destroy({ removeView: true }, { children: true });
      throw new DOMException("世界视图已卸载", "AbortError");
    }
    const renderer = new WorldRenderer(app, host);
    host.appendChild(canvas);
    return renderer;
  }

  setTerrain(grid: TerrainGrid): void {
    const canvas = document.createElement("canvas");
    canvas.width = grid.width;
    canvas.height = grid.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法创建地形纹理");
    const image = context.createImageData(grid.width, grid.height);
    image.data.set(terrainPixels(grid));
    context.putImageData(image, 0, 0);

    const previous = this.terrain.texture;
    const source = new CanvasSource({
      resource: canvas, width: grid.width, height: grid.height, scaleMode: "nearest",
    });
    this.terrain.texture = new Texture({ source });
    if (previous !== Texture.EMPTY) previous.destroy(true);
    this.resizeTiles();
  }

  private resizeTiles(): void {
    this.tilePx = viewportTileSize(this.app.screen.width, this.app.screen.height);
    this.terrain.scale.set(this.tilePx);
    this.others.scale.set(this.tilePx);
    this.fog.scale.set(this.tilePx);
    this.rejected.scale.set(this.tilePx);
    this.player.setSize(this.tilePx, this.tilePx);
    this.playerHp.scale.set(this.tilePx);
    this.drawCircleLayer();
    this.draw();
  }

  setVision(grid: TerrainGrid, visible: ReadonlySet<string>): void {
    const fog = this.fog.clear();
    for (let y = 0; y < grid.height; y++) {
      let start = 0;
      for (let x = 0; x <= grid.width; x++) {
        if (x === grid.width || visible.has(`${x},${y}`)) {
          if (x > start) fog.rect(start, y, x - start, 1);
          start = x + 1;
        }
      }
    }
    fog.fill({ color: 0x000000, alpha: 0.55 });
    this.draw();
  }

  tileAt(clientX: number, clientY: number): Tile | null {
    const bounds = this.app.canvas.getBoundingClientRect();
    const dx = clientX - bounds.left - bounds.width / 2;
    const dy = clientY - bounds.top - bounds.height / 2;
    if (Math.abs(dx) >= 12.5 * this.tilePx || Math.abs(dy) >= 7.5 * this.tilePx) return null;
    const origin = cameraOrigin(this.center, this.app.screen, this.tilePx);
    return {
      x: Math.floor((clientX - bounds.left - origin.x) / this.tilePx),
      y: Math.floor((clientY - bounds.top - origin.y) / this.tilePx),
    };
  }

  flashRejected(tile: Tile): void {
    window.clearTimeout(this.flashTimer);
    this.rejected.clear().rect(tile.x, tile.y, 1, 1).stroke({ color: 0xe94439, width: 0.08 });
    this.draw();
    this.flashTimer = window.setTimeout(() => { this.rejected.clear(); this.draw(); }, 400);
  }

  setCircles(circles: ReadonlyArray<CircleShape>): void {
    this.circles = circles;
    this.drawCircleLayer();
    this.draw();
  }

  private drawCircleLayer(): void {
    const layer = this.circleLayer.clear();
    if (!this.tilePx) return;
    for (const { cx, cy, radius, style } of this.circles) {
      // 像地形一样随相机平移。格坐标先换算为屏幕像素，使描边始终宽 2 px。
      const x = cx * this.tilePx;
      const y = cy * this.tilePx;
      const r = radius * this.tilePx;
      const stroke = { color: style.color, width: 2 };
      if (style.dashed) {
        const segments = 24;
        const angle = 2 * Math.PI / segments;
        for (let i = 0; i < segments; i += 2) {
          layer.beginPath().arc(x, y, r, i * angle, (i + 1) * angle).stroke(stroke);
        }
      } else {
        layer.beginPath().circle(x, y, r);
        if (style.fillAlpha > 0) layer.fill({ color: style.color, alpha: style.fillAlpha });
        layer.stroke(stroke);
      }
    }
  }

  setAvatars(avatars: ReadonlyArray<{ tile: Tile; controller: Controller }>, hpMax?: number): void {
    this.others.clear();
    for (const { tile, controller } of avatars) {
      const { color, hpRatio } = avatarLook(controller, hpMax ?? 0);
      const x = tile.x;
      const y = tile.y;
      this.others.rect(x, y, 1, 1).fill(color);
      if (hpMax !== undefined && hpRatio !== null) drawHpBar(this.others, x, y, hpRatio);
    }
    this.draw();
  }

  setCamera(center: Pos, playerColor: string | null = palette.human, hpRatio: number | null = null): void {
    this.center = center;
    const playerVisible = playerColor !== null;
    if (this.player.visible !== playerVisible) {
      this.app.canvas.setAttribute("aria-label", playerVisible ? "世界地图，你位于画布中央" : "世界地图");
    }
    this.player.visible = playerVisible;
    if (playerColor !== null) this.player.tint = playerColor;
    this.playerHp.clear();
    if (playerVisible && hpRatio !== null) drawHpBar(this.playerHp, -0.5, -0.5, hpRatio);
    this.draw();
  }

  private draw(): void {
    if (!this.tilePx) return;
    const screen = this.app.screen;
    const origin = cameraOrigin(this.center, screen, this.tilePx);
    this.terrain.position.set(origin.x, origin.y);
    this.circleLayer.position.set(origin.x, origin.y);
    this.fog.position.set(origin.x, origin.y);
    this.rejected.position.set(origin.x, origin.y);
    this.others.position.set(origin.x, origin.y);
    this.player.position.set(screen.width / 2, screen.height / 2);
    this.playerHp.position.copyFrom(this.player.position);
    if (this.renderPending) return;
    this.renderPending = true;
    queueMicrotask(() => {
      this.renderPending = false;
      if (!this.destroyed) this.app.render();
    });
  }

  destroy(): void {
    this.destroyed = true;
    window.clearTimeout(this.flashTimer);
    this.resizeObserver.disconnect();
    const texture = this.terrain.texture;
    if (texture !== Texture.EMPTY) texture.destroy(true);
    this.app.destroy({ removeView: true }, { children: true });
  }
}
