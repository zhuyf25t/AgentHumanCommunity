import { expect, it } from "vitest";
import { bubbleLeft, tailBase, type Rect } from "./bubbleLayout";

// 说话人头顶中心 x=200；气泡宽 120、高 40（top=100..bottom=140）；侧放让开 30。
const args = (hard: Rect[], soft: Rect[] = [], width = 800) => bubbleLeft(200, 100, 140, 120, 30, hard, soft, width);
const above: Rect = { l: 185, t: 110, r: 215, b: 150 };   // 正上方一格的人

it("B1 没人挡就正上方居中", () => {
  expect(args([])).toBe(140);
});

it("B2 正上方有人：挪到右侧；右侧出画面就挪到左侧", () => {
  expect(args([above])).toBe(230);
  expect(args([above], [], 300)).toBe(50);
});

it("B3 右侧会盖住名字牌或别的气泡时优先左侧；都盖就只保证不盖人", () => {
  const pillRight: Rect = { l: 240, t: 120, r: 280, b: 135 };
  expect(args([above], [pillRight])).toBe(50);
  const pillLeft: Rect = { l: 100, t: 120, r: 160, b: 135 };
  expect(args([above], [pillRight, pillLeft])).toBe(230);
});

it("B4 三个位置都会盖人时退回正上方", () => {
  const wide: Rect = { l: 0, t: 110, r: 800, b: 150 };
  expect(args([wide])).toBe(140);
});

it("B5 尾巴根部对准说话人，但不出气泡底边", () => {
  expect(tailBase(200, 140, 120, 8)).toBe(200);
  expect(tailBase(200, 230, 120, 8)).toBe(238);
  expect(tailBase(200, 50, 120, 8)).toBe(162);
});
