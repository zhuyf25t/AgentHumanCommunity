import { expect, it } from "vitest";
import { bubbleLines, bubbleMs, emitSpeech, onSpeech } from "./speechStore";

it("B1 气泡文字：压空白，最多两行，超出加省略号", () => {
  expect(bubbleLines("  你好\n呀  ")).toEqual(["你好 呀"]);
  expect(bubbleLines("")).toEqual([]);
  expect(bubbleLines("一二三四五六七八九十甲乙丙丁戊", 14)).toEqual(["一二三四五六七八九十甲乙丙丁", "戊"]);
  const long = "字".repeat(40);
  const [first, second] = bubbleLines(long, 14);
  expect(Array.from(first ?? "").length).toBe(14);
  expect(second).toBe("字".repeat(13) + "…");
  expect(bubbleLines("😀".repeat(15), 14)).toEqual(["😀".repeat(14), "😀"]);
});

it("B2 气泡时长随字数增加，4–9 秒", () => {
  expect(bubbleMs("嗨")).toBe(4120);
  expect(bubbleMs("字".repeat(500))).toBe(9000);
});

it("B3 订阅后收到发言，取消订阅后不再收到", () => {
  const got: string[] = [];
  const off = onSpeech((s) => got.push(s.text));
  emitSpeech({ author: "a", text: "一", viaAgent: false });
  off();
  emitSpeech({ author: "a", text: "二", viaAgent: true });
  expect(got).toEqual(["一"]);
});
