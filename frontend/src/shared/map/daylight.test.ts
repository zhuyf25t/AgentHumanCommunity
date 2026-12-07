import { expect, it } from "vitest";
import { clockHour, skyAt } from "./daylight";

it("D1 白天不蒙色，深夜最暗并点灯", () => {
  expect(skyAt(10).a).toBe(0);
  expect(skyAt(14).lamp).toBe(0);
  expect(skyAt(2)).toMatchObject({ a: 0.46, lamp: 1, label: "深夜" });
  expect(skyAt(18).label).toBe("傍晚");
});

it("D2 关键帧之间连续过渡，24 点与 0 点相接", () => {
  expect(skyAt(0)).toEqual(skyAt(24));
  expect(skyAt(-1)).toEqual(skyAt(23));
  const a = skyAt(18.74).a, b = skyAt(18.76).a;
  expect(Math.abs(a - b)).toBeLessThan(0.01);
  expect(skyAt(20).a).toBeGreaterThan(skyAt(19).a);
});

it("D3 ?hour= 固定时刻，否则取本地时钟", () => {
  expect(clockHour(new Date(2026, 0, 1, 9, 30), "", false)).toBe(9.5);
  expect(clockHour(new Date(2026, 0, 1, 9, 30), "?hour=21.5", false)).toBe(21.5);
  expect(clockHour(new Date(2026, 0, 1, 9, 30), "?hour=abc", false)).toBe(9.5);
  expect(clockHour(new Date(2026, 0, 1, 23, 0), "", true)).toBe(12);
  expect(clockHour(new Date(2026, 0, 1, 23, 0), "?hour=2", true)).toBe(2);
});
