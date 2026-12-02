// 像素角色正面头像（16×16 原图，按 CSS 尺寸最近邻放大）：HUD、主页、用户卡片共用。
import { toCanvas } from "@/art/canvas";
import { spritePixels } from "@/art/sprites";

type Sprite = Parameters<typeof spritePixels>[0];

export function SpriteFace({ sprite, className = "h-9 w-9 rounded-[9px]", label }: {
  sprite: Sprite; className?: string; label?: string;
}) {
  return (
    <canvas width={16} height={16} role="img" aria-label={label ?? "像素头像"} data-sprite={sprite}
      className={`shrink-0 bg-raise [image-rendering:pixelated] ${className}`}
      ref={(el) => {
        const ctx = el?.getContext("2d");
        if (ctx) { ctx.clearRect(0, 0, 16, 16); ctx.drawImage(toCanvas(spritePixels(sprite, "S", 0)), 0, 0); }
      }} />
  );
}
