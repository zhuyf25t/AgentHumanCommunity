import { Application, CanvasSource, Graphics, Sprite, Texture } from "pixi.js";
import { cameraOrigin } from "@/shared/map/camera";
import { terrainPixels } from "@/shared/map/terrainPixels";
import type { TerrainGrid } from "@/shared/map/tiledMap";
import type { AvatarView, Pos } from "@/infrastructure/contract";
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
  private readonly circleLayer = new Graphics();
  private circles: ReadonlyArray<CircleShape> = [];
  private readonly others = new Graphics();
  private readonly player = new Sprite(Texture.WHITE);
  private readonly playerHp = new Graphics();
  private readonly resizeObserver: ResizeObserver;
  private center = { x: 0, y: 0 };
  private tilePx = 0;

  private constructor(private readonly app: Application, host: HTMLElement) {
    this.player.tint = palette.human;
    this.player.anchor.set(0.5);
    app.stage.addChild(this.terrain, this.circleLayer, this.others, this.player, this.playerHp);
    this.resizeObserver = new ResizeObserver(() => {
      app.renderer.resize(host.clientWidth, host.clientHeight);
      this.draw();
    });
    this.resizeObserver.observe(host);
  }

  static async create(host: HTMLElement, signal?: AbortSignal): Promise<WorldRenderer> {
    const canvas = document.createElement("canvas");
    canvas.dataset.testid = "world-canvas";
    canvas.style.display = "block";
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
    this.tilePx = grid.tileSize * 3;
    this.terrain.scale.set(this.tilePx);
    this.others.scale.set(this.tilePx);
    this.drawCircleLayer();
    this.player.setSize(this.tilePx, this.tilePx);
    this.playerHp.scale.set(this.tilePx);
    this.draw();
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

  setAvatars(avatars: ReadonlyArray<{ pos: Pos; controller: Controller }>, hpMax?: number): void {
    this.others.clear();
    for (const { pos, controller } of avatars) {
      const { color, hpRatio } = avatarLook(controller, hpMax ?? 0);
      const x = pos.x - 0.5;
      const y = pos.y - 0.5;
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
    this.others.position.set(origin.x, origin.y);
    this.player.position.set(screen.width / 2, screen.height / 2);
    this.playerHp.position.copyFrom(this.player.position);
    this.app.render();
  }

  destroy(): void {
    this.resizeObserver.disconnect();
    const texture = this.terrain.texture;
    if (texture !== Texture.EMPTY) texture.destroy(true);
    this.app.destroy({ removeView: true }, { children: true });
  }
}
