// 像素角色正面头像（16×16 原图，按 CSS 尺寸最近邻放大）：HUD、主页、用户卡片共用。
// 性能（065 r3）：每种形象只生成一次像素图；只在形象变化时重画；memo 避免父组件逐帧重渲染时重复绘制。
import { memo, useLayoutEffect, useRef } from "react";
import { toCanvas } from "@/art/canvas";
import { spritePixels } from "@/art/sprites";

type Sprite = Parameters<typeof spritePixels>[0];

const faces = new Map<Sprite, HTMLCanvasElement>();
function faceOf(sprite: Sprite): HTMLCanvasElement {
  let face = faces.get(sprite);
  if (!face) { face = toCanvas(spritePixels(sprite, "S", 0)); faces.set(sprite, face); }
  return face;
}

export const SpriteFace = memo(function SpriteFace({ sprite, className = "h-9 w-9 rounded-[9px]", label }: {
  sprite: Sprite; className?: string; label?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (ctx) { ctx.clearRect(0, 0, 16, 16); ctx.drawImage(faceOf(sprite), 0, 0); }
  }, [sprite]);
  return (
    <canvas ref={canvas} width={16} height={16} role="img" aria-label={label ?? "像素头像"} data-sprite={sprite}
      className={`shrink-0 bg-raise [image-rendering:pixelated] ${className}`} />
  );
});
