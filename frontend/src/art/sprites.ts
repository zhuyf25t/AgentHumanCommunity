// 原创像素形象（D-053）：圆方块小生物 + 每种 Sprite 一件标志性配饰。参照 frontend/prototype/shared.js。
import type { Facing, Sprite } from "@/infrastructure/contract";
import { createImage, fillRect, shade, type PixelImage } from "./pixels";

export const SPRITE_PX = 16;
/** 0 = 站立，1、2 = 走路的两帧（身体上下浮动 1 像素、两脚交替）。 */
export type WalkFrame = 0 | 1 | 2;

type BaseFacing = "S" | "N" | "E";
const BODY: Readonly<Record<BaseFacing, readonly string[]>> = {
  S: ["................", "....oooooooo....", "...obbbbbbbbo...", "..obhhbbbbbbbo..", "..obhbbbbbbbbo..", "..obbbbbbbbbbo..",
      "..obbebbbbebbo..", "..obbebbbbebbo..", "..obpbbbbbbpbo..", "..obbbbbbbbbbo..", "..oBbbbbbbbbBo..", "...oBBBBBBBBo...", "....oooooooo...."],
  N: ["................", "....oooooooo....", "...obbbbbbbbo...", "..obbbbbbbbhbo..", "..obbbbbbbbbbo..", "..obbbbbbbbbbo..",
      "..obbbbbbbbbbo..", "..obbbbbbbbbbo..", "..obbbbbbbbbbo..", "..oBbbbbbbbbbo..", "..oBBbbbbbbbBo..", "...oBBBBBBBBo...", "....oooooooo...."],
  E: ["................", "....oooooooo....", "...obbbbbbbbo...", "..obhhbbbbbbbo..", "..obhbbbbbbbbo..", "..obbbbbbbbbbo..",
      "..obbbbbbbebbo..", "..obbbbbbbebbo..", "..obbbbbbbbpbo..", "..obbbbbbbbbbo..", "..oBbbbbbbbbBo..", "...oBBBBBBBBo...", "....oooooooo...."],
};
const LEGS: Readonly<Record<WalkFrame, readonly [string, string]>> = {
  0: ["....oBo..oBo....", "....ooo..ooo...."],
  1: ["....oBo..ooo....", "....ooo........."],
  2: ["....ooo..oBo....", ".........ooo...."],
};

type Accessory = { readonly colors: Readonly<Record<string, string>>; readonly rows: Readonly<Record<number, string>>; readonly onBack: boolean };
export const ACCESSORIES: Readonly<Record<Sprite, Accessory>> = {
  Scholar: { colors: { g: "#2a2230" }, rows: { 5: "....ggg..ggg....", 6: "....g.gggg.g....", 7: "....ggg..ggg...." }, onBack: false },
  Runner: { colors: { r: "#e8503a" }, rows: { 3: "...rrrrrrrrrr...", 4: "..............r." }, onBack: true },
  Painter: { colors: { v: "#b83a4b", w: "#f6d34a" }, rows: { 0: ".....vvvvvv.....", 1: "...vvvvvvvvvv...", 2: "....vvvvvvvvw..." }, onBack: true },
  Coder: { colors: { k: "#33384f", K: "#5a6180" }, rows: { 0: "....kkkkkkkk....", 1: "...k........k...", 2: "..k..........k..", 5: ".KK..........KK.", 6: ".KK..........KK.", 7: ".kk..........kk." }, onBack: true },
  Musician: { colors: { m: "#7a4fd0", n: "#2a2230" }, rows: { 0: "...........n....", 10: "..ommmmmmmmmmo..", 11: "...ommmmmmmmo...", 12: "....oooooomm...." }, onBack: true },
  Gardener: { colors: { y: "#ebc56a", Y: "#c99f45", r: "#5aa55f" }, rows: { 0: ".....yyyyyy.....", 1: "....yrrrrrry....", 2: ".YYYYYYYYYYYYYY." }, onBack: true },
  Cyclist: { colors: { c: "#e85d4a", w: "#ffffff", d: "#a53a2c" }, rows: { 0: "....cccccccc....", 1: "...cccwwwcccc...", 2: "..ccccccccccdd.." }, onBack: true },
  Dreamer: { colors: { n: "#8e7cc3", w: "#ffffff" }, rows: { 0: "....nnnnnnnn.nw.", 1: "...nnnnnnnnnnn..", 2: "...wwwwwwwwww..." }, onBack: true },
};
export const SPRITE_BODY_COLOR: Readonly<Record<Sprite, string>> = {
  Scholar: "#9ec3e6", Runner: "#f7b267", Painter: "#f4a6b8", Coder: "#a8d8b9",
  Musician: "#c9b6f2", Gardener: "#d8e59c", Cyclist: "#f6d86b", Dreamer: "#b6c4d9",
};
const OUTLINE = "#2a2230";

const cache = new Map<string, PixelImage>();

/** 一帧 16×16 的角色像素（透明背景）。W 是 E 的镜像。 */
export function spritePixels(sprite: Sprite, facing: Facing, frame: WalkFrame): PixelImage {
  const key = `${sprite}|${facing}|${frame}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const img = createImage(SPRITE_PX, SPRITE_PX);
  const body = SPRITE_BODY_COLOR[sprite], acc = ACCESSORIES[sprite];
  const palette: Readonly<Record<string, string>> = { o: OUTLINE, b: body, B: shade(body, -0.18), h: shade(body, 0.45), e: OUTLINE, p: "#f59aa0" };
  const base: BaseFacing = facing === "W" ? "E" : facing;
  const rows = BODY[base].map(r => r.split(""));
  if (acc.onBack || base !== "N") {
    for (const [index, line] of Object.entries(acc.rows)) {
      const row = rows[Number(index)];
      if (!row) continue;
      for (let i = 0; i < SPRITE_PX; i++) {
        const ch = line[i];
        if (ch && ch !== ".") row[i] = "@" + ch;
      }
    }
  }
  const put = (ch: string | undefined, i: number, j: number) => {
    if (!ch || ch === ".") return;
    const color = ch.startsWith("@") ? acc.colors[ch.slice(1)] : palette[ch];
    if (!color) return;
    fillRect(img, facing === "W" ? SPRITE_PX - 1 - i : i, j, 1, 1, color);
  };
  const bob = frame === 0 ? 0 : 1;
  rows.forEach((row, j) => row.forEach((ch, i) => put(ch, i, j + 1 - bob)));
  LEGS[frame].forEach((row, j) => row.split("").forEach((ch, i) => put(ch, i, 14 + j)));
  cache.set(key, img);
  return img;
}
