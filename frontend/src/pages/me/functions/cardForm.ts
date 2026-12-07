import type { Sprite } from "@/infrastructure/contract";

export type CardFields = { displayName: string; sprite: Sprite; bio: string; tags: string[] };
export type CardErrors = Partial<Record<"displayName" | "bio" | "tags", string>>;

/** 像素形象（皮肤）的名字：只描述长相，带一点校园梗；和「我是谁」无关，身份写在简介和标签里。 */
export const spriteLabels: Readonly<Record<Sprite, string>> = {
  Scholar: "眼镜学霸",
  Runner: "晨跑达人",
  Painter: "美院画手",
  Coder: "熬夜码农",
  Musician: "乐队主唱",
  Gardener: "草帽农学生",
  Cyclist: "骑车赶早八",
  Dreamer: "睡不醒星人",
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
