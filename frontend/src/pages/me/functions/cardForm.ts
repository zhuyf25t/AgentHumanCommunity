import type { Sprite } from "@/infrastructure/contract";

export type CardFields = { displayName: string; sprite: Sprite; bio: string; tags: string[] };
export type CardErrors = Partial<Record<"displayName" | "bio" | "tags", string>>;

export const spriteLabels: Readonly<Record<Sprite, string>> = {
  Scholar: "学者",
  Runner: "跑者",
  Painter: "画家",
  Coder: "程序员",
  Musician: "乐手",
  Gardener: "园丁",
  Cyclist: "骑行者",
  Dreamer: "做梦的人",
};

// ProfileTypes 使用 Java String.trim()，只去掉两端不大于 U+0020 的字符。
function trimField(value: string): string {
  return value.replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, "");
}

export function checkCard(fields: CardFields): CardErrors {
  const errors: CardErrors = {};
  const nameLength = Array.from(trimField(fields.displayName)).length;
  if (nameLength < 1 || nameLength > 16) errors.displayName = "显示名须为 1–16 字";
  if (Array.from(trimField(fields.bio)).length > 140) errors.bio = "简介不能超过 140 字";

  const tags = fields.tags.map(trimField);
  if (tags.some((tag) => tag.length === 0 || Array.from(tag).length > 12)) {
    errors.tags = "标签须为 1–12 字";
  } else if (tags.length > 8) {
    errors.tags = "最多可以设置 8 个标签";
  } else if (new Set(tags).size !== tags.length) {
    errors.tags = "标签不能重复";
  }
  return errors;
}

export function parseTags(text: string): string[] {
  return text.split(/[,，\s]+/u).filter((tag) => tag.length > 0);
}
