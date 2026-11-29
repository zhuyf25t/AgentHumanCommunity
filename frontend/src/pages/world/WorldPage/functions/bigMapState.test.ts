import { expect, it } from "vitest";
import { closedBigMap, selectTile, toggleBigMap, zoomBigMap } from "./bigMapState";

const tile = { x: 10, y: 20 };

it("opens, selects, zooms and closes", () => {
  const opened = toggleBigMap(closedBigMap);
  expect(opened).toEqual({ kind: "open", zoom: 1, selected: null });
  const selected = selectTile(opened, tile);
  expect(selected).toEqual({ kind: "open", zoom: 1, selected: tile });
  const zoomed = zoomBigMap(selected, -100);
  expect(zoomed).toEqual({ kind: "open", zoom: 1.25, selected: tile });
  expect(toggleBigMap(zoomed)).toEqual(closedBigMap);
});

it("ignores selection and zoom while closed", () => {
  expect(selectTile(closedBigMap, tile)).toEqual(closedBigMap);
  expect(zoomBigMap(closedBigMap, -100)).toEqual(closedBigMap);
});
