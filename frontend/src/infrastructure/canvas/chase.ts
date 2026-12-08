// 别人的角色怎么从旧格走到新格（M6 W0 第二部分，guide/06 §6.6 第 2 项）。
//
// 原来：收到新位置就用固定 250ms 线性补间走过去，走完就停。服务器每 250ms 发一次位置，
// 包只要晚到 50ms，角色就会先停 50ms 再冲一下——网络一抖就一顿一顿的。
//
// 现在：每帧向目标「追」，速度随剩余距离温和变化：
//   速度 = 1 + 0.4 ×（剩余距离 − 0.75）格 / 250ms，限制在 0.6–3 之间。
// - 正常节奏下角色平均落后约 0.75 格，新位置到达时身后还留着约 0.25 格的余量，包晚到 70ms 左右也不会停；
// - 速度只在 ±20% 之间起伏，看起来是匀速走路，不是一冲一冲的（纯指数平滑会在每步开头冲、结尾拖）；
// - 落后多了自动加速追上；一次跳太远（穿越、重连、传送）直接到位。
export type Pos = { x: number; y: number };
export type Chase = { pos: Pos; to: Pos; at: number; movingSince: number | null };

export const STEP_MS = 250;
const BUFFER = 0.75;
const GAIN = 0.4;
const MIN_SPEED = 0.6;
const MAX_SPEED = 3;
const SNAP_DISTANCE = 3;

export function startChase(tile: Pos, now: number): Chase {
  return { pos: { ...tile }, to: { ...tile }, at: now, movingSince: null };
}

/** 收到新目标。返回新状态；跳得太远直接到位。 */
export function retarget(c: Chase, tile: Pos, now: number): Chase {
  const advanced = advance(c, now);
  if (advanced.to.x === tile.x && advanced.to.y === tile.y) return advanced;
  const far = Math.abs(advanced.pos.x - tile.x) + Math.abs(advanced.pos.y - tile.y) > SNAP_DISTANCE;
  if (far) return startChase(tile, now);
  return { pos: advanced.pos, to: { ...tile }, at: now, movingSince: advanced.movingSince ?? now };
}

/** 推进到 now（按 16ms 一小段积分，帧率高低结果一致）。到达后 movingSince 变回 null（走路动画停下）。 */
export function advance(c: Chase, now: number): Chase {
  let pos = c.pos, t = c.at;
  while (t < now) {
    const dt = Math.min(16, now - t);
    t += dt;
    const dx = c.to.x - pos.x, dy = c.to.y - pos.y;
    const dist = Math.hypot(dx, dy);
    const speed = Math.min(MAX_SPEED, Math.max(MIN_SPEED, 1 + GAIN * (dist - BUFFER)));
    const step = (speed * dt) / STEP_MS;
    if (step >= dist) return { pos: { ...c.to }, to: c.to, at: now, movingSince: null };
    pos = { x: pos.x + (dx / dist) * step, y: pos.y + (dy / dist) * step };
  }
  const arrived = pos.x === c.to.x && pos.y === c.to.y;
  return { pos, to: c.to, at: now, movingSince: arrived ? null : c.movingSince };
}
