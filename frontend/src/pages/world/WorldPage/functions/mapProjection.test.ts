import { expect, it } from "vitest";
import { fractionToTile, minimapHeightPx, nextZoom, parseTileInput } from "./mapProjection";

const map = {
  version: "test", width: 100, height: 75, tileSize: 16,
  spawn: { x: 50, y: 37 }, attribution: "",
};

it.each([
  [0, 0, 0, 0],
  [1, 1, 99, 74],
  [-0.5, 2, 0, 74],
])("projects (%s, %s) to (%s, %s)", (fx, fy, x, y) => {
  expect(fractionToTile(fx, fy, map)).toEqual({ x, y });
});

it("accepts the last map tile", () => {
  expect(parseTileInput("99", "74", map)).toEqual({ x: 99, y: 74 });
});

it.each([["100", "0"], ["-1", "0"], ["1.5", "0"], ["", "0"]])("rejects (%s, %s)", (x, y) => {
  expect(parseTileInput(x, y, map)).toBeNull();
});

it("limits zoom in both directions", () => {
  expect(nextZoom(1, 100)).toBe(1);
  expect(nextZoom(6, -100)).toBe(6);
});

it("preserves the minimap aspect ratio", () => {
  expect(minimapHeightPx(map)).toBe(138);
});
