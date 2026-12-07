import { expect, it } from "vitest";
import { directoryQuery, searchTerm } from "./search";

it("S1 搜索词去空白；空的不搜；超过 20 字（按字符计）只提示", () => {
  expect(searchTerm("   ")).toEqual({ kind: "none" });
  expect(searchTerm(" 乐队 ")).toEqual({ kind: "ok", q: "乐队" });
  expect(searchTerm("字".repeat(20))).toEqual({ kind: "ok", q: "字".repeat(20) });
  expect(searchTerm("字".repeat(21))).toEqual({ kind: "tooLong" });
  expect(searchTerm("😀".repeat(20)).kind).toBe("ok");
});

it("S2 查询串同时带游标与搜索词，并正确编码", () => {
  expect(directoryQuery(undefined, undefined)).toBe("");
  expect(directoryQuery("user20", undefined)).toBe("?after=user20");
  expect(directoryQuery("user20", "音乐 学院")).toBe("?after=user20&q=%E9%9F%B3%E4%B9%90+%E5%AD%A6%E9%99%A2");
  expect(directoryQuery(undefined, "a&b")).toBe("?q=a%26b");
});
