import { expect, it } from "vitest";
import type { Message } from "@/infrastructure/contract";
import { palette } from "@/shared/theme";
import { authorLabel, codePoints, mergeMessages, readTarget, riskNotes, systemText, thinkingSince } from "./chat";

it("U10 系统消息里的 handle 换成「你」/ 显示名；认不出的保留并留空格；其他文字不动", () => {
  const names: Record<string, string> = { me_1: "你", lin_2: "林晓" };
  const label = (h: string) => names[h] ?? null;
  expect(systemText("lin_2 与 me_1 成为临时好友", label)).toBe("你和林晓成为临时好友");
  expect(systemText("me_1 与 lin_2 成为永久好友", label)).toBe("你和林晓成为永久好友");
  expect(systemText("lin_2 与 zz_9 成为临时好友", label)).toBe("林晓和 zz_9 成为临时好友");
  expect(systemText("lin_2 画了一个圈「读书会」", label)).toBe("林晓画了一个圈「读书会」");
  expect(systemText("me_1 加入了圈", label)).toBe("你加入了圈");
  expect(systemText("zz_9 离开了圈", label)).toBe("zz_9 离开了圈");
  expect(systemText("lin_2 把圈改名为「夜跑」", label)).toBe("林晓把圈改名为「夜跑」");
  expect(systemText("圈已消散", label)).toBe("圈已消散");
});

it("U11 西文显示名与中文相邻时留空格，中文之间不留", () => {
  const names: Record<string, string> = { me_1: "你", al_3: "Alice", lin_2: "林晓" };
  const label = (h: string) => names[h] ?? null;
  expect(systemText("al_3 画了一个圈「读书会」", label)).toBe("Alice 画了一个圈「读书会」");
  expect(systemText("al_3 与 me_1 成为临时好友", label)).toBe("你和 Alice 成为临时好友");
  expect(systemText("al_3 与 lin_2 成为永久好友", label)).toBe("Alice 和林晓成为永久好友");
  expect(systemText("al_3 与 zz_9 成为临时好友", label)).toBe("Alice 和 zz_9 成为临时好友");
});

it("U7 消息作者标签和颜色由人类、Agent、系统身份决定", () => {
  expect(authorLabel({ kind: "Player", id: "p", via: "Human" })).toEqual({ text: "人类", color: "#F28C28" });
  expect(authorLabel({ kind: "Player", id: "p", via: "Agent" })).toEqual({ text: "Agent", color: "#C964CF" });
  expect(authorLabel({ kind: "System" })).toEqual({ text: "系统", color: palette.system });
});

it("U8 四种风险标记按传入顺序映射为中文", () => {
  expect(riskNotes(["CodeLike", "ContainsUrl", "InstructionLike", "CredentialLike"]))
    .toEqual(["含代码", "含链接", "疑似指令", "疑似凭证"]);
  expect(riskNotes([])).toEqual([]);
});

function message(seq: number, body: string): Message {
  return { conversation: "c", seq, body, author: { kind: "System" }, flags: [], sentAt: "2026-11-30T09:00:00Z", hash: "h" };
}

it("U8 合并旧消息与新消息，以新到消息为准，按 seq 去重升序排列", () => {
  const first = message(1, "甲");
  const second = message(2, "乙");
  const third = message(3, "丙");
  const oldSecond = message(2, "旧乙");
  const current = [third, oldSecond];
  expect(mergeMessages(current, [second, first])).toEqual([first, second, third]);
  expect(current).toEqual([third, oldSecond]);
});

it("U9 一个 emoji 为一个码点，500 个汉字为 500 个码点", () => {
  expect(codePoints("😀")).toBe(1);
  expect(codePoints("字".repeat(500))).toBe(500);
});

it("U9 仅在已加载最大 seq 超过已读位置时上报，空列表不上报", () => {
  const messages = [message(8, "八"), message(3, "三")];
  expect(readTarget(messages, null)).toBe(8);
  expect(readTarget(messages, 7)).toBe(8);
  expect(readTarget(messages, 8)).toBeNull();
  expect(readTarget(messages, 10)).toBeNull();
  expect(readTarget([], null)).toBeNull();
  expect(readTarget([], 2)).toBeNull();
});

it("U9b 私聊里我刚发、对方由 Agent 托管时显示「正在想」", () => {
  const said = (seq: number, id: string, via: "Human" | "Agent"): Message =>
    ({ ...message(seq, "x"), author: { kind: "Player", id, via }, sentAt: `2026-11-30T09:00:0${seq}Z` });
  const mineLast = [said(1, "peer", "Agent"), said(2, "me", "Human")];
  expect(thinkingSince(mineLast, "me", "peer", "Agent")).toBe(Date.parse("2026-11-30T09:00:02Z"));
  expect(thinkingSince(mineLast, "me", "peer", "Human")).toBeUndefined();
  expect(thinkingSince(mineLast, "me", "peer", null)).toBe(Date.parse("2026-11-30T09:00:02Z"));
  expect(thinkingSince([said(1, "peer", "Human"), said(2, "me", "Human")], "me", "peer", null)).toBeUndefined();
  expect(thinkingSince([said(1, "me", "Human"), said(2, "peer", "Agent")], "me", "peer", "Agent")).toBeUndefined();
  expect(thinkingSince(mineLast, "me", undefined, "Agent")).toBeUndefined();
});
