// 头顶气泡的摆放（r17）：两个人上下挨着说话时，下面那人的气泡会整个盖住上面那人。
// 先试正上方居中；挡住别人就把气泡身体挪到说话人那一列的右侧或左侧（尾巴仍指向说话人）。

export type Rect = { l: number; t: number; r: number; b: number };

export const overlaps = (a: Rect, b: Rect): boolean => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;

/**
 * 返回气泡身体的左边位置。
 * @param x 说话人头顶中心
 * @param clearX 侧放时身体离中心线的距离（让开一个小人的半宽）
 * @param hard 别人的像素小人：尽量不盖
 * @param soft 名字牌、已放下的气泡：能避开最好
 * @param width 画布宽：侧放不能出画面
 */
export function bubbleLeft(x: number, top: number, bottom: number, w: number, clearX: number,
  hard: readonly Rect[], soft: readonly Rect[], width: number): number {
  const candidates = [x - w / 2, x + clearX, x - clearX - w];
  const free = (l: number, obstacles: readonly Rect[]) => {
    const r = { l, t: top, r: l + w, b: bottom };
    return l >= 0 && l + w <= width && !obstacles.some((o) => overlaps(r, o));
  };
  return candidates.find((l) => free(l, hard) && free(l, soft))
    ?? candidates.find((l) => free(l, hard))
    ?? candidates[0]!;
}

/** 尾巴根部的横坐标：尽量对准说话人，但要落在气泡身体底边以内。 */
export function tailBase(x: number, left: number, w: number, inset: number): number {
  return Math.min(Math.max(x, left + inset), left + w - inset);
}
