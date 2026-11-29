import { expect, it } from "vitest";
import { cameraOrigin } from "./camera";

it("B5 centers the spawn tile in a 1440 by 900 viewport at 48 pixels per tile", () => {
  const origin = cameraOrigin({ x: 61.5, y: 35.5 }, { width: 1440, height: 900 }, 48);
  expect(origin).toEqual({ x: -2232, y: -1254 });
});
