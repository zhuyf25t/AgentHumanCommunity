import { expect, it } from "vitest";
import { advance, retarget, startChase, STEP_MS } from "./chase";

it("从静止走一格约 280ms 走完，之后停下", () => {
  let c = retarget(startChase({ x: 0, y: 0 }, 0), { x: 1, y: 0 }, 0);
  c = advance(c, STEP_MS);
  expect(c.pos.x).toBeGreaterThan(0.75);
  expect(c.pos.x).toBeLessThan(1);
  expect(c.movingSince).toBe(0);
  c = advance(c, 320);
  expect(c.pos).toEqual({ x: 1, y: 0 });
  expect(c.movingSince).toBeNull();
});

it("每 250ms 一个新位置、其中一个晚到 50ms：全程不停顿，也不倒退", () => {
  const arrivals = [0, 250, 500, 800, 1000, 1250];   // 第 4 个包晚到 50ms
  let c = startChase({ x: 0, y: 0 }, -1000);
  let last = 0, stalls = 0, backwards = 0;
  for (let t = 0, next = 0; t <= 1400; t += 16) {
    while (next < arrivals.length && arrivals[next]! <= t) { c = retarget(c, { x: next + 1, y: 0 }, t); next++; }
    c = advance(c, t);
    if (t > 0 && t < 1250 && c.pos.x - last < 1e-9) stalls++;
    if (c.pos.x < last - 1e-9) backwards++;
    last = c.pos.x;
  }
  expect(stalls).toBe(0);
  expect(backwards).toBe(0);
  expect(c.pos.x).toBeGreaterThan(5.2);   // 最后一个位置 150ms 前才到：按设计落后不到一格
  expect(advance(c, 2000).pos).toEqual({ x: 6, y: 0 });
});

it("落后越多追得越快；穿越或重连这种远跳直接到位", () => {
  const behind = advance(retarget(retarget(startChase({ x: 0, y: 0 }, 0), { x: 1, y: 0 }, 0), { x: 1, y: 1 }, 0), 100);
  expect(behind.pos.x + behind.pos.y).toBeGreaterThan(0);
  const jumped = retarget(startChase({ x: 0, y: 0 }, 0), { x: 10, y: 4 }, 50);
  expect(jumped.pos).toEqual({ x: 10, y: 4 });
  expect(jumped.movingSince).toBeNull();
});

it("同一目标重复下发不会重置动画", () => {
  const c = retarget(startChase({ x: 0, y: 0 }, 0), { x: 1, y: 0 }, 0);
  const again = retarget(c, { x: 1, y: 0 }, 100);
  expect(again.movingSince).toBe(0);
  expect(again.pos.x).toBeGreaterThan(0);
});
