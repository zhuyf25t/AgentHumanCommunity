// 浏览器边缘：把像素缓冲变成 canvas（Pixi 纹理与 HUD 头像都从这里取）。只在浏览器里调用。
import type { PixelImage } from "./pixels";

export function toCanvas(img: PixelImage): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext("2d");
  if (ctx) ctx.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  return canvas;
}
