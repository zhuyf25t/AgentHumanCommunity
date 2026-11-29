import { describe, expect, it } from "vitest";
import { checkCard, parseTags, type CardFields } from "./cardForm";

const card: CardFields = { displayName: "同学", sprite: "Scholar", bio: "", tags: [] };

describe("C1 名片字段与后端使用相同的码点边界", () => {
  it("拒绝 0 码点的显示名", () => {
    expect(checkCard({ ...card, displayName: "" }).displayName).toBeDefined();
    expect(checkCard({ ...card, displayName: " \t " }).displayName).toBeDefined();
  });
  it("接受 16 个中文与 emoji 码点的显示名", () => {
    expect(checkCard({ ...card, displayName: "  " + "书🌱".repeat(8) + "  " })).toEqual({});
  });
  it("拒绝 17 个码点的显示名", () => {
    expect(checkCard({ ...card, displayName: "书🌱".repeat(8) + "外" }).displayName).toBeDefined();
  });
  it("接受 140 个码点的简介", () => {
    expect(checkCard({ ...card, bio: "🌱".repeat(140) })).toEqual({});
  });
  it("拒绝 141 个码点的简介", () => {
    expect(checkCard({ ...card, bio: "🌱".repeat(140) + "书" }).bio).toBeDefined();
  });
  const eight = ["山", "水", "画", "书", "乐", "跑", "茶", "园"];
  it("接受 8 个不同的标签", () => {
    expect(checkCard({ ...card, tags: eight })).toEqual({});
  });
  it("拒绝第 9 个标签", () => {
    expect(checkCard({ ...card, tags: [...eight, "棋"] }).tags).toBeDefined();
  });
  it("拒绝去除首尾空白后重复的标签", () => {
    expect(checkCard({ ...card, tags: ["绘画", " 绘画 "] }).tags).toBeDefined();
  });
  it("接受 12 个码点的标签", () => {
    expect(checkCard({ ...card, tags: ["🌱".repeat(12)] })).toEqual({});
  });
  it("拒绝 13 个码点的标签", () => {
    expect(checkCard({ ...card, tags: ["🌱".repeat(13)] }).tags).toBeDefined();
  });
  it("拒绝空标签", () => {
    expect(checkCard({ ...card, tags: [" "] }).tags).toBeDefined();
  });
});

describe("C2 标签输入", () => {
  it("按逗号与空白顺序取出非空标签", () => {
    expect(parseTags("  画画, 园艺  跑步,,")).toEqual(["画画", "园艺", "跑步"]);
  });
  it("接受中文逗号，保留重复项供校验", () => {
    expect(parseTags("园艺，跑步\t园艺")).toEqual(["园艺", "跑步", "园艺"]);
  });
});
