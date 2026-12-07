import { describe, expect, it } from "vitest";
import { campusLine } from "@/shared/campus";
import { ABOUT_MAX, checkCard, parseTags, readCampus, type CardFields } from "./cardForm";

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

describe("C3 校园身份（D-068）", () => {
  const form = (entries: Record<string, string>) => {
    const data = new FormData();
    for (const [name, value] of Object.entries(entries)) data.set(name, value);
    return data;
  };
  it("空选项与空白文字都省略，不发给后端", () => {
    expect(readCampus(form({ title: "", grade: "", college: "  ", about: "\n" }))).toEqual({});
  });
  it("读出称号、年级、学院与介绍，并去掉首尾空白", () => {
    expect(readCampus(form({ title: "NightOwl", grade: "Year3", college: " 建筑学院 ", about: " 找画画搭子 " })))
      .toEqual({ title: "NightOwl", grade: "Year3", college: "建筑学院", about: "找画画搭子" });
  });
  it("忽略不认识的枚举值", () => {
    expect(readCampus(form({ title: "Wizard", grade: "Year9" }))).toEqual({});
  });
  it("学院 20 码点、介绍 500 码点为上限", () => {
    expect(checkCard({ ...card, college: "🌱".repeat(20), about: "书".repeat(ABOUT_MAX) })).toEqual({});
    expect(checkCard({ ...card, college: "🌱".repeat(21) }).college).toBeDefined();
    expect(checkCard({ ...card, about: "书".repeat(ABOUT_MAX + 1) }).about).toBeDefined();
  });
  it("「学院 · 年级」一行，缺一项就只显示另一项", () => {
    expect(campusLine({ college: "计算机学院", grade: "Year1" })).toBe("计算机学院 · 大一");
    expect(campusLine({ grade: "Alumni" })).toBe("校友");
    expect(campusLine({})).toBe("");
  });
});
